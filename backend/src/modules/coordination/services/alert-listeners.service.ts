import { Injectable, Logger } from '@nestjs/common';
import { Clock, EventNames, OnDomainEvent, RequestContext, epochSeconds } from '../../../common';
import { PrismaService } from '../../../database';
import { AlertsService } from './alerts.service';

interface Ev {
  eventId?: string;
  ref?: { visitId: string; visitDate: string; version: number };
  number?: number;
  from?: string | null;
  to?: string;
  reason?: string;
  visitId?: string;
  summary?: { free: number };
  unscheduledId?: string;
}

/** C-34: every handler is idempotent (dedupe keys, conditional resolves) and runs after commit in its own transaction as the system. */
@Injectable()
export class AlertListeners {
  private readonly logger = new Logger('Alerts');

  constructor(
    private readonly alerts: AlertsService,
    private readonly prisma: PrismaService,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
  ) {}

  private run(name: string, fn: () => Promise<void>): Promise<void> {
    return this.ctx.runAsSystem('alerts', this.clock.now(), async () => {
      try { await fn(); } catch (e) { this.logger.error(`${name} failed: ${(e as Error).message}`); }
    }, `job:alerts:${name}`.slice(0, 40));
  }

  @OnDomainEvent(EventNames.VisitArrived)
  onArrived(e: Ev) {
    return this.run('arrived', () => this.prisma.transaction(async (tx) => {
      const v = await tx.visit.findUnique({ where: { id: e.ref!.visitId }, select: { id: true, arrivedAt: true, status: true } });
      if (!v?.arrivedAt) return;
      await this.alerts.raise({ type: 'visit_arrived', severity: 'info', requiresAck: false, visitId: v.id, dedupeKey: `visit_arrived:${v.id}:${epochSeconds(v.arrivedAt)}` }, tx);
      await this.alerts.resolve({ visitId: v.id, type: 'visit_late' }, 'arrived', tx);
    }));
  }

  private resolveArrived(name: string, e: Ev) {
    return this.run(name, () => this.alerts.resolve({ visitId: e.ref!.visitId, type: 'visit_arrived' }, name.slice(0, 40)).then(() => undefined));
  }
  @OnDomainEvent(EventNames.VisitAdmitted) onAdmitted(e: Ev) { return this.resolveArrived('admitted', e); }
  @OnDomainEvent(EventNames.VisitSteppedOut) onStepped(e: Ev) { return this.resolveArrived('stepped_out', e); }
  @OnDomainEvent(EventNames.VisitExited) onExited(e: Ev) { return this.resolveArrived('exited', e); }
  @OnDomainEvent(EventNames.VisitLeftBeforeAdmit) onLeft(e: Ev) { return this.resolveArrived('left_before_admit', e); }

  @OnDomainEvent(EventNames.VisitLateFlagged)
  onLate(e: Ev) {
    return this.run('late', () => this.prisma.transaction(async (tx) => {
      const v = await tx.visit.findUnique({ where: { id: e.ref!.visitId }, select: { id: true, lateAt: true, status: true } });
      if (!v?.lateAt || v.status !== 'scheduled') return;
      await this.alerts.raise({ type: 'visit_late', severity: 'warning', requiresAck: true, visitId: v.id, dedupeKey: `visit_late:${v.id}:${epochSeconds(v.lateAt)}` }, tx);
    }));
  }

  @OnDomainEvent(EventNames.VisitNoShowConfirmed)
  onNoShow(e: Ev) { return this.run('no_show', () => this.alerts.resolve({ visitId: e.ref!.visitId, type: 'visit_late' }, 'no_show').then(() => undefined)); }

  @OnDomainEvent(EventNames.VisitCancelled)
  onCancelled(e: Ev) { return this.run('cancelled', () => this.alerts.resolve({ visitId: e.ref!.visitId }, 'cancelled').then(() => undefined)); }

  @OnDomainEvent(EventNames.VisitRescheduled)
  onRescheduled(e: Ev) { return this.run('rescheduled', () => this.alerts.resolve({ visitId: e.ref!.visitId }, 'rescheduled').then(() => undefined)); }

  /** corrected / updated / pulled_forward: re-evaluate against the live row. */
  private reevaluate(name: string, e: Ev) {
    return this.run(name, async () => {
      const v = await this.prisma.visit.findUnique({ where: { id: e.ref!.visitId }, select: { id: true, status: true, late: true } });
      if (!v) return;
      if (v.status !== 'arrived_waiting') await this.alerts.resolve({ visitId: v.id, type: 'visit_arrived' }, name === 'corrected' ? 'corrected' : 'condition_cleared');
      if (v.status !== 'scheduled' || !v.late) await this.alerts.resolve({ visitId: v.id, type: 'visit_late' }, name === 'corrected' ? 'corrected' : 'condition_cleared');
    });
  }
  @OnDomainEvent(EventNames.VisitCorrected) onCorrected(e: Ev) { return this.reevaluate('corrected', e); }
  @OnDomainEvent(EventNames.VisitUpdated) onUpdated(e: Ev) { return this.reevaluate('updated', e); }
  @OnDomainEvent(EventNames.VisitPulledForward) onPulled(e: Ev) { return this.reevaluate('pulled_forward', e); }

  /** Blocked(not_returned) as an exit/step-out/close-open outcome raises; blocked→free resolves. A manual block has no visitId and never raises (COORD-Q7). */
  @OnDomainEvent(EventNames.PassStateChanged)
  onPass(e: Ev) {
    return this.run('pass', () => this.prisma.transaction(async (tx) => {
      if (e.number === undefined) return;
      if (e.to === 'blocked' && e.reason === 'not_returned' && e.visitId) {
        const p = await tx.pass.findUnique({ where: { number: e.number }, select: { stateChangedAt: true } });
        if (!p) return;
        await this.alerts.raise({ type: 'pass_not_returned', severity: 'warning', requiresAck: true, passNumber: e.number, visitId: e.visitId, payload: { passNumber: e.number, visitId: e.visitId }, dedupeKey: `pass_not_returned:${e.number}:${epochSeconds(p.stateChangedAt)}` }, tx);
      }
      if (e.from === 'blocked' && e.to === 'free') await this.alerts.resolve({ type: 'pass_not_returned', passNumber: e.number }, 'pass_unblocked', tx);
    }));
  }

  @OnDomainEvent(EventNames.PassPoolChanged)
  onPool(e: Ev) {
    return this.run('pool', async () => {
      if ((e.summary?.free ?? 0) > 0) await this.alerts.resolve({ type: 'passes_full' }, 'pass_freed');
    });
  }

  @OnDomainEvent(EventNames.UnscheduledRecorded)
  onUnscheduled(e: Ev) {
    return this.run('unscheduled', () => this.prisma.transaction(async (tx) => {
      if (!e.unscheduledId) return;
      await this.alerts.raise({ type: 'unscheduled_arrival', severity: 'warning', requiresAck: true, unscheduledArrivalId: e.unscheduledId, payload: { unscheduledId: e.unscheduledId }, dedupeKey: `unscheduled_arrival:${e.unscheduledId}` }, tx);
    }));
  }

  @OnDomainEvent(EventNames.UnscheduledResolved)
  onUnscheduledResolved(e: Ev) {
    return this.run('unscheduled_resolved', () => this.alerts.resolve({ type: 'unscheduled_arrival', unscheduledArrivalId: e.unscheduledId }, 'resolved_unscheduled').then(() => undefined));
  }
}
