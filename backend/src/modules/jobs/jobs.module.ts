import { Module } from '@nestjs/common';
import { DailyTickJob } from './jobs/daily-tick.job';
import { HousekeepingJob } from './jobs/housekeeping.job';
import { BossProvider } from './services/boss.provider';
import { JobExecutionService } from './services/job-execution.service';
import { JobsService } from './services/jobs.service';

@Module({
  providers: [BossProvider, JobsService, JobExecutionService, DailyTickJob, HousekeepingJob],
  exports: [JobsService, JobExecutionService],
})
export class JobsModule {}
