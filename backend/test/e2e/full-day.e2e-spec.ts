import { JobsService } from '../../src/modules/jobs';
import { closeDb, getDb, resetDb, waitFor } from '../support/db';
import { createE2eApp } from '../support/e2e-app';
import { qrTokenOf } from '../support/qr-token';
import type { MutableClock } from '../support/http-app';

type Env = Awaited<ReturnType<typeof createE2eApp>>;
let e: Env;
let clock: MutableClock;

beforeAll(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  e = await createE2eApp();
  clock = e.clock as unknown as MutableClock;
});
afterAll(async () => { await e.app.close(); await closeDb(); });

const slot = (hhmm: string, date = '2026-12-12') => `${date}T${hhmm}:00+05:30`;

describe('full day on the real application', () => {
  it('invite → scan → arrive → ready → admit → step out → re-entry → admit → exit → alerts → EOD, with audit and no PII in audit rows', async () => {
    const jobs = e.app.get(JobsService);
    let secHeaders: Record<string, string> = {};
    /** Moves time forward in ≤ 8 minute steps with a gate activity ping each, as the real client does (idle lock is 10 min). */
    const wait = async (minutes: number) => { for (let left = minutes; left > 0; left -= 8) { clock.advance(Math.min(left, 8) * 60_000); await e.http.post('/api/v1/auth/activity').set(secHeaders).send(); } };
    const admin = await e.login('admin');
    const ta = await e.login('ta');
    const sec = await e.login('security');
    secHeaders = sec.headers;

    // Admin sets a 15-minute grace; TA creates a requirement and two visits.
    const cur = (await e.http.get('/api/v1/admin/settings').set(admin.headers)).body.data;
    const put = await e.http.put('/api/v1/admin/settings').set({ ...admin.headers, 'If-Match': `"${cur.version}"` }).send({
      passNumbers: cur.passNumbers, graceMinutes: 15, retentionMonths: cur.retentionMonths, officeDays: [1, 2, 3, 4, 5, 6, 7],
      officeOpenTime: cur.officeOpenTime, officeCloseTime: cur.officeCloseTime, endOfDayTime: cur.endOfDayTime, passesFullAlertMinutes: cur.passesFullAlertMinutes,
      officeName: cur.officeName, officeAddress: cur.officeAddress, reportingInstructions: cur.reportingInstructions, privacyNotice: cur.privacyNotice,
      inviteSubject: cur.inviteSubject, inviteBody: cur.inviteBody, cancellationSubject: cur.cancellationSubject, cancellationBody: cur.cancellationBody,
    });
    expect(put.status).toBe(200);
    const req = await e.http.post('/api/v1/requirements').set(ta.headers).send({ code: 'be-01', title: 'Backend Engineer' });
    expect(req.status).toBe(201);
    const mk = async (name: string, email: string, phone: string, at: string) => (await e.http.post('/api/v1/visits').set(ta.headers).send({ candidate: { name, email, phone }, requirementId: req.body.data.id, visitDate: '2026-12-12', slotStart: slot(at) })).body.data as { id: string; version: number };
    const a = await mk('Asha Rao', 'asha@example.test', '9876543210', '10:30');
    const b = await mk('Bharat Jain', 'bharat@example.test', '9876543211', '10:45');
    expect(a.id).toBeDefined();

    // The invite is queued by the listener; the email-send job delivers it with the QR.
    const msg = await waitFor(() => getDb().emailMessage.findFirst({ where: { visitId: a.id } }));
    await jobs.runJob('email-send', { emailMessageId: msg.id });
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: msg.id } })).status).toBe('sent');
    expect(e.mail.sent[0]).toMatchObject({ to: 'asha@example.test' });
    expect(e.mail.sent[0]!.attachments[0]!.contentType).toBe('image/png');
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: a.id } })).inviteStatus).toBe('sent');

    // Gate: scan, arrive. TA marks ready. Security admits.
    const token = await qrTokenOf(a.id);
    const scan = await e.http.post('/api/v1/gate/scan').set(sec.headers).send({ token });
    expect(scan.body.data).toMatchObject({ id: a.id, actions: ['arrive'] });
    expect((await e.http.post(`/api/v1/gate/visits/${a.id}/arrive`).set(sec.headers).send()).body.data.status).toBe('arrived_waiting');
    expect((await e.http.post(`/api/v1/gate/visits/${a.id}/admit`).set(sec.headers).send({ passNumber: 4 })).body.error.code).toBe('NOT_READY_TO_ADMIT');
    expect((await e.http.post(`/api/v1/visits/${a.id}/ready`).set(ta.headers).send()).body.data.ready).toBe(true);
    await wait(5);
    const admit = await e.http.post(`/api/v1/gate/visits/${a.id}/admit`).set(sec.headers).send({ passNumber: 4 });
    expect(admit.body.data.visit).toMatchObject({ status: 'inside', passNumber: 4 });
    expect(admit.body.data.passes).toEqual({ total: 15, inUse: 1, free: 14, blocked: 0 });

    // Step out, re-entry (needs a new ready mark), second admit, exit.
    await wait(20);
    expect((await e.http.post(`/api/v1/gate/visits/${a.id}/step-out`).set(sec.headers).send({ passOutcome: 'returned' })).body.data).toMatchObject({ status: 'stepped_out', ready: false });
    await wait(10);
    expect((await e.http.post(`/api/v1/gate/visits/${a.id}/arrive`).set(sec.headers).send()).body.data.status).toBe('arrived_waiting');
    await e.http.post(`/api/v1/visits/${a.id}/ready`).set(ta.headers).send();
    expect((await e.http.post(`/api/v1/gate/visits/${a.id}/admit`).set(sec.headers).send({ passNumber: 5 })).status).toBe(200);
    await wait(30);
    expect((await e.http.post(`/api/v1/gate/visits/${a.id}/exit`).set(sec.headers).send({ passOutcome: 'returned' })).body.data.status).toBe('exited');

    // Bharat never arrives: the late-check flags him and an alert appears; the TA confirms no-show.
    clock.set('2026-12-12T05:30:00Z'); // 11:00 IST, slot 10:45 + 15 min grace
    await jobs.runJob('late-check');
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: b.id } })).late).toBe(true);
    await waitFor(() => getDb().alert.findFirst({ where: { type: 'visit_late', visitId: b.id } }));
    expect((await e.http.post(`/api/v1/visits/${b.id}/no-show`).set(ta.headers).send({ note: 'phone off' })).body.data.status).toBe('no_show');
    await waitFor(async () => (await getDb().alert.findFirst({ where: { type: 'visit_late', visitId: b.id } }))?.resolvedAt);

    // Dashboard and history agree with the day.
    const snap = (await e.http.get('/api/v1/dashboard/snapshot').set(ta.headers)).body.data;
    expect(snap.counters).toMatchObject({ scheduled: 2, arrived: 1, left: 1, noShow: 1, inside: 0, waiting: 0, steppedOut: 0 });
    expect(snap.counters.arrived).toBe(snap.counters.waiting + snap.counters.inside + snap.counters.steppedOut + snap.counters.left);
    expect(snap.passes).toEqual({ total: 15, inUse: 0, free: 15, blocked: 0 });
    const metrics = (await e.http.get('/api/v1/reports/metrics?dateFrom=2026-12-12&dateTo=2026-12-12').set(ta.headers)).body.data;
    expect(metrics.totals).toMatchObject({ scheduled: 2, arrived: 1, noShow: 1, noShowRate: 0.5 });

    // End of day: the tick dispatches eod-report; nothing is open so no alert, but the marker exists.
    clock.set('2026-12-12T14:05:00Z'); // 19:35 IST
    await jobs.runJob('daily-tick');
    await waitFor(() => getDb().jobExecution.findFirst({ where: { key: { startsWith: 'carryover:' } } }).then((x) => x ?? undefined), 500).catch(() => undefined);
    await jobs.runJob('eod-report', { date: '2026-12-12' });
    expect(await getDb().jobExecution.count({ where: { key: 'eod:2026-12-12' } })).toBe(1);
    const lateTa = await e.login('ta'); // the morning TA session has expired by now (8 h)
    const eod = (await e.http.get('/api/v1/reports/eod').set(lateTa.headers)).body.data;
    expect(eod.inside).toEqual([]);

    // Audit: every mutation has an actor; VisitEvent chain is right; no candidate PII in AuditLog.
    const events = (await getDb().visitEvent.findMany({ where: { visitId: a.id }, orderBy: { id: 'asc' } })).map((x) => x.type);
    expect(events).toEqual(['created', 'invite_sent', 'arrived', 'ready_marked', 'admitted', 'stepped_out', 'arrived', 'ready_marked', 'admitted', 'exited']);
    const humanEvents = await getDb().visitEvent.findMany({ where: { visitId: a.id, type: { not: 'invite_sent' } } });
    expect(humanEvents.every((x) => x.actorKind === 'user' && x.actorId)).toBe(true);
    const audit = await getDb().auditLog.findMany({ orderBy: { id: 'asc' } });
    const dump = JSON.stringify(audit, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    expect(dump).not.toMatch(/asha@example|bharat@example|9876543210|9876543211|Asha Rao|Bharat Jain/);
    for (const action of ['settings.updated', 'requirement.created', 'pass.assigned', 'pass.released', 'auth.login_succeeded']) expect(audit.some((r) => r.action === action)).toBe(true);
    expect(audit.filter((r) => ['pass.assigned', 'pass.released'].includes(r.action)).every((r) => r.actorKind === 'user')).toBe(true);
  });
});
