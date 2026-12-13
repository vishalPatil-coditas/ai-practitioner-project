import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobNames, JobsService } from '../../jobs';
import { PrivacyService } from '../services/privacy.service';

@Injectable()
export class RetentionPurgeJob implements OnModuleInit {
  constructor(private readonly jobs: JobsService, private readonly privacy: PrivacyService) {}

  onModuleInit(): void {
    this.jobs.register(JobNames.RetentionPurge, { policy: 'singleton', expireInSeconds: 1800, retryLimit: 2 }, async (d: { trigger?: 'scheduled' | 'manual'; requestedById?: string }, meta) => {
      await this.privacy.runRetention({ trigger: d.trigger ?? 'scheduled', requestedById: d.requestedById, jobId: meta.id });
    });
  }
}
