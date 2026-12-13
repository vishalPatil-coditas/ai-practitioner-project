import { Injectable, OnModuleInit } from '@nestjs/common';
import { Clock, combineIst, epochSeconds, isOfficeDay, isoToDbDate, todayIst } from '../../../common';
import { SettingsService } from '../../../config';
import { PrismaService } from '../../../database';
import { JobNames, JobsService } from '../../jobs';
import { PassQueryService } from '../../gate';
import { AlertsService } from '../services/alerts.service';

/** `passes-full-check` (C-40) and `alerts-reconcile` (C-41). Idempotent; retryLimit 0. */
@Injectable()
export class AlertJobs implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly alerts: AlertsService,
    private readonly passes: PassQueryService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    const opts = { policy: 'short' as const, expireInSeconds: 50, retryLimit: 0 };
    this.jobs.register(JobNames.PassesFullCheck, opts, async () => { await this.passesFullCheck(); });
    this.jobs.register(JobNames.AlertsReconcile, opts, async () => { await this.reconcile(); });
  }

  async passesFullCheck(): Promise<'raised' | 'resolved' | 'none'> {
    const s = await this.settings.get();
    const now = this.clock.now();
    const today = todayIst(this.clock);
    const summary = await this.passes.summary();
    if (summary.free > 0) return (await this.alerts.resolve({ type: 'passes_full' }, 'pass_freed')) > 0 ? 'resolved' : 'none';
    if (!isOfficeDay(today, s.officeDays) || now < combineIst(today, s.officeOpenTime) || now > combineIst(today, s.endOfDayTime)) return 'none';
    const since = await this.passes.lastStateChangeAt();
    if (!since || now.getTime() - since.getTime() < s.passesFullAlertMinutes * 60_000) return 'none';
    // An unresolved alert (even an acknowledged one) blocks a new one until a pass is freed.
    if (await this.prisma.alert.count({ where: { type: 'passes_full', resolvedAt: null } })) return 'none';
    const row = await this.alerts.raise({
      type: 'passes_full', severity: 'critical', requiresAck: true, dedupeKey: `passes_full:${epochSeconds(since)}`,
      payload: { since: since.toISOString(), inUse: summary.inUse, total: summary.total },
    });
    return row ? 'raised' : 'none';
  }

  async reconcile(): Promise<{ raised: number; resolved: number }> {
    const today = todayIst(this.clock);
    let raised = 0;
    let resolved = 0;
    const raise = async (r: Parameters<AlertsService['raise']>[0]) => { if (await this.alerts.raise(r)) raised++; };

    for (const u of await this.prisma.unscheduledArrival.findMany({ where: { status: 'pending_ta' }, select: { id: true } })) {
      await raise({ type: 'unscheduled_arrival', severity: 'warning', requiresAck: true, unscheduledArrivalId: u.id, payload: { unscheduledId: u.id }, dedupeKey: `unscheduled_arrival:${u.id}` });
    }
    // Blocked(not_returned) passes whose block came from an outcome: they carry a last holder visit with passOutcome=not_returned.
    for (const p of await this.prisma.pass.findMany({ where: { state: 'blocked', blockedReason: 'not_returned', blockedById: { not: null } }, select: { number: true, stateChangedAt: true } })) {
      const holder = await this.prisma.visit.findFirst({ where: { passNumber: p.number, passOutcome: 'not_returned' }, orderBy: { updatedAt: 'desc' }, select: { id: true } });
      if (!holder) continue;
      await raise({ type: 'pass_not_returned', severity: 'warning', requiresAck: true, passNumber: p.number, visitId: holder.id, payload: { passNumber: p.number, visitId: holder.id }, dedupeKey: `pass_not_returned:${p.number}:${epochSeconds(p.stateChangedAt)}` });
    }
    for (const v of await this.prisma.visit.findMany({ where: { visitDate: isoToDbDate(today), OR: [{ status: 'scheduled', late: true }, { status: 'arrived_waiting' }] }, select: { id: true, status: true, lateAt: true, arrivedAt: true } })) {
      if (v.status === 'scheduled' && v.lateAt) await raise({ type: 'visit_late', severity: 'warning', requiresAck: true, visitId: v.id, dedupeKey: `visit_late:${v.id}:${epochSeconds(v.lateAt)}` });
      if (v.status === 'arrived_waiting' && v.arrivedAt) await raise({ type: 'visit_arrived', severity: 'info', requiresAck: false, visitId: v.id, dedupeKey: `visit_arrived:${v.id}:${epochSeconds(v.arrivedAt)}` });
    }

    // (d) resolve alerts whose condition has cleared.
    resolved += await this.alerts.resolve({ type: 'visit_arrived', visit: { status: { not: 'arrived_waiting' } } }, 'condition_cleared');
    resolved += await this.alerts.resolve({ type: 'visit_late', visit: { OR: [{ status: { not: 'scheduled' } }, { late: false }] } }, 'condition_cleared');
    const stillPending = new Set((await this.prisma.unscheduledArrival.findMany({ where: { status: 'pending_ta' }, select: { id: true } })).map((u) => u.id));
    for (const a of await this.prisma.alert.findMany({ where: { type: 'unscheduled_arrival', resolvedAt: null }, select: { id: true, unscheduledArrivalId: true } })) {
      if (a.unscheduledArrivalId && !stillPending.has(a.unscheduledArrivalId)) resolved += await this.alerts.resolve({ id: a.id }, 'resolved_unscheduled');
    }
    for (const a of await this.prisma.alert.findMany({ where: { type: 'pass_not_returned', resolvedAt: null }, select: { id: true, passNumber: true } })) {
      const p = a.passNumber === null ? null : await this.prisma.pass.findUnique({ where: { number: a.passNumber }, select: { state: true } });
      if (p && p.state !== 'blocked') resolved += await this.alerts.resolve({ id: a.id }, 'pass_unblocked');
    }
    if ((await this.passes.summary()).free > 0) resolved += await this.alerts.resolve({ type: 'passes_full' }, 'pass_freed');
    return { raised, resolved };
  }
}
