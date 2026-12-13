import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { GateModule } from '../gate';
import { JobsModule } from '../jobs';
import { SchedulingModule } from '../scheduling';
import { CoordinationController } from './controllers/coordination.controller';
import { LateCheckJob } from './jobs/late-check.job';
import { ContactNotesService } from './services/contact-notes.service';
import { NoShowService } from './services/no-show.service';
import { PullForwardService } from './services/pull-forward.service';
import { ReadyService } from './services/ready.service';

@Module({
  imports: [AuditModule, GateModule, JobsModule, SchedulingModule],
  controllers: [CoordinationController],
  providers: [ReadyService, NoShowService, PullForwardService, ContactNotesService, LateCheckJob],
  exports: [ReadyService, NoShowService, PullForwardService, ContactNotesService, LateCheckJob],
})
export class CoordinationModule {}
