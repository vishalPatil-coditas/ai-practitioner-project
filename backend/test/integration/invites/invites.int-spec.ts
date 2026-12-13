import { Global, Module } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { generateKeyPairSync, createSign } from 'node:crypto';
import supertest from 'supertest';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Clock, CommonModule, RequestContext, CsrfGuard, DeviceGuard, EventBus, RolesGuard, ThrottleGuard, configureApp } from '../../../src/common';
import { loadConfig } from '../../../src/config/app-config';
import { SettingsService } from '../../../src/config/settings.service';
import { DatabaseModule, PrismaService } from '../../../src/database';
import { EmailProvider, EmailSendError, InvitesModule, InvitesService, SnsCertFetcher, type OutboundEmail } from '../../../src/modules/invites';
import { JobsService } from '../../../src/modules/jobs';
import { SchedulingModule } from '../../../src/modules/scheduling';
import { VisitsController } from '../../../src/modules/scheduling/controllers/visits.controller';
import { requirementFactory, settingsFactory, userFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { MutableClock, TEST_ENV, TestSessionGuard } from '../../support/http-app';

const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:ivm-ses';
const CERT_URL = 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-test.pem';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PUB_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();

class FakeMailProvider extends EmailProvider {
  readonly name = 'smtp' as const;
  sent: OutboundEmail[] = [];
  private fails: EmailSendError[] = [];
  seq = 0;
  failNext(err: EmailSendError) { this.fails.push(err); }
  async send(m: OutboundEmail) {
    const f = this.fails.shift();
    if (f) throw f;
    this.sent.push(m);
    return { providerMessageId: `msg-${++this.seq}` };
  }
}
class FixtureCertFetcher extends SnsCertFetcher {
  async fetch() { return PUB_PEM; }
}

type Env = { app: NestExpressApplication; http: ReturnType<typeof supertest>; clock: MutableClock; mail: FakeMailProvider; enqueued: { name: string; data: { emailMessageId: string } }[] };
let t: Env;
let ta: Awaited<ReturnType<typeof userFactory>>;
let req: Awaited<ReturnType<typeof requirementFactory>>;
let seq = 0;

const H = (role = 'ta') => ({ ...CSRF_HEADERS, 'x-test-role': role, 'x-test-user': ta.id });
const slot = (hhmm: string, date = '2026-12-12') => `${date}T${hhmm}:00+05:30`;
const body = (o: Record<string, unknown> = {}) => {
  const n = ++seq;
  return { candidate: { name: `Cand ${n}`, email: `cand${n}@example.test`, phone: `9${String(100000000 + n).slice(-9)}` }, requirementId: req.id, visitDate: '2026-12-12', slotStart: slot('11:00'), ...o };
};
const sendMsg = (id: string, meta?: { attempt: number; retryLimit: number }) =>
  t.app.get(RequestContext).runAsSystem('email-send', t.clock.now(), () => t.app.get(InvitesService).send(id, meta), `job:email-send:${id.slice(0, 8)}`);
const drain = async () => { await t.app.get(EventBus).idle(); };
const messages = (visitId: string) => getDb().emailMessage.findMany({ where: { visitId }, orderBy: { queuedAt: 'asc' } });
async function createVisit(o: Record<string, unknown> = {}) {
  const r = await t.http.post('/api/v1/visits').set(H()).send(body(o));
  if (r.status !== 201) throw new Error(`create failed ${JSON.stringify(r.body)}`);
  await drain();
  return r.body.data as { id: string; version: number };
}

function snsEnvelope(message: object, over: Record<string, unknown> = {}, sign = true) {
  const env: Record<string, string> = {
    Type: 'Notification', MessageId: 'm-1', TopicArn: TOPIC, Message: JSON.stringify(message), Timestamp: '2026-12-12T04:30:00.000Z',
    SignatureVersion: '2', SigningCertURL: CERT_URL, Signature: '', ...(over as Record<string, string>),
  };
  if (sign) {
    const canon = ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'].filter((k) => env[k] !== undefined).map((k) => `${k}\n${env[k]}\n`).join('');
    const s = createSign('RSA-SHA256');
    s.update(canon, 'utf8');
    env.Signature = s.sign(privateKey, 'base64');
  }
  return env;
}
const hook = (env: object, type = 'Notification') => t.http.post('/api/v1/webhooks/ses').set('x-amz-sns-message-type', type).set('Content-Type', 'text/plain').send(JSON.stringify(env));

beforeAll(async () => {
  await resetDb();
  const config = loadConfig({
    ...TEST_ENV, DATABASE_URL: process.env.DATABASE_URL, EMAIL_FROM: 'noreply@example.test', EMAIL_PROVIDER: 'ses', SES_CONFIGURATION_SET: 'cfg', SNS_TOPIC_ARN: TOPIC, EMAIL_QUEUE_RETRY_LIMIT: '3', SES_MAX_SEND_RATE: '1000',
  });
  const clock = new MutableClock();
  const mail = new FakeMailProvider();
  const enqueued: Env['enqueued'] = [];
  const jobsStub = { register: () => undefined, enqueue: async (name: string, data: { emailMessageId: string }) => { enqueued.push({ name, data }); return { jobId: 'j', coalesced: false }; } };
  @Global()
  @Module({ providers: [{ provide: 'APP_CONFIG', useValue: config }, SettingsService], exports: ['APP_CONFIG', SettingsService] })
  class TestConfig {}
  @Module({
    imports: [TestConfig, DatabaseModule, CommonModule, SchedulingModule, InvitesModule],
    controllers: [VisitsController],
    providers: [
      TestSessionGuard,
      { provide: APP_GUARD, useExisting: ThrottleGuard }, { provide: APP_GUARD, useExisting: CsrfGuard },
      { provide: APP_GUARD, useExisting: TestSessionGuard }, { provide: APP_GUARD, useExisting: DeviceGuard }, { provide: APP_GUARD, useExisting: RolesGuard },
    ],
  })
  class Root {}
  const mod = await Test.createTestingModule({ imports: [Root] })
    .overrideProvider(Clock).useValue(clock)
    .overrideProvider(JobsService).useValue(jobsStub)
    .overrideProvider(EmailProvider).useValue(mail)
    .overrideProvider(SnsCertFetcher).useValue(new FixtureCertFetcher())
    .compile();
  const app = mod.createNestApplication<NestExpressApplication>();
  configureApp(app, config);
  await app.init();
  t = { app, http: supertest(app.getHttpServer()), clock, mail, enqueued };
});
afterAll(async () => { await t.app.close(); await closeDb(); });
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  (t.clock as MutableClock).set('2026-12-12T04:30:00Z');
  t.mail.sent = [];
  t.enqueued.length = 0;
  ta = await userFactory({ role: 'ta' });
  req = await requirementFactory();
});

describe('queueing from visit events', () => {
  it('visit.created queues one invite and one email-send job; update with notifyCandidate coalesces', async () => {
    const v = await createVisit();
    const m1 = await messages(v.id);
    expect(m1).toHaveLength(1);
    expect(m1[0]).toMatchObject({ kind: 'invite', status: 'queued', provider: 'smtp', toEmail: expect.stringContaining('@example.test') });
    expect(t.enqueued).toEqual([{ name: 'email-send', data: { emailMessageId: m1[0]!.id } }]);
    const patch = (n: number, b: object) => t.http.patch(`/api/v1/visits/${v.id}`).set({ ...H(), 'If-Match': `"${n}"` }).send(b);
    const p1 = await patch(v.version, { notes: 'a', notifyCandidate: true });
    await drain();
    expect(await messages(v.id)).toHaveLength(1); // coalesced with the queued invite
    expect(p1.status).toBe(200);
    await getDb().emailMessage.update({ where: { id: m1[0]!.id }, data: { status: 'sent' } });
    await patch(p1.body.data.version, { notes: 'b', notifyCandidate: true });
    await drain();
    const m2 = await messages(v.id);
    expect(m2.map((m) => m.kind)).toEqual(['invite', 'updated_invite']);
    await patch((await t.http.get(`/api/v1/visits/${v.id}`).set(H())).body.data.version, { notes: 'c' }); // no notify, no e-mail change
    await drain();
    expect(await messages(v.id)).toHaveLength(2);
  });

  it('cancel queues a cancellation; reschedule queues a reschedule on the new visit only', async () => {
    const a = await createVisit();
    const r = await t.http.post(`/api/v1/visits/${a.id}/reschedule`).set({ ...H(), 'If-Match': `"${a.version}"` }).send({ visitDate: '2026-12-14', slotStart: slot('10:30', '2026-12-14') });
    await drain();
    expect((await messages(a.id)).map((m) => m.kind)).toEqual(['invite']);
    expect((await messages(r.body.data.new.id)).map((m) => m.kind)).toEqual(['reschedule']);
    const b = await createVisit();
    await t.http.post(`/api/v1/visits/${b.id}/cancel`).set({ ...H(), 'If-Match': `"${b.version}"` }).send({});
    await drain();
    expect((await messages(b.id)).map((m) => m.kind)).toEqual(['invite', 'cancellation']);
  });
});

describe('email-send', () => {
  it('sends with QR attachment, sanitised From, marks sent, sets the visit invite status and appends invite_sent', async () => {
    await settingsFactory({ officeName: 'Acme, "Corp" <HQ>\r\nBcc: x' });
    t.app.get(EventEmitter2).emit('settings.updated', {});
    const v = await createVisit();
    const [m] = await messages(v.id);
    expect(await sendMsg(m!.id)).toBe('sent');
    const sent = t.mail.sent[0]!;
    expect(sent.from).toBe('Acme Corp HQBcc: x <noreply@example.test>');
    expect(sent.from).not.toMatch(/[\r\n]/);
    expect(sent.attachments).toHaveLength(1);
    expect(sent.attachments[0]).toMatchObject({ cid: 'qr@ivm', filename: 'visit-qr.png', contentType: 'image/png' });
    expect(sent.attachments[0]!.content.subarray(1, 4).toString()).toBe('PNG');
    expect(sent.html).toContain('cid:qr@ivm');
    expect(sent.text).toContain('Show this QR code to Security');
    expect(sent.tags).toEqual({ emailMessageId: m!.id, kind: 'invite' });
    expect(await getDb().emailMessage.findUniqueOrThrow({ where: { id: m!.id } })).toMatchObject({ status: 'sent', attempts: 1, providerMessageId: 'msg-1', lastError: null });
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).inviteStatus).toBe('sent');
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'invite_sent' } })).toBe(1);
    expect(await sendMsg(m!.id)).toBe('noop'); // idempotent
    expect(t.mail.sent).toHaveLength(1);
  });

  it('skips at send time: not scheduled, cancelled-visit invite, QR invalidated, no e-mail, past cancellation', async () => {
    const send = (id: string) => sendMsg(id);
    const a = await createVisit();
    const [ma] = await messages(a.id);
    await getDb().visit.update({ where: { id: a.id }, data: { status: 'arrived_waiting', arrivedAt: new Date() } });
    expect(await send(ma!.id)).toBe('skipped');
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: ma!.id } })).lastError).toBe('skipped:visit_not_scheduled');
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: a.id } })).inviteStatus).toBe('pending');

    const b = await createVisit();
    const [mb] = await messages(b.id);
    await getDb().visit.update({ where: { id: b.id }, data: { qrInvalidatedAt: new Date() } });
    await send(mb!.id);
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: mb!.id } })).lastError).toBe('skipped:qr_invalidated');

    const c = await createVisit();
    const [mc] = await messages(c.id);
    await getDb().candidate.update({ where: { id: (await getDb().visit.findUniqueOrThrow({ where: { id: c.id } })).candidateId }, data: { email: null } });
    await send(mc!.id);
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: mc!.id } })).lastError).toBe('skipped:no_email');

    const d = await createVisit();
    const cancel = await getDb().emailMessage.create({ data: { visitId: d.id, kind: 'cancellation', status: 'queued', provider: 'smtp', toEmail: 'x@example.test' } });
    (t.clock as MutableClock).set('2026-12-13T04:30:00Z');
    await send(cancel.id);
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: cancel.id } })).lastError).toBe('skipped:past_date');
    expect(t.mail.sent).toHaveLength(0);
  });

  it('retryable failure goes back to queued and is retried; permanent failure ends failed and flags the visit', async () => {
    const v = await createVisit();
    const [m] = await messages(v.id);
    t.mail.failNext(new EmailSendError(true, 'Throttling', 'slow down for jane@example.test'));
    await expect(sendMsg(m!.id, { attempt: 0, retryLimit: 3 })).rejects.toMatchObject({ retryable: true });
    const row = await getDb().emailMessage.findUniqueOrThrow({ where: { id: m!.id } });
    expect(row).toMatchObject({ status: 'queued', attempts: 1 });
    expect(row.lastError).toBe('Throttling: slow down for [email]');
    expect(await sendMsg(m!.id, { attempt: 1, retryLimit: 3 })).toBe('sent');
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m!.id } })).attempts).toBe(2);

    const w = await createVisit();
    const [mw] = await messages(w.id);
    t.mail.failNext(new EmailSendError(false, 'MessageRejected', 'bad'));
    expect(await sendMsg(mw!.id)).toBe('failed');
    expect(await getDb().emailMessage.findUniqueOrThrow({ where: { id: mw!.id } })).toMatchObject({ status: 'failed', attempts: 1 });
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: w.id } })).inviteStatus).toBe('failed');
    expect(await getDb().visitEvent.count({ where: { visitId: w.id, type: 'invite_failed' } })).toBe(1);

    const x = await createVisit();
    const [mx] = await messages(x.id);
    t.mail.failNext(new EmailSendError(true, 'ETIMEDOUT', 'timeout'));
    expect(await sendMsg(mx!.id, { attempt: 3, retryLimit: 3 })).toBe('failed'); // retries exhausted
  });

  it('QA fault-injection domains: temporary retries, permanent fails at once', async () => {
    const tmp = await createVisit({ candidate: { name: 'T', email: 'x@fail-temp.example.test', phone: '9000000031' } });
    const [mt] = await messages(tmp.id);
    await expect(sendMsg(mt!.id, { attempt: 0, retryLimit: 3 })).rejects.toMatchObject({ code: 'QaTemporaryFailure' });
    const perm = await createVisit({ candidate: { name: 'P', email: 'x@fail-perm.example.test', phone: '9000000032' } });
    const [mp] = await messages(perm.id);
    expect(await sendMsg(mp!.id)).toBe('failed');
    expect(t.mail.sent).toHaveLength(0);
  });

  it('a stale recipient is refreshed from the candidate at send time', async () => {
    const v = await createVisit();
    const [m] = await messages(v.id);
    await getDb().candidate.update({ where: { id: (await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).candidateId }, data: { email: 'changed@example.test' } });
    await sendMsg(m!.id);
    expect(t.mail.sent[0]!.to).toBe('changed@example.test');
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m!.id } })).toEmail).toBe('changed@example.test');
  });
});

describe('resend and list', () => {
  const resend = (id: string, role = 'ta') => t.http.post(`/api/v1/visits/${id}/invites/resend`).set(H(role)).send();

  it('202 with a new message and audit row; 429 within 60 s even when one is queued; coalesces after; kind flips after a send', async () => {
    const v = await createVisit();
    const [first] = await messages(v.id);
    await sendMsg(first!.id);
    const r1 = await resend(v.id);
    expect(r1.status).toBe(202);
    const msgs = await messages(v.id);
    expect(msgs).toHaveLength(2);
    expect(msgs[1]).toMatchObject({ id: r1.body.data.emailMessageId, kind: 'updated_invite', status: 'queued' });
    expect(await getDb().auditLog.count({ where: { action: 'invite.resent', entityId: v.id } })).toBe(1);
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'updated' } })).toBe(1);
    const limited = await resend(v.id);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    (t.clock as MutableClock).advance(61_000);
    const again = await resend(v.id);
    expect(again.status).toBe(202);
    expect(again.body.data.emailMessageId).toBe(r1.body.data.emailMessageId); // coalesced
    expect(await getDb().auditLog.count({ where: { action: 'invite.resent' } })).toBe(1);
    expect(t.enqueued.filter((e) => e.data.emailMessageId === r1.body.data.emailMessageId)).toHaveLength(1);
  });

  it('409 INVITE_NOT_APPLICABLE with the reason; body keys 422; malformed id 404; security 403', async () => {
    const v = await createVisit();
    await getDb().visit.update({ where: { id: v.id }, data: { status: 'cancelled' } });
    expect((await resend(v.id)).body.error).toMatchObject({ code: 'INVITE_NOT_APPLICABLE', details: { reason: 'not_scheduled' } });
    const u = await getDb().visit.create({ data: { ...(await getDb().visit.findUniqueOrThrow({ where: { id: v.id }, select: { candidateId: true, requirementId: true, visitDate: true, slotStart: true } })), source: 'unscheduled', inviteStatus: 'not_applicable', phoneE164: null } });
    expect((await resend(u.id)).body.error.details.reason).toBe('unscheduled_origin');
    expect((await t.http.post(`/api/v1/visits/${v.id}/invites/resend`).set(H()).send({ x: 1 })).status).toBe(422);
    expect((await resend('abc')).status).toBe(404);
    expect((await t.http.post(`/api/v1/visits/${v.id}/invites/resend`).set({ ...H('security'), 'X-Device-Id': 'device-12345678' }).send()).status).toBe(403);
  });

  it('list is newest first; lastError is generic for TA and full for Admin; skipped codes are shown as stored', async () => {
    const v = await createVisit();
    const [m] = await messages(v.id);
    t.mail.failNext(new EmailSendError(false, 'MessageRejected', 'provider said no'));
    await sendMsg(m!.id);
    const asTa = await t.http.get(`/api/v1/visits/${v.id}/invites`).set(H('ta'));
    expect(asTa.body.data[0]).toMatchObject({ status: 'failed', lastError: 'Send failed permanently.' });
    const asAdmin = await t.http.get(`/api/v1/visits/${v.id}/invites`).set(H('admin'));
    expect(asAdmin.body.data[0].lastError).toBe('MessageRejected: provider said no');
    expect(asAdmin.body.data[0]).not.toHaveProperty('toEmail');
    expect((await t.http.get('/api/v1/visits/abc/invites').set(H())).status).toBe(404);
  });
});

describe('SES webhook', () => {
  async function sentMessage() {
    const v = await createVisit();
    const [m] = await messages(v.id);
    await sendMsg(m!.id);
    return { v, m: (await messages(v.id))[0]! };
  }
  const note = (type: string, m: { id: string }, extra: object = {}) => ({ eventType: type, mail: { messageId: 'msg-1', timestamp: '2026-12-12T03:00:00.000Z', tags: { emailMessageId: [m.id] } }, ...extra });

  it('applies Delivery → Bounce → Complaint with precedence and updates the visit', async () => {
    const { v, m } = await sentMessage();
    expect((await hook(snsEnvelope(note('Delivery', m)))).status).toBe(200);
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('delivered');
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).inviteStatus).toBe('delivered');
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'invite_failed' } })).toBe(0);
    await hook(snsEnvelope(note('Bounce', m, { bounce: { bounceType: 'Permanent' } })));
    expect(await getDb().emailMessage.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ status: 'bounced', bounceType: 'Permanent' });
    await hook(snsEnvelope(note('Complaint', m)));
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('complaint');
    await hook(snsEnvelope(note('Bounce', m, { bounce: { bounceType: 'Permanent' } })));
    await hook(snsEnvelope(note('Delivery', m)));
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('complaint'); // never downgraded
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).inviteStatus).toBe('complaint');
    expect((await getDb().visitEvent.findMany({ where: { visitId: v.id, type: 'invite_failed' }, orderBy: { id: 'asc' } })).map((e) => (e.data as { inviteStatus: string }).inviteStatus)).toEqual(['bounced', 'complaint']);
  });

  it('finds the message by provider id when the tag is absent; unknown ⇒ 200, very recent unknown ⇒ 503; failed messages ignored', async () => {
    const { m } = await sentMessage();
    const byProvider = { eventType: 'Delivery', mail: { messageId: m.providerMessageId, timestamp: '2026-12-12T03:00:00.000Z' } };
    expect((await hook(snsEnvelope(byProvider))).status).toBe(200);
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('delivered');
    expect((await hook(snsEnvelope({ eventType: 'Delivery', mail: { messageId: 'nope', timestamp: '2026-12-12T03:00:00.000Z' } }))).status).toBe(200);
    expect((await hook(snsEnvelope({ eventType: 'Delivery', mail: { messageId: 'nope', timestamp: '2026-12-12T04:29:30.000Z' } }))).status).toBe(503);
    await getDb().emailMessage.update({ where: { id: m.id }, data: { status: 'failed' } });
    await hook(snsEnvelope(note('Bounce', m)));
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('failed');
    expect((await hook(snsEnvelope({ eventType: 'Open', mail: {} }))).status).toBe(200);
  });

  it('rejects: missing type header 400; bad signature, wrong topic, bad cert URL 403 with an identical body; no side effects', async () => {
    const { m } = await sentMessage();
    const good = snsEnvelope(note('Delivery', m));
    expect((await t.http.post('/api/v1/webhooks/ses').set('Content-Type', 'text/plain').send(JSON.stringify(good))).status).toBe(400);
    const tampered = { ...good, Message: JSON.stringify(note('Bounce', m)) };
    const wrongTopic = snsEnvelope(note('Delivery', m), { TopicArn: 'arn:aws:sns:ap-south-1:1:other' });
    const badUrl = snsEnvelope(note('Delivery', m), { SigningCertURL: 'https://evil.example.com/x.pem' });
    const httpUrl = snsEnvelope(note('Delivery', m), { SigningCertURL: 'http://sns.ap-south-1.amazonaws.com/x.pem' });
    const unsigned = snsEnvelope(note('Delivery', m), {}, false);
    const results = await Promise.all([tampered, wrongTopic, badUrl, httpUrl, unsigned].map((e) => hook(e)));
    expect(results.map((r) => r.status)).toEqual([403, 403, 403, 403, 403]);
    expect(new Set(results.map((r) => JSON.stringify({ code: r.body.error.code, message: r.body.error.message }))).size).toBe(1);
    expect((await hook(good, 'UnsubscribeConfirmation')).status).toBe(403); // type mismatch
    expect((await getDb().emailMessage.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('sent');
  });
});

describe('reconcile, anonymise, template preview', () => {
  it('reconcile queues missing invites (older than 2 min) and re-enqueues stuck messages', async () => {
    const v = await getDb().visit.create({ data: { ...(await (async () => {
      const c = await getDb().candidate.create({ data: { name: 'R', email: 'r@example.test', phone: '+919000000077' } });
      return { candidateId: c.id, requirementId: req.id, visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T05:00:00Z'), phoneE164: c.phone, qrToken: 'qr-token-reconcile' };
    })()), createdAt: new Date('2026-12-12T04:00:00Z') } });
    const svc = t.app.get(InvitesService);
    expect(await svc.reconcile()).toMatchObject({ queued: 1 });
    expect(await messages(v.id)).toHaveLength(1);
    expect(await svc.reconcile()).toMatchObject({ queued: 0 });
    (t.clock as MutableClock).advance(16 * 60_000);
    t.enqueued.length = 0;
    expect(await svc.reconcile()).toMatchObject({ reenqueued: 1 });
    expect(t.enqueued).toHaveLength(1);
  });

  it('anonymiseEmailMessages nulls address, subject and error but keeps status and timestamps', async () => {
    const v = await createVisit();
    const [m] = await messages(v.id);
    await sendMsg(m!.id);
    await t.app.get(PrismaService).transaction((tx) => t.app.get(InvitesService).anonymiseEmailMessages(tx, [v.id]));
    expect(await getDb().emailMessage.findUniqueOrThrow({ where: { id: m!.id } })).toMatchObject({ toEmail: null, subject: null, lastError: null, status: 'sent' });
  });

  it('template preview: renders with sample data; unknown placeholders, missing privacyNotice and bad kind are 422', async () => {
    const pv = (b: object, role = 'admin') => t.http.post('/api/v1/invites/template/preview').set(H(role)).send(b);
    const ok = await pv({ inviteSubject: 'Hello {{ candidateName }} on {{date}}', kind: 'invite' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.subject).toBe('Hello Sample Candidate on Monday, 14 December 2026');
    expect(ok.body.data.html).toContain('data:image/png;base64');
    expect((await pv({ inviteSubject: 'Hi {{nope}}' })).status).toBe(422);
    expect((await pv({ inviteBody: 'no privacy here' })).status).toBe(422);
    expect((await pv({ cancellationBody: 'x {{qrImage}} {{privacyNotice}}', kind: 'cancellation' })).status).toBe(422);
    expect((await pv({ kind: 'other' })).status).toBe(422);
    expect((await pv({ inviteSubject: '' })).status).toBe(422);
    expect((await pv({ extra: 1 })).status).toBe(422);
    expect((await pv({}, 'ta')).status).toBe(403);
  });
});
