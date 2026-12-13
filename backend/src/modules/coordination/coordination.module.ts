import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { GateModule } from '../gate';
import { JobsModule } from '../jobs';
import { SchedulingModule } from '../scheduling';
import { AlertsController } from './controllers/alerts.controller';
import { CoordinationController } from './controllers/coordination.controller';
import { AlertJobs } from './jobs/alert-jobs';
import { LateCheckJob } from './jobs/late-check.job';
import { AlertListeners } from './services/alert-listeners.service';
import { AlertsService } from './services/alerts.service';
import { ContactNotesService } from './services/contact-notes.service';
import { NoShowService } from './services/no-show.service';
import { PullForwardService } from './services/pull-forward.service';
import { ReadyService } from './services/ready.service';
import { UnscheduledResolutionService } from './services/unscheduled-resolution.service';

@Module({
  imports: [AuditModule, GateModule, JobsModule, SchedulingModule],
  controllers: [CoordinationController, AlertsController],
  providers: [ReadyService, NoShowService, PullForwardService, ContactNotesService, LateCheckJob, AlertsService, AlertListeners, AlertJobs, UnscheduledResolutionService],
  exports: [ReadyService, NoShowService, PullForwardService, ContactNotesService, LateCheckJob, AlertsService, AlertJobs, UnscheduledResolutionService],
})
export class CoordinationModule {}
