import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Clock, HousekeepingTasks } from '../../../common';
import { PrismaService } from '../../../database';
import { JobNames } from '../jobs.constants';
import { JobsService } from '../services/jobs.service';

/** Runs every registered HousekeepingTask sequentially; one failure does not skip the rest, but fails the job so it retries (R32). */
@Injectable()
export class HousekeepingJob implements OnModuleInit {
  private readonly logger = new Logger('Housekeeping');

  constructor(
    private readonly jobs: JobsService,
    private readonly tasks: HousekeepingTasks,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.tasks.register({
      name: 'job-executions',
      run: async ({ at }) => ({ affected: (await this.prisma.jobExecution.deleteMany({ where: { completedAt: { lt: new Date(at.getTime() - 60 * 24 * 3_600_000) } } })).count }),
    });
    this.jobs.register(JobNames.Housekeeping, { policy: 'singleton', expireInSeconds: 600, retryLimit: 1 }, async () => { await this.run(); });
  }

  async run(): Promise<{ failed: string[] }> {
    const failed: string[] = [];
    const at = this.clock.now();
    for (const t of this.tasks.list()) {
      try {
        const r = await t.run({ at });
        this.logger.log(`housekeeping ${t.name}: ${r.affected} rows`);
      } catch (err) {
        failed.push(t.name);
        this.logger.error(`housekeeping ${t.name} failed: ${(err as Error).message}`);
      }
    }
    if (failed.length) throw new Error(`housekeeping tasks failed: ${failed.join(', ')}`);
    return { failed };
  }
}
