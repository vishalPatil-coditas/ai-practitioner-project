import { Injectable } from '@nestjs/common';
import { Clock, EventNames, OnDomainEvent, RequestContext } from '../../../common';
import { PrismaService } from '../../../database';
import { SessionService, type RevokeReason } from '../services/session.service';

/** Each listener is idempotent: revoking already revoked sessions does nothing. */
@Injectable()
export class RevocationListeners {
  constructor(
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
  ) {}

  private revoke(userId: string, reason: RevokeReason) {
    return this.ctx.runAsSystem('session-revoke', this.clock.now(), () => this.prisma.transaction((tx) => this.sessions.revokeAllForUser(tx, userId, reason)), 'job:session-revoke:0');
  }

  @OnDomainEvent(EventNames.UserDeactivated)
  async onDeactivated(e: { userId: string }) { await this.revoke(e.userId, 'deactivated'); }

  @OnDomainEvent(EventNames.UserCredentialReset)
  async onReset(e: { userId: string }) { await this.revoke(e.userId, 'admin_reset'); }

  @OnDomainEvent(EventNames.UserRoleChanged)
  async onRoleChanged(e: { userId: string }) { await this.revoke(e.userId, 'role_changed'); }
}
