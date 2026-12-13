import { Injectable, OnModuleInit } from '@nestjs/common';
import { Clock, combineIst, isOfficeDay, todayIst } from '../../../common';
import { SettingsService } from '../../../config';
import { JobNames } from '../jobs.constants';
import { JobExecutionService } from '../services/job-execution.service';
import { JobsService } from '../services/jobs.service';

/** Dispatcher (R20–R22): enqueues eod-report / morning-carryover at most once per IST day, reading settings fresh each run. */
@Injectable()
export class DailyTickJob implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly settings: SettingsService,
    private readonly clock: Clock,
    private readonly exec: JobExecutionService,
  ) {}

  onModuleInit(): void {
    this.jobs.register(JobNames.DailyTick, { policy: 'short', expireInSeconds: 50, retryLimit: 0 }, () => this.run());
  }

  async run(): Promise<void> {
    const s = await this.settings.get();
    const now = this.clock.now();
    const today = todayIst(this.clock);
    if (!isOfficeDay(today, s.officeDays)) return;
    if (now >= combineIst(today, s.endOfDayTime) && !(await this.exec.has(`eod:${today}`))) {
      await this.jobs.enqueue(JobNames.EodReport, { date: today }, { singletonKey: `eod:${today}` });
    }
    if (now >= combineIst(today, s.officeOpenTime) && !(await this.exec.has(`carryover:${today}`))) {
      await this.jobs.enqueue(JobNames.MorningCarryover, { date: today }, { singletonKey: `carryover:${today}` });
    }
  }
}
