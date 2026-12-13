import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { ImportsController } from './controllers/imports.controller';
import { RequirementsController } from './controllers/requirements.controller';
import { VisitsController } from './controllers/visits.controller';
import { CandidatesService } from './services/candidates.service';
import { DuplicateCheckService } from './services/duplicate-check.service';
import { RequirementsService } from './services/requirements.service';
import { ImportService } from './services/import.service';
import { VisitsQueryService } from './services/visits-query.service';
import { VisitsService } from './services/visits.service';

@Module({
  imports: [AuditModule],
  controllers: [RequirementsController, VisitsController, ImportsController],
  providers: [ImportService, VisitsService, VisitsQueryService, RequirementsService, CandidatesService, DuplicateCheckService],
  exports: [ImportService, VisitsService, VisitsQueryService, RequirementsService, CandidatesService, DuplicateCheckService],
})
export class SchedulingModule {}
