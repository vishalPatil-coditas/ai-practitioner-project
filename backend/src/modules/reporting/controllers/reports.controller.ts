import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { RateLimit, RawResponse, Roles, WeakEtag, ok, paged, zodPipe } from '../../../common';
import { EodQuery, HistoryQuery, MetricsQuery, type HistoryFilters, type MetricsFilters } from '../dto/report.schemas';
import { EodService } from '../services/eod.service';
import { ExportService } from '../services/export.service';
import { HistoryService } from '../services/history.service';
import { MetricsService } from '../services/metrics.service';

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly history: HistoryService,
    private readonly metrics: MetricsService,
    private readonly eod: EodService,
    private readonly exports: ExportService,
  ) {}

  private csv(res: Response, r: { stream: NodeJS.ReadableStream; filename: string }): StreamableFile {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(r.stream as never);
  }

  @Get('visits')
  @Roles('ta')
  async visits(@Query(zodPipe(HistoryQuery)) q: HistoryFilters) {
    const { items, total } = await this.history.page(q);
    return paged(items, total, q);
  }

  @Get('metrics')
  @Roles('ta')
  async metricsRoute(@Query(zodPipe(MetricsQuery)) q: MetricsFilters) {
    const { from, to } = this.history.resolveRange(q);
    return ok(await this.metrics.metrics(from, to, q.requirementId));
  }

  @Get('export/visits.csv')
  @Roles('ta')
  @RateLimit('EXPORT')
  @RawResponse()
  async visitsCsv(@Query(zodPipe(HistoryQuery)) q: HistoryFilters, @Res({ passthrough: true }) res: Response) {
    return this.csv(res, await this.exports.visitsCsv(q));
  }

  @Get('export/metrics.csv')
  @Roles('ta')
  @RateLimit('EXPORT')
  @RawResponse()
  async metricsCsv(@Query(zodPipe(MetricsQuery)) q: MetricsFilters, @Res({ passthrough: true }) res: Response) {
    return this.csv(res, await this.exports.metricsCsv(q));
  }

  @Get('eod')
  @Roles('security', 'ta')
  @WeakEtag()
  async eodReport(@Query(zodPipe(EodQuery)) q: { date?: string }) {
    return this.eod.report(this.eod.resolveDate(q.date));
  }

  @Get('eod/export.csv')
  @Roles('ta')
  @RateLimit('EXPORT')
  @RawResponse()
  async eodCsv(@Query(zodPipe(EodQuery)) q: { date?: string }, @Res({ passthrough: true }) res: Response) {
    return this.csv(res, await this.exports.eodCsv(this.eod.resolveDate(q.date)));
  }
}
