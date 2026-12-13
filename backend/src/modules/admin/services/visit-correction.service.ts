import { Injectable } from '@nestjs/common';
import { AppError, Clock, EventBus, DomainEvent, EventNames, dbDateToIso, versionConflict } from '../../../common';
import { PrismaService } from '../../../database';
import { PassService, takePoolLock } from '../../gate';
import { VisitsService, type CorrectionSet, type VisitDTO } from '../../scheduling';
import type { CorrectInput } from '../dto/admin.schemas';

export class VisitCorrectedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitCorrected;
  constructor(readonly ref: { visitId: string; visitDate: string; version: number }, readonly changedFields: string[]) { super(); }
}

/** T15 orchestration (admin spec rules 8–13, 24). Pass effects run here through PassService; transition() never writes Pass. */
@Injectable()
export class VisitCorrectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly passes: PassService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
  ) {}

  async correct(visitId: string, body: CorrectInput, expectedVersion: number): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const touchesPasses = body.set.status !== undefined || body.set.passNumber !== undefined || body.set.passOutcome !== undefined;
      if (touchesPasses) await takePoolLock(tx);
      const prev = await this.visits.load(tx, visitId);
      if (prev.version !== expectedVersion) throw versionConflict(await this.visits.dto(tx, visitId));
      const bad = (path: string, message: string) => new AppError('CORRECTION_INVALID', { message, details: [{ path, message }] });

      const target = body.set.status ?? prev.status;
      const nextPass = body.set.passNumber === undefined ? prev.passNumber : body.set.passNumber;
      const leavingInside = prev.status === 'inside' && (target !== 'inside' || nextPass !== prev.passNumber);
      const enteringInside = target === 'inside' && (prev.status !== 'inside' || nextPass !== prev.passNumber);
      const outcome = body.set.passOutcome ?? undefined;
      if (outcome && !leavingInside) throw bad('passOutcome', 'is only allowed when the correction releases a pass');
      if (leavingInside && !outcome) throw bad('passOutcome', 'is required when the correction releases a pass');
      if (enteringInside && nextPass == null) throw bad('passNumber', 'is required when moving to inside');

      const set: CorrectionSet = {
        ...(body.set.status ? { status: body.set.status } : {}),
        ...(body.set.firstArrivedAt ? { arrivedAt: body.set.arrivedAt ?? body.set.firstArrivedAt } : {}),
        ...(body.set.arrivedAt ? { arrivedAt: body.set.arrivedAt } : {}),
        ...(body.set.admittedAt ? { admittedAt: body.set.admittedAt } : {}),
        ...(body.set.steppedOutAt ? { steppedOutAt: body.set.steppedOutAt } : {}),
        ...(body.set.exitedAt !== undefined ? { exitedAt: body.set.exitedAt } : {}),
        ...(body.set.slotStart ? { slotStart: body.set.slotStart } : {}),
        ...(body.set.passNumber !== undefined ? { passNumber: body.set.passNumber } : {}),
        ...(outcome ? { passOutcome: outcome } : {}),
      };
      const r = await this.visits.transition(tx, visitId, 'correct', { reason: body.reason, set });
      if (!r.changed) return this.visits.dto(tx, visitId);

      const at = this.clock.now();
      if (leavingInside) await this.passes.release(tx, { visitId, outcome: outcome!, at });
      if (enteringInside) await this.passes.allocate(tx, { visitId, number: nextPass as number, at });
      const ev = await tx.visitEvent.findFirstOrThrow({ where: { visitId, type: 'corrected' }, orderBy: { id: 'desc' }, select: { data: true } });
      const fields = ((ev.data as { changedFields?: string[] } | null)?.changedFields) ?? [];
      this.bus.publishAfterCommit(tx, new VisitCorrectedEvent({ visitId, visitDate: dbDateToIso(r.visit.visitDate), version: r.visit.version }, fields));
      return this.visits.dto(tx, visitId);
    }, { isolation: 'ReadCommitted' });
  }
}
