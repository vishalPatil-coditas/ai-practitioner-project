import { createHash } from 'node:crypto';
import { Controller, Get, Post } from '@nestjs/common';
import { Roles } from '../../../src/common';
import { AuthModule, SessionGuard } from '../../../src/modules/auth';
import { SessionSweeper } from '../../../src/modules/auth/services/session-sweeper.service';
import { CredentialHasher, UsersModule } from '../../../src/modules/users';
import { EventBus } from '../../../src/common';
import { closeDb, getDb, resetDb } from '../../support/db';
import { createHttpApp, type MutableClock } from '../../support/http-app';
import { CSRF_HEADERS } from '../../support/http';
import { userFactory } from '../../factories';

@Controller('probe')
class ProbeController {
  @Get('staff') @Roles('ta') staff() { return { ok: true }; }
  @Get('gate') @Roles('security') gate() { return { ok: true }; }
  @Post('gate-mut') @Roles('security') gateMut() { return { ok: true }; }
}

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let hasher: CredentialHasher;
const D1 = 'device-aaaa-1111';
const D2 = 'device-bbbb-2222';
const PIN = '135790';
const PW = 'correct horse battery';

beforeAll(async () => {
  t = await createHttpApp([ProbeController], { imports: [AuthModule, UsersModule], sessionGuard: SessionGuard });
  clock = t.clock as unknown as MutableClock;
  hasher = t.app.get(CredentialHasher);
});
afterAll(async () => { await t.app.close(); await closeDb(); });
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  clock.set('2026-12-12T04:30:00Z');
  clock.advance(0);
});

async function mk(role: 'ta' | 'admin' | 'security', over: Record<string, unknown> = {}) {
  const secret = role === 'security' ? PIN : PW;
  const u = await userFactory({ role, username: `${role}-${Math.random().toString(36).slice(2, 8)}`, credentialHash: await hasher.hash(secret), mustChangeCredential: false, ...over });
  return { u, secret };
}
const login = (username: string, secret: string, device?: string) =>
  t.http.post('/api/v1/auth/login').set({ ...CSRF_HEADERS, ...(device ? { 'X-Device-Id': device } : {}) }).send({ username, secret });
const cookieOf = (res: { headers: Record<string, unknown> }) => String((res.headers['set-cookie'] as string[])[0]).split(';')[0]!;
const req = (method: 'get' | 'post', url: string, cookie: string, device?: string, body?: object) =>
  (t.http as unknown as Record<string, (u: string) => import('supertest').Test>)[method]!(url).set({ ...CSRF_HEADERS, Cookie: cookie, ...(device ? { 'X-Device-Id': device } : {}) }).send(body ?? (method === 'post' ? {} : undefined));
const mins = (n: number) => clock.advance(n * 60_000);

describe('login & cookie [A1,A5]', () => {
  it('sets an HttpOnly SameSite=Strict cookie, stores only sha256, returns user+session', async () => {
    const { u } = await mk('ta');
    const res = await login(u.username, PW);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const raw = (res.headers['set-cookie'] as unknown as string[])[0] as string;
    expect(raw).toMatch(/^ivm_sid=/);
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\//);
    expect(res.body.data).toMatchObject({ user: { id: u.id, role: 'ta', mustChangeCredential: false }, session: { idleLockMinutes: null } });
    const token = decodeURIComponent(raw.split(';')[0]!.slice('ivm_sid='.length));
    const row = await getDb().session.findFirstOrThrow({ where: { userId: u.id } });
    expect(row.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(8 * 3600_000);
    expect(await getDb().auditLog.count({ where: { action: 'auth.login_succeeded', actorId: u.id } })).toBe(1);
    expect((await getDb().user.findUniqueOrThrow({ where: { id: u.id } })).lastLoginAt).not.toBeNull();
    expect((await req('get', '/api/v1/probe/staff', cookieOf(res))).status).toBe(200);
  });

  it('wrong password and unknown user have identical shapes and counters [A5]', async () => {
    const { u } = await mk('ta');
    const known = await login(u.username, 'nope');
    const unknown = await login('nobody.here', 'nope');
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(known.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(Object.keys(unknown.body.error).sort()).toEqual(Object.keys(known.body.error).sort());
    expect(known.body.error.details).toEqual({ attemptsRemaining: 4 });
    expect(unknown.body.error.details).toEqual({ attemptsRemaining: 4 });
    expect((await login('nobody.here', 'nope')).body.error.details).toEqual({ attemptsRemaining: 3 });
    expect((await login('A', 'x')).status).toBe(401); // no format oracle
  });

  it('five failures lock for 15 min: attempts 4…0, then 423 + Retry-After, correct secret while locked does not log in, audit is 4+1 rows [A3]', async () => {
    const { u } = await mk('ta');
    for (const left of [4, 3, 2, 1, 0]) expect((await login(u.username, 'bad')).body.error.details).toEqual({ attemptsRemaining: left });
    const locked = await login(u.username, PW);
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(locked.headers['retry-after']).toBeDefined();
    expect(locked.body.error.details.retryAfterSeconds).toBeGreaterThan(890);
    expect(await getDb().auditLog.count({ where: { action: 'auth.login_failed', entityId: u.id } })).toBe(4);
    expect(await getDb().auditLog.count({ where: { action: 'auth.locked_out', entityId: u.id } })).toBe(1);
    const before = await getDb().auditLog.count();
    await login(u.username, 'bad');
    expect(await getDb().auditLog.count()).toBe(before);
    expect((await getDb().user.findUniqueOrThrow({ where: { id: u.id } })).version).toBe(1);
    mins(16);
    expect((await login(u.username, PW)).status).toBe(200);
  });

  it('deactivated is 403 only after a correct secret; Security needs a device id', async () => {
    const off = await mk('ta', { active: false });
    expect((await login(off.u.username, 'bad')).status).toBe(401);
    expect((await login(off.u.username, PW)).body.error.code).toBe('ACCOUNT_DEACTIVATED');
    const s = await mk('security');
    expect((await login(s.u.username, PIN)).body.error.code).toBe('DEVICE_ID_REQUIRED');
    const ok = await login(s.u.username, PIN, D1);
    expect(ok.body.data.session.idleLockMinutes).toBe(10);
    expect((await getDb().session.findFirstOrThrow({ where: { userId: s.u.id } })).expiresAt.getTime() - clock.now().getTime()).toBe(12 * 3600_000);
  });

  it('no session ⇒ 401 everywhere protected; logout revokes, audits auth.logout and clears the cookie', async () => {
    const { u } = await mk('ta');
    expect((await t.http.get('/api/v1/probe/staff').set(CSRF_HEADERS)).status).toBe(401);
    expect((await t.http.get('/api/v1/probe/staff').set({ ...CSRF_HEADERS, Cookie: 'ivm_sid=garbage' })).status).toBe(401);
    const c = cookieOf(await login(u.username, PW));
    const out = await req('post', '/api/v1/auth/logout', c);
    expect(out.status).toBe(204);
    expect(String(out.headers['set-cookie'])).toMatch(/ivm_sid=;/);
    expect((await req('get', '/api/v1/probe/staff', c)).status).toBe(401);
    expect(await getDb().auditLog.count({ where: { action: 'auth.logout' } })).toBe(1);
  });
});

describe('gate sessions', () => {
  it('second Security login on a device supersedes the first [A8]', async () => {
    const a = await mk('security');
    const b = await mk('security');
    const c1 = cookieOf(await login(a.u.username, PIN, D1));
    expect((await req('get', '/api/v1/probe/gate', c1, D1)).status).toBe(200);
    const c2 = cookieOf(await login(b.u.username, PIN, D1));
    expect((await req('get', '/api/v1/probe/gate', c1, D1)).status).toBe(401);
    expect((await req('get', '/api/v1/probe/gate', c2, D1)).status).toBe(200);
    const revoked = await getDb().auditLog.findMany({ where: { action: 'auth.session_revoked' } });
    expect(revoked).toHaveLength(1);
    expect(revoked[0]!.meta).toMatchObject({ reason: 'superseded' });
    expect(await getDb().auditLog.count({ where: { action: 'auth.logout' } })).toBe(0);
  });

  it('device rules: missing 400, other device 401 without revoking, one mismatch row per minute [PD3/PD4]', async () => {
    const { u } = await mk('security');
    const c = cookieOf(await login(u.username, PIN, D1));
    expect((await req('get', '/api/v1/probe/gate', c)).body.error.code).toBe('DEVICE_ID_REQUIRED');
    expect((await req('get', '/api/v1/probe/gate', c, D2)).status).toBe(401);
    expect((await req('get', '/api/v1/probe/gate', c, D2)).status).toBe(401);
    expect(await getDb().auditLog.count({ where: { action: 'auth.device_mismatch' } })).toBe(1);
    expect((await req('get', '/api/v1/probe/gate', c, D1)).status).toBe(200); // real session survives
    mins(2);
    await req('get', '/api/v1/probe/gate', c, D2);
    expect(await getDb().auditLog.count({ where: { action: 'auth.device_mismatch' } })).toBe(2);
    const row = await getDb().auditLog.findFirstOrThrow({ where: { action: 'auth.device_mismatch' } });
    expect(row).toMatchObject({ deviceId: D2, entityType: 'session' });
  });

  it('TA/Admin ignore a malformed X-Device-Id', async () => {
    const { u } = await mk('ta');
    const c = cookieOf(await login(u.username, PW));
    expect((await req('get', '/api/v1/probe/staff', c, 'bad!')).status).toBe(200);
  });

  it('idle 10 min locks; GET-only traffic still locks; POST every 9 min does not [A9,A11]', async () => {
    const a = await mk('security');
    const c = cookieOf(await login(a.u.username, PIN, D1));
    mins(9);
    expect((await req('get', '/api/v1/probe/gate', c, D1)).status).toBe(200);
    mins(2); // 11 min since last activity: GETs never count
    expect((await req('get', '/api/v1/probe/gate', c, D1)).body.error.code).toBe('SESSION_LOCKED');
    const me = await req('get', '/api/v1/auth/me', c, D1);
    expect(me.body.data.session.locked).toBe(true);
    expect(await getDb().auditLog.count({ where: { action: 'auth.session_locked' } })).toBe(1);

    const b = await mk('security');
    const c2 = cookieOf(await login(b.u.username, PIN, D2));
    for (let i = 0; i < 4; i++) {
      mins(9);
      expect((await req('post', '/api/v1/probe/gate-mut', c2, D2)).status).toBe(201);
    }
    expect((await req('get', '/api/v1/probe/gate', c2, D2)).status).toBe(200);
  });

  it('unlock: wrong PIN counts and returns attempts; right PIN reopens; manual lock is idempotent [AUTH-Q9]', async () => {
    const a = await mk('security');
    const c = cookieOf(await login(a.u.username, PIN, D1));
    expect((await req('post', '/api/v1/auth/lock', c, D1)).body.data).toEqual({ session: { locked: true } });
    const again = await req('post', '/api/v1/auth/lock', c, D1);
    expect(again.status).toBe(200);
    expect(await getDb().auditLog.count({ where: { action: 'auth.session_locked' } })).toBe(1);
    expect((await req('get', '/api/v1/probe/gate', c, D1)).status).toBe(423);
    const bad = await req('post', '/api/v1/auth/unlock', c, D1, { secret: '12345' });
    expect(bad.status).toBe(401);
    expect(bad.body.error.details).toEqual({ attemptsRemaining: 4 });
    expect((await req('post', '/api/v1/auth/unlock', c, D1, { secret: PIN })).status).toBe(204);
    expect((await req('get', '/api/v1/probe/gate', c, D1)).status).toBe(200);
    expect(await getDb().auditLog.count({ where: { action: 'auth.session_unlocked' } })).toBe(1);
    expect((await req('post', '/api/v1/auth/unlock', c, D1, { secret: PIN })).status).toBe(204); // no-op on unlocked
    expect(await getDb().auditLog.count({ where: { action: 'auth.session_unlocked' } })).toBe(1);
    expect((await req('post', '/api/v1/auth/unlock', c, D1, {})).status).toBe(422);
  });

  it('TA cannot lock; Security cannot change PIN (403)', async () => {
    const ta = await mk('ta');
    const sec = await mk('security');
    expect((await req('post', '/api/v1/auth/lock', cookieOf(await login(ta.u.username, PW)))).status).toBe(403);
    const c = cookieOf(await login(sec.u.username, PIN, D1));
    expect((await req('post', '/api/v1/auth/change-credential', c, D1, { currentSecret: PIN, newSecret: '654321' })).status).toBe(403);
  });
});

describe('credentials & revocation', () => {
  it('must-change blocks other routes; change-credential keeps this session and revokes the others [A12]', async () => {
    const { u } = await mk('ta', { mustChangeCredential: true });
    const c1 = cookieOf(await login(u.username, PW));
    const c2 = cookieOf(await login(u.username, PW));
    expect((await req('get', '/api/v1/probe/staff', c1)).body.error.code).toBe('CREDENTIAL_CHANGE_REQUIRED');
    expect((await req('get', '/api/v1/auth/me', c1)).body.data.user.mustChangeCredential).toBe(true);
    const NEW = 'a brand new password';
    expect((await req('post', '/api/v1/auth/change-credential', c1, undefined, { currentSecret: 'wrong', newSecret: NEW })).status).toBe(401);
    expect((await req('post', '/api/v1/auth/change-credential', c1, undefined, { currentSecret: PW, newSecret: PW })).status).toBe(422);
    expect((await req('post', '/api/v1/auth/change-credential', c1, undefined, { currentSecret: PW, newSecret: 'short' })).status).toBe(422);
    expect((await req('post', '/api/v1/auth/change-credential', c1, undefined, { currentSecret: PW, newSecret: NEW })).status).toBe(204);
    expect((await req('get', '/api/v1/probe/staff', c1)).status).toBe(200);
    expect((await req('get', '/api/v1/probe/staff', c2)).status).toBe(401);
    expect((await login(u.username, PW)).status).toBe(401);
    expect((await login(u.username, NEW)).status).toBe(200);
    expect(await getDb().auditLog.count({ where: { action: 'auth.credential_changed' } })).toBe(1);
  });

  it('deactivate / reset / role change revoke sessions with auth.session_revoked and no auth.logout [A16]', async () => {
    const bus = t.app.get(EventBus);
    for (const [name, reason] of [['user.deactivated', 'deactivated'], ['user.credential_reset', 'admin_reset'], ['user.role_changed', 'role_changed']] as const) {
      const { u } = await mk('ta');
      const c = cookieOf(await login(u.username, PW));
      bus.publish({ eventName: name, userId: u.id } as never);
      await bus.idle();
      expect((await req('get', '/api/v1/probe/staff', c)).status).toBe(401);
      const rows = await getDb().auditLog.findMany({ where: { action: 'auth.session_revoked', actorKind: 'system' }, orderBy: { id: 'desc' }, take: 1 });
      expect(rows[0]!.meta).toMatchObject({ reason });
    }
    expect(await getDb().auditLog.count({ where: { action: 'auth.logout' } })).toBe(0);
  });

  it('inactive user with a live session is rejected and the session revoked (guard backstop)', async () => {
    const { u } = await mk('ta');
    const c = cookieOf(await login(u.username, PW));
    await getDb().user.update({ where: { id: u.id }, data: { active: false } });
    expect((await req('get', '/api/v1/probe/staff', c)).status).toBe(401);
    expect((await getDb().session.findFirstOrThrow({ where: { userId: u.id } })).revokedReason).toBe('deactivated');
  });

  it('sweeper expires sessions and locks idle gate sessions [A17]', async () => {
    const ta = await mk('ta');
    const sec = await mk('security');
    await login(ta.u.username, PW);
    await login(sec.u.username, PIN, D1);
    mins(11);
    const r1 = await t.app.get(SessionSweeper).sweepOnce();
    expect(r1).toEqual({ expired: 0, locked: 1 });
    mins(13 * 60);
    const r2 = await t.app.get(SessionSweeper).sweepOnce();
    expect(r2.expired).toBe(2);
    expect(await getDb().session.count({ where: { revokedReason: 'expired' } })).toBe(2);
    expect(await getDb().auditLog.count({ where: { action: 'auth.session_revoked' } })).toBe(2);
  });

  it('CSRF rejection on login is 403 csrf and not a failed attempt', async () => {
    const { u } = await mk('ta');
    const r = await t.http.post('/api/v1/auth/login').send({ username: u.username, secret: 'bad' });
    expect(r.status).toBe(403);
    expect(r.body.error.details).toEqual({ reason: 'csrf' });
    expect((await getDb().user.findUniqueOrThrow({ where: { id: u.id } })).failedAttempts).toBe(0);
  });
});
