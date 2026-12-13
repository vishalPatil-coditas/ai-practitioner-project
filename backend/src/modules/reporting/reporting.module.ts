import { Module } from '@nestjs/common';
import { CoordinationModule } from '../coordination';
import { GateModule } from '../gate';
import { SchedulingModule } from '../scheduling';
import { DashboardController } from './controllers/dashboard.controller';
import { ReportingRepository } from './repositories/reporting.repository';
import { DashboardQueryService } from './services/dashboard-query.service';
import { LiveReadService } from './services/live-read.service';

@Module({
  imports: [CoordinationModule, GateModule, SchedulingModule],
  controllers: [DashboardController],
  providers: [ReportingRepository, DashboardQueryService, LiveReadService],
  exports: [DashboardQueryService, LiveReadService],
})
export class ReportingModule {}
