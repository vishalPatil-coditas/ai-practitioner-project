import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CoordinationModule } from '../coordination';
import { GateModule } from '../gate';
import { JobsModule } from '../jobs';
import { SchedulingModule } from '../scheduling';
import { DashboardController } from './controllers/dashboard.controller';
import { ReportsController } from './controllers/reports.controller';
import { EodJobs } from './jobs/eod.jobs';
import { ReportingRepository } from './repositories/reporting.repository';
import { DashboardQueryService } from './services/dashboard-query.service';
import { EodService } from './services/eod.service';
import { ExportService } from './services/export.service';
import { HistoryService } from './services/history.service';
import { LiveReadService } from './services/live-read.service';
import { MetricsService } from './services/metrics.service';

@Module({
  imports: [AuditModule, CoordinationModule, GateModule, JobsModule, SchedulingModule],
  controllers: [DashboardController, ReportsController],
  providers: [ReportingRepository, DashboardQueryService, LiveReadService, HistoryService, MetricsService, EodService, ExportService, EodJobs],
  exports: [DashboardQueryService, LiveReadService, EodService, HistoryService, MetricsService, ExportService, EodJobs],
})
export class ReportingModule {}
