import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { SchedulingModule } from '../scheduling';
import { GateController } from './controllers/gate.controller';
import { UnscheduledController } from './controllers/unscheduled.controller';
import { GateQueryService } from './services/gate-query.service';
import { GateService } from './services/gate.service';
import { PassQueryService } from './services/pass-query.service';
import { PassService } from './services/pass.service';
import { UnscheduledService } from './services/unscheduled.service';

@Module({
  imports: [AuditModule, SchedulingModule],
  controllers: [GateController, UnscheduledController],
  providers: [PassService, PassQueryService, GateService, GateQueryService, UnscheduledService],
  exports: [PassService, PassQueryService, GateService, GateQueryService, UnscheduledService],
})
export class GateModule {}
