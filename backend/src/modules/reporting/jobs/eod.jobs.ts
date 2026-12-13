import { Injectable, OnModuleInit } from '@nestjs/common';
import { Clock } from '../../../common';
import { AlertsService } from '../../coordination';
import { JobExecutionService, JobNames, JobsService } from '../../jobs';
import { EodService } from '../services/eod.service';

/** `eod-report` (P-23) and `morning-carryover` (P-24): once per IST date through JobExecution markers. */
@Injectable()
export class EodJobs implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly exec: JobExecutionService,
    private readonly eod: EodService,
    private readonly alerts: AlertsService,
    private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.jobs.register(JobNames.EodReport, { policy: 'singleton', expireInSeconds: 300 }, async (d: { date: string }) => { await this.runEod(d.date); });
    this.jobs.register(JobNames.MorningCarryover, { policy: 'singleton', expireInSeconds: 300 }, async (d: { date: string }) => { await this.runCarryover(d.date); });
  }

  /** Marker is written even when nothing is open (JOBS-Q7); with zero items no alert is raised. */
  async runEod(date: string) {
    return this.exec.runOnce(`eod:${date}`, JobNames.EodReport, async (tx) => {
      const c = await this.eod.counts(date);
      const count = c.inside + c.steppedOut + c.blockedToday + c.scheduledNoArrival;
      if (count > 0) await this.alerts.raise({ type: 'eod_open_items', severity: 'warning', requiresAck: true, dedupeKey: `eod_open_items:${date}`, payload: { date, count, kind: 'eod' } }, tx);
      return { count };
    });
  }

  async runCarryover(date: string) {
    return this.exec.runOnce(`carryover:${date}`, JobNames.MorningCarryover, async (tx) => {
      const c = await this.eod.counts(date);
      const count = c.olderOpen + c.blockedEarlier;
      if (count > 0) await this.alerts.raise({ type: 'eod_open_items', severity: 'warning', requiresAck: true, dedupeKey: `eod_open_items:carryover:${date}`, payload: { date, count, kind: 'carryover' } }, tx);
      return { count };
    });
  }
}
