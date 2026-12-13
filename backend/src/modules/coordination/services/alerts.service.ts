import { Injectable } from '@nestjs/common';
import type { Alert, AlertSeverity, AlertType, Prisma } from '@prisma/client';
import { AppError, Clock, EventBus, RequestContext, addDays, isoToDbDate, startOfIstDay, todayIst } from '../../../common';
import { PrismaService, Prisma as P, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { AlertCreatedEvent, AlertUpdatedEvent } from '../events/coordination-events';

export const ALERT_TYPES: readonly AlertType[] = ['visit_arrived', 'visit_late', 'unscheduled_arrival', 'passes_full', 'pass_not_returned', 'eod_open_items'];

export interface RaiseInput {
  type: AlertType;
  severity: AlertSeverity;
  requiresAck: boolean;
  dedupeKey: string;
  visitId?: string;
  unscheduledArrivalId?: string;
  passNumber?: number;
  payload?: Record<string, unknown>;
}

export interface AlertFilters {
  state: 'unacked' | 'open' | 'all';
  type?: AlertType;
  dateFrom?: string;
  dateTo?: string;
  page: number;
  pageSize: number;
}

const last4 = (p: string | null) => (p ? p.replace(/\D/g, '').slice(-4) : '');

@Injectable()
export class AlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
  ) {}

  // ───────── DTO (read-time projections; no PII stored, C-44) ─────────
  async toDtos(rows: Alert[], db: TxClient | PrismaService = this.prisma) {
    const visitIds = [...new Set(rows.map((r) => r.visitId).filter((x): x is string => !!x))];
    const unIds = [...new Set(rows.map((r) => r.unscheduledArrivalId).filter((x): x is string => !!x))];
    const ackIds = [...new Set(rows.map((r) => r.acknowledgedById).filter((x): x is string => !!x))];
    const [visits, uns, users] = await Promise.all([
      visitIds.length ? db.visit.findMany({ where: { id: { in: visitIds } }, include: { candidate: true, requirement: true } }) : [],
      unIds.length ? db.unscheduledArrival.findMany({ where: { id: { in: unIds } } }) : [],
      ackIds.length ? db.user.findMany({ where: { id: { in: ackIds } }, select: { id: true, displayName: true } }) : [],
    ]);
    const vById = new Map(visits.map((v) => [v.id, v]));
    const uById = new Map(uns.map((u) => [u.id, u]));
    const nameById = new Map(users.map((u) => [u.id, u.displayName]));
    return rows.map((a) => {
      const v = a.visitId ? vById.get(a.visitId) : undefined;
      const u = a.unscheduledArrivalId ? uById.get(a.unscheduledArrivalId) : undefined;
      const candidateName = v ? (v.candidate.anonymisedAt ? 'Anonymised' : v.candidate.name) : undefined;
      const stored = (a.payload ?? {}) as Record<string, unknown>;
      let payload: Record<string, unknown> = stored;
      if (a.type === 'visit_late' || a.type === 'visit_arrived') payload = { visitId: a.visitId, candidateName, slotStart: v?.slotStart };
      if (a.type === 'unscheduled_arrival') payload = { unscheduledId: a.unscheduledArrivalId, name: u?.anonymisedAt ? 'Anonymised' : (u?.name ?? ''), phoneLast4: u?.anonymisedAt ? '' : last4(u?.phone ?? null) };
      const count = Number(stored.count ?? 0);
      const title =
        a.type === 'eod_open_items' ? (stored.kind === 'carryover' ? `Carried over: ${count} open items from earlier days` : `End of day: ${count} open items`)
        : a.type === 'visit_late' ? `${candidateName ?? 'Candidate'} is late`
        : a.type === 'visit_arrived' ? `${candidateName ?? 'Candidate'} has arrived`
        : a.type === 'unscheduled_arrival' ? `Unscheduled arrival: ${(payload.name as string) ?? ''}`
        : a.type === 'passes_full' ? 'All passes are in use'
        : `Pass ${a.passNumber ?? ''} not returned`;
      return {
        id: a.id, type: a.type, severity: a.severity, requiresAck: a.requiresAck, title,
        ...(v ? { visit: { id: v.id, candidateName: candidateName as string, requirementTitle: v.requirement.title, slotStart: v.slotStart } } : {}),
        unscheduledArrivalId: a.unscheduledArrivalId, passNumber: a.passNumber, payload,
        createdAt: a.createdAt, resolvedAt: a.resolvedAt, resolvedReason: a.resolvedReason, acknowledgedAt: a.acknowledgedAt,
        ...(a.acknowledgedById ? { acknowledgedBy: { id: a.acknowledgedById, displayName: nameById.get(a.acknowledgedById) ?? '' } } : {}),
        version: a.version,
      };
    });
  }

  private publish(tx: TxClient | undefined, ev: AlertCreatedEvent | AlertUpdatedEvent): void {
    if (tx) this.bus.publishAfterCommit(tx, ev);
    else this.bus.publish(ev);
  }

  // ───────── raise / resolve (C-30, C-33) ─────────
  /** One alert per episode: ON CONFLICT DO NOTHING; only a returned row emits `alert.created`. */
  async raise(input: RaiseInput, tx?: TxClient): Promise<Alert | null> {
    const db = tx ?? this.prisma;
    const rows = await db.$queryRaw<Alert[]>(P.sql`
      INSERT INTO "Alert" ("type", "severity", "requiresAck", "visitId", "unscheduledArrivalId", "passNumber", "dedupeKey", "payload", "createdAt")
      VALUES (${input.type}::"AlertType", ${input.severity}::"AlertSeverity", ${input.requiresAck}, ${input.visitId ?? null}::uuid, ${input.unscheduledArrivalId ?? null}::uuid,
              ${input.passNumber ?? null}, ${input.dedupeKey}, ${input.payload ? JSON.stringify(input.payload) : null}::jsonb, ${this.clock.now()})
      ON CONFLICT ("dedupeKey") DO NOTHING
      RETURNING *`);
    const row = rows[0];
    if (!row) return null;
    const [alert] = await this.toDtos([row], db);
    this.publish(tx, new AlertCreatedEvent(alert!));
    return row;
  }

  async resolve(where: Prisma.AlertWhereInput, reason: string, tx?: TxClient): Promise<number> {
    const db = tx ?? this.prisma;
    const open = await db.alert.findMany({ where: { AND: [where, { resolvedAt: null }] }, select: { id: true } });
    if (open.length === 0) return 0;
    const ids = open.map((o) => o.id);
    await db.alert.updateMany({ where: { id: { in: ids }, resolvedAt: null }, data: { resolvedAt: this.clock.now(), resolvedReason: reason.slice(0, 40), version: { increment: 1 } } });
    const rows = await db.alert.findMany({ where: { id: { in: ids } } });
    for (const dto of await this.toDtos(rows, db)) this.publish(tx, new AlertUpdatedEvent(dto));
    return ids.length;
  }

  // ───────── ack (C-35, C-36) ─────────
  private async ackOne(tx: TxClient, id: string, bulk: boolean): Promise<boolean> {
    const c = this.ctx.current();
    const r = await tx.alert.updateMany({
      where: { id, acknowledgedAt: null },
      data: { acknowledgedAt: this.clock.now(), acknowledgedById: c?.actor?.id ?? null, acknowledgedDeviceId: c?.deviceId ?? null, version: { increment: 1 } },
    });
    if (r.count !== 1) return false;
    await this.audit.record(tx, { action: 'alert.acknowledged', entityType: 'alert', entityId: id, after: { acknowledgedAt: this.clock.now().toISOString() }, ...(bulk ? { meta: { bulk: true } } : {}) });
    const [dto] = await this.toDtos([await tx.alert.findUniqueOrThrow({ where: { id } })], tx);
    this.publish(tx, new AlertUpdatedEvent(dto!));
    return true;
  }

  async ack(id: string) {
    return this.prisma.transaction(async (tx) => {
      const existing = await tx.alert.findUnique({ where: { id } });
      if (!existing) throw new AppError('NOT_FOUND', { message: 'Alert not found' });
      await this.ackOne(tx, id, false);
      return (await this.toDtos([await tx.alert.findUniqueOrThrow({ where: { id } })], tx))[0]!;
    });
  }

  async ackMany(sel: { ids: string[] } | { all: true; type?: AlertType }): Promise<{ acknowledged: number }> {
    return this.prisma.transaction(async (tx) => {
      const rows = 'ids' in sel
        ? await tx.alert.findMany({ where: { id: { in: [...new Set(sel.ids)] }, acknowledgedAt: null }, select: { id: true }, orderBy: { createdAt: 'asc' } })
        : await tx.alert.findMany({ where: { requiresAck: true, acknowledgedAt: null, ...(sel.type ? { type: sel.type } : {}) }, select: { id: true }, orderBy: { createdAt: 'asc' } });
      let n = 0;
      for (const r of rows) if (await this.ackOne(tx, r.id, true)) n++;
      return { acknowledged: n };
    });
  }

  // ───────── reads (C-37..C-39) ─────────
  private stateWhere(state: AlertFilters['state']): Prisma.AlertWhereInput {
    if (state === 'unacked') return { requiresAck: true, acknowledgedAt: null };
    if (state === 'open') return { OR: [{ requiresAck: true, acknowledgedAt: null }, { requiresAck: false, resolvedAt: null, acknowledgedAt: null }] };
    return {};
  }

  async list(f: AlertFilters) {
    const where: Prisma.AlertWhereInput = {
      ...this.stateWhere(f.state), ...(f.type ? { type: f.type } : {}),
      ...(f.dateFrom || f.dateTo ? { createdAt: { ...(f.dateFrom ? { gte: startOfIstDay(f.dateFrom) } : {}), ...(f.dateTo ? { lt: startOfIstDay(addDays(f.dateTo, 1)) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.alert.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.prisma.alert.count({ where }),
    ]);
    return { items: await this.toDtos(rows), total };
  }

  async summary() {
    const groups = await this.prisma.alert.groupBy({ by: ['type'], where: { requiresAck: true, acknowledgedAt: null }, _count: { _all: true } });
    const byType = Object.fromEntries(ALERT_TYPES.map((t) => [t, 0])) as Record<AlertType, number>;
    for (const g of groups) byType[g.type] = g._count._all;
    return { unacked: Object.values(byType).reduce((a, b) => a + b, 0), byType };
  }

  /** Unacked ∪ alerts created on today's IST date. */
  async listForSnapshot() {
    const today = todayIst(this.clock);
    const rows = await this.prisma.alert.findMany({
      where: { OR: [{ requiresAck: true, acknowledgedAt: null }, { createdAt: { gte: startOfIstDay(today), lt: startOfIstDay(addDays(today, 1)) } }] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500,
    });
    return this.toDtos(rows);
  }
}
void isoToDbDate;
