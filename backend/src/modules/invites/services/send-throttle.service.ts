import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../../../config/app-config';

/** In-process token bucket (R25): `SES_MAX_SEND_RATE` per second, burst 1 s. */
@Injectable()
export class SendThrottle {
  private tokens: number;
  private last = 0;
  private readonly rate: number;

  constructor(@Inject('APP_CONFIG') config: AppConfig) {
    this.rate = config.email.ses?.maxSendRate ?? 10;
    this.tokens = this.rate;
  }

  async acquire(): Promise<void> {
    for (;;) {
      const now = performance.now();
      if (this.last === 0) this.last = now;
      this.tokens = Math.min(this.rate, this.tokens + ((now - this.last) / 1000) * this.rate);
      this.last = now;
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await new Promise((r) => setTimeout(r, Math.ceil(((1 - this.tokens) / this.rate) * 1000)));
    }
  }
}
