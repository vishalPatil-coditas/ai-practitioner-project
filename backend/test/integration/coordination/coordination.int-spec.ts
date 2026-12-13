/* eslint-disable @typescript-eslint/no-explicit-any -- domain event payloads are asserted structurally */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EventBus, RequestContext } from '../../../src/common';
import { CoordinationModule, LateCheckJob } from '../../../src/modules/coordination';
import { GateModule, GateService } from '../../../src/modules/gate';
import { candidateFactory, requirementFactory, settingsFactory, userFactory, visitFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let ta: Awaited<ReturnType<typeof userFactory>>;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let phone = 0;
const seen: { name: string; payload: Record<string, any> }[] = [];

const H = () => ({ ...CSRF_HEADERS, 'x-test-role': 'ta', 'x-test-user': ta.id });
const get = (u: string) => t.http.get(u).set(H());
const post = (u: string) => t.http.post(u).set(H());
const slot = (hhmm: string, date = '2026-12-12') => `${date}T${hhmm}:00+05:30`;
const at = (hhmm: string, date = '2026-12-12') => new Date(`${date}T${hhmm}:00Z`);

async function visit(over: Record<string, unknown> = {}, cand: Record<string, unknown> = {}) {
  const c = await candidateFactory({ phone: `+91500${String(1000000 + ++phone)}`, ...cand });
  return visitFactory({ candidateId: c.id, requirementId: req.id, ...over });
}
const dto = async (id: string) => (await get(`/api/v1/visits/${id}`)).body.data;

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([], { imports: [CoordinationModule, GateModule], withSettings: true, stubJobs: true });
  clock = t.clock as unknown as MutableClock;
  const emitter = t.app.get(EventEmitter2);
  for (const name of ['visit.ready_changed', 'visit.late_flagged', 'visit.no_show_confirmed', 'visit.no_show_undone', 'visit.pulled_forward', 'visit.contact_noted']) {
    emitter.on(name, (payload: Record<string, any>) => seen.push({ name, payload }));
  }
});
afterAll(async () => { await t.app.close(); await closeDb(); });
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  clock.set('2026-12-12T04:30:00Z'); // 10:00 IST Saturday
  seen.length = 0;
  ta = await userFactory({ role: 'ta' });
  req = await requirementFactory();
});

describe('ready flag', () => {
  it('mark sets readyAt once (queue position kept), re-mark is a no-op, unmark keeps readyAt, idempotent [C-1..C-3]', async () => {
    const v = await visit();
    const m1 = await post(`/api/v1/visits/${v.id}/ready`).send();
    expect(m1.status).toBe(200);
    expect(m1.body.data).toMatchObject({ ready: true, version: v.version + 1 });
    const readyAt = m1.body.data.readyAt;
    clock.advance(60_000);
    const m2 = await post(`/api/v1/visits/${v.id}/ready`).send();
    expect(m2.body.data).toMatchObject({ ready: true, readyAt, version: v.version + 1 });
    const u1 = await t.http.delete(`/api/v1/visits/${v.id}/ready`).set(H());
    expect(u1.body.data).toMatchObject({ ready: false, readyAt });
    const u2 = await t.http.delete(`/api/v1/visits/${v.id}/ready`).set(H());
    expect(u2.body.data.version).toBe(u1.body.data.version);
    await t.app.get(EventBus).idle();
    expect(seen.filter((s) => s.name === 'visit.ready_changed').map((s) => s.payload.ready)).toEqual([true, false]);
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: { in: ['ready_marked', 'ready_cleared'] } } })).toBe(2);
    clock.advance(60_000);
    const m3 = await post(`/api/v1/visits/${v.id}/ready`).send();
    expect(new Date(m3.body.data.readyAt).getTime()).toBeGreaterThan(new Date(readyAt).getTime());
  });

  it('only scheduled/arrived_waiting visits of today; stale If-Match 412; unknown key 422; malformed id 404', async () => {
    const other = await visit({ visitDate: new Date('2026-12-14'), slotStart: at('05:00', '2026-12-14') });
    expect((await post(`/api/v1/visits/${other.id}/ready`).send()).body.error.code).toBe('VISIT_NOT_TODAY');
    const inside = await visit({ status: 'inside', admittedAt: at('04:00'), firstAdmittedAt: at('04:00'), passNumber: 1, arrivedAt: at('03:50'), firstArrivedAt: at('03:50') });
    expect((await post(`/api/v1/visits/${inside.id}/ready`).send()).body.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { status: 'inside' } });
    const v = await visit();
    expect((await post(`/api/v1/visits/${v.id}/ready`).set('If-Match', '"99"').send()).status).toBe(412);
    expect((await post(`/api/v1/visits/${v.id}/ready`).send({ x: 1 })).status).toBe(422);
    expect((await post('/api/v1/visits/abc/ready').send()).status).toBe(404);
    const pre = await post(`/api/v1/visits/${v.id}/ready`).set('If-Match', `"${v.version}"`).send();
    expect(pre.status).toBe(200); // pre-marking a not-yet-arrived candidate is allowed
  });
});

describe('late-check job', () => {
  it('flags due scheduled visits of today at slot + grace, once, with events and one domain event each [C-5, C-6]', async () => {
    await settingsFactory({ graceMinutes: 15 });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    const due = await visit({ slotStart: at('03:30') }); // 09:00 IST; due at 09:15
    const notYet = await visit({ slotStart: at('04:20') }); // 09:50 IST; due 10:05
    const job = t.app.get(LateCheckJob);
    const run = () => t.app.get(RequestContext).runAsSystem('late-check', clock.now(), () => job.run(), 'job:late-check:1');
    expect(await run()).toEqual([due.id]);
    expect(await run()).toEqual([]);
    clock.set('2026-12-12T04:35:00Z'); // 10:05 IST: threshold reached exactly
    expect(await run()).toEqual([notYet.id]);
    await t.app.get(EventBus).idle();
    expect(seen.filter((s) => s.name === 'visit.late_flagged').map((s) => s.payload.ref.visitId).sort()).toEqual([due.id, notYet.id].sort());
    const row = await getDb().visit.findUniqueOrThrow({ where: { id: due.id } });
    expect(row).toMatchObject({ late: true, version: due.version + 1 });
    expect(row.lateAt).toEqual(new Date('2026-12-12T04:30:00Z'));
    expect((await getDb().visitEvent.findFirstOrThrow({ where: { visitId: due.id, type: 'late_flagged' } })).actorKind).toBe('system');
  });

  it('does nothing on non-office days, for other dates, for arrived visits, or when the threshold is after midnight [C-8]', async () => {
    await settingsFactory({ graceMinutes: 15, officeDays: [1, 2, 3, 4, 5] }); // Saturday off
    t.app.get(EventEmitter2).emit('settings.updated', {});
    await visit({ slotStart: at('03:30') });
    const job = t.app.get(LateCheckJob);
    const run = () => t.app.get(RequestContext).runAsSystem('late-check', clock.now(), () => job.run(), 'job:late-check:2');
    expect(await run()).toEqual([]);
    await settingsFactory({ officeDays: [1, 2, 3, 4, 5, 6, 7] });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    const arrived = await visit({ status: 'arrived_waiting', arrivedAt: at('03:40'), firstArrivedAt: at('03:40'), slotStart: at('03:30') });
    const tomorrow = await visit({ visitDate: new Date('2026-12-13'), slotStart: at('03:30', '2026-12-13') });
    const flagged = await run();
    expect(flagged).not.toContain(arrived.id);
    expect(flagged).not.toContain(tomorrow.id);
    clock.set('2026-12-12T18:40:00Z'); // 00:10 IST on the 13th: a 23:55 slot's threshold fell after midnight
    const late = await visit({ visitDate: new Date('2026-12-12'), slotStart: at('18:25') });
    expect(await run()).not.toContain(late.id);
  });

  it('a slot moved later clears the flag; raising grace never clears flags already set [C-7]', async () => {
    await settingsFactory({ graceMinutes: 15 });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    const v = await visit({ slotStart: at('03:30') });
    const job = t.app.get(LateCheckJob);
    await t.app.get(RequestContext).runAsSystem('late-check', clock.now(), () => job.run(), 'job:late-check:3');
    await settingsFactory({ graceMinutes: 120 });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).late).toBe(true);
    const cur = await dto(v.id);
    const r = await t.http.patch(`/api/v1/visits/${v.id}`).set({ ...H(), 'If-Match': `"${cur.version}"` }).send({ slotStart: slot('16:00') });
    expect(r.body.data).toMatchObject({ late: false, lateAt: null });
  });
});

describe('no-show', () => {
  it('requires late; precedence not-today → status → not_late; undo needs a reason and keeps late; ready cleared [C-9, C-11]', async () => {
    const v = await visit({ ready: true, readyAt: at('04:00') });
    const notLate = await post(`/api/v1/visits/${v.id}/no-show`).send({});
    expect(notLate.body.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'not_late' } });
    const other = await visit({ visitDate: new Date('2026-12-14'), slotStart: at('05:00', '2026-12-14') });
    expect((await post(`/api/v1/visits/${other.id}/no-show`).send({})).body.error.code).toBe('VISIT_NOT_TODAY');
    const arrived = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00') });
    expect((await post(`/api/v1/visits/${arrived.id}/no-show`).send({})).body.error.details).toEqual({ status: 'arrived_waiting' });
    await getDb().visit.update({ where: { id: v.id }, data: { late: true, lateAt: new Date() } });
    expect((await post(`/api/v1/visits/${v.id}/no-show`).send({ note: '   ' })).status).toBe(422);
    const ok = await post(`/api/v1/visits/${v.id}/no-show`).send({ note: 'phone off' });
    expect(ok.body.data).toMatchObject({ status: 'no_show', ready: false, late: true });
    expect((await getDb().visitEvent.findFirstOrThrow({ where: { visitId: v.id, type: 'no_show_confirmed' } })).reason).toBe('phone off');
    expect((await post(`/api/v1/visits/${v.id}/no-show/undo`).send({ reason: 'ok' })).status).toBe(422);
    const undo = await post(`/api/v1/visits/${v.id}/no-show/undo`).send({ reason: 'They reached the gate' });
    expect(undo.body.data).toMatchObject({ status: 'scheduled', noShowAt: null, late: true });
    await t.app.get(EventBus).idle();
    expect(seen.map((s) => s.name).filter((n) => n.startsWith('visit.no_show'))).toEqual(['visit.no_show_confirmed', 'visit.no_show_undone']);
  });

  it('racing with the gate arrive: exactly one wins [C-10]', async () => {
    const v = await visit({ late: true, lateAt: new Date() });
    const sec = await userFactory({ role: 'security' });
    const arrive = t.app.get(RequestContext).run({ requestId: 'r', actor: { kind: 'user', id: sec.id, role: 'security' }, deviceId: 'device-12345678', startedAt: clock.now() }, () => t.app.get(GateService).arrive(v.id));
    const [a, n] = await Promise.allSettled([arrive, post(`/api/v1/visits/${v.id}/no-show`).send({})]);
    const noShowOk = n.status === 'fulfilled' && (n.value as { status: number }).status === 200;
    expect([a.status === 'fulfilled', noShowOk].filter(Boolean)).toHaveLength(1);
  });
});

describe('pull-forward', () => {
  it('suggests later, not-ready scheduled visits of the same requirement with their last contact outcome [C-13]', async () => {
    const target = await visit({ slotStart: at('04:30') });
    const later1 = await visit({ slotStart: at('06:00') });
    const later2 = await visit({ slotStart: at('05:00') });
    await visit({ slotStart: at('03:00') }); // earlier
    await visit({ slotStart: at('07:00'), ready: true, readyAt: at('04:00') }); // ready
    await visit({ slotStart: at('08:00'), requirementId: (await requirementFactory()).id }); // other requirement
    await visit({ slotStart: at('08:30') }, { anonymisedAt: new Date() }); // anonymised
    await getDb().contactNote.create({ data: { visitId: later2.id, authorId: ta.id, outcome: 'declined_earlier_slot' } });
    const r = await get(`/api/v1/visits/${target.id}/pull-forward-suggestions`);
    expect(r.body.data.map((x: { visit: { id: string } }) => x.visit.id)).toEqual([later2.id, later1.id]);
    expect(r.body.data[0].lastContactOutcome).toBe('declined_earlier_slot');
    expect((await get(`/api/v1/visits/${target.id}/pull-forward-suggestions?limit=1`)).body.data).toHaveLength(1);
    for (const bad of ['0', '51', 'abc']) expect((await get(`/api/v1/visits/${target.id}/pull-forward-suggestions?limit=${bad}`)).status).toBe(422);
    const tomorrow = await visit({ visitDate: new Date('2026-12-14'), slotStart: at('05:00', '2026-12-14') });
    expect((await get(`/api/v1/visits/${tomorrow.id}/pull-forward-suggestions`)).body.error.code).toBe('VISIT_NOT_TODAY');
  });

  it('applies: If-Match required, earlier and not in the past, ready target rejected, slotEnd shifts, replacesVisitId validated, event + domain event carry notifyCandidate [C-15..C-17]', async () => {
    const v = await visit({ slotStart: at('08:30'), slotEnd: at('09:30') });
    const pf = (b: object, version: number | null = v.version) => { const r = post(`/api/v1/visits/${v.id}/pull-forward`); return (version === null ? r : r.set('If-Match', `"${version}"`)).send(b); };
    expect((await pf({ slotStart: slot('14:30') }, null)).status).toBe(428);
    expect((await pf({ slotStart: slot('14:30') }, 99)).status).toBe(412);
    expect((await pf({ slotStart: slot('15:00') })).body.error.code).toBe('SLOT_NOT_EARLIER'); // 15:00 IST = 09:30Z, later than 14:00 IST
    expect((await pf({ slotStart: slot('09:00') })).status).toBe(422); // before now (10:00)
    expect((await pf({ slotStart: slot('11:00', '2026-12-13') })).status).toBe(422);
    expect((await pf({ slotStart: slot('11:00'), slotEnd: slot('10:30') })).status).toBe(422);
    expect((await pf({ slotStart: slot('11:00'), replacesVisitId: v.id })).status).toBe(422);
    const ok = await pf({ slotStart: slot('11:00'), notifyCandidate: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ slotStart: expect.stringContaining('T11:00:00'), slotEnd: expect.stringContaining('T12:00:00'), version: v.version + 1 });
    await t.app.get(EventBus).idle();
    expect(seen.find((s) => s.name === 'visit.pulled_forward')!.payload).toMatchObject({ notifyCandidate: true, ref: { visitId: v.id } });
    const ev = await getDb().visitEvent.findFirstOrThrow({ where: { visitId: v.id, type: 'pulled_forward' } });
    expect(ev.data).toMatchObject({ changedFields: ['slotStart', 'slotEnd'] });
    const ready = await visit({ slotStart: at('08:30'), ready: true, readyAt: at('04:00') });
    expect((await post(`/api/v1/visits/${ready.id}/pull-forward`).set('If-Match', `"${ready.version}"`).send({ slotStart: slot('11:00') })).body.error.details).toMatchObject({ reason: 'READY' });
    const nos = await visit({ status: 'no_show', noShowAt: at('04:00'), late: true, slotStart: at('04:00') });
    const target = await visit({ slotStart: at('09:30') });
    const withReplace = await post(`/api/v1/visits/${target.id}/pull-forward`).set('If-Match', `"${target.version}"`).send({ slotStart: slot('11:00'), replacesVisitId: nos.id });
    expect(withReplace.status).toBe(200);
    expect((await getDb().visitEvent.findFirstOrThrow({ where: { visitId: target.id, type: 'pulled_forward' } })).data).toMatchObject({ replacesVisitId: nos.id });
  });
});

describe('contact notes', () => {
  it('creates a note, bumps the version, emits contact_noted, keeps text out of VisitEvent, newest first [C-18..C-20]', async () => {
    const v = await visit();
    const r = await post(`/api/v1/visits/${v.id}/contact-notes`).send({ outcome: 'running_late', etaMinutes: 20, note: 'stuck in traffic' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ outcome: 'running_late', etaMinutes: 20, note: 'stuck in traffic', author: { id: ta.id } });
    expect((await dto(v.id)).version).toBe(v.version + 1);
    expect((await dto(v.id)).lastContactOutcome).toBe('running_late');
    await t.app.get(EventBus).idle();
    expect(seen.find((s) => s.name === 'visit.contact_noted')!.payload.ref).toMatchObject({ visitId: v.id, version: v.version + 1 });
    const ev = await getDb().visitEvent.findFirstOrThrow({ where: { visitId: v.id, type: 'contact_noted' } });
    expect(JSON.stringify(ev.data)).not.toContain('traffic');
    clock.advance(1000);
    await post(`/api/v1/visits/${v.id}/contact-notes`).send({ outcome: 'not_reachable' });
    expect((await get(`/api/v1/visits/${v.id}/contact-notes`)).body.data.map((n: { outcome: string }) => n.outcome)).toEqual(['not_reachable', 'running_late']);
  });

  it('validates: eta only with running_late (1–480), note required for other, whitespace-only rejected, unknown keys 422; anonymised candidate 409 and notes read [removed]', async () => {
    const v = await visit();
    const add = (b: object) => post(`/api/v1/visits/${v.id}/contact-notes`).send(b);
    expect((await add({ outcome: 'withdrawn', etaMinutes: 10 })).status).toBe(422);
    expect((await add({ outcome: 'running_late', etaMinutes: 0 })).status).toBe(422);
    expect((await add({ outcome: 'running_late', etaMinutes: 481 })).status).toBe(422);
    expect((await add({ outcome: 'other' })).status).toBe(422);
    expect((await add({ outcome: 'withdrawn', note: '   ' })).status).toBe(422);
    expect((await add({ outcome: 'bogus' })).status).toBe(422);
    expect((await add({ outcome: 'withdrawn', extra: 1 })).status).toBe(422);
    expect((await add({ outcome: 'running_late', etaMinutes: 480 })).status).toBe(201);
    await add({ outcome: 'other', note: 'called the recruiter' });
    await getDb().candidate.update({ where: { id: (await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).candidateId }, data: { anonymisedAt: new Date(), name: 'Anonymised', email: null, phone: null } });
    const blocked = await add({ outcome: 'withdrawn' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details).toEqual({ reason: 'ANONYMISED' });
    const list = (await get(`/api/v1/visits/${v.id}/contact-notes`)).body.data;
    expect(list).toHaveLength(2);
    expect(list.find((n: { outcome: string }) => n.outcome === 'other').note).toBe('[removed]');
    expect((await get('/api/v1/visits/abc/contact-notes')).status).toBe(404);
  });
});
