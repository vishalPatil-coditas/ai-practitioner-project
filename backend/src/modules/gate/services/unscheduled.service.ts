import { Injectable } from '@nestjs/common';
import type { UnscheduledStatus } from '@prisma/client';
import { AppError, Clock, EventBus, RequestContext, dbDateToIso, isoToDbDate, todayIst, versionConflict } from '../../../common';
import { PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { toUnscheduledDto, type UnscheduledArrivalDTO } from '../dto/gate.dto';
import { UnscheduledRecordedEvent } from '../events/unscheduled-events';

const LIVE_TODAY = ['scheduled', 'stepped_out', 'arrived_waiting', 'inside'] as const;

@Injectable()
export class UnscheduledService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
  ) {}

  private async withRecorder(rows: Parameters<typeof toUnscheduledDto>[0][], db: TxClient | PrismaService = this.prisma): Promise<UnscheduledArrivalDTO[]> {
    const ids = [...new Set(rows.map((r) => r.recordedById))];
    const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    return rows.map((r) => toUnscheduledDto({ ...r, recordedBy: { id: r.recordedById, displayName: names.get(r.recordedById) ?? '' } }));
  }

  /** G-22. Returns `created=false` with the existing row on a double tap. */
  async record(input: { name: string; phone: string; note?: string; suspectedVisitId?: string }): Promise<{ dto: UnscheduledArrivalDTO; created: boolean }> {
    const c = this.ctx.current();
    const actor = c?.actor;
    if (actor?.kind !== 'user' || !actor.id) throw new Error('UnscheduledService.record needs a user actor');
    const today = todayIst(this.clock);
    const out = await this.prisma.transaction(async (tx) => {
      if (input.suspectedVisitId && !(await tx.visit.count({ where: { id: input.suspectedVisitId } }))) {
        throw new AppError('VALIDATION_ERROR', { message: 'Unknown suspected visit', details: [{ path: 'suspectedVisitId', message: 'does not exist' }] });
      }
      const clash = await tx.visit.findFirst({
        where: {
          visitDate: isoToDbDate(today), status: { in: [...LIVE_TODAY] },
          OR: [{ phoneE164: input.phone }, { candidate: { phone: input.phone } }, ...(input.suspectedVisitId ? [{ id: input.suspectedVisitId }] : [])],
        },
        select: { id: true, status: true },
      });
      if (clash) throw new AppError('ALREADY_SCHEDULED_TODAY', { message: 'This person already has a visit today', details: { visitId: clash.id, status: clash.status } });
      const existing = await tx.unscheduledArrival.findFirst({ where: { visitDate: isoToDbDate(today), phone: input.phone, status: 'pending_ta' } });
      if (existing) return { row: existing, created: false };
      const row = await tx.unscheduledArrival.create({
        data: { visitDate: isoToDbDate(today), name: input.name, phone: input.phone, note: input.note ?? null, suspectedVisitId: input.suspectedVisitId ?? null, recordedById: actor.id as string, recordedAt: this.clock.now(), deviceId: c?.deviceId ?? null },
      });
      await this.audit.record(tx, { action: 'unscheduled.recorded', entityType: 'unscheduled', entityId: row.id, after: { status: 'pending_ta' } });
      this.bus.publishAfterCommit(tx, new UnscheduledRecordedEvent(row.id, today, row.version));
      return { row, created: true };
    });
    return { dto: (await this.withRecorder([out.row]))[0]!, created: out.created };
  }

  /** G-23: the only write coordination may do on this table. */
  async markResolved(tx: TxClient, p: { id: string; status: Exclude<UnscheduledStatus, 'pending_ta'>; resolvedVisitId?: string; reason?: string; expectedVersion?: number }) {
    const actor = this.ctx.current()?.actor;
    const r = await tx.unscheduledArrival.updateMany({
      where: { id: p.id, status: 'pending_ta', ...(p.expectedVersion !== undefined ? { version: p.expectedVersion } : {}) },
      data: { status: p.status, resolvedById: actor?.kind === 'user' ? actor.id : null, resolvedAt: this.clock.now(), resolvedVisitId: p.resolvedVisitId ?? null, resolutionReason: p.reason ?? null, version: { increment: 1 } },
    });
    if (r.count !== 1) {
      const cur = await tx.unscheduledArrival.findUnique({ where: { id: p.id } });
      if (!cur) throw new AppError('NOT_FOUND', { message: 'Arrival not found' });
      if (cur.status !== 'pending_ta') throw new AppError('INVALID_TRANSITION', { message: 'Already resolved', details: { status: cur.status } });
      throw versionConflict((await this.withRecorder([cur]))[0]);
    }
    return tx.unscheduledArrival.findUniqueOrThrow({ where: { id: p.id } });
  }

  async get(id: string, tx?: TxClient): Promise<UnscheduledArrivalDTO> {
    const db = this.prisma.client(tx);
    const row = await db.unscheduledArrival.findUnique({ where: { id } });
    if (!row) throw new AppError('NOT_FOUND', { message: 'Arrival not found' });
    return (await this.withRecorder([row], db))[0]!;
  }

  async list(date: string, status?: UnscheduledStatus): Promise<UnscheduledArrivalDTO[]> {
    const rows = await this.prisma.unscheduledArrival.findMany({ where: { visitDate: isoToDbDate(date), ...(status ? { status } : {}) }, orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }] });
    return this.withRecorder(rows);
  }

  listPending(date: string) {
    return this.list(date, 'pending_ta');
  }

  /** R70-style scrub for retention (called by admin's AnonymisationService). */
  async anonymise(tx: TxClient, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.unscheduledArrival.updateMany({ where: { id: { in: ids } }, data: { name: null, phone: null, note: null, anonymisedAt: this.clock.now(), version: { increment: 1 } } });
  }
}
void dbDateToIso;
