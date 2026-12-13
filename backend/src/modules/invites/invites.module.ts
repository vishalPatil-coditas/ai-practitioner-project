import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { JobsModule } from '../jobs';
import { SchedulingModule } from '../scheduling';
import { InvitesController } from './controllers/invites.controller';
import { SesWebhookController } from './controllers/ses-webhook.controller';
import { InviteJobs } from './jobs/invite-jobs';
import { VisitEventsListener } from './listeners/visit-events.listener';
import { EmailProvider } from './providers/email-provider.port';
import { NodemailerEmailProvider } from './providers/nodemailer-email.provider';
import { DeliveryStatusService } from './services/delivery-status.service';
import { EmailComposer } from './services/email-composer.service';
import { InvitesService } from './services/invites.service';
import { QrService } from './services/qr.service';
import { SendThrottle } from './services/send-throttle.service';
import { HttpsSnsCertFetcher, SnsCertFetcher, SnsSignatureVerifier } from './services/sns-signature-verifier.service';

@Module({
  imports: [AuditModule, JobsModule, SchedulingModule],
  controllers: [InvitesController, SesWebhookController],
  providers: [
    InvitesService, EmailComposer, QrService, SendThrottle, DeliveryStatusService, SnsSignatureVerifier, InviteJobs, VisitEventsListener,
    { provide: EmailProvider, useClass: NodemailerEmailProvider },
    { provide: SnsCertFetcher, useClass: HttpsSnsCertFetcher },
  ],
  exports: [InvitesService],
})
export class InvitesModule {}
