import { Injectable } from '@nestjs/common';
import { AppError, Clock, EventBus, RequestContext, DomainEvent, isoToDbDate, maskContactText, todayIst } from '../../../common';
import { Prisma, PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { ContactNotesService } from '../../coordination';
import { UnscheduledService } from '../../gate';
import { InvitesService } from '../../invites';
import { VisitsService } from '../../scheduling';
import { JobExecutionService } from '../../jobs';

export class RetentionCompletedEvent extends DomainEvent {
  readonly eventName = 'retention.completed';
  constructor(readonly anonymisedVisits: number, readonly anonymisedCandidates: number) { super(); }
}

const BATCH = 500;
const ACTIVE = ['scheduled', 'arrived_waiting', 'inside', 'stepped_out'] as const;

/** Orchestrates §10.7: no SQL on other modules' tables; each owner anonymises its own rows (R4). */
@Injectable()
export class PrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly notes: ContactNotesService,
    private readonly invites: InvitesService,
    private readonly unscheduled: UnscheduledService,
    private readonly audit: AuditService,
    private readonly exec: JobExecutionService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
  ) {}

  /** One batch in the caller's transaction: scrub visits of one candidate plus the linked rows owned by other modules. */
  private async scrub(tx: TxClient, candidateId: string, visitIds: string[], candidateToo: boolean): Promise<void> {
    await this.visits.anonymiseCandidate(tx, { candidateId, visitIds, candidateToo });
    await this.notes.anonymiseContactNotes(tx, visitIds);
    await this.invites.anonymiseEmailMessages(tx, visitIds);
    const linked = await tx.unscheduledArrival.findMany({ where: { resolvedVisitId: { in: visitIds }, anonymisedAt: null }, select: { id: true } });
    await this.unscheduled.anonymise(tx, linked.map((u) => u.id));
  }

  // ───────── on request (rule 19) ─────────
  async anonymiseCandidate(candidateId: string, reason: string): Promise<void> {
    const today = todayIst(this.clock);
    await this.prisma.transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Candidate" WHERE "id" = ${candidateId}::uuid FOR UPDATE`);
      const c = await tx.candidate.findUnique({ where: { id: candidateId } });
      if (!c) throw new AppError('NOT_FOUND', { message: 'Candidate not found' });
      if (c.anonymisedAt) return;
      const active = await tx.visit.count({ where: { candidateId, status: { in: [...ACTIVE] }, visitDate: { gte: isoToDbDate(today) } } });
      if (active > 0) throw new AppError('INVALID_TRANSITION', { message: 'The candidate has upcoming or open visits', details: { reason: 'ACTIVE_VISITS' } });
      const ids = (await tx.visit.findMany({ where: { candidateId, anonymisedAt: null }, select: { id: true } })).map((v) => v.id);
      await this.scrub(tx, candidateId, ids, true);
      await this.audit.record(tx, { action: 'candidate.anonymised', entityType: 'candidate', entityId: candidateId, after: { anonymisedAt: this.clock.now().toISOString() }, reason: maskContactText(reason), meta: { changedFields: [] } });
    });
  }

  // ───────── retention (rules 15–18) ─────────
  /** First instant of the retention cut-off: today (IST) minus `months` calendar months. */
  cutoff(today: string, months: number): string {
    const [y, m, d] = today.split('-').map(Number) as [number, number, number];
    const total = y * 12 + (m - 1) - months;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
  }

  /** The `retention-purge` job body. One `retention.run` row per executed run, even with zero counts, idempotent on `retention:{jobId}`. */
  async runRetention(p: { trigger: 'scheduled' | 'manual'; requestedById?: string; jobId: string }) {
    const settings = await this.prisma.settings.findUniqueOrThrow({ where: { id: 1 }, select: { retentionMonths: true } });
    const cutoff = isoToDbDate(this.cutoff(todayIst(this.clock), settings.retentionMonths));
    let visitsDone = 0;
    const candidates = new Set<string>();
    const skipped: { id: string; status: string }[] = [];
    for (;;) {
      const batch = await this.prisma.visit.findMany({
        where: { anonymisedAt: null, visitDate: { lt: cutoff }, id: { notIn: skipped.map((s) => s.id) } },
        select: { id: true, candidateId: true, status: true, heldPass: { select: { number: true } } },
        orderBy: { id: 'asc' }, take: BATCH,
      });
      if (batch.length === 0) break;
      const eligible = batch.filter((v) => {
        const live = ['arrived_waiting', 'inside', 'stepped_out'].includes(v.status) || v.heldPass !== null;
        if (live) skipped.push({ id: v.id, status: v.status });
        return !live;
      });
      if (eligible.length === 0) continue;
      await this.prisma.transaction(async (tx) => {
        const byCandidate = new Map<string, string[]>();
        for (const v of eligible) byCandidate.set(v.candidateId, [...(byCandidate.get(v.candidateId) ?? []), v.id]);
        for (const [candidateId, ids] of byCandidate) {
          const remaining = await tx.visit.count({ where: { candidateId, anonymisedAt: null, id: { notIn: ids } } });
          // A candidate is anonymised only when none of their visits is newer than the cutoff or still un-anonymised.
          const newer = remaining > 0;
          await this.scrub(tx, candidateId, ids, !newer);
          if (!newer) candidates.add(candidateId);
        }
      });
      visitsDone += eligible.length;
    }
    const counts = { anonymisedVisits: visitsDone, anonymisedCandidates: candidates.size, skipped: skipped.length };
    const run = await this.exec.runOnce(`retention:${p.jobId}`, 'retention-purge', async (tx) => {
      await this.audit.record(tx, {
        action: 'retention.run', entityType: 'system', requestId: `job:retention-purge:${p.jobId}`.slice(0, 40),
        actor: p.trigger === 'manual' && p.requestedById ? { kind: 'user', id: p.requestedById } : { kind: 'system' },
        meta: { trigger: p.trigger, counts: { anonymised: visitsDone, skipped: skipped.length, candidates: candidates.size } },
      });
    });
    if (!run.skipped) this.bus.publish(new RetentionCompletedEvent(visitsDone, candidates.size));
    return { ...counts, skippedVisits: skipped };
  }
}
