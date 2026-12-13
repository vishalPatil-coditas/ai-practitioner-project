import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { onCommit, type TxClient } from '../../database/tx';
import { RequestContext } from '../context/request-context';
import { Clock } from '../time/clock';
import type { DomainEvent } from './domain-event';

/**
 * Post-commit, per-process FIFO, asynchronous (not awaited by the request path). At-most-once;
 * listeners run via the emitter and are isolated from each other and from the publisher.
 */
@Injectable()
export class EventBus {
  private readonly logger = new Logger(EventBus.name);
  private readonly queue: DomainEvent[] = [];
  private draining?: Promise<void>;

  constructor(
    private readonly emitter: EventEmitter2,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
  ) {}

  /** Buffered on the transaction; flushed on commit in publish order, discarded on rollback. */
  publishAfterCommit(tx: TxClient, event: DomainEvent): void {
    if (!tx || typeof (tx as { $executeRaw?: unknown }).$executeRaw !== 'function') {
      throw new TypeError('publishAfterCommit requires a transaction client');
    }
    this.stamp(event);
    onCommit(tx, () => this.enqueue(event));
  }

  /** Outside a transaction (a job after its own commit, a webhook). */
  publish(event: DomainEvent): void {
    this.stamp(event);
    this.enqueue(event);
  }

  /** Resolves when the queue has drained (test hook). */
  async idle(): Promise<void> {
    while (this.draining) await this.draining;
  }

  private stamp(event: DomainEvent): void {
    const c = this.ctx.current();
    event.eventId ||= randomUUID();
    event.occurredAt ||= this.clock.now();
    event.actor ||= {
      kind: c?.actor?.kind ?? 'system',
      ...(c?.actor?.id ? { id: c.actor.id } : {}),
      ...(c?.actor?.role ? { role: c.actor.role } : {}),
      ...(c?.deviceId ? { deviceId: c.deviceId } : {}),
    };
    if (c?.requestId && !event.requestId) event.requestId = c.requestId;
  }

  private enqueue(event: DomainEvent): void {
    this.queue.push(event);
    this.draining ??= this.drain().finally(() => {
      this.draining = undefined;
    });
  }

  private async drain(): Promise<void> {
    // yield first so the publisher's request path is never blocked by listeners
    await Promise.resolve();
    for (let ev = this.queue.shift(); ev; ev = this.queue.shift()) {
      try {
        const results = await Promise.allSettled(this.emitter.listeners(ev.eventName).map((l) => Promise.resolve().then(() => (l as (e: DomainEvent) => unknown)(ev))));
        for (const r of results) {
          if (r.status === 'rejected') this.logger.error(`listener rejected {eventName:${ev.eventName}, eventId:${ev.eventId}}: ${String(r.reason)}`);
        }
      } catch (err) {
        this.logger.error(`dispatch failed {eventName:${ev.eventName}, eventId:${ev.eventId}}: ${(err as Error).message}`);
      }
    }
  }
}
