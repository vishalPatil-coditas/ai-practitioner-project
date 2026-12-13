import { Injectable } from '@nestjs/common';
import type { PassOutcome, Visit } from '@prisma/client';
import { dbDateToIso, EventBus } from '../../../common';
import { PrismaService } from '../../../database';
import { VisitsService, type VisitDTO } from '../../scheduling';
import { VisitAdmittedEvent, VisitExitedEvent, VisitSteppedOutEvent } from '../events/gate-events';
import { takePoolLock } from '../pass-pool-lock';
import { PassService } from './pass.service';

export interface GateActionOpts { occurredAt?: Date; expectedVersion?: number }

/** Atomic admit and pass release. Order: pool lock → Visit row (transition) → Pass row (allocate/release). */
@Injectable()
export class GateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly passes: PassService,
    private readonly bus: EventBus,
  ) {}

  private ref(v: Pick<Visit, 'id' | 'visitDate' | 'version'>) {
    return { visitId: v.id, visitDate: dbDateToIso(v.visitDate), version: v.version };
  }

  async admit(visitId: string, o: GateActionOpts & { passNumber: number }): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      await takePoolLock(tx);
      const { visit } = await this.visits.transition(tx, visitId, 'admit', { passNumber: o.passNumber, occurredAt: o.occurredAt, expectedVersion: o.expectedVersion });
      await this.passes.allocate(tx, { visitId, number: o.passNumber, at: visit.admittedAt as Date });
      this.bus.publishAfterCommit(tx, new VisitAdmittedEvent(this.ref(visit), o.passNumber, visit.backEntered));
      return this.visits.dto(tx, visitId);
    }, { isolation: 'ReadCommitted' });
  }

  async exit(visitId: string, o: GateActionOpts & { passOutcome: PassOutcome }): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const { visit } = await this.visits.transition(tx, visitId, 'exit', { passOutcome: o.passOutcome, occurredAt: o.occurredAt, expectedVersion: o.expectedVersion });
      await this.passes.release(tx, { visitId, outcome: o.passOutcome, at: visit.exitedAt as Date });
      this.bus.publishAfterCommit(tx, new VisitExitedEvent(this.ref(visit), o.passOutcome, false));
      return this.visits.dto(tx, visitId);
    });
  }

  async stepOut(visitId: string, o: GateActionOpts & { passOutcome: PassOutcome }): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const { visit } = await this.visits.transition(tx, visitId, 'step_out', { passOutcome: o.passOutcome, occurredAt: o.occurredAt, expectedVersion: o.expectedVersion });
      await this.passes.release(tx, { visitId, outcome: o.passOutcome, at: visit.steppedOutAt as Date });
      this.bus.publishAfterCommit(tx, new VisitSteppedOutEvent(this.ref(visit), o.passOutcome));
      return this.visits.dto(tx, visitId);
    });
  }
}
