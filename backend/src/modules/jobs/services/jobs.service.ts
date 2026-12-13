import { BeforeApplicationShutdown, Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { AppConfig } from '../../../config/app-config';
import { Clock, HealthContributors, RequestContext } from '../../../common';
import { DEAD_LETTER_QUEUE, QUEUE_DEFAULTS, type JobOptions } from '../jobs.constants';
import { SCHEDULES } from '../schedules';
import { BossProvider } from './boss.provider';
import { runWrapped, type JobHandler, type JobMeta } from './handler-wrapper';

interface Registered {
  name: string;
  opts: JobOptions;
  handler: JobHandler<never>;
}

@Injectable()
export class JobsService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(JobsService.name);
  private readonly registry = new Map<string, Registered>();
  private bootstrapped = false;

  constructor(
    private readonly provider: BossProvider,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
    private readonly health: HealthContributors,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  /** Registration phase (R2): only records. */
  register<T = unknown>(name: string, opts: JobOptions, handler: JobHandler<T>): void {
    if (this.bootstrapped) throw new Error(`register("${name}") after jobs started`);
    this.registry.set(name, { name, opts, handler: handler as JobHandler<never> });
  }

  has(name: string): boolean {
    return this.registry.has(name);
  }

  /** Start phase (R3). */
  async onApplicationBootstrap(): Promise<void> {
    for (const s of SCHEDULES) {
      if (!this.registry.has(s.name)) throw new Error(`Scheduled job "${s.name}" has no registered handler`);
    }
    await this.provider.start();
    const boss = this.provider.boss;
    await boss.createQueue(DEAD_LETTER_QUEUE, { retentionDays: 14 } as never);
    const scheduled = new Map(SCHEDULES.map((s) => [s.name as string, s]));
    for (const r of this.registry.values()) {
      const o = { ...QUEUE_DEFAULTS, ...(scheduled.get(r.name)?.queue ?? {}), ...r.opts };
      await boss.createQueue(r.name, {
        policy: o.policy ?? 'standard',
        retryLimit: o.retryLimit, retryDelay: o.retryDelay, retryBackoff: o.retryBackoff,
        expireInSeconds: o.expireInSeconds, retentionDays: o.retentionDays, deadLetter: o.deadLetter,
      } as never);
      await boss.updateQueue(r.name, { retryLimit: o.retryLimit, expireInSeconds: o.expireInSeconds } as never).catch(() => undefined);
    }
    if (this.config.env !== 'test') {
      const existing = await boss.getSchedules();
      for (const e of existing) if (!scheduled.has(e.name)) await boss.unschedule(e.name);
      for (const s of SCHEDULES) await boss.schedule(s.name, s.cron, {}, { tz: s.tz } as never);
    }
    for (const r of this.registry.values()) {
      const concurrency = r.opts.localConcurrency ?? 1;
      await boss.work(r.name, { includeMetadata: true, localConcurrency: concurrency } as never, async (jobs: unknown) => {
        for (const j of jobs as { id: string; data: unknown; retryCount?: number; retryLimit?: number }[]) {
          await runWrapped(this.ctx, this.clock, r.handler as JobHandler<unknown>, j.data, {
            id: j.id, name: r.name, attempt: j.retryCount ?? 0, retryLimit: j.retryLimit ?? QUEUE_DEFAULTS.retryLimit,
          });
        }
      });
    }
    await boss.work(DEAD_LETTER_QUEUE, async (jobs: unknown) => {
      for (const j of jobs as { id: string; data: unknown }[]) this.logger.error(`job.dead_lettered ${JSON.stringify({ jobId: j.id })}`);
    });
    this.health.register({ name: 'pgboss', check: async () => { if (!(await this.isHealthy())) throw new Error('pg-boss unavailable'); } });
    this.bootstrapped = true;
  }

  /** Graceful stop (R5): wait for in-flight handlers while the DB is still open. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.provider.stop();
  }

  async enqueue(name: string, data: object = {}, opts: { singletonKey?: string; startAfter?: Date | number } = {}): Promise<{ jobId: string; coalesced: boolean }> {
    if (!this.provider.started) throw new Error('jobs are not started');
    const id = await this.provider.boss.send(name, data, opts as never);
    if (id) return { jobId: id, coalesced: false };
    const existing = opts.singletonKey ? await this.findOpenJob(name, opts.singletonKey) : undefined;
    return { jobId: existing ?? '', coalesced: true };
  }

  private async findOpenJob(name: string, singletonKey: string): Promise<string | undefined> {
    const schema = this.config.db.pgbossSchema.replace(/[^a-zA-Z0-9_]/g, '');
    const r = await this.provider.boss.getDb().executeSql(
      `SELECT id FROM ${schema}.job WHERE name = $1 AND singleton_key = $2 AND state IN ('created','retry','active') ORDER BY created_on DESC LIMIT 1`,
      [name, singletonKey],
    );
    return (r.rows[0] as { id?: string } | undefined)?.id;
  }

  /** Test helper (R7): runs the registered handler once, in-process, through the wrapper. */
  async runJob(name: string, data: object = {}): Promise<void> {
    if (this.config.env !== 'test') throw new Error('runJob is available only when NODE_ENV=test');
    const r = this.registry.get(name);
    if (!r) throw new Error(`No handler registered for "${name}"`);
    const meta: JobMeta = { id: `run-${Date.now().toString(36)}`, name, attempt: 0, retryLimit: 0 }; // eslint-disable-line no-restricted-syntax
    await runWrapped(this.ctx, this.clock, r.handler as JobHandler<unknown>, data, meta);
  }

  async isHealthy(): Promise<boolean> {
    if (!this.provider.started) return false;
    try {
      await this.provider.boss.getQueueSize(DEAD_LETTER_QUEUE);
      return true;
    } catch {
      return false;
    }
  }

  async stats(): Promise<{ queueLagSeconds: number; deadLetterCount: number }> {
    const dead = await this.provider.boss.getQueueSize(DEAD_LETTER_QUEUE).catch(() => 0);
    return { queueLagSeconds: 0, deadLetterCount: dead };
  }
}
