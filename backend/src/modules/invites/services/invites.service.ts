import { Inject, Injectable, Logger } from '@nestjs/common';
import type { EmailKind, EmailMessage, EmailStatus, Visit } from '@prisma/client';
import { AppError, Clock, EventBus, RequestContext, dbDateToIso, todayIst } from '../../../common';
import type { AppConfig } from '../../../config/app-config';
import { SettingsService } from '../../../config';
import { PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { JobNames, JobsService } from '../../jobs';
import { VisitsService } from '../../scheduling';
import { InviteStatusChangedEvent } from '../events/invite-events';
import { EmailProvider, EmailSendError, type OutboundEmail } from '../providers/email-provider.port';
import { classifySendError } from '../providers/nodemailer-email.provider';
import { EmailComposer, QR_CID } from './email-composer.service';
import { QrService } from './qr.service';
import { SendThrottle } from './send-throttle.service';

export const INVITE_CLASS: readonly EmailKind[] = ['invite', 'updated_invite', 'reschedule'];
export const isInviteClass = (k: EmailKind): boolean => INVITE_CLASS.includes(k);

const TERMINAL: EmailStatus[] = ['sent', 'delivered', 'bounced', 'complaint', 'failed'];
const sanitizeError = (code: string, message: string): string => `${code}: ${message}`.replace(/[^\s@]+@[^\s@]+/g, '[email]').slice(0, 500);
const RESEND_WINDOW_MS = 60_000;

export interface SendMeta { attempt: number; retryLimit: number }

/** Sanitises the From display name (R31): no CR/LF, quotes, angle brackets or commas; ≤ 100 chars; RFC 2047 when non-ASCII. */
export function fromHeader(officeName: string, address: string): string {
  const name = officeName.replace(/[\r\n"'<>,]/g, '').trim().slice(0, 100);
  if (!name) return address;
  const encoded = /^[\x20-\x7e]*$/.test(name) ? name : `=?UTF-8?B?${Buffer.from(name, 'utf8').toString('base64')}?=`;
  return `${encoded} <${address}>`;
}

@Injectable()
export class InvitesService {
  private readonly logger = new Logger(InvitesService.name);
  private readonly lastResend = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly jobs: JobsService,
    private readonly composer: EmailComposer,
    private readonly qr: QrService,
    private readonly provider: EmailProvider,
    private readonly throttle: SendThrottle,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  // ───────── queueing (R5, R6, R12) ─────────
  /** Returns the message id, or null when nothing should be sent. */
  async queue(visitId: string, kind: EmailKind, requestedById?: string | null): Promise<{ emailMessageId: string; coalesced: boolean } | null> {
    const out = await this.prisma.transaction(async (tx) => {
      const v = await tx.visit.findUnique({ where: { id: visitId }, include: { candidate: true } });
      if (!v || v.inviteStatus === 'not_applicable' || !v.candidate.email) return null;
      if (isInviteClass(kind)) {
        const existing = await tx.emailMessage.findFirst({ where: { visitId, status: 'queued', kind: { in: [...INVITE_CLASS] } }, orderBy: { queuedAt: 'desc' } });
        if (existing) return { emailMessageId: existing.id, coalesced: true, enqueue: false };
      }
      const msg = await tx.emailMessage.create({ data: { visitId, kind, toEmail: v.candidate.email, status: 'queued', provider: this.provider.name, createdById: requestedById ?? null, queuedAt: this.clock.now() } });
      if (isInviteClass(kind) && ['failed', 'bounced', 'complaint'].includes(v.inviteStatus)) await this.visits.setInviteStatus(tx, visitId, 'pending', { emailMessageId: msg.id });
      return { emailMessageId: msg.id, coalesced: false, enqueue: true };
    });
    if (!out) return null;
    if (out.enqueue) await this.jobs.enqueue(JobNames.EmailSend, { emailMessageId: out.emailMessageId }, { singletonKey: `email:${out.emailMessageId}` });
    return { emailMessageId: out.emailMessageId, coalesced: out.coalesced };
  }

  // ───────── resend (R10–R15) ─────────
  async resend(visitId: string): Promise<{ emailMessageId: string }> {
    const now = this.clock.now().getTime();
    const actor = this.ctx.current()?.actor;
    const v = await this.prisma.visit.findUnique({ where: { id: visitId }, include: { candidate: true } });
    if (!v) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    const notApplicable = (reason: string) => new AppError('INVITE_NOT_APPLICABLE', { message: 'No invite can be sent for this visit', details: { reason } });
    if (v.source === 'unscheduled' || v.inviteStatus === 'not_applicable') throw notApplicable('unscheduled_origin');
    if (v.status !== 'scheduled') throw notApplicable('not_scheduled');
    if (!v.candidate.email) throw notApplicable('no_email');

    // R14: throttle first (atomic in-process per visit); the 429 wins over coalescing.
    const last = this.lastResend.get(visitId);
    if (last !== undefined && now - last < RESEND_WINDOW_MS) {
      throw new AppError('RATE_LIMITED', { message: 'Please wait before resending', details: { retryAfterSeconds: Math.ceil((RESEND_WINDOW_MS - (now - last)) / 1000) } });
    }
    this.lastResend.set(visitId, now);
    if (this.lastResend.size > 5000) this.lastResend.delete(this.lastResend.keys().next().value as string);

    const sentBefore = await this.prisma.emailMessage.count({ where: { visitId, kind: { in: [...INVITE_CLASS] }, status: { in: ['sent', 'delivered'] } } });
    const kind: EmailKind = sentBefore > 0 ? 'updated_invite' : 'invite';
    const out = await this.prisma.transaction(async (tx) => {
      const existing = await tx.emailMessage.findFirst({ where: { visitId, status: 'queued', kind: { in: [...INVITE_CLASS] } }, orderBy: { queuedAt: 'desc' } });
      if (existing) return { id: existing.id, created: false };
      const msg = await tx.emailMessage.create({ data: { visitId, kind, toEmail: v.candidate.email, status: 'queued', provider: this.provider.name, createdById: actor?.kind === 'user' ? (actor.id ?? null) : null, queuedAt: this.clock.now() } });
      if (['failed', 'bounced', 'complaint'].includes(v.inviteStatus)) await this.visits.setInviteStatus(tx, visitId, 'pending', { emailMessageId: msg.id });
      await this.visits.appendEvent(tx, visitId, 'updated', { invite: 'resend_requested', emailMessageId: msg.id, kind }, { fromStatus: v.status, toStatus: v.status });
      await this.audit.record(tx, { action: 'invite.resent', entityType: 'invite', entityId: visitId, meta: { messageId: msg.id } });
      return { id: msg.id, created: true };
    });
    if (out.created) await this.jobs.enqueue(JobNames.EmailSend, { emailMessageId: out.id }, { singletonKey: `email:${out.id}` });
    return { emailMessageId: out.id };
  }

  // ───────── list (R33) ─────────
  async list(visitId: string) {
    if (!(await this.prisma.visit.count({ where: { id: visitId } }))) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    const admin = this.ctx.current()?.actor?.role === 'admin';
    const rows = await this.prisma.emailMessage.findMany({ where: { visitId }, orderBy: { queuedAt: 'desc' } });
    return rows.map((m) => {
      let lastError = m.lastError;
      if (lastError && !admin && !lastError.startsWith('skipped:')) lastError = m.status === 'failed' ? 'Send failed permanently.' : 'Send failed. Will retry.';
      return { id: m.id, kind: m.kind, status: m.status, attempts: m.attempts, queuedAt: m.queuedAt, sentAt: m.sentAt, deliveredAt: m.deliveredAt, failedAt: m.failedAt, lastError, bounceType: m.bounceType };
    });
  }

  // ───────── send (the email-send job body) ─────────
  async send(emailMessageId: string, meta: SendMeta = { attempt: 0, retryLimit: this.config.email.queue.retryLimit }): Promise<'sent' | 'skipped' | 'failed' | 'noop'> {
    const msg = await this.prisma.emailMessage.findUnique({ where: { id: emailMessageId } });
    if (!msg || TERMINAL.includes(msg.status)) return 'noop';
    const claimed = await this.prisma.emailMessage.updateMany({ where: { id: msg.id, status: { in: ['queued', 'sending'] } }, data: { status: 'sending', attempts: { increment: 1 } } });
    if (claimed.count !== 1) return 'noop';

    const v = await this.prisma.visit.findUnique({ where: { id: msg.visitId }, include: { candidate: true, requirement: true } });
    const skip = (reason: string) => this.finish(msg, 'failed', `skipped:${reason}`, { setVisit: false });
    if (!v) return (await skip('visit_missing'), 'skipped');
    const today = todayIst(this.clock);
    if (isInviteClass(msg.kind) && v.status !== 'scheduled') return (await skip('visit_not_scheduled'), 'skipped');
    if (isInviteClass(msg.kind) && v.qrInvalidatedAt) return (await skip('qr_invalidated'), 'skipped');
    if (!v.candidate.email) return (await skip('no_email'), 'skipped');
    if (msg.kind === 'cancellation' && dbDateToIso(v.visitDate) < today) return (await skip('past_date'), 'skipped');
    if (isInviteClass(msg.kind) && !v.qrToken) return (await skip('qr_invalidated'), 'skipped');

    const to = v.candidate.email;
    if (msg.toEmail !== to) await this.prisma.emailMessage.update({ where: { id: msg.id }, data: { toEmail: to } });
    const s = await this.settings.get();
    const composed = this.composer.compose({
      kind: msg.kind, candidateName: v.candidate.name, requirementTitle: v.requirement.title, slotStart: v.slotStart, slotEnd: v.slotEnd,
      settings: s, hasQr: isInviteClass(msg.kind),
    });
    const attachments: OutboundEmail['attachments'] = [];
    if (composed.qrCid && v.qrToken) {
      const png = await this.qr.renderPng(v.qrToken);
      attachments.push({ cid: QR_CID, filename: 'visit-qr.png', content: png, contentType: 'image/png' });
    }
    const email: OutboundEmail = {
      from: fromHeader(s.officeName, this.config.email.from), replyTo: this.config.email.replyTo, to, subject: composed.subject, html: composed.html, text: composed.text,
      attachments, tags: { emailMessageId: msg.id, kind: msg.kind },
    };

    try {
      this.assertNotFaultInjected(to);
      await this.throttle.acquire();
      const r = await this.provider.send(email);
      await this.prisma.transaction(async (tx) => {
        const updated = await tx.emailMessage.updateMany({
          where: { id: msg.id, status: { in: ['queued', 'sending'] } },
          data: { status: 'sent', sentAt: this.clock.now(), providerMessageId: r.providerMessageId.slice(0, 120), subject: composed.subject.slice(0, 300), lastError: null },
        });
        if (updated.count !== 1) return;
        if (isInviteClass(msg.kind) && (await this.isLatestInviteClass(tx, msg))) await this.visits.setInviteStatus(tx, msg.visitId, 'sent', { emailMessageId: msg.id });
        this.bus.publishAfterCommit(tx, new InviteStatusChangedEvent(msg.visitId, msg.id, 'sent'));
      });
      return 'sent';
    } catch (e) {
      const err = classifySendError(e);
      const lastError = sanitizeError(err.code, err.message);
      if (err.retryable && meta.attempt < meta.retryLimit) {
        await this.prisma.emailMessage.update({ where: { id: msg.id }, data: { status: 'queued', lastError } });
        throw err; // pg-boss retries with backoff
      }
      await this.finish(msg, 'failed', lastError, { setVisit: true });
      return 'failed';
    }
  }

  /** R32: QA/staging only. */
  private assertNotFaultInjected(to: string): void {
    if (this.config.deployEnv === 'production') return;
    const domain = to.split('@')[1]?.toLowerCase();
    if (domain === 'fail-temp.example.test') throw new EmailSendError(true, 'QaTemporaryFailure', 'injected temporary failure');
    if (domain === 'fail-perm.example.test') throw new EmailSendError(false, 'QaPermanentFailure', 'injected permanent failure');
  }

  private async isLatestInviteClass(tx: TxClient, msg: EmailMessage): Promise<boolean> {
    const latest = await tx.emailMessage.findFirst({ where: { visitId: msg.visitId, kind: { in: [...INVITE_CLASS] } }, orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }], select: { id: true } });
    return latest?.id === msg.id;
  }

  private async finish(msg: EmailMessage, status: 'failed', lastError: string, o: { setVisit: boolean }): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      const r = await tx.emailMessage.updateMany({ where: { id: msg.id, status: { in: ['queued', 'sending'] } }, data: { status, failedAt: this.clock.now(), lastError } });
      if (r.count !== 1) return;
      if (o.setVisit && isInviteClass(msg.kind) && (await this.isLatestInviteClass(tx, msg))) {
        const v = await tx.visit.findUnique({ where: { id: msg.visitId }, select: { inviteStatus: true } });
        if (v && v.inviteStatus !== 'not_applicable') await this.visits.setInviteStatus(tx, msg.visitId, 'failed', { emailMessageId: msg.id });
      }
      this.bus.publishAfterCommit(tx, new InviteStatusChangedEvent(msg.visitId, msg.id, 'failed'));
    });
  }

  // ───────── reconcile (R61, R62) ─────────
  async reconcile(): Promise<{ queued: number; reenqueued: number; reset: number }> {
    const now = this.clock.now();
    const today = todayIst(this.clock);
    const twoMin = new Date(now.getTime() - 2 * 60_000);
    const candidates = await this.prisma.visit.findMany({
      where: {
        status: 'scheduled', inviteStatus: 'pending', createdAt: { lt: twoMin }, visitDate: { gte: new Date(`${today}T00:00:00Z`) },
        candidate: { email: { not: null } },
        emails: { none: { kind: { in: [...INVITE_CLASS] }, status: { in: ['queued', 'sending', 'sent', 'delivered'] } } },
      },
      select: { id: true }, take: 200,
    });
    let queued = 0;
    for (const c of candidates) if (await this.queue(c.id, 'invite')) queued++;

    const stuckQueued = await this.prisma.emailMessage.findMany({ where: { status: 'queued', queuedAt: { lt: new Date(now.getTime() - 15 * 60_000) } }, select: { id: true }, take: 200 });
    for (const m of stuckQueued) await this.jobs.enqueue(JobNames.EmailSend, { emailMessageId: m.id }, { singletonKey: `email:${m.id}` });
    const stuckSending = await this.prisma.emailMessage.findMany({ where: { status: 'sending', queuedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, select: { id: true }, take: 200 });
    for (const m of stuckSending) {
      await this.prisma.emailMessage.updateMany({ where: { id: m.id, status: 'sending' }, data: { status: 'queued' } });
      await this.jobs.enqueue(JobNames.EmailSend, { emailMessageId: m.id }, { singletonKey: `email:${m.id}` });
    }
    return { queued, reenqueued: stuckQueued.length, reset: stuckSending.length };
  }

  /** R90: called by admin's AnonymisationService only. */
  async anonymiseEmailMessages(tx: TxClient, visitIds: string[]): Promise<void> {
    if (visitIds.length === 0) return;
    await tx.emailMessage.updateMany({ where: { visitId: { in: visitIds } }, data: { toEmail: null, subject: null, lastError: null } });
  }

  /** Used by the webhook module to tell the visit whether a message is the latest invite-class one. */
  latestInviteClass(tx: TxClient, msg: EmailMessage): Promise<boolean> {
    return this.isLatestInviteClass(tx, msg);
  }
}
export type { Visit };
