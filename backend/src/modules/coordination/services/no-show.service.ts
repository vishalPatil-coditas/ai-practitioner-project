import { Injectable } from '@nestjs/common';
import { dbDateToIso, EventBus } from '../../../common';
import { PrismaService } from '../../../database';
import { VisitsService, type VisitDTO } from '../../scheduling';
import { VisitNoShowConfirmedEvent, VisitNoShowUndoneEvent } from '../events/coordination-events';

@Injectable()
export class NoShowService {
  constructor(private readonly prisma: PrismaService, private readonly visits: VisitsService, private readonly bus: EventBus) {}

  /** C-9: 404 → VISIT_NOT_TODAY → INVALID_TRANSITION{status} → INVALID_TRANSITION{not_late} (order lives in transition()). */
  async confirm(visitId: string, note: string | undefined, expectedVersion?: number): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const { visit } = await this.visits.transition(tx, visitId, 'no_show', { reason: note, expectedVersion });
      this.bus.publishAfterCommit(tx, new VisitNoShowConfirmedEvent({ visitId, visitDate: dbDateToIso(visit.visitDate), version: visit.version }));
      return this.visits.dto(tx, visitId);
    });
  }

  async undo(visitId: string, reason: string, expectedVersion?: number): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const { visit } = await this.visits.transition(tx, visitId, 'no_show_undo', { reason, expectedVersion });
      this.bus.publishAfterCommit(tx, new VisitNoShowUndoneEvent({ visitId, visitDate: dbDateToIso(visit.visitDate), version: visit.version }));
      return this.visits.dto(tx, visitId);
    });
  }
}
