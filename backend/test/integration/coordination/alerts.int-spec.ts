import { EventEmitter2 } from '@nestjs/event-emitter';
import { EventBus, RequestContext } from '../../../src/common';
import { AlertJobs, AlertsService, CoordinationModule, LateCheckJob } from '../../../src/modules/coordination';
import { GateModule, GateService, PassService, UnscheduledService } from '../../../src/modules/gate';
import { PrismaService } from '../../../src/database';
import { candidateFactory, requirementFactory, settingsFactory, userFactory, visitFactory } from '../../factories';
import { closeDb, getDb, resetDb, waitFor } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let ta: Awaited<ReturnType<typeof userFactory>>;
let sec: Awaited<ReturnType<typeof userFactory>>;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let phone = 0;
const created: { alert: { type: string; id: string } }[] = [];
const updated: { alert: { type: string; id: string } }[] = [];

const TA = () => ({ ...CSRF_HEADERS, 'x-test-role': 'ta', 'x-test-user': ta.id });
const get = (u: string) => t.http.get(u).set(TA());
const post = (u: string) => t.http.post(u).set(TA());
const at = (hhmm: string, date = '2026-12-12') => new Date(`${date}T${hhmm}:00Z`);
const idle = async () => { await t.app.get(EventBus).idle(); await new Promise((r) => setTimeout(r, 120)); };
const alertsOf = (type?: string) => getDb().alert.findMany({ where: type ? { type: type as never } : {}, orderBy: { createdAt: 'asc' } });

async function visit(over: Record<string, unknown> = {}, cand: Record<string, unknown> = {}) {
  const c = await candidateFactory({ phone: `+91400${String(1000000 + ++phone)}`, ...cand });
  return visitFactory({ candidateId: c.id, requirementId: req.id, ...over });
}
const asSecurity = <T>(fn: () => Promise<T>) => t.app.get(RequestContext).run({ requestId: 'req-sec', actor: { kind: 'user', id: sec.id, role: 'security' }, deviceId: 'device-12345678', startedAt: clock.now() }, fn);
const asSystem = <T>(fn: () => Promise<T>) => t.app.get(RequestContext).runAsSystem('test', clock.now(), fn, 'job:test:1');

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([], { imports: [CoordinationModule, GateModule], withSettings: true, stubJobs: true });
  clock = t.clock as unknown as MutableClock;
  const em = t.app.get(EventEmitter2);
  em.on('alert.created', (e: { alert: { type: string; id: string } }) => created.push(e));
  em.on('alert.updated', (e: { alert: { type: string; id: string } }) => updated.push(e));
});
afterAll(async () => { await t.app.close(); await closeDb(); });
afterEach(async () => { await idle(); });
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  clock.set('2026-12-12T04:30:00Z');
  created.length = 0;
  updated.length = 0;
  ta = await userFactory({ role: 'ta' });
  sec = await userFactory({ role: 'security' });
  req = await requirementFactory({ title: 'Backend' });
});

describe('alert catalogue and listeners', () => {
  it('raises one alert per episode: late flag → visit_late (no repeat); arrival resolves it and raises visit_arrived; admit resolves that [C-30, C-34]', async () => {
    await settingsFactory({ graceMinutes: 15 });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    const v = await visit({ slotStart: at('03:30') }, { name: 'Late Person' });
    const lateRun = () => asSystem(() => t.app.get(LateCheckJob).run());
    await lateRun();
    await waitFor(async () => (await alertsOf('visit_late')).length === 1);
    await lateRun(); // idempotent
    await idle();
    expect(await alertsOf('visit_late')).toHaveLength(1);
    expect(created.filter((c) => c.alert.type === 'visit_late')).toHaveLength(1);
    const late = (await alertsOf('visit_late'))[0]!;
    expect(late).toMatchObject({ severity: 'warning', requiresAck: true, visitId: v.id, resolvedAt: null });
    expect(late.dedupeKey).toMatch(/^visit_late:[0-9a-f-]+:\d+$/);

    await asSecurity(() => t.app.get(GateService).arrive(v.id));
    await waitFor(async () => (await alertsOf('visit_arrived')).length === 1 && (await alertsOf('visit_late'))[0]!.resolvedAt !== null);
    expect((await alertsOf('visit_late'))[0]).toMatchObject({ resolvedReason: 'arrived', acknowledgedAt: null }); // still needs ack
    const arrived = (await alertsOf('visit_arrived'))[0]!;
    expect(arrived).toMatchObject({ severity: 'info', requiresAck: false, resolvedAt: null });
    await getDb().visit.update({ where: { id: v.id }, data: { ready: true, readyAt: new Date() } });
    await asSecurity(() => t.app.get(GateService).admit(v.id, { passNumber: 3 }));
    await waitFor(async () => (await alertsOf('visit_arrived'))[0]!.resolvedAt !== null);
    expect((await alertsOf('visit_arrived'))[0]!.resolvedReason).toBe('admitted');
    expect(updated.length).toBeGreaterThanOrEqual(2);
  });

  it('no-show resolves visit_late; cancel resolves everything of the visit; slot moved later clears late [C-34]', async () => {
    await settingsFactory({ graceMinutes: 15 });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    const v = await visit({ slotStart: at('03:30') });
    await asSystem(() => t.app.get(LateCheckJob).run());
    await waitFor(async () => (await alertsOf('visit_late')).length === 1);
    expect((await post(`/api/v1/visits/${v.id}/no-show`).send({})).status).toBe(200);
    await waitFor(async () => (await alertsOf('visit_late'))[0]!.resolvedAt !== null);
    expect((await alertsOf('visit_late'))[0]!.resolvedReason).toBe('no_show');

    const w = await visit({ slotStart: at('03:30') });
    await asSystem(() => t.app.get(LateCheckJob).run());
    await waitFor(async () => (await alertsOf('visit_late')).filter((a) => a.visitId === w.id).length === 1);
    const cur = (await get(`/api/v1/visits/${w.id}`)).body.data;
    await t.http.patch(`/api/v1/visits/${w.id}`).set({ ...TA(), 'If-Match': `"${cur.version}"` }).send({ slotStart: '2026-12-12T20:00:00+05:30' });
    await waitFor(async () => (await alertsOf('visit_late')).find((a) => a.visitId === w.id)!.resolvedAt !== null);
    expect((await alertsOf('visit_late')).find((a) => a.visitId === w.id)!.resolvedReason).toBe('condition_cleared');
  });

  it('pass_not_returned only for an exit/step-out outcome, never for lost or a manual block; resolves on unblock [COORD-Q7]', async () => {
    const a = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), ready: true, readyAt: at('04:00') });
    const b = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), ready: true, readyAt: at('04:00') });
    await asSecurity(() => t.app.get(GateService).admit(a.id, { passNumber: 1 }));
    await asSecurity(() => t.app.get(GateService).admit(b.id, { passNumber: 2 }));
    await asSecurity(() => t.app.get(GateService).exit(b.id, { passOutcome: 'lost' }));
    await asSecurity(() => t.app.get(PrismaService).transaction((tx) => t.app.get(PassService).block(tx, { number: 3, reason: 'not_returned', at: clock.now() })));
    await idle();
    expect(await alertsOf('pass_not_returned')).toHaveLength(0);
    await asSecurity(() => t.app.get(GateService).exit(a.id, { passOutcome: 'not_returned' }));
    await waitFor(async () => (await alertsOf('pass_not_returned')).length === 1);
    expect((await alertsOf('pass_not_returned'))[0]).toMatchObject({ passNumber: 1, severity: 'warning', visitId: a.id });
    await asSecurity(() => t.app.get(PrismaService).transaction((tx) => t.app.get(PassService).unblock(tx, { number: 1, at: clock.now() })));
    await waitFor(async () => (await alertsOf('pass_not_returned'))[0]!.resolvedAt !== null);
    expect((await alertsOf('pass_not_returned'))[0]!.resolvedReason).toBe('pass_unblocked');
  });

  it('unscheduled_arrival is raised on record and resolved when resolved [C-34]', async () => {
    const r = await asSecurity(() => t.app.get(UnscheduledService).record({ name: 'Walk In', phone: '+919000000401' }));
    await waitFor(async () => (await alertsOf('unscheduled_arrival')).length === 1);
    expect((await alertsOf('unscheduled_arrival'))[0]).toMatchObject({ unscheduledArrivalId: r.dto.id, dedupeKey: `unscheduled_arrival:${r.dto.id}` });
    const res = await t.http.post(`/api/v1/unscheduled-arrivals/${r.dto.id}/resolve`).set({ ...TA(), 'If-Match': `"${r.dto.version}"` }).send({ action: 'turn_away', reason: 'wrong office' });
    expect(res.status).toBe(200);
    await waitFor(async () => (await alertsOf('unscheduled_arrival'))[0]!.resolvedAt !== null);
    expect((await alertsOf('unscheduled_arrival'))[0]!.resolvedReason).toBe('resolved_unscheduled');
  });
});

describe('passes-full-check', () => {
  async function fillPool() {
    for (let n = 1; n <= 15; n++) {
      const v = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), ready: true, readyAt: at('04:00') });
      await asSecurity(() => t.app.get(GateService).admit(v.id, { passNumber: n }));
    }
  }
  const check = () => asSystem(() => t.app.get(AlertJobs).passesFullCheck());

  it('raises critical after the threshold, never repeats while unresolved (even if acknowledged), resolves when a pass frees [C-40]', async () => {
    await fillPool();
    expect(await check()).toBe('none'); // threshold (15 min) not reached
    clock.advance(16 * 60_000);
    expect(await check()).toBe('raised');
    expect(await check()).toBe('none');
    const a = (await alertsOf('passes_full'))[0]!;
    expect(a).toMatchObject({ severity: 'critical', requiresAck: true });
    expect(a.dedupeKey).toMatch(/^passes_full:\d+$/);
    expect((await post(`/api/v1/alerts/${a.id}/ack`).send({})).status).toBe(200);
    clock.advance(30 * 60_000);
    expect(await check()).toBe('none'); // acknowledged but unresolved still blocks
    const inside = await getDb().visit.findFirstOrThrow({ where: { status: 'inside' } });
    await asSecurity(() => t.app.get(GateService).exit(inside.id, { passOutcome: 'returned' }));
    await waitFor(async () => (await alertsOf('passes_full'))[0]!.resolvedAt !== null);
    expect((await alertsOf('passes_full'))[0]!.resolvedReason).toBe('pass_freed');
    expect(await alertsOf('passes_full')).toHaveLength(1);
  });

  it('only within office hours of an office day; threshold is configurable', async () => {
    await fillPool();
    await settingsFactory({ passesFullAlertMinutes: 1 });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    clock.set('2026-12-12T04:32:00Z');
    clock.advance(2 * 60_000);
    clock.set('2026-12-12T20:30:00Z'); // 02:00 IST next day: outside hours
    expect(await check()).toBe('none');
    clock.set('2026-12-12T05:00:00Z');
    expect(await check()).toBe('raised');
  });
});

describe('alerts-reconcile', () => {
  it('raises missing alerts for current conditions and resolves cleared ones; a second run changes nothing [C-41]', async () => {
    const waiting = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00') });
    const lateOne = await visit({ late: true, lateAt: at('04:10') });
    await getDb().unscheduledArrival.create({ data: { visitDate: new Date('2026-12-12'), name: 'W', phone: '+919000000402', status: 'pending_ta', recordedById: sec.id } });
    const reconcile = () => asSystem(() => t.app.get(AlertJobs).reconcile());
    expect(await reconcile()).toMatchObject({ raised: 3 });
    expect(await reconcile()).toMatchObject({ raised: 0, resolved: 0 });
    expect((await alertsOf('visit_arrived'))[0]!.visitId).toBe(waiting.id);
    expect((await alertsOf('visit_late'))[0]!.visitId).toBe(lateOne.id);
    await getDb().visit.update({ where: { id: waiting.id }, data: { status: 'inside', admittedAt: at('04:20'), firstAdmittedAt: at('04:20'), passNumber: 1, ready: false } });
    await getDb().visit.update({ where: { id: lateOne.id }, data: { late: false, lateAt: null } });
    await getDb().unscheduledArrival.updateMany({ data: { status: 'turned_away' } });
    expect(await reconcile()).toMatchObject({ resolved: 3 });
    expect((await getDb().alert.findMany({ where: { resolvedAt: null } })).length).toBe(0);
  });
});

describe('alert endpoints', () => {
  async function seedAlerts() {
    const out = [];
    for (let i = 0; i < 4; i++) out.push(await t.app.get(PrismaService).alert.create({ data: { type: i % 2 ? 'visit_late' : 'passes_full', severity: 'warning', requiresAck: true, dedupeKey: `seed-${i}-${Math.random()}`, createdAt: new Date(clock.now().getTime() + i * 1000) } }));
    out.push(await t.app.get(PrismaService).alert.create({ data: { type: 'visit_arrived', severity: 'info', requiresAck: false, dedupeKey: `seed-info-${Math.random()}`, createdAt: clock.now() } }));
    return out;
  }

  it('lists by state, filters by type/date, pages, validates; summary is zero-filled [C-37, C-38]', async () => {
    const rows = await seedAlerts();
    const unacked = await get('/api/v1/alerts');
    expect(unacked.body.meta).toEqual({ page: 1, pageSize: 20, total: 4 });
    expect(unacked.body.data[0].createdAt >= unacked.body.data[1].createdAt).toBe(true);
    expect((await get('/api/v1/alerts?state=open')).body.meta.total).toBe(5);
    expect((await get('/api/v1/alerts?state=all&type=visit_late')).body.meta.total).toBe(2);
    expect((await get('/api/v1/alerts?state=all&dateFrom=2026-12-12&dateTo=2026-12-12')).body.meta.total).toBe(5);
    expect((await get('/api/v1/alerts?state=all&dateFrom=2026-12-13')).body.data).toEqual([]);
    for (const bad of ['?state=x', '?type=nope', '?page=0', '?pageSize=51', '?dateFrom=2026-12-12&dateTo=2026-12-01', '?dateFrom=garbage']) expect((await get(`/api/v1/alerts${bad}`)).status).toBe(422);
    expect((await get('/api/v1/alerts?page=9')).body.data).toEqual([]);
    const s = await get('/api/v1/alerts/summary');
    expect(s.body.data).toEqual({ unacked: 4, byType: { visit_arrived: 0, visit_late: 2, unscheduled_arrival: 0, passes_full: 2, pass_not_returned: 0, eod_open_items: 0 } });
    void rows;
  });

  it('ack is idempotent (first wins, one audit row); bulk by ids and by all/type acknowledge only unacked; malformed bodies 422 [C-35, C-36]', async () => {
    const rows = await seedAlerts();
    const first = await post(`/api/v1/alerts/${rows[0]!.id}/ack`).send({});
    expect(first.body.data).toMatchObject({ acknowledgedBy: { id: ta.id }, version: 2 });
    const again = await post(`/api/v1/alerts/${rows[0]!.id}/ack`).send({});
    expect(again.body.data.version).toBe(2);
    expect(await getDb().auditLog.count({ where: { action: 'alert.acknowledged' } })).toBe(1);
    expect((await post('/api/v1/alerts/3f2504e0-4f89-41d3-9a0c-0305e82c3301/ack').send({})).status).toBe(404);
    const b1 = await post('/api/v1/alerts/ack').send({ ids: [rows[0]!.id, rows[1]!.id, rows[1]!.id] });
    expect(b1.body.data).toEqual({ acknowledged: 1 });
    const b2 = await post('/api/v1/alerts/ack').send({ all: true, type: 'passes_full' });
    expect(b2.body.data).toEqual({ acknowledged: 1 });
    const b3 = await post('/api/v1/alerts/ack').send({ all: true });
    expect(b3.body.data).toEqual({ acknowledged: 1 });
    const bulkRows = await getDb().auditLog.findMany({ where: { action: 'alert.acknowledged' }, orderBy: { id: 'asc' } });
    expect(bulkRows).toHaveLength(4);
    expect(bulkRows.slice(1).every((r) => (r.meta as { bulk?: boolean } | null)?.bulk === true)).toBe(true);
    expect((await get('/api/v1/alerts/summary')).body.data.unacked).toBe(0);
    for (const bad of [{}, { ids: [], all: true }, { ids: ['x'] }, { all: false }, { all: true, extra: 1 }, { ids: [rows[0]!.id], all: true }]) expect((await post('/api/v1/alerts/ack').send(bad)).status).toBe(422);
    const many = Array.from({ length: 101 }, () => '3f2504e0-4f89-41d3-9a0c-0305e82c3301');
    expect((await post('/api/v1/alerts/ack').send({ ids: many })).status).toBe(422);
  });

  it('Security cannot reach alert routes; no session 401', async () => {
    expect((await t.http.get('/api/v1/alerts').set({ ...CSRF_HEADERS, 'x-test-role': 'security', 'X-Device-Id': 'device-12345678' })).status).toBe(403);
    expect((await t.http.get('/api/v1/alerts/summary').set(CSRF_HEADERS)).status).toBe(401);
  });
});

describe('unscheduled resolution', () => {
  const rec = async (name = 'Walk In', ph = '+919000000411') => (await asSecurity(() => t.app.get(UnscheduledService).record({ name, phone: ph }))).dto;
  const resolve = (id: string, version: number, b: object) => t.http.post(`/api/v1/unscheduled-arrivals/${id}/resolve`).set({ ...TA(), 'If-Match': `"${version}"` }).send(b);

  it('matches by phone, name and e-mail text; phone first, nearest date next; anonymised never [C-21]', async () => {
    const u = await rec('Asha Rao', '+919000000411');
    await visit({}, { name: 'Different Person', phone: '+919000000411' });
    await visit({ visitDate: new Date('2026-12-14'), slotStart: at('05:00', '2026-12-14') }, { name: 'Asha Rao', phone: '+919000000999' });
    await visit({}, { name: 'Anonymised', phone: null, email: null, anonymisedAt: new Date() });
    await visit({ status: 'cancelled' }, { name: 'Asha Rao', phone: '+919000000998' });
    const m = await get(`/api/v1/unscheduled-arrivals/${u.id}/matches`);
    expect(m.body.data.map((x: { matchedOn: string[] }) => x.matchedOn)).toEqual([['phone'], ['name']]);
    expect((await get('/api/v1/unscheduled-arrivals/abc/matches')).status).toBe(404);
  });

  it('add_to_today creates an arrived walk-in visit (no QR, not ready, recordedAt as arrival), resolves the row, one audit row, events [T11, C-23, C-27]', async () => {
    const u = await rec();
    const r = await resolve(u.id, u.version, { action: 'add_to_today', requirementId: req.id });
    expect(r.status).toBe(200);
    expect(r.body.data.unscheduled).toMatchObject({ status: 'added', version: u.version + 1 });
    expect(r.body.data.visit).toMatchObject({ source: 'unscheduled', status: 'arrived_waiting', ready: false, inviteStatus: 'not_applicable', backEntered: false });
    const row = await getDb().visit.findUniqueOrThrow({ where: { id: r.body.data.visit.id } });
    expect(row.qrToken).toBeNull();
    expect(row.arrivedAt).toEqual(new Date(u.recordedAt));
    expect(r.body.data.unscheduled.resolvedVisitId).toBe(row.id);
    expect(await getDb().auditLog.count({ where: { action: 'unscheduled.resolved', entityId: u.id } })).toBe(1);
    expect((await resolve(u.id, u.version + 1, { action: 'turn_away' })).body.error.code).toBe('INVALID_TRANSITION');
  });

  it('add_to_today: archived requirement 409, unknown 404, existing same-day visit 409 DUPLICATE_VISIT, stale 412, missing If-Match 428; a rolled-back resolve leaves no orphan visit [C-22]', async () => {
    const u = await rec();
    const archived = await requirementFactory({ active: false, archivedAt: new Date() });
    expect((await resolve(u.id, u.version, { action: 'add_to_today', requirementId: archived.id })).body.error.code).toBe('REQUIREMENT_ARCHIVED');
    expect((await resolve(u.id, u.version, { action: 'add_to_today', requirementId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' })).status).toBe(404);
    expect((await resolve(u.id, 99, { action: 'add_to_today', requirementId: req.id })).status).toBe(412);
    expect((await t.http.post(`/api/v1/unscheduled-arrivals/${u.id}/resolve`).set(TA()).send({ action: 'turn_away' })).status).toBe(428);
    await visit({ status: 'exited', arrivedAt: at('03:00'), firstArrivedAt: at('03:00'), exitedAt: at('03:30'), leftBeforeAdmit: true }, { phone: '+919000000411' });
    const dup = await resolve(u.id, u.version, { action: 'add_to_today', requirementId: req.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_VISIT');
    expect(await getDb().visit.count({ where: { source: 'unscheduled' } })).toBe(0);
    expect((await getDb().unscheduledArrival.findUniqueOrThrow({ where: { id: u.id } })).status).toBe('pending_ta');
  });

  it('body rules: fields not allowed for the action or unknown keys are 422; parallel resolves: exactly one wins [C-22, C-50]', async () => {
    const u = await rec();
    for (const bad of [{ action: 'turn_away', requirementId: req.id }, { action: 'add_to_today' }, { action: 'link_visit' }, { action: 'add_to_today', requirementId: req.id, reason: 'x' }, { action: 'nope' }, {}, { action: 'turn_away', extra: 1 }]) {
      expect((await resolve(u.id, u.version, bad)).status).toBe(422);
    }
    const rs = await Promise.all([resolve(u.id, u.version, { action: 'add_to_today', requirementId: req.id }), resolve(u.id, u.version, { action: 'add_to_today', requirementId: req.id })]);
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status !== 200).every((r) => [409, 412].includes(r.status))).toBe(true);
    expect(await getDb().visit.count({ where: { source: 'unscheduled' } })).toBe(1);
  });

  it('link_visit: today scheduled → arrived at recordedAt (not back-entered); today no_show → undo then arrive; other-date → reschedule to today already arrived (returns the today visit) [T12]', async () => {
    const todayScheduled = await visit();
    const u1 = await rec('Link One', '+919000000421');
    const r1 = await resolve(u1.id, u1.version, { action: 'link_visit', linkVisitId: todayScheduled.id });
    expect(r1.body.data.visit).toMatchObject({ id: todayScheduled.id, status: 'arrived_waiting', backEntered: false });
    expect(r1.body.data.unscheduled).toMatchObject({ status: 'linked', resolvedVisitId: todayScheduled.id });
    expect(await getDb().visitEvent.count({ where: { visitId: todayScheduled.id, type: 'unscheduled_linked' } })).toBe(1);

    const noShow = await visit({ status: 'no_show', noShowAt: at('04:00'), late: true, slotStart: at('03:00') });
    const u2 = await rec('Link Two', '+919000000422');
    const r2 = await resolve(u2.id, u2.version, { action: 'link_visit', linkVisitId: noShow.id });
    expect(r2.body.data.visit).toMatchObject({ id: noShow.id, status: 'arrived_waiting', noShowAt: null, late: true });
    expect((await getDb().visitEvent.findMany({ where: { visitId: noShow.id }, orderBy: { id: 'asc' } })).map((e) => e.type)).toEqual(expect.arrayContaining(['no_show_undone', 'arrived', 'unscheduled_linked']));

    const other = await visit({ visitDate: new Date('2026-12-14'), slotStart: at('05:00', '2026-12-14') }, { name: 'Other Day' });
    const u3 = await rec('Link Three', '+919000000423');
    const r3 = await resolve(u3.id, u3.version, { action: 'link_visit', linkVisitId: other.id });
    expect(r3.body.data.visit).toMatchObject({ status: 'arrived_waiting', visitDate: '2026-12-12', rescheduledFromId: other.id, ready: false });
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('rescheduled');
    expect(r3.body.data.unscheduled.resolvedVisitId).toBe(r3.body.data.visit.id);

    const inside = await visit({ status: 'inside', admittedAt: at('04:00'), firstAdmittedAt: at('04:00'), arrivedAt: at('03:50'), firstArrivedAt: at('03:50'), passNumber: 9 });
    const u4 = await rec('Link Four', '+919000000424');
    expect((await resolve(u4.id, u4.version, { action: 'link_visit', linkVisitId: inside.id })).body.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { status: 'inside' } });
    expect((await resolve(u4.id, u4.version, { action: 'link_visit', linkVisitId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' })).status).toBe(404);
  });

  it('turn_away needs no visit; masks the reason; stale pending rows from earlier days can be turned away [T13, C-25]', async () => {
    const u = await rec();
    const r = await resolve(u.id, u.version, { action: 'turn_away', reason: 'call 9000011122 later' });
    expect(r.body.data.unscheduled).toMatchObject({ status: 'turned_away', resolutionReason: 'call [masked] later' });
    expect(r.body.data.visit).toBeUndefined();
    const stale = await getDb().unscheduledArrival.create({ data: { visitDate: new Date('2026-12-10'), name: 'Old', phone: '+919000000430', status: 'pending_ta', recordedById: sec.id } });
    expect((await resolve(stale.id, 1, { action: 'turn_away' })).status).toBe(200);
    const stale2 = await getDb().unscheduledArrival.create({ data: { visitDate: new Date('2026-12-10'), name: 'Old2', phone: '+919000000431', status: 'pending_ta', recordedById: sec.id } });
    expect((await resolve(stale2.id, 1, { action: 'add_to_today', requirementId: req.id })).body.error.code).toBe('VISIT_NOT_TODAY');
  });
});

describe('snapshot alerts', () => {
  it('listForSnapshot returns unacked alerts and today’s alerts', async () => {
    await t.app.get(PrismaService).alert.create({ data: { type: 'passes_full', severity: 'critical', requiresAck: true, dedupeKey: 'snap-1', createdAt: clock.now() } });
    await t.app.get(PrismaService).alert.create({ data: { type: 'visit_arrived', severity: 'info', requiresAck: false, dedupeKey: 'snap-old', createdAt: new Date('2026-12-01T05:00:00Z') } });
    const list = await t.app.get(AlertsService).listForSnapshot();
    expect(list.map((a) => a.type)).toEqual(['passes_full']);
  });
});
