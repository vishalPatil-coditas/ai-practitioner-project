import { Injectable } from '@nestjs/common';
import { dbDateToIso, EventBus } from '../../../common';
import { PrismaService } from '../../../database';
import { VisitsService, type VisitDTO } from '../../scheduling';
import { VisitReadyChangedEvent } from '../events/coordination-events';

@Injectable()
export class ReadyService {
  constructor(private readonly prisma: PrismaService, private readonly visits: VisitsService, private readonly bus: EventBus) {}

  /** C-1…C-3: idempotent; an unchanged state writes nothing and emits nothing. */
  async set(visitId: string, ready: boolean, expectedVersion?: number): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const r = await this.visits.transition(tx, visitId, ready ? 'ready_mark' : 'ready_clear', { expectedVersion });
      if (r.changed) this.bus.publishAfterCommit(tx, new VisitReadyChangedEvent({ visitId, visitDate: dbDateToIso(r.visit.visitDate), version: r.visit.version }, ready));
      return this.visits.dto(tx, visitId);
    });
  }
}
