import { Injectable } from '@nestjs/common';
import { AppError, Clock, EventBus, dbDateToIso, isoToDbDate, todayIst } from '../../../common';
import { PrismaService, type TxClient } from '../../../database';
import { VISIT_INCLUDE, VisitsService, toVisitDto, type VisitDTO } from '../../scheduling';
import { VisitPulledForwardEvent } from '../events/coordination-events';

@Injectable()
export class PullForwardService {
  constructor(private readonly prisma: PrismaService, private readonly visits: VisitsService, private readonly bus: EventBus, private readonly clock: Clock) {}

  /** C-13: the one function to widen later (root O6). */
  private findPullForwardCandidates(tx: TxClient | PrismaService, target: { id: string; requirementId: string; slotStart: Date }, today: string, limit: number) {
    return tx.visit.findMany({
      where: {
        requirementId: target.requirementId, visitDate: isoToDbDate(today), status: 'scheduled', slotStart: { gt: target.slotStart }, ready: false,
        id: { not: target.id }, candidate: { anonymisedAt: null },
      },
      include: VISIT_INCLUDE, orderBy: [{ slotStart: 'asc' }, { id: 'asc' }], take: limit,
    });
  }

  async suggestions(visitId: string, limit: number): Promise<{ visit: VisitDTO; lastContactOutcome: string | null }[]> {
    const v = await this.prisma.visit.findUnique({ where: { id: visitId } });
    if (!v) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    const today = todayIst(this.clock);
    if (dbDateToIso(v.visitDate) !== today) throw new AppError('VISIT_NOT_TODAY', { message: 'This visit is not scheduled for today', details: { visitDate: dbDateToIso(v.visitDate) } });
    const rows = await this.findPullForwardCandidates(this.prisma, v, today, limit);
    const asOf = this.clock.now();
    return rows.map((r) => ({ visit: toVisitDto(r, asOf), lastContactOutcome: r.contactNotes[0]?.outcome ?? null }));
  }

  async apply(visitId: string, p: { slotStart: Date; slotEnd?: Date; replacesVisitId?: string; notifyCandidate: boolean }, expectedVersion: number): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const target = await tx.visit.findUnique({ where: { id: visitId } });
      if (!target) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
      if (p.replacesVisitId) {
        const r = await tx.visit.findUnique({ where: { id: p.replacesVisitId } });
        if (!r || r.requirementId !== target.requirementId || r.visitDate.getTime() !== target.visitDate.getTime() || r.status !== 'no_show') {
          throw new AppError('VALIDATION_ERROR', { message: 'replacesVisitId is not a matching no-show', details: [{ path: 'replacesVisitId', message: 'must be a no-show of the same requirement and date' }] });
        }
      }
      const { visit } = await this.visits.transition(tx, visitId, 'pull_forward', {
        slotStart: p.slotStart, slotEnd: p.slotEnd, expectedVersion, extra: p.replacesVisitId ? { replacesVisitId: p.replacesVisitId } : undefined,
      });
      this.bus.publishAfterCommit(tx, new VisitPulledForwardEvent({ visitId, visitDate: dbDateToIso(visit.visitDate), version: visit.version }, p.notifyCandidate, target.slotStart.toISOString(), visit.slotStart.toISOString()));
      return this.visits.dto(tx, visitId);
    });
  }
}
