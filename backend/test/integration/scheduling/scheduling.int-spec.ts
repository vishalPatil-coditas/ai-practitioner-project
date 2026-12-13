import { EventEmitter2 } from '@nestjs/event-emitter';
import { RequestContext } from '../../../src/common';
import { PrismaService } from '../../../src/database';
import { SchedulingModule, VisitsQueryService, VisitsService, type TransitionCtx, type VisitOp } from '../../../src/modules/scheduling';
import { RequirementsController } from '../../../src/modules/scheduling/controllers/requirements.controller';
import { VisitsController } from '../../../src/modules/scheduling/controllers/visits.controller';
import { candidateFactory, requirementFactory, settingsFactory, userFactory, visitFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let ta: Awaited<ReturnType<typeof userFactory>>;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let seq = 0;

const H = () => ({ ...CSRF_HEADERS, 'x-test-role': 'ta', 'x-test-user': ta.id });
const get = (u: string) => t.http.get(u).set(H());
const post = (u: string) => t.http.post(u).set(H());
const patch = (u: string, v: number | string, body: object) => t.http.patch(u).set({ ...H(), 'If-Match': `"${v}"` }).send(body);
const slot = (hhmm: string, date = '2026-12-12') => `${date}T${hhmm}:00+05:30`;
const refreshSettings = () => t.app.get(EventEmitter2).emit('settings.updated', {});

function body(o: Record<string, unknown> = {}) {
  const n = ++seq;
  return {
    candidate: { name: `Cand ${n}`, email: `cand${n}@example.test`, phone: `9${String(100000000 + n).slice(-9)}` },
    requirementId: req.id,
    visitDate: '2026-12-12',
    slotStart: slot('11:00'),
    ...o,
  } as { candidate: { name: string; email: string; phone: string } } & Record<string, unknown>;
}

async function create(o: Record<string, unknown> = {}) {
  const r = await post('/api/v1/visits').send(body(o));
  if (r.status !== 201) throw new Error(`create failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data as { id: string; version: number; candidate: { id: string } };
}

/** Run a transition the way gate/coordination would: in a tx with an actor context. */
async function run(id: string, op: VisitOp, c: TransitionCtx = {}, as: 'ta' | 'security' = 'ta') {
  const ctx = t.app.get(RequestContext);
  return ctx.run({ requestId: 'test-req-1', actor: { kind: 'user', id: ta.id, role: as }, deviceId: 'device-12345678', startedAt: clock.now() }, () =>
    t.app.get(PrismaService).transaction((tx) => t.app.get(VisitsService).transition(tx, id, op, c)),
  );
}

const system = <T>(name: string, fn: () => Promise<T>) => t.app.get(RequestContext).runAsSystem(name, clock.now(), fn, `job:${name}:1`);

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([RequirementsController, VisitsController], { imports: [SchedulingModule], withSettings: true });
  clock = t.clock as unknown as MutableClock;
});
afterAll(async () => {
  await t.app.close();
  await closeDb();
});
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  refreshSettings();
  clock.set('2026-12-12T04:30:00Z'); // Sat 10:00 IST
  ta = await userFactory({ role: 'ta' });
  req = await requirementFactory({ panelText: 'Panel A' });
});

describe('requirements', () => {
  it('create upper-cases code; duplicate is CODE_TAKEN; code is immutable; archive is idempotent', async () => {
    const r = await post('/api/v1/requirements').send({ code: 'be-01', title: 'Backend Engineer' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ code: 'BE-01', active: true, version: 1 });
    expect((await post('/api/v1/requirements').send({ code: 'BE-01', title: 'Other' })).body.error.code).toBe('CODE_TAKEN');
    expect((await post('/api/v1/requirements').send({ code: 'x', title: 'Bad' })).status).toBe(422);
    const id = r.body.data.id;
    expect((await patch(`/api/v1/requirements/${id}`, 1, { code: 'ZZ-01' })).status).toBe(422);
    const up = await patch(`/api/v1/requirements/${id}`, 1, { title: 'Backend Lead' });
    expect(up.body.data).toMatchObject({ title: 'Backend Lead', version: 2 });
    expect((await patch(`/api/v1/requirements/${id}`, 1, { title: 'x' })).status).toBe(412);
    expect((await patch(`/api/v1/requirements/${id}`, 2, { title: 'Backend Lead' })).body.data.version).toBe(2);
    expect((await post(`/api/v1/requirements/${id}/archive`)).body.data).toMatchObject({ active: false, version: 3 });
    expect((await post(`/api/v1/requirements/${id}/archive`)).body.data.version).toBe(3);
    expect((await post('/api/v1/visits').send(body({ requirementId: id }))).body.error.code).toBe('REQUIREMENT_ARCHIVED');
    expect((await get('/api/v1/requirements')).body.data.map((x: { id: string }) => x.id)).not.toContain(id);
    expect((await get('/api/v1/requirements?active=all')).body.data.map((x: { id: string }) => x.id)).toContain(id);
    expect((await get('/api/v1/requirements?active=false')).body.data).toHaveLength(1);
    expect((await post(`/api/v1/requirements/${id}/unarchive`)).body.data).toMatchObject({ active: true, archivedAt: null });
  });
});

describe('POST /visits', () => {
  it('creates a scheduled visit with panel text, pending invite, a QR in SQL only, and one created event', async () => {
    const r = await post('/api/v1/visits').send(body());
    expect(r.status).toBe(201);
    expect(r.headers.location).toBe(`/api/v1/visits/${r.body.data.id}`);
    expect(r.body.data).toMatchObject({ status: 'scheduled', source: 'manual', inviteStatus: 'pending', panelText: 'Panel A', late: false, ready: false, version: 1, visitDate: '2026-12-12' });
    expect(JSON.stringify(r.body)).not.toMatch(/qrToken/i);
    const row = await getDb().visit.findUniqueOrThrow({ where: { id: r.body.data.id } });
    expect(row.qrToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(row.phoneE164).toBe(r.body.data.candidate.phone);
    const ev = await getDb().visitEvent.findMany({ where: { visitId: row.id } });
    expect(ev.map((e) => e.type)).toEqual(['created']);
    expect(ev[0]!.actorId).toBe(ta.id);
  });

  it('validates date, hours, phone and strictness', async () => {
    expect((await post('/api/v1/visits').send(body({ visitDate: '2026-12-11', slotStart: slot('11:00', '2026-12-11') }))).body.error.code).toBe('VISIT_DATE_INVALID');
    await settingsFactory({ officeDays: [1, 2, 3, 4, 5] });
    refreshSettings();
    expect((await post('/api/v1/visits').send(body())).body.error.code).toBe('VISIT_DATE_INVALID');
    await settingsFactory({ officeDays: [1, 2, 3, 4, 5, 6, 7] });
    refreshSettings();
    expect((await post('/api/v1/visits').send(body({ slotStart: slot('08:59') }))).status).toBe(422);
    expect((await post('/api/v1/visits').send(body({ slotStart: slot('19:00') }))).status).toBe(422);
    expect((await post('/api/v1/visits').send(body({ slotStart: slot('09:00') }))).status).toBe(201);
    expect((await post('/api/v1/visits').send(body({ slotStart: slot('12:00'), slotEnd: slot('11:00') }))).status).toBe(422);
    expect((await post('/api/v1/visits').send(body({ slotStart: slot('12:00'), slotEnd: slot('21:00') }))).status).toBe(201);
    const bad = body();
    bad.candidate.phone = '12345';
    expect((await post('/api/v1/visits').send(bad)).status).toBe(422);
    expect((await post('/api/v1/visits').send(body({ status: 'inside' }))).status).toBe(422);
    const okp = body();
    okp.candidate.phone = '+91 98765-43210';
    expect((await post('/api/v1/visits').send(okp)).body.data.candidate.phone).toBe('+919876543210');
  });

  it('blocks duplicates by e-mail or phone on the same date; parallel creates give one 201', async () => {
    const first = body();
    expect((await post('/api/v1/visits').send(first)).status).toBe(201);
    const sameEmail = body();
    sameEmail.candidate.email = first.candidate.email;
    const d1 = await post('/api/v1/visits').send(sameEmail);
    expect(d1.status).toBe(409);
    expect(d1.body.error.code).toBe('DUPLICATE_VISIT');
    expect(d1.body.error.details.existingVisitId).toBeDefined();
    const samePhone = body();
    samePhone.candidate.phone = first.candidate.phone;
    expect((await post('/api/v1/visits').send(samePhone)).body.error.code).toBe('DUPLICATE_VISIT');
    const dc = await post('/api/v1/visits/duplicate-check').send({ email: first.candidate.email, visitDate: '2026-12-12' });
    expect(dc.body.data.duplicates).toHaveLength(1);
    expect((await post('/api/v1/visits/duplicate-check').send({ visitDate: '2026-12-12' })).status).toBe(422);

    const a = body();
    const b = body();
    b.candidate.phone = a.candidate.phone; // different e-mails, same phone
    const rs = await Promise.all([post('/api/v1/visits').send(a), post('/api/v1/visits').send(b)]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    const same = body();
    const rs2 = await Promise.all([post('/api/v1/visits').send(same), post('/api/v1/visits').send(same)]);
    expect(rs2.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('candidate is found by e-mail and the latest name/phone win', async () => {
    const a = body();
    await post('/api/v1/visits').send(a);
    const b = body({ visitDate: '2026-12-14', slotStart: slot('10:00', '2026-12-14') });
    b.candidate = { name: 'Renamed', email: a.candidate.email, phone: '9876543210' };
    const r = await post('/api/v1/visits').send(b);
    expect(r.body.data.candidate.name).toBe('Renamed');
    expect(await getDb().candidate.count({ where: { email: a.candidate.email } })).toBe(1);
    const first = await getDb().visit.findFirstOrThrow({ where: { visitDate: new Date('2026-12-12') }, include: { candidate: true } });
    expect(first.candidate.name).toBe('Renamed');
    expect(first.version).toBeGreaterThan(1);
  });
});

describe('PATCH /visits/:id', () => {
  it('edits panel text, recomputes late, bumps version once; no-op changes nothing', async () => {
    const v = await create();
    await getDb().visit.update({ where: { id: v.id }, data: { late: true, lateAt: new Date('2026-12-12T05:00:00Z') } });
    const cur = (await get(`/api/v1/visits/${v.id}`)).body.data;
    const r = await patch(`/api/v1/visits/${v.id}`, cur.version, { slotStart: slot('15:00'), panelText: 'New panel' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ late: false, lateAt: null, panelText: 'New panel', version: cur.version + 1 });
    const noop = await patch(`/api/v1/visits/${v.id}`, r.body.data.version, { panelText: 'New panel' });
    expect(noop.body.data.version).toBe(r.body.data.version);
    const ev = await getDb().visitEvent.findMany({ where: { visitId: v.id, type: 'updated' } });
    expect(ev).toHaveLength(1);
    expect(ev[0]!.data).toMatchObject({ changedFields: expect.arrayContaining(['slotStart', 'panelText', 'late']), slotChanged: true });
    expect(JSON.stringify(ev[0]!.data)).not.toContain('New panel');
  });

  it('order of checks: other-date slot is 422 before status 409; stale is 412; non-scheduled slot edit is 409', async () => {
    const v = await create();
    await run(v.id, 'arrive');
    const cur = (await get(`/api/v1/visits/${v.id}`)).body.data;
    expect((await patch(`/api/v1/visits/${v.id}`, cur.version, { slotStart: slot('10:00', '2026-12-13') })).status).toBe(422);
    expect((await patch(`/api/v1/visits/${v.id}`, 99, { slotStart: slot('10:00') })).status).toBe(412);
    const r = await patch(`/api/v1/visits/${v.id}`, cur.version, { slotStart: slot('10:00') });
    expect(r.status).toBe(409);
    expect(r.body.error.details).toMatchObject({ status: 'arrived_waiting' });
    expect((await patch(`/api/v1/visits/${v.id}`, cur.version, { notes: 'ok in any status' })).status).toBe(200);
  });

  it('candidate edits show on the candidate’s other visits and bump their versions; e-mail of another candidate is 422', async () => {
    const a = await create();
    const other = await candidateFactory();
    const email = (await getDb().candidate.findUniqueOrThrow({ where: { id: a.candidate.id } })).email;
    const b = await create({ visitDate: '2026-12-14', slotStart: slot('10:00', '2026-12-14'), candidate: { name: 'Same', email, phone: '9000000001' } });
    const before = (await get(`/api/v1/visits/${b.id}`)).body.data;
    const cur = (await get(`/api/v1/visits/${a.id}`)).body.data;
    const r = await patch(`/api/v1/visits/${a.id}`, cur.version, { candidate: { name: 'Zed Zed' } });
    expect(r.body.data.candidate.name).toBe('Zed Zed');
    const after = (await get(`/api/v1/visits/${b.id}`)).body.data;
    expect(after.candidate.name).toBe('Zed Zed');
    expect(after.version).toBe(before.version + 1);
    expect((await patch(`/api/v1/visits/${a.id}`, r.body.data.version, { candidate: { email: other.email } })).status).toBe(422);
  });
});

describe('cancel & reschedule', () => {
  it('cancel only from scheduled; reason masked; QR invalidated; second cancel 409', async () => {
    const v = await create();
    const r = await t.http.post(`/api/v1/visits/${v.id}/cancel`).set({ ...H(), 'If-Match': `"${v.version}"` }).send({ reason: 'call 9000011122 now' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'cancelled', cancelReason: 'call [masked] now' });
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).qrInvalidatedAt).not.toBeNull();
    const again = await t.http.post(`/api/v1/visits/${v.id}/cancel`).set({ ...H(), 'If-Match': `"${r.body.data.version}"` }).send();
    expect(again.status).toBe(409);
    expect(again.body.error.details.status).toBe('cancelled');
    expect((await t.http.post(`/api/v1/visits/${v.id}/cancel`).set(H()).send({})).status).toBe(428);
  });

  it('reschedule creates a new visit, marks the old one rescheduled and invalidates its QR; duplicate on the new date blocks', async () => {
    const v = await create();
    const oldToken = (await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).qrToken!;
    const r = await t.http.post(`/api/v1/visits/${v.id}/reschedule`).set({ ...H(), 'If-Match': `"${v.version}"` }).send({ visitDate: '2026-12-14', slotStart: slot('10:30', '2026-12-14') });
    expect(r.status).toBe(201);
    expect(r.body.data.old).toMatchObject({ status: 'rescheduled', ready: false });
    expect(r.body.data.new).toMatchObject({ status: 'scheduled', visitDate: '2026-12-14', rescheduledFromId: v.id });
    const fresh = await getDb().visit.findUniqueOrThrow({ where: { id: r.body.data.new.id } });
    expect(fresh.qrToken).not.toBe(oldToken);
    expect(await t.app.get(VisitsQueryService).resolveQr(oldToken, '2026-12-12')).toMatchObject({ kind: 'invalidated', reason: 'rescheduled' });
    expect((await get(`/api/v1/visits/${v.id}`)).body.data.rescheduledToId).toBe(fresh.id);
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'rescheduled' } })).toBe(1);
    const second = await t.http.post(`/api/v1/visits/${v.id}/reschedule`).set({ ...H(), 'If-Match': `"${r.body.data.old.version}"` }).send({ visitDate: '2026-12-15', slotStart: slot('10:30', '2026-12-15') });
    expect(second.status).toBe(409);
    const w = await create({ candidate: { name: 'W', email: 'w@example.test', phone: '9000000099' } });
    await create({ visitDate: '2026-12-15', slotStart: slot('10:00', '2026-12-15'), candidate: { name: 'W', email: 'w@example.test', phone: '9000000099' } });
    const dup = await t.http.post(`/api/v1/visits/${w.id}/reschedule`).set({ ...H(), 'If-Match': `"${w.version}"` }).send({ visitDate: '2026-12-15', slotStart: slot('12:00', '2026-12-15') });
    expect(dup.body.error.code).toBe('DUPLICATE_VISIT');
  });
});

describe('state machine via transition()', () => {
  it('walks scheduled → arrived → ready → admit → step out → re-entry → admit → exit with timings', async () => {
    const v = await create();
    clock.set('2026-12-12T05:00:00Z');
    await run(v.id, 'arrive');
    clock.set('2026-12-12T05:10:00Z');
    await expect(run(v.id, 'admit', { passNumber: 3 })).rejects.toMatchObject({ code: 'NOT_READY_TO_ADMIT' });
    await run(v.id, 'ready_mark');
    const a = await run(v.id, 'admit', { passNumber: 3 });
    expect(a.visit).toMatchObject({ status: 'inside', passNumber: 3, ready: false, totalWaitSec: 600 });
    clock.set('2026-12-12T05:40:00Z');
    const s = await run(v.id, 'step_out', { passOutcome: 'returned' });
    expect(s.visit).toMatchObject({ status: 'stepped_out', totalInsideSec: 1800, ready: false });
    clock.set('2026-12-12T06:00:00Z');
    expect((await run(v.id, 'arrive')).visit.status).toBe('arrived_waiting');
    clock.set('2026-12-12T06:05:00Z');
    await run(v.id, 'ready_mark');
    await run(v.id, 'admit', { passNumber: 4 });
    clock.set('2026-12-12T06:35:00Z');
    await expect(run(v.id, 'exit')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const e = await run(v.id, 'exit', { passOutcome: 'not_returned' });
    expect(e.visit).toMatchObject({ status: 'exited', totalInsideSec: 3600, totalWaitSec: 900, passOutcome: 'not_returned', passNumber: 4 });
    const types = (await getDb().visitEvent.findMany({ where: { visitId: v.id }, orderBy: { id: 'asc' } })).map((x) => x.type);
    expect(types).toEqual(['created', 'arrived', 'ready_marked', 'admitted', 'stepped_out', 'arrived', 'ready_marked', 'admitted', 'exited']);
    const reentry = (await getDb().visitEvent.findMany({ where: { visitId: v.id, type: 'arrived' }, orderBy: { id: 'asc' } }))[1]!;
    expect(reentry.data).toMatchObject({ reEntry: true });
  });

  it('illegal cells are INVALID_TRANSITION with the status; not-today is VISIT_NOT_TODAY; stale version is 412', async () => {
    const v = await create();
    await expect(run(v.id, 'admit', { passNumber: 1 })).rejects.toMatchObject({ code: 'INVALID_TRANSITION', details: { status: 'scheduled' } });
    await expect(run(v.id, 'exit', { passOutcome: 'returned' })).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    await expect(run(v.id, 'arrive', { expectedVersion: 99 })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    const tomorrow = await create({ visitDate: '2026-12-14', slotStart: slot('10:00', '2026-12-14') });
    await expect(run(tomorrow.id, 'arrive')).rejects.toMatchObject({ code: 'VISIT_NOT_TODAY' });
    await run(v.id, 'cancel');
    await expect(run(v.id, 'arrive')).rejects.toMatchObject({ code: 'INVALID_TRANSITION', details: { status: 'cancelled' } });
  });

  it('no-show needs late; undo needs a reason; left-before-admit sets the sub-flag; cancel clears ready', async () => {
    const v = await create();
    await expect(run(v.id, 'no_show')).rejects.toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'not_late' } });
    await run(v.id, 'late_flag');
    expect((await run(v.id, 'late_flag')).changed).toBe(false);
    expect((await run(v.id, 'no_show')).visit).toMatchObject({ status: 'no_show', late: true });
    await expect(run(v.id, 'no_show_undo', { reason: 'ok' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await run(v.id, 'no_show_undo', { reason: 'They called, running late' })).visit).toMatchObject({ status: 'scheduled', noShowAt: null, late: true });

    const w = await create();
    await run(w.id, 'arrive');
    await run(w.id, 'ready_mark');
    clock.advance(120_000);
    expect((await run(w.id, 'left_before_admit')).visit).toMatchObject({ status: 'exited', leftBeforeAdmit: true, ready: false, totalWaitSec: 120 });

    const c = await create();
    await run(c.id, 'ready_mark');
    expect((await run(c.id, 'ready_mark')).changed).toBe(false);
    expect((await run(c.id, 'cancel')).visit).toMatchObject({ status: 'cancelled', ready: false });
  });

  it('back-entry bounds: future, before the day, or before the previous event ⇒ BACKDATE_INVALID; valid ⇒ back-entered', async () => {
    const v = await create();
    clock.set('2026-12-12T06:00:00Z');
    await expect(run(v.id, 'arrive', { occurredAt: new Date('2026-12-12T07:00:00Z') })).rejects.toMatchObject({ code: 'BACKDATE_INVALID' });
    await expect(run(v.id, 'arrive', { occurredAt: new Date('2026-12-11T10:00:00Z') })).rejects.toMatchObject({ code: 'BACKDATE_INVALID' });
    const r = await run(v.id, 'arrive', { occurredAt: new Date('2026-12-12T05:30:00Z') });
    expect(r.visit).toMatchObject({ backEntered: true, arrivedAt: new Date('2026-12-12T05:30:00Z') });
    await run(v.id, 'ready_mark');
    await expect(run(v.id, 'left_before_admit', { occurredAt: new Date('2026-12-12T05:00:00Z') })).rejects.toMatchObject({ code: 'BACKDATE_INVALID' });
  });

  it('close-open (T14) exits a stepped-out visit as eod_closed, back-entered', async () => {
    const v = await create();
    await run(v.id, 'arrive');
    await run(v.id, 'ready_mark');
    await run(v.id, 'admit', { passNumber: 2 });
    await run(v.id, 'step_out', { passOutcome: 'returned' });
    await expect(run(v.id, 'exit')).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    clock.advance(60_000);
    const r = await run(v.id, 'exit', { closeOpen: true, reason: 'Left without scanning out' });
    expect(r.visit).toMatchObject({ status: 'exited', backEntered: true });
    expect(await getDb().visitEvent.findFirstOrThrow({ where: { visitId: v.id, type: 'eod_closed' } })).toMatchObject({ backEntered: true, fromStatus: 'stepped_out', toStatus: 'exited' });
  });

  it('pull-forward: earlier than the slot and not in the past; ready target rejected', async () => {
    const v = await create({ slotStart: slot('15:00') });
    await expect(run(v.id, 'pull_forward', { slotStart: new Date(slot('16:00')) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(run(v.id, 'pull_forward', { slotStart: new Date(slot('09:30')) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const r = await run(v.id, 'pull_forward', { slotStart: new Date(slot('11:00')) });
    expect(r.visit.slotStart).toEqual(new Date(slot('11:00')));
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'pulled_forward' } })).toBe(1);
    await run(v.id, 'ready_mark');
    await expect(run(v.id, 'pull_forward', { slotStart: new Date(slot('10:30')) })).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('correct (T15): reason ≥ 10, rescheduled refused, no-op unchanged, one corrected event without back-entry', async () => {
    const v = await create();
    await expect(run(v.id, 'correct', { reason: 'short', set: { status: 'exited' } })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(run(v.id, 'correct', { reason: 'long enough reason', set: { status: 'exited' } })).rejects.toMatchObject({ code: 'CORRECTION_INVALID' });
    expect((await run(v.id, 'correct', { reason: 'long enough reason', set: { status: 'scheduled' } })).changed).toBe(false);
    const r = await run(v.id, 'correct', { reason: 'Guard forgot to scan arrival', set: { status: 'arrived_waiting', arrivedAt: new Date('2026-12-12T04:25:00Z') } });
    expect(r.visit).toMatchObject({ status: 'arrived_waiting', backEntered: false });
    const ev = await getDb().visitEvent.findFirstOrThrow({ where: { visitId: v.id, type: 'corrected' } });
    expect(ev.data).toMatchObject({ changedFields: expect.arrayContaining(['status', 'arrivedAt']) });
    await expect(run(v.id, 'correct', { reason: 'long enough reason', set: { arrivedAt: new Date('2026-12-12T09:00:00Z') } })).rejects.toMatchObject({ code: 'CORRECTION_INVALID' });
    const w = await create();
    await getDb().visit.update({ where: { id: w.id }, data: { status: 'rescheduled', qrInvalidatedAt: new Date() } });
    await expect(run(w.id, 'correct', { reason: 'long enough reason', set: { status: 'scheduled' } })).rejects.toMatchObject({ code: 'CORRECTION_INVALID' });
  });
});

describe('late batch, QR, invite status, anonymise', () => {
  it('flagLateBatch flags only due scheduled visits of today and is idempotent', async () => {
    await settingsFactory({ graceMinutes: 15 });
    refreshSettings();
    const due = await create({ slotStart: slot('09:00') });
    const notDue = await create({ slotStart: slot('09:50') });
    const other = await create({ visitDate: '2026-12-14', slotStart: slot('09:00', '2026-12-14') });
    const prisma = t.app.get(PrismaService);
    const svc = t.app.get(VisitsService);
    const at = new Date('2026-12-12T04:30:00Z');
    const ids = [due.id, notDue.id, other.id];
    const go = () => system('late-check', () => prisma.transaction((tx) => svc.flagLateBatch(tx, ids, at)));
    expect(await go()).toEqual([due.id]);
    expect(await go()).toEqual([]);
    expect(await getDb().visitEvent.count({ where: { type: 'late_flagged' } })).toBe(1);
    expect((await getDb().visitEvent.findFirstOrThrow({ where: { type: 'late_flagged' } })).actorKind).toBe('system');
  });

  it('resolveQr precedence: unknown, valid, wrong date, cancelled', async () => {
    const q = t.app.get(VisitsQueryService);
    const v = await create();
    const tok = (await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).qrToken!;
    expect(await q.resolveQr('nope', '2026-12-12')).toEqual({ kind: 'unknown' });
    expect(await q.resolveQr(tok, '2026-12-12')).toEqual({ kind: 'valid', visitId: v.id });
    expect(await q.resolveQr(tok, '2026-12-13')).toMatchObject({ kind: 'wrong_date', phoneLast4: expect.stringMatching(/^\d{4}$/) });
    await run(v.id, 'cancel');
    expect(await q.resolveQr(tok, '2026-12-12')).toMatchObject({ kind: 'cancelled' });
  });

  it('setInviteStatus writes events for sent/failed only and refuses unscheduled visits', async () => {
    const v = await create();
    const prisma = t.app.get(PrismaService);
    const svc = t.app.get(VisitsService);
    const set = (id: string, s: 'sent' | 'delivered' | 'bounced') => system('email', () => prisma.transaction((tx) => svc.setInviteStatus(tx, id, s)));
    await set(v.id, 'sent');
    await set(v.id, 'delivered');
    await set(v.id, 'bounced');
    const types = (await getDb().visitEvent.findMany({ where: { visitId: v.id, type: { in: ['invite_sent', 'invite_failed'] } }, orderBy: { id: 'asc' } })).map((e) => e.type);
    expect(types).toEqual(['invite_sent', 'invite_failed']);
    const u = await visitFactory({ source: 'unscheduled', inviteStatus: 'not_applicable', qrToken: null });
    await expect(set(u.id, 'sent')).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('anonymiseCandidate scrubs PII, nulls the QR and keeps statuses and ids', async () => {
    const v = await create();
    await run(v.id, 'cancel', { reason: 'call 9000011122' });
    const prisma = t.app.get(PrismaService);
    const cand = (await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).candidateId;
    await system('retention', () => prisma.transaction((tx) => t.app.get(VisitsService).anonymiseCandidate(tx, { candidateId: cand, visitIds: [v.id], candidateToo: true })));
    const row = await getDb().visit.findUniqueOrThrow({ where: { id: v.id }, include: { candidate: true } });
    expect(row).toMatchObject({ status: 'cancelled', notes: null, panelText: null, qrToken: null, phoneE164: null });
    expect(row.anonymisedAt).not.toBeNull();
    expect(row.candidate).toMatchObject({ name: 'Anonymised', email: null, phone: null });
    expect((await getDb().visitEvent.findMany({ where: { visitId: v.id } })).every((e) => e.reason === null)).toBe(true);
    expect((await get(`/api/v1/visits/${v.id}`)).body.data.candidate.name).toBe('Anonymised');
  });
});

describe('reads: list, day view, events', () => {
  it('defaults to today, filters, sorts and pages; unknown params ignored; bad values 422', async () => {
    const a = await create({ slotStart: slot('11:00'), candidate: { name: 'Bravo', email: 'b@example.test', phone: '9000000011' } });
    await create({ slotStart: slot('10:00'), candidate: { name: 'Alpha', email: 'a@example.test', phone: '9000000012' } });
    await create({ visitDate: '2026-12-14', slotStart: slot('10:00', '2026-12-14') });
    const all = await get('/api/v1/visits');
    expect(all.body.meta).toEqual({ page: 1, pageSize: 25, total: 2 });
    expect(all.body.data.map((x: { candidate: { name: string } }) => x.candidate.name)).toEqual(['Alpha', 'Bravo']);
    expect((await get('/api/v1/visits?sort=-slotStart')).body.data[0].id).toBe(a.id);
    expect((await get('/api/v1/visits?sort=candidateName')).body.data[0].candidate.name).toBe('Alpha');
    expect((await get('/api/v1/visits?q=brav')).body.data).toHaveLength(1);
    expect((await get('/api/v1/visits?dateFrom=2026-12-12')).body.meta.total).toBe(3);
    expect((await get('/api/v1/visits?date=2026-12-14')).body.meta.total).toBe(1);
    expect((await get('/api/v1/visits?status=scheduled&late=false&unknown=1')).status).toBe(200);
    for (const bad of ['?sort=nope', '?status=nope', '?date=2026-13-40', '?page=0', '?pageSize=101', '?q=a', '?dateFrom=2026-12-10&dateTo=2026-12-01']) {
      expect((await get(`/api/v1/visits${bad}`)).status).toBe(422);
    }
    expect((await get('/api/v1/visits?page=9')).body.data).toEqual([]);
  });

  it('day view groups by requirement ordered by earliest slot and has a weak ETag', async () => {
    const r2 = await requirementFactory({ title: 'Zeta role' });
    await create({ slotStart: slot('15:00') });
    await create({ requirementId: r2.id, slotStart: slot('10:00') });
    await create({ requirementId: r2.id, slotStart: slot('09:30') });
    const r = await get('/api/v1/schedule/day?date=2026-12-12');
    expect(r.status).toBe(200);
    expect(r.body.data.groups.map((g: { requirement: { id: string } }) => g.requirement.id)).toEqual([r2.id, req.id]);
    expect(r.body.data.groups[0].visits.map((v: { slotStart: string }) => v.slotStart.slice(11, 16))).toEqual(['09:30', '10:00']);
    expect(r.headers.etag).toMatch(/^W\//);
    expect((await get('/api/v1/schedule/day')).status).toBe(422);
  });

  it('events page ascending with nextCursor only when more exist', async () => {
    const v = await create();
    await run(v.id, 'arrive');
    await run(v.id, 'ready_mark');
    await run(v.id, 'ready_clear');
    const p1 = await get(`/api/v1/visits/${v.id}/events?limit=2`);
    expect(p1.body.data.map((e: { type: string }) => e.type)).toEqual(['created', 'arrived']);
    expect(p1.body.meta.nextCursor).toBeTruthy();
    const p2 = await get(`/api/v1/visits/${v.id}/events?limit=2&cursor=${p1.body.meta.nextCursor}`);
    expect(p2.body.data.map((e: { type: string }) => e.type)).toEqual(['ready_marked', 'ready_cleared']);
    expect(p2.body.meta.nextCursor).toBeNull();
    expect((await get(`/api/v1/visits/${v.id}/events?limit=0`)).status).toBe(422);
  });

  it('security gets 403 and no session 401 on scheduling routes', async () => {
    expect((await t.http.get('/api/v1/visits').set({ ...CSRF_HEADERS, 'x-test-role': 'security', 'X-Device-Id': 'device-12345678' })).status).toBe(403);
    expect((await t.http.get('/api/v1/visits').set(CSRF_HEADERS)).status).toBe(401);
  });
});
