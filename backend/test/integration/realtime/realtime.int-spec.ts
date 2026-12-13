/* eslint-disable @typescript-eslint/no-explicit-any -- socket payloads are asserted structurally */
/* eslint-disable @typescript-eslint/no-explicit-any -- socket payloads are asserted structurally */
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { AuthModule, SessionGuard } from '../../../src/modules/auth';
import { GateModule } from '../../../src/modules/gate';
import { RealtimeModule, ClockTicker, LiveFanout, LiveGateway } from '../../../src/modules/realtime';
import { ReportingModule } from '../../../src/modules/reporting';
import { SchedulingModule } from '../../../src/modules/scheduling';
import { CredentialHasher, UsersModule } from '../../../src/modules/users';
import { requirementFactory, userFactory, visitFactory, candidateFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let url = '';
let hasher: CredentialHasher;
let req: Awaited<ReturnType<typeof requirementFactory>>;
const open: Socket[] = [];

const PW = 'correct horse battery';
const PIN = '135790';
const DEV = 'device-gate-0001';

async function account(role: 'ta' | 'security' | 'admin') {
  const u = await userFactory({ role, username: `${role}-${Math.random().toString(36).slice(2, 7)}`, credentialHash: await hasher.hash(role === 'security' ? PIN : PW), mustChangeCredential: false });
  const login = await t.http.post('/api/v1/auth/login').set({ ...CSRF_HEADERS, ...(role === 'security' ? { 'X-Device-Id': DEV } : {}) }).send({ username: u.username, secret: role === 'security' ? PIN : PW });
  const cookie = String((login.headers['set-cookie'] as unknown as string[])[0]).split(';')[0]!;
  return { u, cookie, headers: { ...CSRF_HEADERS, Cookie: cookie, ...(role === 'security' ? { 'X-Device-Id': DEV } : {}) } as Record<string, string> };
}

function connect(cookie: string | undefined, o: { deviceId?: string; origin?: string } = {}): Socket {
  const s = io(`${url}/live`, {
    path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false,
    extraHeaders: { ...(cookie ? { Cookie: cookie } : {}), ...(o.origin ? { Origin: o.origin } : {}) },
    auth: o.deviceId ? { deviceId: o.deviceId } : {},
  });
  open.push(s);
  return s;
}
const once = <T = any>(s: Socket, ev: string, ms = 3000): Promise<T> => new Promise((res, rej) => {
  const timer = setTimeout(() => rej(new Error(`timeout waiting for ${ev}`)), ms);
  s.once(ev, (d: T) => { clearTimeout(timer); res(d); });
});
const connected = async (s: Socket) => { const hello = once(s, 'server.hello'); await new Promise<void>((res, rej) => { s.once('connect', () => res()); s.once('connect_error', (e) => rej(e)); }); return hello; };
const rejected = (s: Socket) => new Promise<string>((res) => s.once('connect_error', (e) => res(e.message)));
const record = (s: Socket) => { const got: { ev: string; data: any }[] = []; s.onAny((ev, data) => got.push({ ev, data })); return got; };
const wait = async (cond: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!cond()) { if (Date.now() > end) throw new Error('condition timeout'); await new Promise((r) => setTimeout(r, 20)); } };
const emit = <T = any>(s: Socket, ev: string, body: unknown) => new Promise<T>((res) => s.emit(ev, body, res));
const slot = (hhmm: string, date = '2026-12-12') => `${date}T${hhmm}:00+05:30`;

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([], { imports: [AuthModule, UsersModule, SchedulingModule, GateModule, ReportingModule, RealtimeModule], sessionGuard: SessionGuard, withSettings: true });
  await t.app.listen(0, '127.0.0.1');
  url = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}`;
  clock = t.clock as unknown as MutableClock;
  hasher = t.app.get(CredentialHasher);
});
afterAll(async () => { open.forEach((s) => s.close()); await t.app.close(); await closeDb(); });
beforeEach(async () => {
  open.splice(0).forEach((s) => s.close());
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  clock.set('2026-12-12T04:30:00Z');
  req = await requirementFactory({ title: 'Backend' });
});

describe('connection rules', () => {
  it('rejects without a cookie, with a foreign origin, and with a wrong device id; accepts valid sessions and says hello', async () => {
    expect(await rejected(connect(undefined))).toBe('UNAUTHENTICATED');
    const ta = await account('ta');
    expect(await rejected(connect(ta.cookie, { origin: 'http://evil.example' }))).toBe('ORIGIN_NOT_ALLOWED');
    const hello = await connected(connect(ta.cookie, { deviceId: 'not valid!' })); // malformed device id is ignored for TA
    expect(hello).toMatchObject({ user: { id: ta.u.id, role: 'ta' }, today: '2026-12-12', locked: false });
    expect(hello.ts).toMatch(/\+05:30$/);

    const sec = await account('security');
    expect(await rejected(connect(sec.cookie))).toBe('UNAUTHENTICATED');
    expect(await rejected(connect(sec.cookie, { deviceId: 'device-other-0002' }))).toBe('UNAUTHENTICATED');
    expect((await connected(connect(sec.cookie, { deviceId: DEV }))).user.role).toBe('security');
  });

  it('allows 5 sockets per session; the 6th is TOO_MANY_CONNECTIONS and a slot frees when one closes', async () => {
    const ta = await account('ta');
    const socks: Socket[] = [];
    for (let i = 0; i < 5; i++) { const s = connect(ta.cookie); await connected(s); socks.push(s); }
    expect(await rejected(connect(ta.cookie))).toBe('TOO_MANY_CONNECTIONS');
    socks[0]!.close();
    await new Promise((r) => setTimeout(r, 200));
    await connected(connect(ta.cookie));
  });
});

describe('fan-out and payload scope', () => {
  it('a created visit reaches staff (full DTO) and gate (security-safe DTO) within 1 s, then counters; Security never gets PII [N1, R-9]', async () => {
    const ta = await account('ta');
    const sec = await account('security');
    const st = connect(ta.cookie); const sg = connect(sec.cookie, { deviceId: DEV });
    await connected(st); await connected(sg);
    const gotStaff = record(st); const gotGate = record(sg);
    const started = Date.now();
    const r = await t.http.post('/api/v1/visits').set(ta.headers).send({ candidate: { name: 'Asha Rao', email: 'asha@example.test', phone: '9876543210' }, requirementId: req.id, visitDate: '2026-12-12', slotStart: slot('11:00'), notes: 'secret note' });
    expect(r.status).toBe(201);
    const staffUp = await once(st, 'visit.upsert');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(staffUp).toMatchObject({ cause: 'created', visit: { id: r.body.data.id, candidate: { email: 'asha@example.test', phone: '+919876543210' } } });
    const gateUp = await once(sg, 'visit.upsert');
    expect(gateUp).toMatchObject({ cause: 'created', visit: { id: r.body.data.id, candidateName: 'Asha Rao', phoneLast4: '3210' } });
    await once(st, 'counters.updated');
    await wait(() => gotStaff.some((g) => g.ev === 'counters.updated'));
    const counters = gotStaff.find((g) => g.ev === 'counters.updated')!.data;
    expect(counters).toMatchObject({ date: '2026-12-12', counters: { scheduled: 1 } });
    await new Promise((r2) => setTimeout(r2, 300));
    const text = JSON.stringify(gotGate.filter((g) => g.ev !== 'server.hello'));
    expect(text).not.toMatch(/asha@example|secret note|inviteStatus|9876543210|"alert"/);
    expect(gotGate.map((g) => g.ev)).not.toContain('counters.updated');
  });

  it('admit and exit produce visit upserts, passes.updated to both rooms, and an unscheduled upsert without the note for the gate', async () => {
    const ta = await account('ta');
    const sec = await account('security');
    const c = await candidateFactory({ phone: '+919000000051' });
    const v = await visitFactory({ candidateId: c.id, requirementId: req.id, status: 'arrived_waiting', arrivedAt: new Date('2026-12-12T04:20:00Z'), firstArrivedAt: new Date('2026-12-12T04:20:00Z'), ready: true, readyAt: new Date('2026-12-12T04:21:00Z') });
    const st = connect(ta.cookie); const sg = connect(sec.cookie, { deviceId: DEV });
    await connected(st); await connected(sg);
    const gotStaff = record(st); const gotGate = record(sg);
    const admit = await t.http.post(`/api/v1/gate/visits/${v.id}/admit`).set(sec.headers).send({ passNumber: 5 });
    expect(admit.status).toBe(200);
    await wait(() => gotStaff.some((g) => g.ev === 'passes.updated') && gotGate.some((g) => g.ev === 'passes.updated'));
    const p = gotStaff.find((g) => g.ev === 'passes.updated')!.data;
    expect(p.passes).toEqual({ total: 15, inUse: 1, free: 14, blocked: 0 });
    expect(p.changed.map((x: { number: number; state: string }) => [x.number, x.state])).toEqual([[5, 'in_use']]);
    expect(gotStaff.find((g) => g.ev === 'visit.upsert')!.data).toMatchObject({ cause: 'admitted', visit: { status: 'inside', currentPassNumber: 5 } });
    expect(gotGate.find((g) => g.ev === 'visit.upsert')!.data.visit).toMatchObject({ status: 'inside', passNumber: 5 });

    const ctx = await t.http.post('/api/v1/unscheduled-arrivals').set(sec.headers).send({ name: 'Walk In', phone: '9000000052', note: 'guard note' });
    expect(ctx.status).toBe(201);
    await wait(() => gotStaff.some((g) => g.ev === 'unscheduled.upsert') && gotGate.some((g) => g.ev === 'unscheduled.upsert'));
    expect(gotStaff.find((g) => g.ev === 'unscheduled.upsert')!.data.unscheduled).toMatchObject({ name: 'Walk In', phone: '+919000000052', note: 'guard note' });
    const gateU = gotGate.find((g) => g.ev === 'unscheduled.upsert')!.data.unscheduled;
    expect(gateU).toMatchObject({ name: 'Walk In', phone: '+919000000052' });
    expect(gateU).not.toHaveProperty('note');
  });

  it('reschedule emits two upserts: the old visit to the old date (rescheduled) and the new one to the new date (created)', async () => {
    const ta = await account('ta');
    const st = connect(ta.cookie);
    await connected(st);
    expect((await emit(st, 'subscribe', { date: '2026-12-14' })).ok).toBe(true);
    const got = record(st);
    const created = await t.http.post('/api/v1/visits').set(ta.headers).send({ candidate: { name: 'R R', email: 'rr@example.test', phone: '9000000061' }, requirementId: req.id, visitDate: '2026-12-12', slotStart: slot('11:00') });
    await wait(() => got.some((g) => g.ev === 'visit.upsert'));
    const re = await t.http.post(`/api/v1/visits/${created.body.data.id}/reschedule`).set({ ...ta.headers, 'If-Match': `"${created.body.data.version}"` }).send({ visitDate: '2026-12-14', slotStart: slot('10:30', '2026-12-14') });
    expect(re.status).toBe(201);
    await wait(() => got.filter((g) => g.ev === 'visit.upsert').length >= 3);
    const ups = got.filter((g) => g.ev === 'visit.upsert').map((g) => g.data);
    expect(ups.some((u) => u.cause === 'rescheduled' && u.visit.status === 'rescheduled')).toBe(true);
    expect(ups.some((u) => u.cause === 'created' && u.visit.visitDate === '2026-12-14')).toBe(true);
  });
});

describe('subscribe', () => {
  it('validates dates, limits extra dates to 3, treats duplicates and unsubscribe as no-ops, rejects Security, rate-limits 20 messages', async () => {
    const ta = await account('ta');
    const s = connect(ta.cookie);
    await connected(s);
    expect(await emit(s, 'subscribe', { date: '2026-12-12' })).toMatchObject({ ok: true });
    for (const bad of [{}, { date: 5 }, { date: '2026-13-40' }, { date: 'tomorrow' }, null]) expect(await emit(s, 'subscribe', bad)).toEqual({ ok: false, code: 'VALIDATION_ERROR' });
    expect(await emit(s, 'subscribe', { date: '2028-12-12' })).toEqual({ ok: false, code: 'INVALID_DATE' });
    for (const d of ['2026-12-13', '2026-12-14', '2026-12-15']) expect(await emit(s, 'subscribe', { date: d })).toMatchObject({ ok: true, date: d });
    expect(await emit(s, 'subscribe', { date: '2026-12-14' })).toMatchObject({ ok: true });
    expect(await emit(s, 'subscribe', { date: '2026-12-16' })).toEqual({ ok: false, code: 'SUBSCRIPTION_LIMIT' });
    expect(await emit(s, 'unsubscribe', { date: '2026-12-13' })).toEqual({ ok: true });
    expect(await emit(s, 'unsubscribe', { date: '2026-12-12' })).toEqual({ ok: true });
    expect(await emit(s, 'subscribe', { date: '2026-12-16' })).toMatchObject({ ok: true });
    const sec = await account('security');
    const g = connect(sec.cookie, { deviceId: DEV });
    await connected(g);
    expect(await emit(g, 'subscribe', { date: '2026-12-13' })).toEqual({ ok: false, code: 'FORBIDDEN' });
    const acks: { ok: boolean; code?: string }[] = [];
    for (let i = 0; i < 25; i++) acks.push(await emit(s, 'unsubscribe', { date: '2026-12-30' }));
    expect(acks.filter((a) => a.code === 'RATE_LIMITED').length).toBeGreaterThanOrEqual(5);
    clock.advance(11_000);
    expect(await emit(s, 'unsubscribe', { date: '2026-12-30' })).toEqual({ ok: true });
  });
});

describe('sessions', () => {
  it('manual lock: session.locked arrives, the socket stays connected but gets no data; a reconnect while locked says locked:true and gets no data; unlock restores it [R-4, R-23]', async () => {
    const sec = await account('security');
    const ta = await account('ta');
    const sg = connect(sec.cookie, { deviceId: DEV });
    await connected(sg);
    const gotG = record(sg);
    const lock = once(sg, 'session.locked');
    expect((await t.http.post('/api/v1/auth/lock').set(sec.headers).send()).status).toBe(200);
    expect(await lock).toMatchObject({ reason: 'manual' });
    expect(sg.connected).toBe(true);
    await t.http.post('/api/v1/visits').set(ta.headers).send({ candidate: { name: 'L L', email: 'll@example.test', phone: '9000000071' }, requirementId: req.id, visitDate: '2026-12-12', slotStart: slot('11:00') });
    await new Promise((r) => setTimeout(r, 400));
    expect(gotG.map((g) => g.ev)).not.toContain('visit.upsert');
    const again = connect(sec.cookie, { deviceId: DEV });
    expect(await connected(again)).toMatchObject({ locked: true });
    const gotAgain = record(again);
    await t.http.post('/api/v1/visits').set(ta.headers).send({ candidate: { name: 'M M', email: 'mm@example.test', phone: '9000000072' }, requirementId: req.id, visitDate: '2026-12-12', slotStart: slot('12:00') });
    await new Promise((r) => setTimeout(r, 400));
    expect(gotAgain.map((g) => g.ev)).not.toContain('visit.upsert');
    expect((await t.http.post('/api/v1/auth/unlock').set(sec.headers).send({ secret: PIN })).status).toBe(204);
    const fresh = connect(sec.cookie, { deviceId: DEV });
    expect(await connected(fresh)).toMatchObject({ locked: false });
    const up = once(fresh, 'visit.upsert');
    await t.http.post('/api/v1/visits').set(ta.headers).send({ candidate: { name: 'N N', email: 'nn@example.test', phone: '9000000073' }, requirementId: req.id, visitDate: '2026-12-12', slotStart: slot('13:00') });
    expect((await up).visit.candidateName).toBe('N N');
  });

  it('logout emits session.revoked then disconnects; later connects fail UNAUTHENTICATED [R-24]', async () => {
    const ta = await account('ta');
    const s = connect(ta.cookie);
    await connected(s);
    const revoked = once(s, 'session.revoked');
    const gone = new Promise<void>((res) => s.once('disconnect', () => res()));
    expect((await t.http.post('/api/v1/auth/logout').set(ta.headers).send()).status).toBe(204);
    expect(await revoked).toMatchObject({ reason: 'logout' });
    await gone;
    expect(await rejected(connect(ta.cookie))).toBe('UNAUTHENTICATED');
  });

  it('expiry sweep sends session.revoked{expired} and disconnects', async () => {
    const ta = await account('ta');
    const s = connect(ta.cookie);
    await connected(s);
    const revoked = once(s, 'session.revoked');
    clock.advance(9 * 3600_000);
    expect(await t.app.get(LiveGateway).sweepExpired()).toBe(1);
    expect(await revoked).toMatchObject({ reason: 'expired' });
  });
});

describe('liveness', () => {
  it('server.tick reaches everyone; a day change moves the auto-joined rooms and announces server.day_changed [R-28]', async () => {
    const ta = await account('ta');
    const s = connect(ta.cookie);
    await connected(s);
    const tick = once(s, 'server.tick');
    await t.app.get(ClockTicker).tickOnce();
    expect(await tick).toHaveProperty('serverTime');
    clock.set('2026-12-12T19:00:00Z'); // 00:30 IST on the 13th
    const day = once(s, 'server.day_changed');
    await t.app.get(ClockTicker).tickOnce();
    expect(await day).toMatchObject({ today: '2026-12-13' });
    const up = once(s, 'visit.upsert');
    await getDb().user.updateMany({ data: { active: true } });
    const c = await candidateFactory({ phone: '+919000000081' });
    const v = await visitFactory({ candidateId: c.id, requirementId: req.id, visitDate: new Date('2026-12-13'), slotStart: new Date('2026-12-13T05:00:00Z') });
    t.app.get(EventEmitter2).emit('visit.created', { eventName: 'visit.created', ref: { visitId: v.id, visitDate: '2026-12-13', version: 1 }, source: 'manual' });
    expect((await up).visit.id).toBe(v.id);
    await t.app.get(LiveFanout).idle();
  });
});

