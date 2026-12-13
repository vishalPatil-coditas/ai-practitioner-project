import { Injectable } from '@nestjs/common';
import type { Settings } from '@prisma/client';
import { Clock, DomainEvent, EventBus, EventNames, RequestContext, versionConflict } from '../../../common';
import { SettingsService } from '../../../config';
import { Prisma, PrismaService } from '../../../database';
import { AuditDiff, AuditService } from '../../audit';
import { PassService, takePoolLock } from '../../gate';
import type { UpdateSettingsInput } from '../dto/admin.schemas';

export class SettingsUpdatedEvent extends DomainEvent {
  readonly eventName = EventNames.SettingsUpdated;
  constructor(readonly changedFields: string[]) { super(); }
}

const ARRAYS = ['passNumbers', 'officeDays'] as const;
const FIELDS = ['passNumbers', 'graceMinutes', 'retentionMonths', 'officeDays', 'officeOpenTime', 'officeCloseTime', 'endOfDayTime', 'passesFullAlertMinutes', 'officeName', 'officeAddress', 'reportingInstructions', 'privacyNotice', 'inviteSubject', 'inviteBody', 'cancellationSubject', 'cancellationBody'] as const;
const sorted = (a: readonly number[]) => [...a].sort((x, y) => x - y);

@Injectable()
export class SettingsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly diff: AuditDiff,
    private readonly passes: PassService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
    private readonly settings: SettingsService,
  ) {}

  /** Admin view of the full row. */
  async get(): Promise<Settings> {
    return this.prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
  }

  async getPublic() {
    return this.settings.getPublic();
  }

  /** R1–R5: strict full body, optimistic lock, no-op detection, pass sync under the pool lock, one audit row, event after commit. */
  async update(input: UpdateSettingsInput, expectedVersion: number): Promise<Settings> {
    const actor = this.ctx.current()?.actor;
    return this.prisma.transaction(async (tx) => {
      // The pool lock comes first whenever the pass list may change.
      await takePoolLock(tx);
      const cur = await tx.settings.findUniqueOrThrow({ where: { id: 1 } });
      if (cur.version !== expectedVersion) throw versionConflict(cur);
      const next: Record<string, unknown> = { ...input, passNumbers: sorted(input.passNumbers), officeDays: sorted(input.officeDays) };
      const changed = FIELDS.filter((f) => (ARRAYS as readonly string[]).includes(f)
        ? JSON.stringify(sorted(cur[f as 'passNumbers' | 'officeDays'])) !== JSON.stringify(next[f])
        : cur[f] !== next[f]);
      if (changed.length === 0) return cur;

      if (changed.includes('passNumbers')) await this.passes.syncPassNumbers(tx, next.passNumbers as number[], this.clock.now());
      const updated = await tx.settings.update({
        where: { id: 1 },
        data: { ...(next as Prisma.SettingsUncheckedUpdateInput), updatedById: actor?.kind === 'user' ? actor.id : null, version: { increment: 1 } },
      });
      const d = this.diff.diff('settings', cur as unknown as Record<string, unknown>, updated as unknown as Record<string, unknown>);
      await this.audit.record(tx, { action: 'settings.updated', entityType: 'settings', entityId: 1, before: d.before, after: d.after, meta: { changedFields: changed } });
      this.bus.publishAfterCommit(tx, new SettingsUpdatedEvent(changed));
      return updated;
    }, { isolation: 'ReadCommitted' });
  }
}
