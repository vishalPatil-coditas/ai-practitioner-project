import { EventEmitter2 } from '@nestjs/event-emitter';
import { RequestContext } from '../../../src/common';
import { AdminModule, PrivacyService, RetentionPurgeJob } from '../../../src/modules/admin';
import { GateModule } from '../../../src/modules/gate';
import { candidateFactory, requirementFactory, userFactory, visitFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let admin: Awaited<ReturnType<typeof userFactory>>;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let phone = 0;
let testNo = 0;

const A = (role = 'admin') => ({ ...CSRF_HEADERS, 'x-test-role': role, 'x-test-user': admin.id });
const get = (u: string, role = 'admin') => t.http.get(u).set(A(role));
const post = (u: string, role = 'admin') => t.http.post(u).set(A(role));
const at = (hhmm: string, date = '2026-12-12') => new Date(`${date}T${hhmm}:00Z`);

async function visit(over: Record<string, unknown> = {}, cand: Record<string, unknown> = {}) {
  const c = await candidateFactory({ phone: `+91200${String(1000000 + ++phone)}`, ...cand });
  return visitFactory({ candidateId: c.id, requirementId: req.id, visitDate: new Date('2026-12-12'), ...over });
}
const sys = <T>(fn: () => Promise<T>) => t.app.get(RequestContext).runAsSystem('retention', clock.now(), fn, 'job:retention-purge:job1');

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([], { imports: [AdminModule, GateModule], withSettings: true, stubJobs: true });
  clock = t.clock as unknown as MutableClock;
});
afterAll(async () => { await t.app.close(); await closeDb(); });
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  clock.set('2026-12-12T05:00:00Z');
  clock.advance(++testNo * 70_000);
  admin = await userFactory({ role: 'admin' });
  req = await requirementFactory();
});

function settingsBody(over: Record<string, unknown> = {}) {
  return {
    passNumbers: Array.from({ length: 15 }, (_, i) => i + 1), graceMinutes: 15, retentionMonths: 6, officeDays: [1, 2, 3, 4, 5, 6],
    officeOpenTime: '09:00', officeCloseTime: '19:00', endOfDayTime: '19:30', passesFullAlertMinutes: 15,
    officeName: 'Our Office', officeAddress: 'Update in Admin → Settings', reportingInstructions: '', privacyNotice: 'We keep your data for 6 months.',
    inviteSubject: 'Interview on {{date}}', inviteBody: 'Dear {{candidateName}}, {{qrImage}} {{privacyNotice}}',
    cancellationSubject: 'Cancelled {{date}}', cancellationBody: 'Dear {{candidateName}}, cancelled. {{privacyNotice}}',
    ...over,
  };
}
const put = (body: object, version: number | string | null) => { const r = t.http.put('/api/v1/admin/settings').set(A()); return (version === null ? r : r.set('If-Match', `"${version}"`)).send(body); };

describe('settings', () => {
  it('public settings carry only the allow-listed fields for T/A/S; GET admin returns the row with ETag', async () => {
    const p = await get('/api/v1/settings/public', 'ta');
    expect(p.status).toBe(200);
    expect(Object.keys(p.body.data).sort()).toEqual(['endOfDayTime', 'graceMinutes', 'officeCloseTime', 'officeDays', 'officeName', 'officeOpenTime', 'passTotal']);
    const s = await t.http.get('/api/v1/settings/public').set({ ...A('security'), 'X-Device-Id': 'device-12345678' });
    expect(s.status).toBe(200);
    expect(JSON.stringify(p.body)).not.toMatch(/idleLock|inviteBody|retention/);
    const full = await get('/api/v1/admin/settings');
    expect(full.headers.etag).toBe('"1"');
    expect(full.body.data).toMatchObject({ version: 1, passNumbers: expect.any(Array) });
    expect((await get('/api/v1/admin/settings', 'ta')).status).toBe(403);
  });

  it('PUT: 428 without If-Match, 422 for bad formats, strict keys and bounds, 412 stale; order is 428 → 422 → 412 [rule 21]', async () => {
    expect((await put(settingsBody(), null)).status).toBe(428);
    for (const bad of ['*', '1', '', 'abc', '"-1"']) expect((await t.http.put('/api/v1/admin/settings').set({ ...A(), 'If-Match': bad }).send(settingsBody())).status).toBe(422);
    const bads: Record<string, unknown>[] = [
      { extra: 1 }, { id: 1 }, { version: 3 }, { idleLockMinutes: 5 }, { passNumbers: [] }, { passNumbers: [1, 1] }, { passNumbers: [0] }, { passNumbers: [10000] }, { passNumbers: Array.from({ length: 201 }, (_, i) => i + 1) },
      { graceMinutes: 241 }, { retentionMonths: 0 }, { retentionMonths: 121 }, { officeDays: [] }, { officeDays: [8] }, { officeDays: [1, 1] }, { passesFullAlertMinutes: 0 }, { passesFullAlertMinutes: 241 },
      { officeOpenTime: '19:00' }, { officeCloseTime: '19:45' }, { endOfDayTime: '18:00' }, { officeOpenTime: '9:00' }, { endOfDayTime: '24:00' },
      { officeName: '   ' }, { privacyNotice: '' }, { inviteBody: 'no privacy placeholder' }, { inviteSubject: 'Hi {{nope}}' }, { cancellationBody: 'x {{qrImage}} {{privacyNotice}}' }, { cancellationSubject: '' },
    ];
    for (const b of bads) expect((await put(settingsBody(b), 1)).status).toBe(422);
    const missing: Record<string, unknown> = settingsBody();
    delete missing.graceMinutes;
    expect((await put(missing, 1)).status).toBe(422);
    expect((await put(settingsBody({ graceMinutes: 20 }), 99)).status).toBe(412);
    expect((await put(settingsBody({ graceMinutes: 999 }), 99)).status).toBe(422); // invalid body beats a stale version
    expect((await put(settingsBody({ reportingInstructions: '' }), 1)).status).toBe(200); // optional field may be empty
  });

  it('PUT applies changes, bumps the version once, audits scalars as values and text as field names only, emits settings.updated; no-op changes nothing [R5, rule 5]', async () => {
    const seen: string[][] = [];
    t.app.get(EventEmitter2).on('settings.updated', (e: { changedFields?: string[] }) => { if (e.changedFields) seen.push(e.changedFields); });
    const r = await put(settingsBody({ graceMinutes: 20, inviteBody: 'Hello {{candidateName}} {{qrImage}} {{privacyNotice}}', officeDays: [1, 2, 3] }), 1);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ graceMinutes: 20, version: 2, updatedById: admin.id, officeDays: [1, 2, 3] });
    const a = await getDb().auditLog.findFirstOrThrow({ where: { action: 'settings.updated', entityId: '1', actorKind: 'user' } });
    expect(a.before).toMatchObject({ graceMinutes: 0, officeDays: [1, 2, 3, 4, 5, 6, 7] });
    expect(a.after).toMatchObject({ graceMinutes: 20, officeDays: [1, 2, 3] });
    expect(JSON.stringify({ ...a, id: String(a.id) })).not.toContain('Hello {{candidateName}}');
    expect((a.meta as { changedFields: string[] }).changedFields).toEqual(expect.arrayContaining(['graceMinutes', 'officeDays', 'inviteBody']));
    await new Promise((res) => setTimeout(res, 100));
    expect(seen).toHaveLength(1);
    const before = await getDb().auditLog.count({ where: { action: 'settings.updated' } });
    const same = await put(settingsBody({ graceMinutes: 20, inviteBody: 'Hello {{candidateName}} {{qrImage}} {{privacyNotice}}', officeDays: [3, 2, 1] }), 2);
    expect(same.status).toBe(200);
    expect(same.body.data.version).toBe(2);
    expect(await getDb().auditLog.count({ where: { action: 'settings.updated' } })).toBe(before);
  });

  it('pass list changes sync the pool: new numbers free, removed ones inactive (a held one stays in_use), re-adding reactivates the same row [E8, ADMIN-Q13]', async () => {
    const holder = await visit({ status: 'inside', arrivedAt: at('04:00'), firstArrivedAt: at('04:00'), admittedAt: at('04:10'), firstAdmittedAt: at('04:10'), passNumber: 5 });
    await getDb().pass.update({ where: { number: 5 }, data: { state: 'in_use', currentVisitId: holder.id } });
    const r1 = await put(settingsBody({ passNumbers: [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] }), 1);
    expect(r1.status).toBe(200);
    expect(r1.body.data.passNumbers).toHaveLength(15);
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 16 } })).toMatchObject({ state: 'free', active: true });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 5 } })).toMatchObject({ active: false, state: 'in_use', currentVisitId: holder.id });
    const r2 = await put(settingsBody({ passNumbers: Array.from({ length: 15 }, (_, i) => i + 1) }), 2);
    expect(r2.status).toBe(200);
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 5 } })).toMatchObject({ active: true, state: 'in_use', currentVisitId: holder.id });
    expect(await getDb().pass.count({ where: { number: 5 } })).toBe(1);
    expect(await getDb().auditLog.count({ where: { action: 'pass.pool_synced' } })).toBe(3);
  });
});

describe('visit corrections [T15]', () => {
  const correct = (id: string, version: number | null, body: object, role = 'admin') => { const r = post(`/api/v1/admin/visits/${id}/correct`, role); return (version === null ? r : r.set('If-Match', `"${version}"`)).send(body); };

  it('moves an arrived visit to inside with a free pass; to exited releases it with an outcome; reason ≥ 10; unknown keys 422; 428 without If-Match', async () => {
    const v = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00') });
    expect((await correct(v.id, null, { reason: 'Guard forgot to admit', set: { status: 'inside' } })).status).toBe(428);
    expect((await correct(v.id, v.version, { reason: 'short', set: { status: 'inside' } })).status).toBe(422);
    expect((await correct(v.id, v.version, { reason: 'Guard forgot to admit', set: { status: 'inside', visitDate: '2026-12-13' } })).status).toBe(422);
    expect((await correct(v.id, v.version, { reason: 'Guard forgot to admit', set: { status: 'inside', admittedAt: '2026-12-12T10:00:00+05:30' } })).body.error.code).toBe('CORRECTION_INVALID'); // no passNumber
    const ok = await correct(v.id, v.version, { reason: 'Guard forgot to admit', set: { status: 'inside', admittedAt: '2026-12-12T10:05:00+05:30', passNumber: 4 } });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'inside', passNumber: 4, currentPassNumber: 4, backEntered: false });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 4 } })).toMatchObject({ state: 'in_use', currentVisitId: v.id });
    const ev = await getDb().visitEvent.findFirstOrThrow({ where: { visitId: v.id, type: 'corrected' } });
    expect(ev.reason).toBe('Guard forgot to admit');
    expect(ev.backEntered).toBe(false);
    expect((await correct(v.id, ok.body.data.version, { reason: 'Left already, fix it', set: { status: 'exited', exitedAt: '2026-12-12T10:20:00+05:30' } })).body.error.code).toBe('CORRECTION_INVALID'); // passOutcome required
    const out = await correct(v.id, ok.body.data.version, { reason: 'Left already, fix it', set: { status: 'exited', exitedAt: '2026-12-12T10:20:00+05:30', passOutcome: 'lost' } });
    expect(out.status).toBe(200);
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 4 } })).toMatchObject({ state: 'blocked', blockedReason: 'lost' });
    expect(await getDb().auditLog.count({ where: { action: 'pass.blocked' } })).toBe(1);
  });

  it('pass errors: blocked, in use, unknown; a pass outcome without a release is rejected; a no-op correction changes nothing; rescheduled cannot be corrected', async () => {
    await getDb().pass.update({ where: { number: 2 }, data: { state: 'blocked', blockedReason: 'lost' } });
    const a = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00') });
    const b = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00') });
    const to = (n: number) => ({ reason: 'Fixing the record', set: { status: 'inside', admittedAt: '2026-12-12T10:05:00+05:30', passNumber: n } });
    expect((await correct(a.id, a.version, to(2))).body.error.code).toBe('PASS_BLOCKED');
    expect((await correct(a.id, a.version, to(99))).body.error.code).toBe('PASS_INVALID');
    await correct(a.id, a.version, to(3));
    expect((await correct(b.id, b.version, to(3))).body.error.code).toBe('PASS_IN_USE');
    expect(await getDb().visit.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ status: 'arrived_waiting', version: b.version });
    expect((await correct(b.id, b.version, { reason: 'Fixing the record', set: { passOutcome: 'lost' } })).body.error.code).toBe('CORRECTION_INVALID');
    const noop = await correct(b.id, b.version, { reason: 'Fixing the record', set: { status: 'arrived_waiting' } });
    expect(noop.status).toBe(200);
    expect(noop.body.data.version).toBe(b.version);
    expect(await getDb().visitEvent.count({ where: { visitId: b.id, type: 'corrected' } })).toBe(0);
    const r = await visit({ status: 'rescheduled', qrInvalidatedAt: new Date() });
    expect((await correct(r.id, r.version, { reason: 'Fixing the record', set: { status: 'scheduled' } })).body.error.code).toBe('CORRECTION_INVALID');
    expect((await correct(b.id, 99, { reason: 'Fixing the record', set: { status: 'cancelled' } })).status).toBe(412);
    expect((await correct(b.id, b.version, { reason: 'Fixing the record', set: { status: 'cancelled' } }, 'ta')).status).toBe(403);
  });

  it('unblock: blocked → free only (409 otherwise), note masked, audit row; a removed pass becomes free but stays inactive', async () => {
    await getDb().pass.update({ where: { number: 3 }, data: { state: 'blocked', blockedReason: 'not_returned', active: false } });
    const r = await post('/api/v1/admin/passes/3/unblock').send({ note: 'found at lift call 9000011122' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ number: 3, state: 'free', active: false });
    expect((await getDb().auditLog.findFirstOrThrow({ where: { action: 'pass.unblocked' } })).reason).toBe('found at lift call [masked]');
    expect((await post('/api/v1/admin/passes/3/unblock').send({})).body.error.code).toBe('INVALID_TRANSITION');
    expect((await post('/api/v1/admin/passes/abc/unblock').send({})).status).toBe(404);
    expect((await post('/api/v1/admin/passes/999/unblock').send({})).status).toBe(404);
    expect((await post('/api/v1/admin/passes/1/unblock', 'ta').send({})).status).toBe(403);
  });
});

describe('privacy', () => {
  it('on-request anonymisation scrubs the candidate, visits, notes, emails and linked walk-ins; blocked by upcoming visits; idempotent [rule 19]', async () => {
    const c = await candidateFactory({ name: 'Priya Sharma', email: 'priya@example.test', phone: '+919911000001' });
    const past = await visit({ visitDate: new Date('2026-12-01'), slotStart: at('05:00', '2026-12-01'), status: 'exited', arrivedAt: at('04:00', '2026-12-01'), firstArrivedAt: at('04:00', '2026-12-01'), exitedAt: at('05:00', '2026-12-01'), notes: 'secret', panelText: 'Panel X' }, {});
    await getDb().visit.update({ where: { id: past.id }, data: { candidateId: c.id, phoneE164: c.phone } });
    await getDb().contactNote.create({ data: { visitId: past.id, authorId: admin.id, outcome: 'other', note: 'called her mobile' } });
    await getDb().emailMessage.create({ data: { visitId: past.id, kind: 'invite', toEmail: 'priya@example.test', subject: 'Hello Priya', status: 'sent', provider: 'smtp', lastError: 'x@y.z' } });
    await getDb().unscheduledArrival.create({ data: { visitDate: new Date('2026-12-01'), name: 'Priya', phone: '+919911000001', status: 'added', resolvedVisitId: past.id, recordedById: admin.id } });
    const upcoming = await visit({ visitDate: new Date('2026-12-14'), slotStart: at('05:00', '2026-12-14') });
    await getDb().visit.update({ where: { id: upcoming.id }, data: { candidateId: c.id, phoneE164: null } });
    const body = { reason: 'Data deletion request from candidate' };
    const blocked = await post(`/api/v1/admin/candidates/${c.id}/anonymise`).send(body);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details).toEqual({ reason: 'ACTIVE_VISITS' });
    await getDb().visit.update({ where: { id: upcoming.id }, data: { status: 'cancelled', qrInvalidatedAt: new Date() } });
    expect((await post(`/api/v1/admin/candidates/${c.id}/anonymise`).send(body)).status).toBe(204);
    expect(await getDb().candidate.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ name: 'Anonymised', email: null, phone: null });
    expect(await getDb().visit.findUniqueOrThrow({ where: { id: past.id } })).toMatchObject({ notes: null, panelText: null, qrToken: null, status: 'exited' });
    expect((await getDb().contactNote.findFirstOrThrow({ where: { visitId: past.id } })).note).toBeNull();
    expect(await getDb().emailMessage.findFirstOrThrow({ where: { visitId: past.id } })).toMatchObject({ toEmail: null, subject: null, lastError: null, status: 'sent' });
    expect(await getDb().unscheduledArrival.findFirstOrThrow()).toMatchObject({ name: null, phone: null });
    const audit = await getDb().auditLog.findMany({ where: { action: 'candidate.anonymised' } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toMatch(/Priya|priya@/);
    expect((await post(`/api/v1/admin/candidates/${c.id}/anonymise`).send(body)).status).toBe(204);
    expect(await getDb().auditLog.count({ where: { action: 'candidate.anonymised' } })).toBe(1);
    expect((await post(`/api/v1/admin/candidates/${c.id}/anonymise`).send({ reason: 'short' })).status).toBe(422);
    expect((await post('/api/v1/admin/candidates/abc/anonymise').send(body)).status).toBe(404);
    expect((await post('/api/v1/admin/candidates/3f2504e0-4f89-41d3-9a0c-0305e82c3301/anonymise').send(body)).status).toBe(404);
  });

  it('retention: anonymises only old terminal visits, skips live and pass-holding ones, keeps a candidate with newer visits, writes exactly one retention.run row per run [rules 15–17]', async () => {
    await getDb().$executeRaw`UPDATE "Settings" SET "retentionMonths" = 6 WHERE "id" = 1`;
    t.app.get(EventEmitter2).emit('settings.updated', {});
    const old1 = await visit({ visitDate: new Date('2026-05-01'), slotStart: at('05:00', '2026-05-01'), status: 'exited', arrivedAt: at('04:00', '2026-05-01'), firstArrivedAt: at('04:00', '2026-05-01'), exitedAt: at('05:00', '2026-05-01'), notes: 'n1' }, { name: 'Old One', email: 'old1@example.test' });
    const old2 = await visit({ visitDate: new Date('2026-04-01'), slotStart: at('05:00', '2026-04-01'), status: 'cancelled', qrInvalidatedAt: new Date() }, { name: 'Old Two', email: 'old2@example.test' });
    const liveOld = await visit({ visitDate: new Date('2026-03-01'), slotStart: at('05:00', '2026-03-01'), status: 'inside', arrivedAt: at('04:00', '2026-03-01'), firstArrivedAt: at('04:00', '2026-03-01'), admittedAt: at('04:10', '2026-03-01'), firstAdmittedAt: at('04:10', '2026-03-01'), passNumber: 7 }, { name: 'Live Old', email: 'live@example.test' });
    await getDb().pass.update({ where: { number: 7 }, data: { state: 'in_use', currentVisitId: liveOld.id } });
    const recent = await visit({ visitDate: new Date('2026-11-01'), slotStart: at('05:00', '2026-11-01') }, { name: 'Recent', email: 'recent@example.test' });
    const shared = await candidateFactory({ name: 'Shared', email: 'shared@example.test' });
    const oldShared = await visit({ visitDate: new Date('2026-02-01'), slotStart: at('05:00', '2026-02-01'), status: 'exited', exitedAt: at('05:00', '2026-02-01'), arrivedAt: at('04:00', '2026-02-01'), firstArrivedAt: at('04:00', '2026-02-01'), notes: 'shared note' });
    const newShared = await visit({ visitDate: new Date('2026-12-20'), slotStart: at('05:00', '2026-12-20') });
    await getDb().visit.updateMany({ where: { id: { in: [oldShared.id, newShared.id] } }, data: { candidateId: shared.id } });

    const before = await getDb().visitEvent.count();
    const r = await sys(() => t.app.get(PrivacyService).runRetention({ trigger: 'scheduled', jobId: 'job1' }));
    expect(r).toMatchObject({ anonymisedVisits: 3, skipped: 1, skippedVisits: [{ id: liveOld.id, status: 'inside' }] });
    expect((await getDb().candidate.findUniqueOrThrow({ where: { id: old1.candidateId } })).name).toBe('Anonymised');
    expect((await getDb().candidate.findUniqueOrThrow({ where: { id: old2.candidateId } })).name).toBe('Anonymised');
    expect((await getDb().candidate.findUniqueOrThrow({ where: { id: liveOld.candidateId } })).name).toBe('Live Old');
    expect((await getDb().candidate.findUniqueOrThrow({ where: { id: recent.candidateId } })).name).toBe('Recent');
    expect((await getDb().candidate.findUniqueOrThrow({ where: { id: shared.id } })).name).toBe('Shared'); // newer visit keeps the candidate
    expect(await getDb().visit.findUniqueOrThrow({ where: { id: oldShared.id } })).toMatchObject({ notes: null, qrToken: null });
    expect(await getDb().visit.findUniqueOrThrow({ where: { id: old1.id } })).toMatchObject({ status: 'exited', exitedAt: at('05:00', '2026-05-01') }); // status and timings kept
    expect(await getDb().visitEvent.count()).toBe(before); // no events appended
    const rows = await getDb().auditLog.findMany({ where: { action: 'retention.run' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorKind: 'system', entityType: 'system', requestId: 'job:retention-purge:job1' });
    expect(rows[0]!.meta).toMatchObject({ trigger: 'scheduled', counts: { anonymised: 3, skipped: 1, candidates: 2 } });
    await sys(() => t.app.get(PrivacyService).runRetention({ trigger: 'scheduled', jobId: 'job1' })); // retry of the same job writes no second row
    expect(await getDb().auditLog.count({ where: { action: 'retention.run' } })).toBe(1);
    await sys(() => t.app.get(PrivacyService).runRetention({ trigger: 'manual', requestedById: admin.id, jobId: 'job2' }));
    const manual = await getDb().auditLog.findFirstOrThrow({ where: { action: 'retention.run' }, orderBy: { id: 'desc' } });
    expect(manual).toMatchObject({ actorKind: 'user', actorId: admin.id, actorRole: 'admin' });
    expect((manual.meta as { counts: { anonymised: number } }).counts.anonymised).toBe(0);
  });

  it('retention cut-off uses calendar months; the manual run endpoint answers 202 and refuses other keys', async () => {
    const svc = t.app.get(PrivacyService);
    expect(svc.cutoff('2026-12-12', 6)).toBe('2026-06-12');
    expect(svc.cutoff('2026-03-31', 1)).toBe('2026-02-28');
    expect(svc.cutoff('2026-01-15', 2)).toBe('2025-11-15');
    expect((await post('/api/v1/admin/retention/run', 'ta').send({})).status).toBe(403);
    const r = await post('/api/v1/admin/retention/run').send({});
    expect(r.status).toBe(202);
    expect(r.body.data).toEqual({ queued: true, jobId: 'stub' });
    expect((await post('/api/v1/admin/retention/run').send({ x: 1 })).status).toBe(429); // 2 per minute per caller
    clock.advance(61_000);
    expect((await post('/api/v1/admin/retention/run').send({ x: 1 })).status).toBe(422);
    void RetentionPurgeJob;
  });
});

describe('GET /admin/audit', () => {
  it('serves the feed to Admin only, with filters and a cursor, and writes nothing', async () => {
    const c = await candidateFactory();
    const v = await visit({ status: 'arrived_waiting', arrivedAt: at('04:00'), firstArrivedAt: at('04:00') });
    await post(`/api/v1/admin/visits/${v.id}/correct`).set('If-Match', `"${v.version}"`).send({ reason: 'Fixing the record', set: { status: 'inside', admittedAt: '2026-12-12T10:05:00+05:30', passNumber: 4 } });
    await put(settingsBody({ graceMinutes: 30 }), 1);
    void c;
    const feed = await get('/api/v1/admin/audit?limit=2');
    expect(feed.status).toBe(200);
    expect(feed.body.data).toHaveLength(2);
    expect(feed.body.meta.nextCursor).toBeTruthy();
    expect(feed.body.data[0]).toHaveProperty('actor.displayName');
    const filtered = await get('/api/v1/admin/audit?source=visit_event&action=visit.corrected');
    expect(filtered.body.data).toHaveLength(1);
    expect(filtered.body.data[0]).toMatchObject({ source: 'visit_event', action: 'visit.corrected', reason: 'Fixing the record' });
    expect((await get('/api/v1/admin/audit?action=Bad')).status).toBe(422);
    expect((await get('/api/v1/admin/audit', 'ta')).status).toBe(403);
    const n = await getDb().auditLog.count();
    await get('/api/v1/admin/audit');
    expect(await getDb().auditLog.count()).toBe(n);
  });
});
