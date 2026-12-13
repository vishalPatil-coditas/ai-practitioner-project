import { Injectable } from '@nestjs/common';
import type { UnscheduledArrival } from '@prisma/client';
import { AppError, Clock, EventBus, RequestContext, combineIst, dbDateToIso, isoToDbDate, istDateOf, maskContactText, todayIst, toIstIso, versionConflict } from '../../../common';
import { classifyPrismaError, PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { UnscheduledService, VisitArrivedEvent, type UnscheduledArrivalDTO } from '../../gate';
import { VISIT_INCLUDE, VisitCreatedEvent, VisitRescheduledEvent, VisitsService, toVisitDto, type VisitDTO } from '../../scheduling';
import { UnscheduledResolvedEvent, VisitNoShowUndoneEvent } from '../events/coordination-events';

export type ResolveInput =
  | { action: 'add_to_today'; requirementId: string; slotStart?: Date; panelText?: string }
  | { action: 'link_visit'; linkVisitId: string }
  | { action: 'turn_away'; reason?: string };

const MATCH_STATUSES = ['scheduled', 'no_show', 'arrived_waiting', 'stepped_out', 'inside', 'exited'] as const;
const tokens = (s: string) => s.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);

@Injectable()
export class UnscheduledResolutionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly unscheduled: UnscheduledService,
    private readonly audit: AuditService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
  ) {}

  // ───────── matches (C-21) ─────────
  async matches(id: string): Promise<{ visit: VisitDTO; matchedOn: ('phone' | 'email' | 'name')[] }[]> {
    const u = await this.prisma.unscheduledArrival.findUnique({ where: { id } });
    if (!u) throw new AppError('NOT_FOUND', { message: 'Arrival not found' });
    const name = u.name ?? '';
    const text = `${u.name ?? ''} ${u.note ?? ''}`.toLowerCase();
    const rows = await this.prisma.visit.findMany({
      where: { status: { in: [...MATCH_STATUSES] }, candidate: { anonymisedAt: null } },
      include: VISIT_INCLUDE, orderBy: { slotStart: 'desc' }, take: 2000,
    });
    const asOf = this.clock.now();
    const today = isoToDbDate(todayIst(this.clock)).getTime();
    const wanted = tokens(name);
    const out: { visit: VisitDTO; matchedOn: ('phone' | 'email' | 'name')[]; rank: number; dist: number }[] = [];
    for (const v of rows) {
      const matchedOn: ('phone' | 'email' | 'name')[] = [];
      if (u.phone && v.candidate.phone === u.phone) matchedOn.push('phone');
      if (v.candidate.email && text.includes(v.candidate.email.toLowerCase())) matchedOn.push('email');
      const cn = v.candidate.name.toLowerCase();
      if (wanted.length > 0 && (wanted.every((t) => cn.includes(t)) || (name.trim().length >= 3 && (cn.includes(name.trim().toLowerCase()) || name.trim().toLowerCase().includes(cn))))) matchedOn.push('name');
      if (matchedOn.length === 0) continue;
      out.push({ visit: toVisitDto(v, asOf), matchedOn, rank: matchedOn.includes('phone') ? 0 : 1, dist: Math.abs(v.visitDate.getTime() - today) });
    }
    out.sort((a, b) => a.rank - b.rank || a.dist - b.dist);
    return out.slice(0, 20).map(({ visit, matchedOn }) => ({ visit, matchedOn }));
  }

  // ───────── resolve (C-22..C-29) ─────────
  async resolve(id: string, body: ResolveInput, expectedVersion: number): Promise<{ unscheduled: UnscheduledArrivalDTO; visit?: VisitDTO }> {
    const today = todayIst(this.clock);
    try {
      return await this.prisma.transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "UnscheduledArrival" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const u = await tx.unscheduledArrival.findUnique({ where: { id } });
        if (!u) throw new AppError('NOT_FOUND', { message: 'Arrival not found' });
        if (u.version !== expectedVersion) throw versionConflict(await this.unscheduled.get(id));
        if (u.status !== 'pending_ta') throw new AppError('INVALID_TRANSITION', { message: 'Already resolved', details: { status: u.status } });

        let visit: { id: string; visitDate: string; version: number } | undefined;
        let status: 'added' | 'linked' | 'turned_away';
        const extraEvents: (() => void)[] = [];
        if (body.action === 'turn_away') {
          status = 'turned_away';
        } else {
          if (dbDateToIso(u.visitDate) !== today) throw new AppError('VISIT_NOT_TODAY', { message: 'This arrival is not from today', details: { visitDate: dbDateToIso(u.visitDate) } });
          if (body.action === 'add_to_today') {
            status = 'added';
            visit = await this.addToToday(tx, u, body, extraEvents);
          } else {
            status = 'linked';
            visit = await this.link(tx, u, body.linkVisitId, extraEvents);
          }
        }
        const reason = body.action === 'turn_away' && body.reason ? maskContactText(body.reason).slice(0, 300) : undefined;
        const row = await this.unscheduled.markResolved(tx, { id, status, resolvedVisitId: visit?.id, reason, expectedVersion });
        if (visit && status === 'linked') await this.visits.appendEvent(tx, visit.id, 'unscheduled_linked', { unscheduledId: id }, { toStatus: 'arrived_waiting', fromStatus: 'arrived_waiting' });
        await this.audit.record(tx, { action: 'unscheduled.resolved', entityType: 'unscheduled', entityId: id, before: { status: 'pending_ta' }, after: { status, ...(visit ? { resolvedVisitId: visit.id } : {}) } });
        for (const e of extraEvents) e();
        this.bus.publishAfterCommit(tx, new UnscheduledResolvedEvent(id, status, visit?.id));
        return { unscheduled: await this.unscheduled.get(row.id, tx), ...(visit ? { visit: await this.visits.dto(tx, visit.id) } : {}) };
      });
    } catch (e) {
      if (!(e instanceof AppError) && classifyPrismaError(e).kind === 'unique') {
        throw new AppError('DUPLICATE_VISIT', { message: 'This person already has a visit today', details: { existingVisitId: null } });
      }
      throw e;
    }
  }

  /** T11 (C-23). Reuses a single non-anonymised candidate with the same phone, else creates one (never re-identifies an anonymised row). */
  private async addToToday(tx: TxClient, u: UnscheduledArrival, b: Extract<ResolveInput, { action: 'add_to_today' }>, post: (() => void)[]) {
    const req = await tx.jobRequirement.findUnique({ where: { id: b.requirementId } });
    if (!req) throw new AppError('NOT_FOUND', { message: 'Requirement not found' });
    const day = dbDateToIso(u.visitDate);
    const slot = b.slotStart ?? combineIst(day, toIstIso(u.recordedAt).slice(11, 16));
    if (istDateOf(slot) !== day) throw new AppError('VALIDATION_ERROR', { message: 'slotStart must be on the arrival date', details: [{ path: 'slotStart', message: 'must be on the arrival date' }] });
    const existing = u.phone ? await tx.candidate.findFirst({ where: { phone: u.phone, anonymisedAt: null } }) : null;
    const created = await this.visits.createVisitTx(
      tx,
      { candidate: existing ? { id: existing.id, name: existing.name, email: existing.email, phone: existing.phone } : { name: u.name ?? 'Unknown', email: null, phone: u.phone }, requirementId: req.id, visitDate: day, slotStart: slot, panelText: b.panelText ?? null },
      { source: 'unscheduled', initialStatus: 'arrived_waiting', arrivedAt: u.recordedAt },
    );
    post.push(() => this.bus.publishAfterCommit(tx, new VisitCreatedEvent({ visitId: created.id, visitDate: day, version: created.version }, 'unscheduled')));
    post.push(() => this.arrivedEvent(tx, created.id, day, created.version, 'unscheduled'));
    return { id: created.id, visitDate: day, version: created.version };
  }

  private arrivedEvent(tx: TxClient, visitId: string, visitDate: string, version: number, source: string): void {
    this.bus.publishAfterCommit(tx, new VisitArrivedEvent({ visitId, visitDate, version }, false, false, source));
  }

  /** T12 (C-24): arrive in place, undo a no-show then arrive, or reschedule to today already arrived. */
  private async link(tx: TxClient, u: UnscheduledArrival, linkVisitId: string, post: (() => void)[]) {
    const old = await this.visits.load(tx, linkVisitId);
    const day = dbDateToIso(u.visitDate);
    const oldDay = dbDateToIso(old.visitDate);
    if (old.status !== 'scheduled' && old.status !== 'no_show') {
      throw new AppError('INVALID_TRANSITION', { message: `Not allowed in status ${old.status}`, details: { status: old.status } });
    }
    if (oldDay === day) {
      if (old.status === 'no_show') {
        await this.visits.transition(tx, old.id, 'no_show_undo', { reason: 'linked from unscheduled arrival' });
        post.push(() => this.bus.publishAfterCommit(tx, new VisitNoShowUndoneEvent({ visitId: old.id, visitDate: day, version: old.version })));
      }
      const { visit } = await this.visits.transition(tx, old.id, 'arrive', { occurredAt: u.recordedAt, silentBackdate: true });
      post.push(() => this.arrivedEvent(tx, visit.id, day, visit.version, visit.source));
      return { id: visit.id, visitDate: day, version: visit.version };
    }
    const slot = combineIst(day, toIstIso(u.recordedAt).slice(11, 16));
    const r = await this.visits.rescheduleTx(tx, old, { visitDate: day, slotStart: slot }, { initialStatus: 'arrived_waiting', arrivedAt: u.recordedAt });
    post.push(() => this.bus.publishAfterCommit(tx, new VisitRescheduledEvent({ visitId: r.old.id, visitDate: oldDay, version: r.old.version }, { visitId: r.created.id, visitDate: day, version: r.created.version })));
    post.push(() => this.arrivedEvent(tx, r.created.id, day, r.created.version, r.created.source));
    return { id: r.created.id, visitDate: day, version: r.created.version };
  }
}
