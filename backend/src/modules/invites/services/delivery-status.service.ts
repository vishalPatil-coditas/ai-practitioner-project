import { Injectable, Logger } from '@nestjs/common';
import type { EmailMessage, EmailStatus } from '@prisma/client';
import { Clock, EventBus, RequestContext } from '../../../common';
import { PrismaService } from '../../../database';
import { VisitsService } from '../../scheduling';
import { InviteStatusChangedEvent } from '../events/invite-events';
import { INVITE_CLASS, InvitesService } from './invites.service';

const RANK: Record<EmailStatus, number> = { queued: 0, sending: 1, sent: 2, delivered: 3, bounced: 4, complaint: 5, failed: -1 };
export type NotificationKind = 'Delivery' | 'Bounce' | 'Complaint';
const TARGET: Record<NotificationKind, 'delivered' | 'bounced' | 'complaint'> = { Delivery: 'delivered', Bounce: 'bounced', Complaint: 'complaint' };

export type ApplyResult = 'applied' | 'ignored' | 'unknown' | 'retry';

/** R54–R58, R63: apply SES Delivery / Bounce / Complaint with precedence 4.3. */
@Injectable()
export class DeliveryStatusService {
  private readonly logger = new Logger(DeliveryStatusService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly invites: InvitesService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
  ) {}

  async apply(note: { kind: NotificationKind; emailMessageId?: string; providerMessageId?: string; bounceType?: string; mailTimestamp?: Date }): Promise<ApplyResult> {
    const msg = note.emailMessageId
      ? await this.prisma.emailMessage.findUnique({ where: { id: note.emailMessageId } }).catch(() => null)
      : note.providerMessageId ? await this.prisma.emailMessage.findFirst({ where: { providerMessageId: note.providerMessageId } }) : null;
    if (!msg) {
      const recent = note.mailTimestamp && this.clock.now().getTime() - note.mailTimestamp.getTime() < 2 * 60_000;
      this.logger.warn(`notification for unknown message${recent ? ' (recent, asking SNS to retry)' : ''}`);
      return recent ? 'retry' : 'unknown';
    }
    if (msg.status === 'failed') { this.logger.warn('notification for a failed message ignored'); return 'ignored'; }
    const target = TARGET[note.kind];
    if (RANK[target] <= RANK[msg.status]) return 'ignored';
    return this.ctx.runAsSystem('ses-webhook', this.clock.now(), () => this.prisma.transaction(async (tx) => {
      const cur = await tx.emailMessage.findUniqueOrThrow({ where: { id: msg.id } });
      if (cur.status === 'failed' || RANK[target] <= RANK[cur.status]) return 'ignored' as const;
      const now = this.clock.now();
      await tx.emailMessage.update({
        where: { id: msg.id },
        data: { status: target, ...(target === 'delivered' ? { deliveredAt: now } : { bounceType: note.kind === 'Complaint' ? 'Complaint' : (note.bounceType ?? 'Undetermined').slice(0, 40) }) },
      });
      if (INVITE_CLASS.includes(cur.kind) && (await this.invites.latestInviteClass(tx, cur as EmailMessage))) {
        const visit = await tx.visit.findUnique({ where: { id: cur.visitId }, select: { inviteStatus: true } });
        if (visit && visit.inviteStatus !== 'not_applicable') await this.visits.setInviteStatus(tx, cur.visitId, target, { emailMessageId: cur.id });
      }
      this.bus.publishAfterCommit(tx, new InviteStatusChangedEvent(cur.visitId, cur.id, target));
      return 'applied' as const;
    }, { isolation: 'ReadCommitted' }), `job:ses-webhook:${msg.id.slice(0, 20)}`);
  }
}
