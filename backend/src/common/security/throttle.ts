import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { RequestContext } from '../context/request-context';
import { AppError } from '../errors/app-error';
import { Clock } from '../time/clock';
import { RATE_LIMIT_META, SKIP_THROTTLE_META } from './decorators';

export interface Bucket {
  limit: number;
  windowMs: number;
  /** 'user' keys by user id (fallback ip); 'ip' by ip; 'param:<name>' by a route param. */
  key: 'user' | 'ip' | `param:${string}`;
}

/** PD-R6 presets. EXPORT and GATE_SCAN are single buckets shared by their routes. */
export const RateLimits = {
  DEFAULT: { limit: 300, windowMs: 60_000, key: 'user' },
  LOGIN: { limit: 20, windowMs: 60_000, key: 'ip' },
  GATE_SCAN: { limit: 120, windowMs: 60_000, key: 'user' },
  SENSITIVE_WRITE: { limit: 10, windowMs: 60_000, key: 'user' },
  EXPORT: { limit: 6, windowMs: 60_000, key: 'user' },
  ADMIN: { limit: 60, windowMs: 60_000, key: 'user' },
  RETENTION_RUN: { limit: 2, windowMs: 60_000, key: 'ip' },
  INVITE_RESEND: { limit: 1, windowMs: 60_000, key: 'param:id' },
} as const satisfies Record<string, Bucket>;
export type RateLimitName = keyof typeof RateLimits;

export const RateLimit = (name: RateLimitName) => SetMetadata(RATE_LIMIT_META, name);

/** In-memory sliding window (single instance). A 429 is logged by the filter, never audited. */
@Injectable()
export class ThrottleGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly reflector: Reflector,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
  ) {}

  canActivate(c: ExecutionContext): boolean {
    if (c.getType() !== 'http') return true;
    const targets = [c.getHandler(), c.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SKIP_THROTTLE_META, targets)) return true;
    const name = this.reflector.getAllAndOverride<RateLimitName | undefined>(RATE_LIMIT_META, targets) ?? 'DEFAULT';
    const bucket: Bucket = RateLimits[name];
    const req = c.switchToHttp().getRequest<Request>();
    const cur = this.ctx.current();
    const who =
      bucket.key === 'ip' ? (cur?.ip ?? req.ip ?? 'unknown')
      : bucket.key.startsWith('param:') ? (req.params[bucket.key.slice(6)] ?? 'unknown')
      : (cur?.actor?.id ?? cur?.ip ?? req.ip ?? 'unknown');
    const key = `${name}:${who}`;
    const now = this.clock.now().getTime();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < bucket.windowMs);
    if (recent.length >= bucket.limit) {
      const retry = Math.ceil((recent[0]! + bucket.windowMs - now) / 1000);
      this.hits.set(key, recent);
      throw new AppError('RATE_LIMITED', { message: 'Too many requests', details: { retryAfterSeconds: retry, bucket: name } });
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(now);
    return true;
  }

  private prune(now: number): void {
    for (const [k, v] of this.hits) if (v.every((t) => now - t >= 60_000)) this.hits.delete(k);
  }
}
