import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Clock, todayIst } from '../../../common';
import type { AppConfig } from '../../../config/app-config';
import { LiveGateway } from '../live.gateway';
import { LiveEmitter } from './emitter.service';

/** `server.tick` every 10 s, day-change detection and the 30 s expiry sweep (R-8, R-28). Tests call the *Once methods. */
@Injectable()
export class ClockTicker implements OnModuleInit, OnModuleDestroy {
  private timers: NodeJS.Timeout[] = [];
  private lastDay: string;

  constructor(
    private readonly gateway: LiveGateway,
    private readonly emitter: LiveEmitter,
    private readonly clock: Clock,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {
    this.lastDay = todayIst(clock);
  }

  onModuleInit(): void {
    if (this.config.env === 'test') return;
    this.timers.push(setInterval(() => void this.tickOnce(), 10_000), setInterval(() => void this.gateway.sweepExpired(), 30_000));
    this.timers.forEach((t) => t.unref());
  }

  onModuleDestroy(): void {
    this.timers.forEach(clearInterval);
  }

  async tickOnce(): Promise<void> {
    this.emitter.emitAll('server.tick', { serverTime: this.emitter.ts() });
    const today = todayIst(this.clock);
    if (today !== this.lastDay) {
      this.lastDay = today;
      await this.gateway.rollDay(today);
      this.emitter.emitAll('server.day_changed', { today });
    }
  }
}
