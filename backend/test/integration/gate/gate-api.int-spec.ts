import { EventEmitter2 } from '@nestjs/event-emitter';
import { GateModule } from '../../../src/modules/gate';
import { candidateFactory, requirementFactory, userFactory, visitFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';
import { qrTokenOf } from '../../support/qr-token';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let user: Awaited<ReturnType<typeof userFactory>>;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let phone = 0;

const DEV = 'device-12345678';
const S = () => ({ ...CSRF_HEADERS, 'x-test-role': 'security', 'x-test-user': user.id, 'X-Device-Id': DEV });
const TA = () => ({ ...CSRF_HEADERS, 'x-test-role': 'ta', 'x-test-user': user.id });
const ADMIN = () => ({ ...CSRF_HEADERS, 'x-test-role': 'admin', 'x-test-user': user.id });
const post = (u: string, h: Record<string, string> = S()) => t.http.post(u).set(h);
const get = (u: string, h: Record<string, string> = S()) => t.http.get(u).set(h);

async function visit(over: Record<string, unknown> = {}, cand: Record<string, unknown> = {}) {
  const c = await candidateFactory({ phone: `+91700${String(1000000 + ++phone)}`, ...cand });
  return visitFactory({ candidateId: c.id, requirementId: req.id, ...over });
}
const waiting = (over: Record<string, unknown> = {}) =>
  visit({ status: 'arrived_waiting', arrivedAt: new Date('2026-12-12T04:20:00Z'), firstArrivedAt: new Date('2026-12-12T04:20:00Z'), ready: true, readyAt: new Date('2026-12-12T04:21:00Z'), ...over });

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([], { imports: [GateModule], withSettings: true });
  clock = t.clock as unknown as MutableClock;
});
afterAll(async () => { await t.app.close(); await closeDb(); });
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  clock.set('2026-12-12T04:30:00Z');
  user = await userFactory({ role: 'security' });
  req = await requirementFactory({ title: 'Backend Engineer' });
});

describe('scan', () => {
  it('full IVM1. string and bare token both resolve; the DTO is security-safe; nothing is written', async () => {
    const v = await visit({}, { name: 'Asha Rao' });
    const token = await qrTokenOf(v.id);
    for (const t1 of [token, token.slice(5)]) {
      const r = await post('/api/v1/gate/scan').send({ token: t1 });
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ id: v.id, status: 'scheduled', candidateName: 'Asha Rao', requirementTitle: 'Backend Engineer', actions: ['arrive'], admitBlockedReason: null, passNumber: null });
      expect(r.body.data.phoneLast4).toMatch(/^\d{4}$/);
      for (const k of ['email', 'notes', 'phone', 'inviteStatus', 'panelText']) expect(r.body.data).not.toHaveProperty(k);
    }
    expect(await getDb().visitEvent.count()).toBe(0);
  });

  it('classifies QR errors with details for the unscheduled prefill', async () => {
    const wrong = await visit({ visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T05:00:00Z') }, { name: 'Wrong Day' });
    const w = await post('/api/v1/gate/scan').send({ token: await qrTokenOf(wrong.id) });
    expect(w.status).toBe(409);
    expect(w.body.error).toMatchObject({ code: 'QR_WRONG_DATE', details: { visitId: wrong.id, candidateName: 'Wrong Day', visitDate: '2026-12-14', canRecordUnscheduled: true } });
    expect(w.body.error.details.phoneLast4).toMatch(/^\d{4}$/);
    const cancelled = await visit({ status: 'cancelled', qrInvalidatedAt: new Date() });
    expect((await post('/api/v1/gate/scan').send({ token: await qrTokenOf(cancelled.id) })).body.error.code).toBe('QR_CANCELLED');
    const resched = await visit({ status: 'rescheduled', qrInvalidatedAt: new Date() });
    expect((await post('/api/v1/gate/scan').send({ token: await qrTokenOf(resched.id) })).body.error).toMatchObject({ code: 'QR_INVALIDATED', details: { reason: 'rescheduled' } });
    const noShow = await visit({ status: 'no_show', noShowAt: new Date(), late: true });
    const ns = await post('/api/v1/gate/scan').send({ token: await qrTokenOf(noShow.id) });
    expect(ns.status).toBe(200);
    expect(ns.body.data.actions).toEqual([]);
    const unknown = await post('/api/v1/gate/scan').send({ token: `IVM1.${'a'.repeat(43)}` });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toMatchObject({ code: 'QR_UNKNOWN', details: { canRecordUnscheduled: true } });
    expect((await post('/api/v1/gate/scan').send({ token: 'IVM1.short' })).body.error.code).toBe('QR_UNKNOWN');
    expect((await post('/api/v1/gate/scan').send({ token: '  ' })).status).toBe(422);
    expect((await post('/api/v1/gate/scan').send({})).status).toBe(422);
  });

  it('is Security-only; Security without a device id is 400', async () => {
    expect((await post('/api/v1/gate/scan', TA()).send({ token: 'x' })).status).toBe(403);
    expect((await post('/api/v1/gate/scan', { ...CSRF_HEADERS, 'x-test-role': 'security' }).send({ token: 'x' })).body.error.code).toBe('DEVICE_ID_REQUIRED');
  });
});

describe('arrive, admit, step-out, exit, left-before-admit', () => {
  it('two parallel arrives: one 200 and one 409, one event [AC5]; no-show then arrive is 409', async () => {
    const v = await visit();
    const rs = await Promise.all([post(`/api/v1/gate/visits/${v.id}/arrive`).send(), post(`/api/v1/gate/visits/${v.id}/arrive`).send()]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 409)!.body.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { status: 'arrived_waiting' } });
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'arrived' } })).toBe(1);
    const ns = await visit({ status: 'no_show', noShowAt: new Date(), late: true });
    expect((await post(`/api/v1/gate/visits/${ns.id}/arrive`).send()).status).toBe(409);
    const other = await visit({ visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T05:00:00Z') });
    expect((await post(`/api/v1/gate/visits/${other.id}/arrive`).send()).body.error.code).toBe('VISIT_NOT_TODAY');
    expect((await post('/api/v1/gate/visits/abc/arrive').send()).status).toBe(404);
    expect((await post(`/api/v1/gate/visits/${v.id}/arrive`).send({ nope: 1 })).status).toBe(422);
  });

  it('full flow: arrive → TA ready → admit (pass, summary) → step-out clears ready → re-entry → ready → admit → exit', async () => {
    const v = await visit();
    const a = await post(`/api/v1/gate/visits/${v.id}/arrive`).send();
    expect(a.body.data).toMatchObject({ status: 'arrived_waiting', actions: ['left_before_admit'], admitBlockedReason: 'not_ready' });
    await getDb().visit.update({ where: { id: v.id }, data: { ready: true, readyAt: new Date('2026-12-12T04:31:00Z') } });
    clock.advance(60_000);
    const ad = await post(`/api/v1/gate/visits/${v.id}/admit`).send({ passNumber: 4 });
    expect(ad.status).toBe(200);
    expect(ad.body.data.visit).toMatchObject({ status: 'inside', passNumber: 4, actions: ['exit', 'step_out'] });
    expect(ad.body.data.pass).toMatchObject({ number: 4, state: 'in_use', holder: { visitId: v.id } });
    expect(ad.body.data.passes).toEqual({ total: 15, inUse: 1, free: 14, blocked: 0 });
    const so = await post(`/api/v1/gate/visits/${v.id}/step-out`).send({ passOutcome: 'returned' });
    expect(so.body.data).toMatchObject({ status: 'stepped_out', ready: false, actions: ['arrive'], passNumber: null });
    expect((await post(`/api/v1/gate/visits/${v.id}/arrive`).send()).body.data.status).toBe('arrived_waiting');
    expect((await post(`/api/v1/gate/visits/${v.id}/admit`).send({ passNumber: 5 })).body.error.code).toBe('NOT_READY_TO_ADMIT');
    await getDb().visit.update({ where: { id: v.id }, data: { ready: true, readyAt: new Date() } });
    await post(`/api/v1/gate/visits/${v.id}/admit`).send({ passNumber: 5 });
    expect((await post(`/api/v1/gate/visits/${v.id}/exit`).send({})).status).toBe(422);
    expect((await post(`/api/v1/gate/visits/${v.id}/exit`).send({ passOutcome: 'returned', passReturned: true })).status).toBe(422);
    const ex = await post(`/api/v1/gate/visits/${v.id}/exit`).send({ passOutcome: 'lost' });
    expect(ex.body.data).toMatchObject({ status: 'exited', actions: [] });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 5 } })).toMatchObject({ state: 'blocked', blockedReason: 'lost' });
    expect((await post(`/api/v1/gate/visits/${v.id}/exit`).send({ passOutcome: 'returned' })).body.error.code).toBe('INVALID_TRANSITION');
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'admitted' } })).toBe(2);
  });

  it('admit errors surface the catalogue codes; If-Match is optional and stale ⇒ 412', async () => {
    const a = await waiting();
    const b = await waiting();
    expect((await post(`/api/v1/gate/visits/${a.id}/admit`).send({ passNumber: 99 })).body.error.code).toBe('PASS_INVALID');
    expect((await post(`/api/v1/gate/visits/${a.id}/admit`).set('If-Match', '"99"').send({ passNumber: 1 })).status).toBe(412);
    expect((await post(`/api/v1/gate/visits/${a.id}/admit`).set('If-Match', 'abc').send({ passNumber: 1 })).status).toBe(422);
    await post(`/api/v1/gate/visits/${a.id}/admit`).send({ passNumber: 1 });
    expect((await post(`/api/v1/gate/visits/${b.id}/admit`).send({ passNumber: 1 })).body.error.code).toBe('PASS_IN_USE');
    await getDb().pass.update({ where: { number: 2 }, data: { state: 'blocked', blockedReason: 'lost' } });
    expect((await post(`/api/v1/gate/visits/${b.id}/admit`).send({ passNumber: 2 })).body.error.code).toBe('PASS_BLOCKED');
    expect((await post(`/api/v1/gate/visits/${b.id}/admit`).send({ passNumber: 0 })).status).toBe(422);
  });

  it('left-before-admit: flag only if never admitted; a re-entry that leaves again is a plain exit [G-17]', async () => {
    const v = await waiting();
    const r = await post(`/api/v1/gate/visits/${v.id}/left-before-admit`).send();
    expect(r.body.data.status).toBe('exited');
    expect(await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).toMatchObject({ leftBeforeAdmit: true, ready: false });
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'left_before_admit' } })).toBe(1);
    const re = await waiting({ firstAdmittedAt: new Date('2026-12-12T04:10:00Z'), admittedAt: new Date('2026-12-12T04:10:00Z'), passNumber: 3 });
    await post(`/api/v1/gate/visits/${re.id}/left-before-admit`).send();
    expect(await getDb().visit.findUniqueOrThrow({ where: { id: re.id } })).toMatchObject({ status: 'exited', leftBeforeAdmit: false });
    const ev = await getDb().visitEvent.findFirstOrThrow({ where: { visitId: re.id, type: 'exited' } });
    expect(ev.data).toMatchObject({ reEntryAbandoned: true });
  });

  it('close-open: today only, passOutcome required for inside and forbidden for stepped_out, reason ≥ 5, back-entered [G-18]', async () => {
    const inside = await waiting();
    await post(`/api/v1/gate/visits/${inside.id}/admit`).send({ passNumber: 6 });
    clock.advance(3_600_000);
    const at = '2026-12-12T11:00:00+05:30';
    const close = (id: string, b: object, h: Record<string, string> = S()) => post(`/api/v1/gate/visits/${id}/close-open`, h).send(b);
    expect((await close(inside.id, { exitedAt: at, reason: 'abc' })).status).toBe(422);
    expect((await close(inside.id, { exitedAt: at, reason: 'Left without scanning out' })).status).toBe(422); // passOutcome missing
    const ok = await close(inside.id, { exitedAt: at, reason: 'Left without scanning out', passOutcome: 'returned' }, ADMIN());
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('exited');
    const row = await getDb().visit.findUniqueOrThrow({ where: { id: inside.id } });
    expect(row).toMatchObject({ backEntered: true, passOutcome: 'returned' });
    expect(await getDb().visitEvent.count({ where: { visitId: inside.id, type: 'eod_closed' } })).toBe(1);
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 6 } })).toMatchObject({ state: 'free' });

    const out = await waiting();
    await post(`/api/v1/gate/visits/${out.id}/admit`).send({ passNumber: 7 });
    await post(`/api/v1/gate/visits/${out.id}/step-out`).send({ passOutcome: 'not_returned' });
    expect((await close(out.id, { exitedAt: at, reason: 'Never came back', passOutcome: 'returned' })).status).toBe(422);
    expect((await close(out.id, { exitedAt: at, reason: 'Never came back' })).status).toBe(200);
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: out.id } })).passOutcome).toBe('not_returned');

    const past = await waiting({ visitDate: new Date('2026-12-10') });
    expect((await close(past.id, { exitedAt: '2026-12-10T11:00:00+05:30', reason: 'Old visit close' }, ADMIN())).body.error.code).toBe('VISIT_NOT_TODAY');
    expect((await close(out.id, { exitedAt: at, reason: 'Again please' }, TA())).status).toBe(403);
  });
});

describe('passes', () => {
  it('lists the pool and blocks only free passes (Security and Admin)', async () => {
    const l = await get('/api/v1/gate/passes');
    expect(l.body.data.summary).toEqual({ total: 15, inUse: 0, free: 15, blocked: 0 });
    expect(l.body.data.passes).toHaveLength(15);
    const b = await post('/api/v1/gate/passes/3/block').send({ reason: 'lost', note: 'seen at lift' });
    expect(b.body.data).toMatchObject({ number: 3, state: 'blocked', blockedReason: 'lost' });
    expect((await post('/api/v1/gate/passes/3/block').send({ reason: 'lost' })).body.error.code).toBe('INVALID_TRANSITION');
    expect((await post('/api/v1/gate/passes/abc/block').send({ reason: 'lost' })).status).toBe(404);
    expect((await post('/api/v1/gate/passes/4/block', ADMIN()).send({ reason: 'not_returned' })).status).toBe(200);
    expect((await post('/api/v1/gate/passes/5/block', TA()).send({ reason: 'lost' })).status).toBe(403);
    expect((await post('/api/v1/gate/passes/5/block').send({ reason: 'broken' })).status).toBe(422);
    expect(await getDb().auditLog.count({ where: { action: 'pass.blocked' } })).toBe(2);
  });
});

describe('unscheduled arrivals', () => {
  it('records a walk-in (201, no Visit), returns the same row on a double tap, and TA can list it', async () => {
    const body = { name: '  Ravi Kumar ', phone: '98765 43210', note: 'came for HR round' };
    const r = await post('/api/v1/unscheduled-arrivals').send(body);
    expect(r.status).toBe(201);
    expect(r.headers.location).toContain('/api/v1/unscheduled-arrivals/');
    expect(r.body.data).toMatchObject({ name: 'Ravi Kumar', phone: '+919876543210', status: 'pending_ta', visitDate: '2026-12-12', recordedBy: { id: user.id } });
    expect(await getDb().visit.count()).toBe(0);
    const again = await post('/api/v1/unscheduled-arrivals').send(body);
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(r.body.data.id);
    expect(await getDb().unscheduledArrival.count()).toBe(1);
    expect(await getDb().auditLog.count({ where: { action: 'unscheduled.recorded' } })).toBe(1);
    const asTa = await get('/api/v1/unscheduled-arrivals', TA());
    expect(asTa.body.data).toHaveLength(1);
    expect((await get('/api/v1/unscheduled-arrivals?date=2026-12-11')).status).toBe(403);
    expect((await get('/api/v1/unscheduled-arrivals?date=2026-12-11', TA())).body.data).toEqual([]);
  });

  it('409 ALREADY_SCHEDULED_TODAY for a live scheduled visit; exited/no-show do not block; bad input is 422', async () => {
    await visit({}, { phone: '+919000000123' });
    const dup = await post('/api/v1/unscheduled-arrivals').send({ name: 'Someone', phone: '9000000123' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatchObject({ code: 'ALREADY_SCHEDULED_TODAY', details: { status: 'scheduled' } });
    await visit({ status: 'no_show', noShowAt: new Date(), late: true }, { phone: '+919000000124' });
    expect((await post('/api/v1/unscheduled-arrivals').send({ name: 'Late Joe', phone: '9000000124' })).status).toBe(201);
    for (const bad of [{ name: 'A', phone: '9000000125' }, { name: 'Ok Name', phone: '12345' }, { name: '  ', phone: '9000000125' }, { name: 'Ok Name', phone: '9000000125', suspectedVisitId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }, { name: 'Ok Name', phone: '9000000125', extra: 1 }]) {
      expect((await post('/api/v1/unscheduled-arrivals').send(bad)).status).toBe(422);
    }
    expect((await post('/api/v1/unscheduled-arrivals', TA()).send({ name: 'Ok Name', phone: '9000000125' })).status).toBe(403);
  });
});

describe('search, match, snapshot, tabs', () => {
  it('search ranks name prefix first and returns last-4, requirement and slot to tell same names apart; max 20; min 2 chars', async () => {
    await visit({ slotStart: new Date('2026-12-12T09:00:00Z') }, { name: 'Anita Sharma' });
    await visit({ slotStart: new Date('2026-12-12T05:00:00Z') }, { name: 'Rani Anand' });
    await visit({ slotStart: new Date('2026-12-12T06:00:00Z') }, { name: 'Anita Sharma' });
    await visit({ visitDate: new Date('2026-12-14') }, { name: 'Anita Elsewhere' });
    const r = await get('/api/v1/gate/search?q=ani');
    expect(r.body.data.map((x: { candidateName: string }) => x.candidateName)).toEqual(['Anita Sharma', 'Anita Sharma', 'Rani Anand']);
    expect(r.body.data[0]).toMatchObject({ requirementTitle: 'Backend Engineer', phoneLast4: expect.stringMatching(/^\d{4}$/) });
    expect(r.body.data[0].slotStart < r.body.data[1].slotStart).toBe(true);
    expect((await get('/api/v1/gate/search?q=a')).status).toBe(422);
    expect((await get('/api/v1/gate/search?q=' + 'x'.repeat(65))).status).toBe(422);
    expect((await get('/api/v1/gate/search?q=ani', TA())).status).toBe(200);
    const byPhone = await visit({}, { name: 'Phone Person', phone: '+919911223344' });
    expect((await get('/api/v1/gate/search?q=2233')).body.data.map((x: { id: string }) => x.id)).toEqual([byPhone.id]);
  });

  it('match returns today and ±30 days with eligible statuses, nearest first, no PII beyond last-4', async () => {
    const today = await visit({}, { name: 'Match Today' });
    await visit({ visitDate: new Date('2026-12-20'), slotStart: new Date('2026-12-20T05:00:00Z') }, { name: 'Match Later' });
    await visit({ visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T05:00:00Z'), status: 'cancelled' }, { name: 'Match Cancelled' });
    await visit({ visitDate: new Date('2027-03-01'), slotStart: new Date('2027-03-01T05:00:00Z') }, { name: 'Match Far' });
    const r = await get('/api/v1/gate/match?q=match');
    expect(r.body.data.map((x: { candidateName: string }) => x.candidateName)).toEqual(['Match Today', 'Match Later']);
    expect(r.body.data[0]).toMatchObject({ visitId: today.id, status: 'scheduled', requirementTitle: 'Backend Engineer' });
    expect(Object.keys(r.body.data[0]).sort()).toEqual(['candidateName', 'phoneLast4', 'requirementTitle', 'status', 'visitDate', 'visitId']);
  });

  it('tabs: ready queue by readyAt, waiting by arrival, inside, expected-next-hour includes late not-arrived; cancelled excluded', async () => {
    const r1 = await waiting({ readyAt: new Date('2026-12-12T04:25:00Z') });
    const r2 = await waiting({ readyAt: new Date('2026-12-12T04:22:00Z') });
    const w = await waiting({ ready: false, readyAt: null });
    const ins = await visit({ status: 'inside', admittedAt: new Date('2026-12-12T04:00:00Z'), firstAdmittedAt: new Date('2026-12-12T04:00:00Z'), passNumber: 9, arrivedAt: new Date('2026-12-12T03:50:00Z') });
    await getDb().pass.update({ where: { number: 9 }, data: { state: 'in_use', currentVisitId: ins.id, assignedAt: new Date() } });
    const soon = await visit({ slotStart: new Date('2026-12-12T05:10:00Z') });
    const lateOne = await visit({ slotStart: new Date('2026-12-12T03:30:00Z'), late: true });
    await visit({ slotStart: new Date('2026-12-12T08:00:00Z') });
    await visit({ status: 'cancelled' });
    const ids = async (tab: string) => (await get(`/api/v1/gate/visits?tab=${tab}`)).body.data.map((x: { id: string }) => x.id);
    expect(await ids('ready_queue')).toEqual([r2.id, r1.id]);
    expect(await ids('waiting')).toEqual([r1.id, r2.id, w.id]);
    expect(await ids('inside')).toEqual([ins.id]);
    expect((await ids('expected_next_hour')).sort()).toEqual([soon.id, lateOne.id].sort());
    expect(await ids('all')).toHaveLength(7);
    expect((await get('/api/v1/gate/visits?tab=bogus')).status).toBe(422);
    expect((await get('/api/v1/gate/visits?tab=inside&date=2026-12-13')).status).toBe(403);
    expect((await get('/api/v1/gate/visits?tab=inside&date=2026-12-13', TA())).status).toBe(200);
    const row = (await get('/api/v1/gate/visits?tab=ready_queue')).body.data[0];
    expect(row).toMatchObject({ actions: ['admit', 'left_before_admit'], admitBlockedReason: null });
    expect(row.waitSeconds).toBe(600);
  });

  it('snapshot has the root shape, a weak ETag, 304 on If-None-Match, and is today-only for Security', async () => {
    await waiting();
    await post('/api/v1/unscheduled-arrivals').send({ name: 'Walk In', phone: '9000000999' });
    const r = await get('/api/v1/gate/snapshot');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.data).sort()).toEqual(['date', 'passList', 'passes', 'serverTime', 'settings', 'unscheduledPending', 'visits']);
    expect(r.body.data.settings).toEqual({ graceMinutes: 0, passTotal: 15 });
    expect(r.body.data.unscheduledPending).toHaveLength(1);
    expect(r.headers.etag).toMatch(/^W\//);
    expect((await get('/api/v1/gate/snapshot').set('If-None-Match', r.headers.etag as string)).status).toBe(304);
    expect((await get('/api/v1/gate/snapshot?date=2026-12-13')).status).toBe(403);
    expect((await get('/api/v1/gate/snapshot?date=today', TA())).status).toBe(200);
    expect((await get('/api/v1/gate/snapshot?date=garbage')).status).toBe(422);
  });
});
