import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { AppConfig } from '../../../config/app-config';
import { Clock, HousekeepingTasks, RequestContext } from '../../../common';
import { SessionService } from './session.service';

@Injectable()
export class SessionSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionSweeper.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly sessions: SessionService,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
    private readonly housekeeping: HousekeepingTasks,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.housekeeping.register({ name: 'sessions', run: async ({ at }) => ({ affected: await this.sessions.purgeOld(at) }) });
    if (this.config.env === 'test') return; // tests call sweepOnce()
    this.timer = setInterval(() => void this.sweepOnce(), 30_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  sweepOnce() {
    return this.ctx.runAsSystem('session-sweep', this.clock.now(), async () => {
      try {
        return await this.sessions.sweep();
      } catch (err) {
        this.logger.error(`session sweep failed: ${(err as Error).message}`);
        return { expired: 0, locked: 0 };
      }
    }, 'job:session-sweep:0');
  }
}
