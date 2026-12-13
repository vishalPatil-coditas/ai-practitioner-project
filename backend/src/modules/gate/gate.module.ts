import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { SchedulingModule } from '../scheduling';
import { GateService } from './services/gate.service';
import { PassQueryService } from './services/pass-query.service';
import { PassService } from './services/pass.service';

@Module({
  imports: [AuditModule, SchedulingModule],
  providers: [PassService, PassQueryService, GateService],
  exports: [PassService, PassQueryService, GateService],
})
export class GateModule {}
