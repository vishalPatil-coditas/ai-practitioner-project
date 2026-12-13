/* eslint-disable @typescript-eslint/no-unused-vars */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { RequestContext } from '../../../src/common';
import { EodJobs, ReportingModule } from '../../../src/modules/reporting';
import { candidateFactory, requirementFactory, userFactory, visitFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let ta: Awaited<ReturnType<typeof userFactory>>;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let phone = 0;
let testNo = 0;

const TA = () => ({ ...CSRF_HEADERS, 'x-test-role': 'ta', 'x-test-user': ta.id });
const SEC = () => ({ ...CSRF_HEADERS, 'x-test-role': 'security', 'x-test-user': ta.id, 'X-Device-Id': 'device-12345678' });
const get = (u: string, h: Record<string, string> = TA()) => t.http.get(u).set(h);
const at = (hhmm: string, date = '2026-12-12') => new Date(`${date}T${hhmm}:00Z`);
const D = (date = '2026-12-12') => new Date(date);

async function visit(over: Record<string, unknown> = {}, cand: Record<string, unknown> = {}) {
  const c = await candidateFactory({ phone: `+91300${String(1000000 + ++phone)}`, ...cand });
  return visitFactory({ candidateId: c.id, requirementId: req.id, visitDate: D(), ...over });
}
const text = async (u: string, h: Record<string, string> = TA()) => {
  const r = await t.http.get(u).set(h).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch).toString('utf8'))); });
  return { status: r.status, headers: r.headers, body: r.body as unknown as string };
};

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
  clock.set('2026-12-12T13:00:00Z'); // 18:30 IST
  clock.advance(++testNo * 130_000); // a fresh rate-limit window per test
  ta = await userFactory({ role: 'ta' });
  req = await requirementFactory({ code: 'BE-01', title: 'Backend' });
});

describe('GET /reports/visits', () => {
  it('defaults to today; filters, q (literal % and _, phone digits), sort allow-list with NULLs last, paging, validation [P-6, P-7, P-30]', async () => {
    await visit({ slotStart: at('05:00') }, { name: 'Alpha 50%', email: 'alpha@example.test' });
    await visit({ slotStart: at('04:00'), status: 'exited', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), exitedAt: at('04:30'), leftBeforeAdmit: true }, { name: 'Beta' });
    await visit({ slotStart: at('06:00'), late: true }, { name: 'Gamma_X', phone: '+919911223344' });
    await visit({ visitDate: D('2026-12-10'), slotStart: at('05:00', '2026-12-10') }, { name: 'Old One' });
    const all = await get('/api/v1/reports/visits');
    expect(all.body.meta).toEqual({ page: 1, pageSize: 50, total: 3 });
    expect(all.body.data.map((x: { candidate: { name: string } }) => x.candidate.name)).toEqual(['Beta', 'Alpha 50%', 'Gamma_X']);
    expect((await get('/api/v1/reports/visits?dateFrom=2026-12-10&dateTo=2026-12-12')).body.meta.total).toBe(4);
    expect((await get('/api/v1/reports/visits?dateFrom=2026-12-10')).body.meta.total).toBe(1);
    expect((await get('/api/v1/reports/visits?q=50%25')).body.data).toHaveLength(1);
    expect((await get('/api/v1/reports/visits?q=%25')).status).toBe(422);
    expect((await get('/api/v1/reports/visits?q=ga_ma')).body.data).toHaveLength(0);
    expect((await get('/api/v1/reports/visits?q=gamma_x')).body.data).toHaveLength(1);
    expect((await get('/api/v1/reports/visits?q=2233')).body.data).toHaveLength(1);
    expect((await get('/api/v1/reports/visits?status=exited,no_show')).body.data).toHaveLength(1);
    expect((await get('/api/v1/reports/visits?late=true')).body.data).toHaveLength(1);
    expect((await get('/api/v1/reports/visits?sort=-arrivedAt')).body.data[0].candidate.name).toBe('Beta');
    expect((await get('/api/v1/reports/visits?sort=arrivedAt')).body.data[0].candidate.name).toBe('Beta');
    expect((await get('/api/v1/reports/visits?pageSize=1&page=2')).body.data).toHaveLength(1);
    expect((await get('/api/v1/reports/visits?page=9')).body.meta.total).toBe(3);
    for (const bad of ['?sort=nope', '?status=nope', '?late=maybe', '?requirementId=x', '?page=0', '?pageSize=201', '?q=a', `?q=${'x'.repeat(65)}`, '?dateFrom=2026-12-12&dateTo=2026-12-01', '?dateFrom=1999-12-31', '?dateFrom=2026-01-01&dateTo=2027-12-12', '?dateFrom=']) {
      expect((await get(`/api/v1/reports/visits${bad}`)).status).toBe(422);
    }
    expect((await get('/api/v1/reports/visits', SEC())).status).toBe(403);
  });
});

describe('GET /reports/metrics', () => {
  it('computes the F-R2 definitions: samples, rates, nulls, running intervals excluded, unscheduled excluded from the base [P-2]', async () => {
    await visit({ status: 'exited', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), firstAdmittedAt: at('04:10'), admittedAt: at('04:10'), exitedAt: at('05:10'), totalWaitSec: 600, totalInsideSec: 3600, passNumber: 1, passOutcome: 'returned', late: true });
    await visit({ status: 'exited', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), firstAdmittedAt: at('04:30'), exitedAt: at('05:00'), totalWaitSec: 1800, totalInsideSec: 1800, passNumber: 2, passOutcome: 'returned' });
    await visit({ status: 'exited', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), exitedAt: at('04:05'), leftBeforeAdmit: true, totalWaitSec: 300 });
    await visit({ status: 'arrived_waiting', arrivedAt: at('06:00'), firstArrivedAt: at('06:00'), totalWaitSec: 99999 }); // running: excluded from W
    await visit({ status: 'no_show', noShowAt: at('05:00'), late: true });
    await visit({ status: 'cancelled' });
    await visit({ source: 'unscheduled', status: 'inside', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), admittedAt: at('04:20'), firstAdmittedAt: at('04:20'), passNumber: 3, inviteStatus: 'not_applicable', qrToken: null });
    const m = (await get('/api/v1/reports/metrics?dateFrom=2026-12-12&dateTo=2026-12-12&status=ignored')).body.data;
    expect(m.totals).toMatchObject({ scheduled: 5, arrived: 5, noShow: 1, noShowRate: 0.2, late: 2, lateRate: 0.4, leftBeforeAdmit: 1, avgWaitSec: 675, maxWaitSec: 1800, avgInsideSec: 2700 });
    expect(m.byDay).toHaveLength(1);
    expect(m.byDay[0].date).toBe('2026-12-12');
    const empty = (await get('/api/v1/reports/metrics?dateFrom=2026-12-20&dateTo=2026-12-20')).body.data;
    expect(empty).toEqual({ totals: expect.objectContaining({ scheduled: 0, noShowRate: null, lateRate: null, avgWaitSec: null, maxWaitSec: null, avgInsideSec: null, peakPassesInUse: 0 }), byDay: [] });
    expect((await get('/api/v1/reports/metrics?dateFrom=2026-12-12&dateTo=2026-12-01')).status).toBe(422);
  });

  it('peak concurrency: −1 before +1 at the same instant; unclosed intervals run to end of day; per requirement; 0 when no admits [P-10]', async () => {
    const mk = (over: Record<string, unknown>) => visit({ status: 'exited', arrivedAt: at('03:00'), firstArrivedAt: at('03:00'), firstAdmittedAt: at('03:10'), exitedAt: at('06:00'), passNumber: 1, passOutcome: 'returned', ...over });
    const a = await mk({}); const b = await mk({}); const c = await mk({});
    const ev = (visitId: string, type: 'admitted' | 'exited', when: string) => getDb().visitEvent.create({ data: { visitId, type, occurredAt: at(when), actorKind: 'system', ...(type === 'exited' ? { fromStatus: 'inside', toStatus: 'exited' } : { fromStatus: 'arrived_waiting', toStatus: 'inside' }) } });
    await ev(a.id, 'admitted', '04:00'); await ev(b.id, 'admitted', '04:10'); await ev(a.id, 'exited', '04:30'); await ev(c.id, 'admitted', '04:30'); // −1 before +1 at 04:30
    await ev(b.id, 'exited', '05:00'); await ev(c.id, 'exited', '05:30');
    const m = (await get('/api/v1/reports/metrics?dateFrom=2026-12-12&dateTo=2026-12-12')).body.data;
    expect(m.byDay[0].peakPassesInUse).toBe(2);
    expect(m.totals.peakPassesInUse).toBe(2);
    const other = await requirementFactory({ code: 'OTHER' });
    expect((await get(`/api/v1/reports/metrics?dateFrom=2026-12-12&dateTo=2026-12-12&requirementId=${other.id}`)).body.data.totals.peakPassesInUse).toBe(0);
    const open = await visit({ visitDate: D('2026-12-11'), slotStart: at('05:00', '2026-12-11'), status: 'inside', arrivedAt: at('04:00', '2026-12-11'), firstArrivedAt: at('04:00', '2026-12-11'), admittedAt: at('04:10', '2026-12-11'), firstAdmittedAt: at('04:10', '2026-12-11'), passNumber: 4 });
    await getDb().visitEvent.create({ data: { visitId: open.id, type: 'admitted', fromStatus: 'arrived_waiting', toStatus: 'inside', occurredAt: at('04:10', '2026-12-11'), actorKind: 'system' } });
    const wide = (await get('/api/v1/reports/metrics?dateFrom=2026-12-11&dateTo=2026-12-12')).body.data;
    expect(wide.byDay.map((d: { date: string; peakPassesInUse: number }) => [d.date, d.peakPassesInUse])).toEqual([['2026-12-11', 1], ['2026-12-12', 2]]);
  });
});

describe('CSV exports', () => {
  it('visits.csv: BOM, CRLF, header order, formula injection guard, IST timestamps, filename, audit row with sanitised filters written before data [P-15..P-19]', async () => {
    await visit({ slotStart: at('05:00'), notes: '=HYPERLINK("http://evil")', cancelReason: null }, { name: '+SUM(1)', phone: '+919911223344', email: 'a,b@example.test' });
    await visit({ slotStart: at('06:00') }, { name: 'Normal "Quoted" Name' });
    const r = await text('/api/v1/reports/export/visits.csv?q=Normal&status=scheduled');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv; charset=utf-8');
    expect(r.headers['content-disposition']).toBe('attachment; filename="visits_2026-12-12_2026-12-12.csv"');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.charCodeAt(0)).toBe(0xfeff);
    const lines = r.body.slice(1).split('\r\n');
    expect(lines[0]).toBe('visitDate,slotStart,slotEnd,candidateName,candidateEmail,candidatePhone,requirementCode,requirementTitle,panelText,notes,status,source,late,leftBeforeAdmit,backEntered,firstArrivedAt,firstAdmittedAt,exitedAt,waitSeconds,insideSeconds,passNumber,passOutcome,noShowAt,cancelledAt,cancelReason,inviteStatus');
    expect(lines[1]).toContain('"Normal ""Quoted"" Name"');
    expect(lines[1]).toContain('2026-12-12 11:30:00'); // 06:00Z in IST
    expect(lines.filter(Boolean)).toHaveLength(2); // header + the q-filtered row
    const all = await text('/api/v1/reports/export/visits.csv');
    expect(all.body).toContain("'+SUM(1)");
    expect(all.body).toContain("'=HYPERLINK");
    expect(all.body).toContain('+919911223344'); // validated E.164 phone stays as is
    expect(all.body).toContain('"a,b@example.test"');
    const rows = await getDb().auditLog.findMany({ where: { action: 'export.visits_csv' }, orderBy: { id: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.meta).toEqual({ filters: { dateFrom: '2026-12-12', dateTo: '2026-12-12', status: 'scheduled', hasQuery: true }, rowCount: 1 });
    expect(rows[0]!.entityType).toBe('export');
    expect(rows[0]!.entityId).toBeNull();
    expect(JSON.stringify(rows[0]!.meta)).not.toContain('Normal');
  });

  it('a 422 or 403 writes no audit row; the 7th export in a minute is 429 (shared bucket) with no audit row', async () => {
    expect((await text('/api/v1/reports/export/visits.csv?status=nope')).status).toBe(422);
    expect((await text('/api/v1/reports/export/visits.csv', SEC())).status).toBe(403);
    expect(await getDb().auditLog.count({ where: { action: 'export.visits_csv' } })).toBe(0);
    for (let i = 0; i < 4; i++) expect((await text(i % 2 ? '/api/v1/reports/export/metrics.csv' : '/api/v1/reports/export/visits.csv')).status).toBe(200);
    const limited = await text('/api/v1/reports/export/visits.csv');
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(await getDb().auditLog.count({ where: { action: { in: ['export.visits_csv', 'export.metrics_csv'] } } })).toBe(4);
  });

  it('metrics.csv has one row per day plus TOTAL with empty cells for nulls; eod csv names the real date and de-duplicates a pass in both lists [P-20, P-33]', async () => {
    await visit({ status: 'exited', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), firstAdmittedAt: at('04:10'), exitedAt: at('05:00'), totalWaitSec: 600, totalInsideSec: 3000, passNumber: 1, passOutcome: 'returned' });
    const m = await text('/api/v1/reports/export/metrics.csv?dateFrom=2026-12-12&dateTo=2026-12-13');
    expect(m.headers['content-disposition']).toBe('attachment; filename="metrics_2026-12-12_2026-12-13.csv"');
    const lines = m.body.slice(1).split('\r\n').filter(Boolean);
    expect(lines[0]).toBe('date,scheduled,arrived,noShow,noShowRate,late,lateRate,avgWaitSec,maxWaitSec,avgInsideSec,peakPassesInUse,leftBeforeAdmit');
    expect(lines).toHaveLength(3);
    expect(lines[2]!.startsWith('TOTAL,1,1,0,0,0,0,600,600,3000,0,0')).toBe(true);

    const inside = await visit({ status: 'inside', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), admittedAt: at('04:10'), firstAdmittedAt: at('04:10'), passNumber: 5 });
    await getDb().pass.update({ where: { number: 5 }, data: { state: 'in_use', currentVisitId: inside.id } });
    const nr = await visit({ status: 'exited', exitedAt: at('05:00'), arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), firstAdmittedAt: at('04:05'), passNumber: 6, passOutcome: 'not_returned' });
    await getDb().pass.update({ where: { number: 6 }, data: { state: 'blocked', blockedReason: 'not_returned', stateChangedAt: at('05:00') } });
    void nr;
    const eod = await text('/api/v1/reports/eod/export.csv');
    expect(eod.headers['content-disposition']).toBe('attachment; filename="eod_2026-12-12.csv"');
    const el = eod.body.slice(1).split('\r\n').filter(Boolean);
    expect(el[0]).toBe('section,visitDate,candidateName,candidatePhone,requirementCode,slotStart,status,arrivedAt,admittedAt,steppedOutAt,passNumber,passState,blockedReason,reason,since');
    expect(el.filter((l) => l.startsWith('pass_blocked'))).toHaveLength(1);
    expect(el.find((l) => l.startsWith('pass_blocked'))).toContain('blocked;not_returned');
    expect(el.filter((l) => l.startsWith('pass_not_returned'))).toHaveLength(0);
    expect(el.filter((l) => l.startsWith('inside'))).toHaveLength(1);
    expect(await getDb().auditLog.count({ where: { action: 'export.eod_csv' } })).toBe(1);
  });
});

describe('GET /reports/eod', () => {
  it('T/A get all sections; Security gets gate DTOs for today only with empty scheduledNoArrival/carriedOver; date rules [P-21, P-22, P-29]', async () => {
    const inside = await visit({ status: 'inside', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), admittedAt: at('04:10'), firstAdmittedAt: at('04:10'), passNumber: 5 });
    await getDb().pass.update({ where: { number: 5 }, data: { state: 'in_use', currentVisitId: inside.id } });
    await visit({ status: 'stepped_out', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), firstAdmittedAt: at('04:05'), steppedOutAt: at('05:00'), passNumber: 6 });
    await visit({ slotStart: at('08:00') }, { name: 'No Show Yet' });
    await visit({ visitDate: D('2026-12-11'), slotStart: at('05:00', '2026-12-11'), status: 'inside', arrivedAt: at('04:00', '2026-12-11'), firstArrivedAt: at('04:00', '2026-12-11'), admittedAt: at('04:10', '2026-12-11'), firstAdmittedAt: at('04:10', '2026-12-11'), passNumber: 7 });
    await getDb().pass.update({ where: { number: 9 }, data: { state: 'blocked', blockedReason: 'lost', stateChangedAt: at('04:00', '2026-12-11') } });
    const r = (await get('/api/v1/reports/eod')).body.data;
    expect(r.date).toBe('2026-12-12');
    expect(r.inside).toHaveLength(1);
    expect(r.steppedOut).toHaveLength(1);
    expect(r.scheduledNoArrival).toHaveLength(1);
    expect(r.passesBlocked.map((p: { number: number }) => p.number)).toEqual([9]);
    expect(r.carriedOver.map((c: { kind: string }) => c.kind).sort()).toEqual(['pass', 'visit']);
    expect(r.inside[0]).toHaveProperty('candidate');
    const s = (await get('/api/v1/reports/eod?date=today', SEC())).body.data;
    expect(s.inside[0]).toHaveProperty('candidateName');
    expect(s.inside[0]).not.toHaveProperty('candidate');
    expect(s.scheduledNoArrival).toEqual([]);
    expect(s.carriedOver).toEqual([]);
    expect(s.passesBlocked).toHaveLength(1);
    expect((await get('/api/v1/reports/eod?date=2026-12-11', SEC())).status).toBe(403);
    const past = (await get('/api/v1/reports/eod?date=2026-12-11')).body.data;
    expect(past.inside).toHaveLength(1);
    expect(past.passesBlocked).toEqual([]);
    const future = (await get('/api/v1/reports/eod?date=2026-12-20')).body.data;
    expect(future.carriedOver).toEqual([]);
    for (const bad of ['garbage', '2026-13-01', '1999-01-01', '2028-01-01', '']) expect((await get(`/api/v1/reports/eod?date=${bad}`)).status).toBe(422);
    expect((await t.http.get('/api/v1/reports/eod').set({ ...CSRF_HEADERS, 'x-test-role': 'security' })).body.error.code).toBe('DEVICE_ID_REQUIRED');
  });
});

describe('eod-report and morning-carryover jobs', () => {
  const sys = <T>(fn: () => Promise<T>) => t.app.get(RequestContext).runAsSystem('eod', clock.now(), fn, 'job:eod:1');

  it('eod-report raises one eod_open_items alert with the counted total, writes the marker even with zero items, and runs once per date [P-23]', async () => {
    const jobs = t.app.get(EodJobs);
    expect(await sys(() => jobs.runEod('2026-12-12'))).toEqual({ skipped: false, result: { count: 0 } });
    expect(await getDb().alert.count()).toBe(0);
    expect(await getDb().jobExecution.count({ where: { key: 'eod:2026-12-12' } })).toBe(1);
    expect(await sys(() => jobs.runEod('2026-12-12'))).toEqual({ skipped: true });

    await resetDbKeepUser();
    await visit({ status: 'inside', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), admittedAt: at('04:10'), firstAdmittedAt: at('04:10'), passNumber: 5 });
    await visit({ status: 'stepped_out', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), firstAdmittedAt: at('04:05'), steppedOutAt: at('05:00'), passNumber: 6 });
    await visit({ slotStart: at('08:00') });
    await getDb().pass.update({ where: { number: 9 }, data: { state: 'blocked', blockedReason: 'lost', stateChangedAt: at('09:00') } }); // blocked today
    await getDb().pass.update({ where: { number: 10 }, data: { state: 'blocked', blockedReason: 'lost', stateChangedAt: at('04:00', '2026-12-10') } }); // earlier day: not counted
    await sys(() => jobs.runEod('2026-12-12'));
    const a = await getDb().alert.findFirstOrThrow();
    expect(a).toMatchObject({ type: 'eod_open_items', severity: 'warning', requiresAck: true, dedupeKey: 'eod_open_items:2026-12-12' });
    expect(a.payload).toEqual({ date: '2026-12-12', count: 4, kind: 'eod' });
  });

  it('morning-carryover counts earlier-day inside/stepped-out visits and still-blocked earlier passes, with kind carryover and its own key [P-24]', async () => {
    const jobs = t.app.get(EodJobs);
    await visit({ visitDate: D('2026-12-11'), slotStart: at('05:00', '2026-12-11'), status: 'inside', arrivedAt: at('04:00', '2026-12-11'), firstArrivedAt: at('04:00', '2026-12-11'), admittedAt: at('04:10', '2026-12-11'), firstAdmittedAt: at('04:10', '2026-12-11'), passNumber: 7 });
    await getDb().pass.update({ where: { number: 9 }, data: { state: 'blocked', blockedReason: 'lost', stateChangedAt: at('04:00', '2026-12-10') } });
    expect(await sys(() => jobs.runCarryover('2026-12-12'))).toEqual({ skipped: false, result: { count: 2 } });
    const a = await getDb().alert.findFirstOrThrow();
    expect(a.dedupeKey).toBe('eod_open_items:carryover:2026-12-12');
    expect(a.payload).toEqual({ date: '2026-12-12', count: 2, kind: 'carryover' });
    expect(await sys(() => jobs.runCarryover('2026-12-12'))).toEqual({ skipped: true });
    expect(await getDb().alert.count()).toBe(1);
  });
});

async function resetDbKeepUser() {
  await getDb().alert.deleteMany();
  await getDb().jobExecution.deleteMany();
  await getDb().visit.deleteMany();
}
