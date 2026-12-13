import { Injectable, OnModuleInit } from '@nestjs/common';
import { Clock, EventBus, isOfficeDay, isoToDbDate, todayIst } from '../../../common';
import { SettingsService } from '../../../config';
import { PrismaService } from '../../../database';
import { JobNames, JobsService } from '../../jobs';
import { VisitsService } from '../../scheduling';
import { VisitLateFlaggedEvent } from '../events/coordination-events';

/** C-5…C-8: every minute; office days and today's visits only; one transaction per run. */
@Injectable()
export class LateCheckJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly settings: SettingsService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.jobs.register(JobNames.LateCheck, { policy: 'short', expireInSeconds: 50, retryLimit: 0 }, async () => { await this.run(); });
  }

  async run(): Promise<string[]> {
    const s = await this.settings.get();
    const at = this.clock.now();
    const today = todayIst(this.clock);
    if (!isOfficeDay(today, s.officeDays)) return [];
    return this.prisma.transaction(async (tx) => {
      const due = await tx.visit.findMany({ where: { visitDate: isoToDbDate(today), status: 'scheduled', late: false }, select: { id: true, slotStart: true } });
      const ids = due.filter((v) => v.slotStart.getTime() + s.graceMinutes * 60_000 <= at.getTime()).map((v) => v.id);
      const flagged = await this.visits.flagLateBatch(tx, ids, at);
      if (flagged.length) {
        const rows = await tx.visit.findMany({ where: { id: { in: flagged } }, select: { id: true, version: true } });
        for (const r of rows) this.bus.publishAfterCommit(tx, new VisitLateFlaggedEvent({ visitId: r.id, visitDate: today, version: r.version }));
      }
      return flagged;
    });
  }
}
