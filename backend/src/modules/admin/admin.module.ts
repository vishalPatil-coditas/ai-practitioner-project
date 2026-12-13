import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CoordinationModule } from '../coordination';
import { GateModule } from '../gate';
import { InvitesModule } from '../invites';
import { JobsModule } from '../jobs';
import { SchedulingModule } from '../scheduling';
import { AdminController } from './controllers/admin.controller';
import { RetentionPurgeJob } from './jobs/retention-purge.job';
import { PrivacyService } from './services/privacy.service';
import { SettingsAdminService } from './services/settings-admin.service';
import { VisitCorrectionService } from './services/visit-correction.service';

@Module({
  imports: [AuditModule, CoordinationModule, GateModule, InvitesModule, JobsModule, SchedulingModule],
  controllers: [AdminController],
  providers: [SettingsAdminService, VisitCorrectionService, PrivacyService, RetentionPurgeJob],
  exports: [SettingsAdminService, VisitCorrectionService, PrivacyService, RetentionPurgeJob],
})
export class AdminModule {}
