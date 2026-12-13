import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Clock } from '../time/clock';

export interface Actor {
  kind: 'user' | 'system';
  id?: string;
  role?: 'admin' | 'ta' | 'security';
  sessionId?: string;
  /** For system actors: job/webhook name. */
  name?: string;
}

export interface RequestContextData {
  requestId: string;
  actor?: Actor;
  deviceId?: string;
  ip?: string;
  userAgent?: string;
  startedAt: Date;
}

const storage = new AsyncLocalStorage<RequestContextData>();

/** Audit and VisitEvent writers read actor/device/ip/requestId only from here. */
@Injectable()
export class RequestContext {
  run<T>(data: RequestContextData, fn: () => T): T {
    return storage.run(data, fn);
  }

  /** Jobs and webhooks. */
  runAsSystem<T>(name: string, startedAt: Date, fn: () => T, requestId = `system-${name}`): T {
    return storage.run({ requestId, actor: { kind: 'system', name }, startedAt }, fn);
  }

  current(): RequestContextData | undefined {
    return storage.getStore();
  }

  requireCurrent(): RequestContextData {
    const c = storage.getStore();
    if (!c) throw new Error('No request context');
    return c;
  }

  setActor(actor: Actor): void {
    const c = storage.getStore();
    if (c) c.actor = actor;
  }
}

export const runAsSystemWithClock = <T>(ctx: RequestContext, clock: Clock, name: string, fn: () => T): T =>
  ctx.runAsSystem(name, clock.now(), fn);
