import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Clock } from '../../../common';
import type { AppConfig } from '../../../config/app-config';

/** Mirrors a real account's lockout for unknown usernames so shape and counter match (L10). Keys are hashes; the name is never stored. */
@Injectable()
export class UnknownUserThrottle {
  private readonly state = new Map<string, { count: number; lockedUntil?: Date }>();

  constructor(private readonly clock: Clock, @Inject('APP_CONFIG') private readonly config: AppConfig) {}

  private key = (username: string) => createHash('sha256').update(username).digest('hex');

  lockedUntil(username: string): Date | undefined {
    const s = this.state.get(this.key(username));
    return s?.lockedUntil && s.lockedUntil > this.clock.now() ? s.lockedUntil : undefined;
  }

  /** Registers a failure; returns the count after it (restarting at 1 once a lock expired). */
  fail(username: string): { count: number; lockedUntil?: Date } {
    const k = this.key(username);
    const now = this.clock.now();
    let s = this.state.get(k);
    if (!s || (s.lockedUntil && s.lockedUntil <= now)) s = { count: 0 };
    s.count += 1;
    if (s.count >= this.config.auth.maxFailures) s.lockedUntil = new Date(now.getTime() + this.config.auth.lockMinutes * 60_000);
    this.state.set(k, s);
    if (this.state.size > 10_000) this.state.delete(this.state.keys().next().value as string);
    return { ...s };
  }
}
