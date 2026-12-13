import { EventEmitter2 } from '@nestjs/event-emitter';
import type { TxClient } from '../../database/tx';
import { takeCommitCallbacks } from '../../database/tx';
import { RequestContext } from '../context/request-context';
import { Clock } from '../time/clock';
import { DomainEvent } from './domain-event';
import { EventBus } from './event-bus';
import { EventNames } from './event-names';

class Fixed extends Clock { now() { return new Date('2026-12-12T04:30:00Z'); } }
class TestEvent extends DomainEvent { readonly eventName = 'visit.created'; constructor(readonly n: number) { super(); } }
const fakeTx = () => ({ $executeRaw: () => undefined }) as unknown as TxClient;

function make() {
  const emitter = new EventEmitter2();
  const ctx = new RequestContext();
  return { emitter, ctx, bus: new EventBus(emitter, ctx, new Fixed()) };
}
const flush = async (tx: TxClient) => { for (const cb of takeCommitCallbacks(tx)) await cb(); };

describe('EventBus', () => {
  it('A10: publishAfterCommit delivers nothing until commit, in order; a rolled-back tx delivers nothing', async () => {
    const { emitter, bus } = make();
    const seen: number[] = [];
    emitter.on('visit.created', (e: TestEvent) => void seen.push(e.n));
    const tx = fakeTx();
    bus.publishAfterCommit(tx, new TestEvent(1));
    bus.publishAfterCommit(tx, new TestEvent(2));
    await bus.idle();
    expect(seen).toEqual([]);
    await flush(tx);
    await bus.idle();
    expect(seen).toEqual([1, 2]);

    const rolledBack = fakeTx();
    bus.publishAfterCommit(rolledBack, new TestEvent(3));
    // rollback: callbacks are discarded by PrismaService.transaction and never run
    await bus.idle();
    expect(seen).toEqual([1, 2]);
  });

  it('stamps eventId, occurredAt (Clock), actor, device and requestId from the context', async () => {
    const { emitter, bus, ctx } = make();
    let got: TestEvent | undefined;
    emitter.on('visit.created', (e: TestEvent) => void (got = e));
    ctx.run({ requestId: 'req-12345678', actor: { kind: 'user', id: 'u1', role: 'ta' }, deviceId: 'dev-12345678', startedAt: new Date() }, () => bus.publish(new TestEvent(1)));
    await bus.idle();
    expect(got).toMatchObject({ requestId: 'req-12345678', actor: { kind: 'user', id: 'u1', role: 'ta', deviceId: 'dev-12345678' } });
    expect(got!.eventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(got!.occurredAt.toISOString()).toBe('2026-12-12T04:30:00.000Z');
  });

  it('a throwing or rejecting listener never reaches the publisher or other listeners', async () => {
    const { emitter, bus } = make();
    const seen: number[] = [];
    emitter.on('visit.created', () => { throw new Error('boom'); });
    emitter.on('visit.created', async () => { throw new Error('async boom'); });
    emitter.on('visit.created', (e: TestEvent) => void seen.push(e.n));
    expect(() => bus.publish(new TestEvent(7))).not.toThrow();
    await bus.idle();
    expect(seen).toEqual([7]);
  });

  it('rejects a non-transaction client', () => {
    const { bus } = make();
    expect(() => bus.publishAfterCommit({} as TxClient, new TestEvent(1))).toThrow(TypeError);
  });

  it('is FIFO across publishes', async () => {
    const { emitter, bus } = make();
    const seen: number[] = [];
    emitter.on('visit.created', async (e: TestEvent) => { await new Promise((r) => setTimeout(r, e.n === 1 ? 20 : 0)); seen.push(e.n); });
    bus.publish(new TestEvent(1));
    bus.publish(new TestEvent(2));
    await bus.idle();
    expect(seen).toEqual([1, 2]);
  });
});

describe('EventNames', () => {
  it('has the 30 names of root §9', () => {
    expect(Object.values(EventNames).sort()).toEqual([
      'alert.created', 'alert.updated', 'invite.status_changed', 'pass.pool_changed', 'pass.state_changed', 'retention.completed',
      'session.locked', 'session.revoked', 'settings.updated', 'unscheduled.recorded', 'unscheduled.resolved', 'user.credential_reset',
      'user.deactivated', 'user.role_changed', 'visit.admitted', 'visit.arrived', 'visit.cancelled', 'visit.contact_noted', 'visit.corrected',
      'visit.created', 'visit.exited', 'visit.late_flagged', 'visit.left_before_admit', 'visit.no_show_confirmed', 'visit.no_show_undone',
      'visit.pulled_forward', 'visit.ready_changed', 'visit.rescheduled', 'visit.stepped_out', 'visit.updated',
    ].sort());
  });
});
