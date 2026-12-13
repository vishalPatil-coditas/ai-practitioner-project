import { Injectable } from '@nestjs/common';
import { AppError, EventBus, RequestContext, maskContactText } from '../../../common';
import { PrismaService, Prisma, onCommit, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { PassPoolChangedEvent, PassStateChangedEvent } from '../events/gate-events';
import { assertPoolLocked } from '../pass-pool-lock';
import { PassQueryService } from './pass-query.service';

export type PassOutcome = 'returned' | 'not_returned' | 'lost';
const poolMarked = new WeakSet<object>();

/** Single writer of `Pass` (G-21). Every method takes an explicit `at`; there is no SQL now(). */
@Injectable()
export class PassService {
  constructor(
    private readonly audit: AuditService,
    private readonly bus: EventBus,
    private readonly query: PassQueryService,
    private readonly ctx: RequestContext,
    private readonly prisma: PrismaService,
  ) {}

  /** One `pass.pool_changed` per transaction, computed after commit from committed state. */
  private poolChanged(tx: TxClient): void {
    if (poolMarked.has(tx)) return;
    poolMarked.add(tx);
    onCommit(tx, async () => { this.bus.publish(new PassPoolChangedEvent(await this.query.summary())); });
  }

  private actorId(): string | null {
    const a = this.ctx.current()?.actor;
    return a?.kind === 'user' ? (a.id ?? null) : null;
  }

  /** Admit only; the pool lock must already be held. Failures are classified (G-13) and the caller's transaction rolls back. */
  async allocate(tx: TxClient, p: { visitId: string; number: number; at: Date }): Promise<void> {
    assertPoolLocked(tx);
    const rows = await tx.$queryRaw<{ number: number }[]>(Prisma.sql`
      UPDATE "Pass" SET "state" = 'in_use'::"PassState", "currentVisitId" = ${p.visitId}::uuid, "assignedAt" = ${p.at}, "stateChangedAt" = ${p.at}, "version" = "version" + 1
       WHERE "number" = ${p.number} AND "active" AND "state" = 'free'::"PassState"
         AND (SELECT count(*) FROM "Pass" WHERE "state" = 'in_use'::"PassState") < (SELECT cardinality("passNumbers") FROM "Settings" WHERE "id" = 1)
      RETURNING "number"`);
    if (rows.length === 0) throw await this.classify(tx, p.number);
    await this.audit.record(tx, { action: 'pass.assigned', entityType: 'pass', entityId: p.number, before: { state: 'free' }, after: { state: 'in_use', currentVisitId: p.visitId } });
    this.bus.publishAfterCommit(tx, new PassStateChangedEvent(p.number, 'free', 'in_use', undefined, p.visitId));
    this.poolChanged(tx);
  }

  private async classify(tx: TxClient, number: number): Promise<AppError> {
    const pass = await tx.pass.findUnique({ where: { number } });
    if (!pass || !pass.active) return new AppError('PASS_INVALID', { message: 'That pass is not in the pool', details: [{ path: 'passNumber', message: 'is not an active pass' }] });
    if (pass.state === 'blocked') return new AppError('PASS_BLOCKED', { message: 'That pass is blocked' });
    if (pass.state === 'in_use') return new AppError('PASS_IN_USE', { message: 'That pass is already in use' });
    const s = await this.query.summary(tx);
    // The pass looked taken when the UPDATE ran but was released before this re-read: it was in use (a race), the pool is not full.
    if (s.inUse < s.total) return new AppError('PASS_IN_USE', { message: 'That pass was in use a moment ago' });
    return new AppError('POOL_FULL', { message: 'No pass can be issued right now', details: { free: s.free, total: s.total } });
  }

  /** T4/T5/T14: returned frees the pass, not_returned/lost block it. No pool lock needed. */
  async release(tx: TxClient, p: { visitId: string; outcome: PassOutcome; at: Date }): Promise<number> {
    const returned = p.outcome === 'returned';
    const rows = await tx.$queryRaw<{ number: number }[]>(Prisma.sql`
      UPDATE "Pass" SET "state" = ${returned ? 'free' : 'blocked'}::"PassState",
             "blockedReason" = ${returned ? null : p.outcome}::"PassBlockedReason", "blockedById" = ${returned ? null : this.actorId()}::uuid, "blockedNote" = NULL,
             "currentVisitId" = NULL, "stateChangedAt" = ${p.at}, "version" = "version" + 1
       WHERE "currentVisitId" = ${p.visitId}::uuid AND "state" = 'in_use'::"PassState"
      RETURNING "number"`);
    const n = rows[0]?.number;
    if (n === undefined) throw new Error(`pass invariant violated: visit ${p.visitId} is inside but holds no pass`);
    if (returned) await this.audit.record(tx, { action: 'pass.released', entityType: 'pass', entityId: n, before: { state: 'in_use', currentVisitId: p.visitId }, after: { state: 'free' } });
    else await this.audit.record(tx, { action: 'pass.blocked', entityType: 'pass', entityId: n, before: { state: 'in_use', currentVisitId: p.visitId }, after: { state: 'blocked', blockedReason: p.outcome } });
    this.bus.publishAfterCommit(tx, new PassStateChangedEvent(n, 'in_use', returned ? 'free' : 'blocked', returned ? undefined : p.outcome, p.visitId));
    this.poolChanged(tx);
    return n;
  }

  /** Manual block of a FREE pass (Security or Admin). */
  async block(tx: TxClient, p: { number: number; reason: 'not_returned' | 'lost'; note?: string | null; at: Date }): Promise<void> {
    const note = p.note?.trim() ? maskContactText(p.note.trim()).slice(0, 300) : null;
    const rows = await tx.$queryRaw<{ number: number }[]>(Prisma.sql`
      UPDATE "Pass" SET "state" = 'blocked'::"PassState", "blockedReason" = ${p.reason}::"PassBlockedReason", "blockedNote" = ${note}, "blockedById" = ${this.actorId()}::uuid,
             "stateChangedAt" = ${p.at}, "version" = "version" + 1
       WHERE "number" = ${p.number} AND "active" AND "state" = 'free'::"PassState" RETURNING "number"`);
    if (rows.length === 0) throw await this.classifyManual(tx, p.number);
    await this.audit.record(tx, { action: 'pass.blocked', entityType: 'pass', entityId: p.number, before: { state: 'free' }, after: { state: 'blocked', blockedReason: p.reason }, reason: note });
    this.bus.publishAfterCommit(tx, new PassStateChangedEvent(p.number, 'free', 'blocked', p.reason));
    this.poolChanged(tx);
  }

  async unblock(tx: TxClient, p: { number: number; note?: string | null; at: Date }): Promise<void> {
    const rows = await tx.$queryRaw<{ number: number }[]>(Prisma.sql`
      UPDATE "Pass" SET "state" = 'free'::"PassState", "blockedReason" = NULL, "blockedNote" = NULL, "blockedById" = NULL, "stateChangedAt" = ${p.at}, "version" = "version" + 1
       WHERE "number" = ${p.number} AND "state" = 'blocked'::"PassState" RETURNING "number"`);
    if (rows.length === 0) throw await this.classifyManual(tx, p.number);
    await this.audit.record(tx, { action: 'pass.unblocked', entityType: 'pass', entityId: p.number, before: { state: 'blocked' }, after: { state: 'free' }, reason: p.note });
    this.bus.publishAfterCommit(tx, new PassStateChangedEvent(p.number, 'blocked', 'free'));
    this.poolChanged(tx);
  }

  private async classifyManual(tx: TxClient, number: number): Promise<AppError> {
    const pass = await tx.pass.findUnique({ where: { number } });
    if (!pass) return new AppError('NOT_FOUND', { message: 'Pass not found' });
    return new AppError('INVALID_TRANSITION', { message: `Not allowed in state ${pass.state}`, details: { state: pass.state } });
  }

  /** Settings change (E8): called by admin under the pool lock. Re-adding a removed number reactivates the same row. */
  async syncPassNumbers(tx: TxClient, numbers: readonly number[], at: Date): Promise<{ created: number[]; deactivated: number[]; reactivated: number[] }> {
    assertPoolLocked(tx);
    const existing = await tx.pass.findMany();
    const byNumber = new Map(existing.map((p) => [p.number, p]));
    const want = new Set(numbers);
    const created: number[] = [];
    const reactivated: number[] = [];
    const deactivated: number[] = [];
    for (const n of numbers) {
      const e = byNumber.get(n);
      if (!e) {
        await tx.$executeRaw(Prisma.sql`INSERT INTO "Pass" ("number", "active", "state", "stateChangedAt", "version") VALUES (${n}, true, 'free'::"PassState", ${at}, 1)`);
        created.push(n);
      } else if (!e.active) {
        await tx.$executeRaw(Prisma.sql`UPDATE "Pass" SET "active" = true, "stateChangedAt" = ${at}, "version" = "version" + 1 WHERE "number" = ${n}`);
        reactivated.push(n);
      }
    }
    for (const e of existing) {
      if (e.active && !want.has(e.number)) {
        await tx.$executeRaw(Prisma.sql`UPDATE "Pass" SET "active" = false, "stateChangedAt" = ${at}, "version" = "version" + 1 WHERE "number" = ${e.number}`);
        deactivated.push(e.number);
      }
    }
    if (created.length + reactivated.length + deactivated.length > 0) {
      await this.audit.record(tx, { action: 'pass.pool_synced', entityType: 'pass', meta: { changedFields: ['passNumbers'] } });
      this.poolChanged(tx);
    }
    return { created, deactivated, reactivated };
  }
}
