import { Inject, Injectable, Logger } from '@nestjs/common';
import PgBoss from 'pg-boss';
import type { AppConfig } from '../../../config/app-config';

/** One pg-boss instance per process with its own small pool (R1). */
@Injectable()
export class BossProvider {
  private readonly logger = new Logger('PgBoss');
  readonly boss: PgBoss;
  started = false;

  constructor(@Inject('APP_CONFIG') config: AppConfig) {
    const url = new URL(config.db.url.reveal());
    url.searchParams.delete('schema');
    this.boss = new PgBoss({ connectionString: url.toString(), schema: config.db.pgbossSchema, max: 5 });
    this.boss.on('error', (e) => this.logger.error(`pg-boss error: ${e.message}`));
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.boss.start();
    this.started = true;
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    await this.boss.stop({ graceful: true, timeout: 30_000 });
  }
}
