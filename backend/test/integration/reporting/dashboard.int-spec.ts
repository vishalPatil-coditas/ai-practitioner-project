import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../../src/database';
import { DashboardQueryService, LiveReadService, ReportingModule } from '../../../src/modules/reporting';
import { candidateFactory, requirementFactory, userFactory, visitFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let ta: Awaited<ReturnType<typeof userFactory>>;
let seq = 0;

const H = () => ({ ...CSRF_HEADERS, 'x-test-role': 'ta', 'x-test-user': ta.id });
const get = (u: string) => t.http.get(u).set(H());

const D = new Date('2026-12-12');
const at = (hhmm: string) => new Date(`2026-12-12T${hhmm}:00Z`);
async function v(over: Record<string, unknown> = {}, cand: Record<string, unknown> = {}) {
  const c = await candidateFactory({ phone: `+91600${String(1000000 + ++seq)}`, ...cand });
  return visitFactory({ candidateId: c.id, requirementId: req.id, visitDate: D, ...over });
}

/** A realistic day that satisfies the root invariants I1–I6. */
async function seedDay() {
  await v({}); // scheduled
  await v({ late: true, lateAt: at('04:00') }); // late, outstanding
  await v({ status: 'no_show', noShowAt: at('04:20'), late: true });
  await v({ status: 'cancelled', cancelledAt: new Date(), qrInvalidatedAt: new Date() });
  await v({ status: 'rescheduled', qrInvalidatedAt: new Date() });
  await v({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), ready: true, readyAt: at('04:05') });
  await v({ status: 'arrived_waiting', arrivedAt: at('04:10'), firstArrivedAt: at('04:10') });
  const ins = await v({ status: 'inside', arrivedAt: at('03:50'), firstArrivedAt: at('03:50'), admittedAt: at('04:00'), firstAdmittedAt: at('04:00'), passNumber: 1 });
  await getDb().pass.update({ where: { number: 1 }, data: { state: 'in_use', currentVisitId: ins.id, assignedAt: at('04:00') } });
  await v({ status: 'stepped_out', arrivedAt: at('03:40'), firstArrivedAt: at('03:40'), firstAdmittedAt: at('03:45'), steppedOutAt: at('04:10'), passOutcome: 'returned', passNumber: 2 });
  await v({ status: 'exited', arrivedAt: at('03:00'), firstArrivedAt: at('03:00'), firstAdmittedAt: at('03:10'), exitedAt: at('03:50'), passOutcome: 'returned', passNumber: 3 });
  await v({ status: 'exited', arrivedAt: at('03:20'), firstArrivedAt: at('03:20'), exitedAt: at('03:30'), leftBeforeAdmit: true });
  await v({ status: 'exited', arrivedAt: at('03:25'), firstArrivedAt: at('03:25'), firstAdmittedAt: at('03:30'), exitedAt: at('03:45'), passNumber: 4, passOutcome: 'returned' }); // re-entry that left again: not a sub-count
  await v({ source: 'unscheduled', status: 'arrived_waiting', arrivedAt: at('04:15'), firstArrivedAt: at('04:15'), inviteStatus: 'not_applicable', qrToken: null });
  await getDb().unscheduledArrival.create({ data: { visitDate: D, name: 'Walk In', phone: '+919000000001', status: 'pending_ta', recordedById: ta.id } });
}

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([], { imports: [ReportingModule], withSettings: true, stubJobs: true });
  clock = t.clock as unknown as MutableClock;
});
afterAll(async () => { await t.app.close(); await closeDb(); });
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  clock.set('2026-12-12T05:00:00Z');
  ta = await userFactory({ role: 'ta' });
  req = await requirementFactory();
});

describe('counters', () => {
  it('match the root definitions and the identity arrived = waiting + inside + steppedOut + left holds [P-2, P-3]', async () => {
    await seedDay();
    const c = await t.app.get(DashboardQueryService).counters('2026-12-12');
    expect(c).toMatchObject({
      scheduled: 10, arrived: 8, waiting: 3, waitingReady: 1, inside: 1, steppedOut: 1, left: 3, leftBeforeAdmit: 1, noShow: 1, late: 1, lateTotal: 2, cancelled: 1, unscheduledPending: 1,
    });
    expect(c.arrived).toBe(c.waiting + c.inside + c.steppedOut + c.left);
    expect(c.left).toBeGreaterThanOrEqual(c.leftBeforeAdmit);
    expect(c.computedAt).toEqual(new Date('2026-12-12T05:00:00Z'));
    const empty = await t.app.get(DashboardQueryService).counters('2026-12-20');
    expect(empty).toMatchObject({ scheduled: 0, arrived: 0, unscheduledPending: 0 });
  });

  it('p95 under 30 ms on a 300-visit day', async () => {
    for (let i = 0; i < 300; i++) {
      const cc = await getDb().candidate.create({ data: { name: `C${i}`, email: `c${i}@example.test`, phone: `+9160${String(20000000 + i)}` } });
      await getDb().visit.create({ data: { candidateId: cc.id, requirementId: req.id, visitDate: new Date('2026-12-15'), slotStart: new Date('2026-12-15T05:00:00Z'), phoneE164: cc.phone, qrToken: `q${i}`.padEnd(43, 'y') } });
    }
    const svc = t.app.get(DashboardQueryService);
    const times: number[] = [];
    for (let i = 0; i < 40; i++) { const s = performance.now(); await svc.counters('2026-12-15'); times.push(performance.now() - s); }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(30);
  }, 60_000);
});

describe('GET /dashboard/snapshot', () => {
  it('returns the root shape for today including every status, passes and the pending walk-in', async () => {
    await seedDay();
    const r = await get('/api/v1/dashboard/snapshot');
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(Object.keys(d).sort()).toEqual(['alerts', 'asOf', 'counters', 'date', 'passList', 'passes', 'serverTime', 'settings', 'unscheduledPending', 'visits']);
    expect(d.date).toBe('2026-12-12');
    expect(d.visits).toHaveLength(13);
    expect(d.visits.map((x: { status: string }) => x.status)).toEqual(expect.arrayContaining(['cancelled', 'rescheduled']));
    expect(d.passes).toEqual({ total: 15, inUse: 1, free: 14, blocked: 0 });
    expect(d.passList.length).toBeGreaterThan(0);
    expect(d.unscheduledPending).toHaveLength(1);
    expect(d.alerts).toEqual([]);
    expect(d.settings).toEqual({ graceMinutes: 0 });
    const inside = d.visits.find((x: { status: string }) => x.status === 'inside');
    expect(inside).toMatchObject({ currentPassNumber: 1, insideSeconds: 3600 });
    expect(inside.asOf).toBe(d.asOf);
  });

  it('past and future days are read-only views: no pass data, and 304 on If-None-Match', async () => {
    await seedDay();
    const past = await get('/api/v1/dashboard/snapshot?date=2026-12-12');
    clock.set('2026-12-13T05:00:00Z');
    const yesterday = await get('/api/v1/dashboard/snapshot?date=2026-12-12');
    expect(yesterday.body.data.passes).toBeNull();
    expect(yesterday.body.data.passList).toEqual([]);
    expect(yesterday.body.data.alerts).toEqual([]);
    expect(yesterday.body.data.visits).toHaveLength(13);
    const future = await get('/api/v1/dashboard/snapshot?date=2026-12-20');
    expect(future.body.data.visits).toEqual([]);
    expect(past.headers.etag).toMatch(/^W\//);
    const again = await get('/api/v1/dashboard/snapshot?date=2026-12-12').set('If-None-Match', yesterday.headers.etag as string);
    expect(again.status).toBe(304);
    await getDb().visit.updateMany({ where: { status: 'scheduled' }, data: { version: { increment: 1 } } });
    expect((await get('/api/v1/dashboard/snapshot?date=2026-12-12').set('If-None-Match', yesterday.headers.etag as string)).status).toBe(200);
  });

  it('rejects malformed or out-of-range dates (422) and is T/A only', async () => {
    for (const d of ['garbage', '2026-13-01', '1999-12-31', '2028-01-01', '']) expect((await get(`/api/v1/dashboard/snapshot?date=${d}`)).status).toBe(422);
    expect((await get('/api/v1/dashboard/snapshot?date=2000-01-01')).status).toBe(200);
    expect((await get('/api/v1/dashboard/snapshot?date=2027-12-12')).status).toBe(200);
    expect((await t.http.get('/api/v1/dashboard/snapshot').set({ ...CSRF_HEADERS, 'x-test-role': 'security', 'X-Device-Id': 'device-12345678' })).status).toBe(403);
    expect((await t.http.get('/api/v1/dashboard/snapshot').set(CSRF_HEADERS)).status).toBe(401);
  });
});

describe('LiveReadService', () => {
  it('assembles DTOs for 500 ids in a handful of queries', async () => {
    const cands = [];
    for (let i = 0; i < 20; i++) cands.push(await candidateFactory());
    const ids: string[] = [];
    for (let i = 0; i < 500; i++) {
      const c = cands[i % 20]!;
      const x = await getDb().visit.create({ data: { candidateId: c.id, requirementId: req.id, visitDate: new Date(`2027-01-${String(1 + Math.floor(i / 20)).padStart(2, '0')}`), slotStart: new Date('2027-01-01T05:00:00Z'), phoneE164: c.phone, qrToken: `l${i}`.padEnd(43, 'z') } });
      ids.push(x.id);
    }
    const prisma = t.app.get(PrismaService);
    let queries = 0;
    (prisma as unknown as { $on: (e: string, cb: () => void) => void }).$on('query', () => { queries++; });
    const out = await t.app.get(LiveReadService).visitsByIds(ids);
    expect(out).toHaveLength(500);
    expect(out[0]!.id).toBe(ids[0]);
    expect(queries).toBeLessThanOrEqual(8);
    expect(await t.app.get(LiveReadService).visitsByIds([])).toEqual([]);
  }, 60_000);
});
