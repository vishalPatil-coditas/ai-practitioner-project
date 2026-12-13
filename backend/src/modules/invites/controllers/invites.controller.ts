/* eslint-disable @typescript-eslint/no-unused-vars -- bodies on `{}` routes are validated only */
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Idempotent, Roles, accepted, ok, zodPipe } from '../../../common';
import { SettingsService } from '../../../config';
import { EmptyBody, TemplatePreviewBody, type TemplatePreviewInput } from '../dto/invite.schemas';
import { EmailComposer } from '../services/email-composer.service';
import { InvitesService } from '../services/invites.service';

const SAMPLE_QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

@Controller()
export class InvitesController {
  constructor(private readonly invites: InvitesService, private readonly composer: EmailComposer, private readonly settings: SettingsService) {}

  @Post('visits/:id/invites/resend')
  @Roles('ta')
  @Idempotent()
  async resend(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _b: unknown) {
    return accepted(await this.invites.resend(id));
  }

  @Get('visits/:id/invites')
  @Roles('ta')
  async list(@Param('id') id: string) {
    return this.invites.list(id);
  }

  @Post('invites/template/preview')
  @Roles('admin')
  @HttpCode(200)
  async preview(@Body(zodPipe(TemplatePreviewBody)) b: TemplatePreviewInput) {
    const s = await this.settings.get();
    const merged = {
      inviteSubject: b.inviteSubject ?? s.inviteSubject, inviteBody: b.inviteBody ?? s.inviteBody,
      cancellationSubject: b.cancellationSubject ?? s.cancellationSubject, cancellationBody: b.cancellationBody ?? s.cancellationBody,
      officeName: b.officeName ?? s.officeName, officeAddress: b.officeAddress ?? s.officeAddress,
      reportingInstructions: b.reportingInstructions ?? s.reportingInstructions, privacyNotice: b.privacyNotice ?? s.privacyNotice,
    };
    const start = new Date('2026-12-14T04:30:00Z');
    const c = this.composer.compose({ kind: b.kind, candidateName: 'Sample Candidate', requirementTitle: 'Sample Role', slotStart: start, slotEnd: new Date('2026-12-14T05:15:00Z'), settings: merged, hasQr: b.kind === 'invite' });
    return ok({ subject: c.subject, html: c.html.replace('cid:qr@ivm', SAMPLE_QR), text: c.text });
  }
}
