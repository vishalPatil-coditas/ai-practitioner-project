import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { AppConfig } from '../../../config/app-config';
import { JobNames, JobsService } from '../../jobs';
import { InvitesService } from '../services/invites.service';

/** Registers the two job handlers owned by invites (jobs spec 4.3). */
@Injectable()
export class InviteJobs implements OnModuleInit {
  constructor(private readonly jobs: JobsService, private readonly invites: InvitesService, @Inject('APP_CONFIG') private readonly config: AppConfig) {}

  onModuleInit(): void {
    const q = this.config.email.queue;
    this.jobs.register(JobNames.EmailSend, { retryLimit: q.retryLimit, retryDelay: q.retryDelaySec, retryBackoff: true, localConcurrency: 1, expireInSeconds: 300 }, async (data: { emailMessageId: string }, meta) => {
      await this.invites.send(data.emailMessageId, { attempt: meta.attempt, retryLimit: meta.retryLimit });
    });
    this.jobs.register(JobNames.InvitesReconcile, { policy: 'short', expireInSeconds: 240, retryLimit: 0 }, async () => {
      await this.invites.reconcile();
    });
  }
}
