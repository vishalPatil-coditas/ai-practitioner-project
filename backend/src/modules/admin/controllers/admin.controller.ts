/* eslint-disable @typescript-eslint/no-unused-vars -- bodies on `{}` routes are validated only */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { IfMatch, IfMatchVersion, Idempotent, RateLimit, RequestContext, Roles, accepted, cursorPage, zodPipe, Clock } from '../../../common';
import { SettingsService } from '../../../config';
import { PrismaService } from '../../../database';
import { AuditFeedQuery, AuditQueryService, type AuditFeedFilters } from '../../audit';
import { JobNames, JobsService } from '../../jobs';
import { PassQueryService, PassService } from '../../gate';
import { AnonymiseBody, CorrectBody, EmptyBody, UnblockBody, UpdateSettingsBody, type CorrectInput, type UpdateSettingsInput } from '../dto/admin.schemas';
import { PrivacyService } from '../services/privacy.service';
import { SettingsAdminService } from '../services/settings-admin.service';
import { VisitCorrectionService } from '../services/visit-correction.service';

@Controller()
export class AdminController {
  constructor(
    private readonly settings: SettingsAdminService,
    private readonly publicSettings: SettingsService,
    private readonly audit: AuditQueryService,
    private readonly corrections: VisitCorrectionService,
    private readonly passes: PassService,
    private readonly passQuery: PassQueryService,
    private readonly privacy: PrivacyService,
    private readonly jobs: JobsService,
    private readonly prisma: PrismaService,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
  ) {}

  @Get('settings/public')
  @Roles('security', 'ta')
  pub() {
    return this.publicSettings.getPublic();
  }

  @Get('admin/settings')
  @Roles('admin')
  @RateLimit('ADMIN')
  getSettings() {
    return this.settings.get();
  }

  @Put('admin/settings')
  @Roles('admin')
  @RateLimit('ADMIN')
  @IfMatch({ required: true })
  put(@Body(zodPipe(UpdateSettingsBody)) b: UpdateSettingsInput, @IfMatchVersion() v: number) {
    return this.settings.update(b, v);
  }

  @Get('admin/audit')
  @Roles('admin')
  @RateLimit('ADMIN')
  async auditFeed(@Query(zodPipe(AuditFeedQuery)) q: AuditFeedFilters) {
    const r = await this.audit.query(q);
    return cursorPage(r.rows, r.nextCursor);
  }

  @Post('admin/visits/:id/correct')
  @Roles('admin')
  @HttpCode(200)
  @RateLimit('ADMIN')
  @IfMatch({ required: true })
  correct(@Param('id') id: string, @Body(zodPipe(CorrectBody)) b: CorrectInput, @IfMatchVersion() v: number) {
    return this.corrections.correct(id, b, v);
  }

  @Post('admin/passes/:number/unblock')
  @Roles('admin')
  @HttpCode(200)
  @RateLimit('ADMIN')
  @Idempotent()
  async unblock(@Param('number', ParseIntPipe) number: number, @Body(zodPipe(UnblockBody)) b: { note?: string }) {
    await this.prisma.transaction((tx) => this.passes.unblock(tx, { number, note: b.note, at: this.clock.now() }));
    return this.passQuery.get(number);
  }

  @Post('admin/candidates/:id/anonymise')
  @Roles('admin')
  @HttpCode(204)
  @RateLimit('ADMIN')
  @Idempotent()
  async anonymise(@Param('id') id: string, @Body(zodPipe(AnonymiseBody)) b: { reason: string }) {
    await this.privacy.anonymiseCandidate(id, b.reason);
  }

  @Post('admin/retention/run')
  @Roles('admin')
  @RateLimit('RETENTION_RUN')
  async runRetention(@Body(zodPipe(EmptyBody)) _b: unknown) {
    const actor = this.ctx.current()?.actor;
    const r = await this.jobs.enqueue(JobNames.RetentionPurge, { trigger: 'manual', requestedById: actor?.id }, { singletonKey: 'retention-purge' });
    return accepted({ queued: true, jobId: r.jobId });
  }
}
