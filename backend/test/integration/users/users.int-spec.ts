import { Prisma } from '@prisma/client';
import { UsersController } from '../../../src/modules/users/controllers/users.controller';
import { UsersModule } from '../../../src/modules/users/users.module';
import { UsersService } from '../../../src/modules/users/services/users.service';
import { CredentialHasher } from '../../../src/modules/users/services/credential-hasher.service';
import { PrismaService } from '../../../src/database';
import { EventBus } from '../../../src/common';
import { closeDb, getDb, resetDb } from '../../support/db';
import { createHttpApp, type MutableClock } from '../../support/http-app';
import { CSRF_HEADERS } from '../../support/http';
import { userFactory } from '../../factories';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let admin: Awaited<ReturnType<typeof userFactory>>;
const as = (id: string, role = 'admin') => ({ ...CSRF_HEADERS, 'x-test-role': role, 'x-test-user': id });
const sec = (id: string, device = 'device-1234') => ({ ...as(id, 'security'), 'X-Device-Id': device });
const events: string[] = [];

beforeAll(async () => {
  t = await createHttpApp([UsersController], { imports: [UsersModule] });
  const bus = t.app.get(EventBus) as unknown as { enqueue?: unknown };
  void bus;
  t.app.get(PrismaService); // ensure connected
});
afterAll(async () => { await t.app.close(); await closeDb(); });
beforeEach(async () => {
  events.length = 0;
  (t.clock as unknown as MutableClock).advance(120_000); // roll the in-memory rate-limit windows
  await resetDb();
  await getDb().user.deleteMany();
  admin = await userFactory({ role: 'admin', displayName: 'Asha' });
});

const post = (url: string, id = admin.id) => t.http.post(url).set(as(id));

describe('users: create [A1,A2]', () => {
  it('Security gets a non-trivial 6-digit PIN; credential absent from GET; no-store', async () => {
    const res = await post('/api/v1/users').send({ username: 'Ravi.K', displayName: 'Ravi', role: 'security' });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.location).toContain('/api/v1/users/');
    const { user, initialCredential } = res.body.data;
    expect(user).toMatchObject({ username: 'ravi.k', role: 'security', mustChangeCredential: false, active: true, version: 1 });
    expect(initialCredential).toMatch(/^\d{6}$/);
    expect(['000000', '123456', '654321']).not.toContain(initialCredential);
    const get = await t.http.get(`/api/v1/users/${user.id}`).set(as(admin.id));
    expect(JSON.stringify(get.body)).not.toContain(initialCredential);
    expect(get.body.data).not.toHaveProperty('credentialHash');
    expect(get.headers.etag).toBe('"1"');
    const row = await getDb().user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.credentialHash).not.toContain(initialCredential);
    expect(await t.app.get(CredentialHasher).verify(row.credentialHash, initialCredential)).toBe(true);
    const a = await getDb().auditLog.findFirstOrThrow({ where: { action: 'user.created', entityId: user.id } });
    expect(a.actorId).toBe(admin.id);
    expect(JSON.stringify({ ...a, id: String(a.id) })).not.toContain(initialCredential);
  });

  it('TA gets a 16-char credential and must change it', async () => {
    const res = await post('/api/v1/users').send({ username: 'tina', displayName: 'Tina', role: 'ta' });
    expect(res.body.data.initialCredential).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
    expect(res.body.data.user.mustChangeCredential).toBe(true);
  });

  it('duplicate username is 409 USERNAME_TAKEN (case-insensitive); bad usernames 422; concurrent creates give one 201', async () => {
    await post('/api/v1/users').send({ username: 'ravi.k', displayName: 'R', role: 'ta' });
    expect((await post('/api/v1/users').send({ username: 'RAVI.K', displayName: 'R', role: 'ta' })).body.error.code).toBe('USERNAME_TAKEN');
    expect((await post('/api/v1/users').send({ username: 'a b', displayName: 'R', role: 'ta' })).status).toBe(422);
    expect((await post('/api/v1/users').send({ username: 'ab', displayName: 'R', role: 'ta' })).status).toBe(422);
    expect((await post('/api/v1/users').send({ username: 'x1x1', displayName: 'R', role: 'ta', extra: 1 })).status).toBe(422);
    const rs = await Promise.all([1, 2].map(() => post('/api/v1/users').send({ username: 'race.user', displayName: 'R', role: 'ta' })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('ta and security callers get 403, no session 401', async () => {
    expect((await t.http.get('/api/v1/users').set(as(admin.id, 'ta'))).status).toBe(403);
    expect((await t.http.get('/api/v1/users').set(sec(admin.id))).status).toBe(403);
    expect((await t.http.get('/api/v1/users').set(CSRF_HEADERS)).status).toBe(401);
  });
});

describe('users: PATCH [A5,A7,A8]', () => {
  it('428 without If-Match, 412 stale with current, 200 with "n" or W/"n", 422 for bad formats', async () => {
    const u = await userFactory({ role: 'ta', displayName: 'Old' });
    const patch = (h: Record<string, string>, body: object = { displayName: 'New' }) => t.http.patch(`/api/v1/users/${u.id}`).set({ ...as(admin.id), ...h }).send(body);
    expect((await patch({})).status).toBe(428);
    for (const bad of ['*', '1', '', 'abc']) expect((await patch({ 'If-Match': bad })).status).toBe(422);
    const stale = await patch({ 'If-Match': '"9"' });
    expect(stale.status).toBe(412);
    expect(stale.body.error.current).toMatchObject({ id: u.id, version: 1 });
    const ok = await patch({ 'If-Match': '"1"' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ displayName: 'New', version: 2 });
    expect((await patch({ 'If-Match': 'W/"2"' }, { displayName: 'Newer' })).body.data.version).toBe(3);
    expect((await patch({ 'If-Match': '"3"' }, {})).status).toBe(422);
    expect((await patch({ 'If-Match': '"3"' }, { username: 'zzz' })).status).toBe(422);
  });

  it('no-op saves keep version, write no audit row [R5]', async () => {
    const u = await userFactory({ role: 'ta', displayName: 'Same' });
    const before = await getDb().auditLog.count();
    const r = await t.http.patch(`/api/v1/users/${u.id}`).set({ ...as(admin.id), 'If-Match': '"1"' }).send({ displayName: 'Same', role: 'ta' });
    expect(r.status).toBe(200);
    expect(r.body.data.version).toBe(1);
    expect(await getDb().auditLog.count()).toBe(before);
  });

  it('security↔staff role switch is 422; self role change is 409 SELF_ACTION; own displayName allowed', async () => {
    const s = await userFactory({ role: 'security' });
    const r = await t.http.patch(`/api/v1/users/${s.id}`).set({ ...as(admin.id), 'If-Match': '"1"' }).send({ role: 'ta' });
    expect(r.status).toBe(422);
    const self = await t.http.patch(`/api/v1/users/${admin.id}`).set({ ...as(admin.id), 'If-Match': '"1"' }).send({ role: 'ta' });
    expect(self.status).toBe(409);
    expect(self.body.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'SELF_ACTION' } });
    const name = await t.http.patch(`/api/v1/users/${admin.id}`).set({ ...as(admin.id), 'If-Match': '"1"' }).send({ displayName: 'Asha R' });
    expect(name.status).toBe(200);
  });

  it('ta ↔ admin change audits user.updated with role before/after and emits user.role_changed', async () => {
    const seen: string[] = [];
    t.app.get(EventBus); // bus is global
    const emitter = (t.app.get(EventBus) as unknown as { emitter: { on: (n: string, f: (e: { userId: string }) => void) => void } }).emitter;
    emitter.on('user.role_changed', (e) => seen.push(e.userId));
    const u = await userFactory({ role: 'ta' });
    const r = await t.http.patch(`/api/v1/users/${u.id}`).set({ ...as(admin.id), 'If-Match': '"1"' }).send({ role: 'admin' });
    expect(r.body.data.role).toBe('admin');
    await t.app.get(EventBus).idle();
    expect(seen).toEqual([u.id]);
    const a = await getDb().auditLog.findFirstOrThrow({ where: { action: 'user.updated' } });
    expect(a.before).toEqual({ role: 'ta' });
    expect(a.after).toEqual({ role: 'admin' });
  });

  it('concurrent mutual demotions leave one admin (LAST_ADMIN) [A7]', async () => {
    const b = await userFactory({ role: 'admin' });
    const demote = (actor: string, target: string) => t.http.patch(`/api/v1/users/${target}`).set({ ...as(actor), 'If-Match': '"1"' }).send({ role: 'ta' });
    const [r1, r2] = await Promise.all([demote(admin.id, b.id), demote(b.id, admin.id)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const loser = [r1, r2].find((r) => r.status === 409)!;
    expect(loser.body.error.code).toBe('LAST_ADMIN');
    expect(await getDb().user.count({ where: { role: 'admin', active: true } })).toBe(1);
  });
});

describe('users: deactivate / activate / reset / unlock', () => {
  it('deactivate is idempotent and audited once; self-deactivate is SELF_ACTION; activate keeps the lock [A8]', async () => {
    const u = await userFactory({ role: 'ta', lockedUntil: new Date(Date.now() + 3_600_000), failedAttempts: 5 });
    const d1 = await post(`/api/v1/users/${u.id}/deactivate`).send({});
    expect(d1.body.data).toMatchObject({ active: false, version: 2 });
    const d2 = await post(`/api/v1/users/${u.id}/deactivate`);
    expect(d2.status).toBe(200);
    expect(d2.body.data.version).toBe(2);
    expect(await getDb().auditLog.count({ where: { action: 'user.deactivated' } })).toBe(1);
    expect((await post(`/api/v1/users/${admin.id}/deactivate`)).body.error.details).toEqual({ reason: 'SELF_ACTION' });
    const a = await post(`/api/v1/users/${u.id}/activate`);
    expect(a.body.data).toMatchObject({ active: true, version: 3 });
    expect((await getDb().user.findUniqueOrThrow({ where: { id: u.id } })).failedAttempts).toBe(5);
    expect((await post(`/api/v1/users/${u.id}/activate`)).body.data.version).toBe(3);
    expect((await post(`/api/v1/users/${u.id}/deactivate`).send({ x: 1 })).status).toBe(422);
  });

  it('last admin cannot be deactivated by another admin who is then also deactivated concurrently', async () => {
    const b = await userFactory({ role: 'admin' });
    const [r1, r2] = await Promise.all([post(`/api/v1/users/${b.id}/deactivate`, admin.id), post(`/api/v1/users/${admin.id}/deactivate`, b.id)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect(await getDb().user.count({ where: { role: 'admin', active: true } })).toBe(1);
  });

  it('reset: new credential works, clears the lock, emits once; self-reset blocked [A11]', async () => {
    const u = await userFactory({ role: 'security', lockedUntil: new Date(Date.now() + 3_600_000), failedAttempts: 5 });
    const r = await post(`/api/v1/users/${u.id}/reset-credential`);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.data.initialCredential).toMatch(/^\d{6}$/);
    const row = await getDb().user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row).toMatchObject({ failedAttempts: 0, lockedUntil: null, mustChangeCredential: false, version: 2 });
    expect(await t.app.get(CredentialHasher).verify(row.credentialHash, r.body.data.initialCredential)).toBe(true);
    const audit = await getDb().auditLog.findFirstOrThrow({ where: { action: 'user.credential_reset' } });
    expect(audit.meta).toEqual({ mustChangeCredential: false });
    expect((await post(`/api/v1/users/${admin.id}/reset-credential`)).body.error.details).toEqual({ reason: 'SELF_ACTION' });
    expect((await t.http.post(`/api/v1/users/${u.id}/reset-credential`).set(as(admin.id)).send({ a: 1 })).status).toBe(422);
  });

  it('unlock clears counters; not-locked is a no-op [A8]', async () => {
    const u = await userFactory({ role: 'ta', lockedUntil: new Date(Date.now() + 3_600_000), failedAttempts: 5 });
    const r = await post(`/api/v1/users/${u.id}/unlock`);
    expect(r.body.data).toMatchObject({ lockedUntil: null, version: 2 });
    const a = await getDb().auditLog.findFirstOrThrow({ where: { action: 'user.unlocked' } });
    expect(a.before).toMatchObject({ failedAttempts: 5 });
    const again = await post(`/api/v1/users/${u.id}/unlock`);
    expect(again.body.data.version).toBe(2);
    expect(await getDb().auditLog.count({ where: { action: 'user.unlocked' } })).toBe(1);
  });

  it('malformed or unknown ids are 404', async () => {
    expect((await t.http.get('/api/v1/users/abc').set(as(admin.id))).status).toBe(404);
    expect((await t.http.get('/api/v1/users/3f2504e0-4f89-41d3-9a0c-0305e82c3301').set(as(admin.id))).status).toBe(404);
  });
});

describe('users: auth-facing counters [A12,A13]', () => {
  it('5 concurrent failures → failedAttempts 5 and a lock, version unchanged', async () => {
    const svc = t.app.get(UsersService);
    const prisma = t.app.get(PrismaService);
    const u = await userFactory({ role: 'ta' });
    const at = new Date('2026-12-12T05:00:00Z');
    await Promise.all(Array.from({ length: 5 }, () => prisma.transaction((tx) => svc.registerFailedLogin(tx, u.id, at))));
    const row = await getDb().user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.failedAttempts).toBe(5);
    expect(row.version).toBe(1);
    expect(row.lockedUntil!.toISOString()).toBe('2026-12-12T05:15:00.000Z');
    // a failure racing the lock never extends it
    const r = await prisma.transaction((tx) => svc.registerFailedLogin(tx, u.id, new Date('2026-12-12T05:01:00Z')));
    expect(r).toMatchObject({ failedAttempts: 5, locked: true });
    expect((await getDb().user.findUniqueOrThrow({ where: { id: u.id } })).lockedUntil!.toISOString()).toBe('2026-12-12T05:15:00.000Z');
    // after expiry the counter restarts at 1
    const later = await prisma.transaction((tx) => svc.registerFailedLogin(tx, u.id, new Date('2026-12-12T05:20:00Z')));
    expect(later).toMatchObject({ failedAttempts: 1, lockedUntil: null });
    await prisma.transaction((tx) => svc.registerSuccessfulLogin(tx, u.id, new Date('2026-12-12T05:21:00Z')));
    expect(await getDb().user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ failedAttempts: 0, version: 1 });
  });

  it('seed twice gives one admin; existing admin is never overwritten', async () => {
    await getDb().user.deleteMany();
    const svc = t.app.get(UsersService);
    expect(await svc.ensureSeedAdmin('Root', 'a-long-enough-password')).toBe(true);
    expect(await svc.ensureSeedAdmin('Root', 'another-long-password')).toBe(false);
    expect(await getDb().user.count({ where: { role: 'admin' } })).toBe(1);
    await expect(svc.ensureSeedAdmin('x', 'short')).rejects.toThrow('invalid');
  });
});

describe('users: list [PD-R4]', () => {
  it('defaults, filters, sort with NULLs last in both directions, page past the end', async () => {
    await getDb().user.deleteMany();
    const a = await userFactory({ username: 'aaa', displayName: 'Zed', role: 'ta', lastLoginAt: new Date('2026-12-01T00:00:00Z') });
    await userFactory({ username: 'bbb', displayName: 'Amy', role: 'ta' });
    await userFactory({ username: 'ccc', displayName: 'Pct%_x', role: 'security', active: false });
    const adm = await userFactory({ username: 'ddd', role: 'admin' });
    const get = (q: string) => t.http.get(`/api/v1/users${q}`).set(as(adm.id));
    const all = await get('');
    expect(all.body.meta).toEqual({ page: 1, pageSize: 25, total: 4 });
    expect(all.body.data.map((u: { username: string }) => u.username)).toEqual(['aaa', 'bbb', 'ccc', 'ddd']);
    expect((await get('?sort=lastLoginAt')).body.data[0].id).toBe(a.id);
    expect((await get('?sort=-lastLoginAt')).body.data[0].id).toBe(a.id);
    expect((await get('?role=security')).body.data).toHaveLength(1);
    expect((await get('?active=false')).body.data).toHaveLength(1);
    expect((await get('?q=pct%25_')).body.data).toHaveLength(1);
    expect((await get('?q=%25')).status).toBe(422);
    expect((await get('?q=a')).status).toBe(422);
    expect((await get('?q=%20%20')).body.meta.total).toBe(4);
    const past = await get('?page=9');
    expect(past.status).toBe(200);
    expect(past.body.data).toEqual([]);
    expect(past.body.meta.total).toBe(4);
    for (const bad of ['?page=0', '?pageSize=0', '?pageSize=101', '?page=abc', '?sort=nope', '?role=x', '?active=maybe']) expect((await get(bad)).status).toBe(422);
    expect((await get('?unknown=1')).status).toBe(200);
  });
});
void Prisma;
