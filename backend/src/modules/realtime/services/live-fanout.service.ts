import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '../../../config/app-config';
import { SettingsService } from '../../../config';
import { Clock, EventNames, OnDomainEvent, dbDateToIso, todayIst } from '../../../common';
import { PrismaService } from '../../../database';
import { DashboardQueryService, LiveReadService } from '../../reporting';
import { room } from '../dto/live-events';
import { LiveEmitter } from './emitter.service';

interface DomainLike {
  eventName?: string;
  eventId?: string;
  occurredAt?: Date;
  ref?: { visitId: string; visitDate: string };
  visitId?: string;
  visitDate?: string;
  newVisit?: { visitId: string; visitDate: string };
  unscheduledId?: string;
  summary?: unknown;
  number?: number;
  userId?: string;
  sessionId?: string;
  reason?: string;
  alert?: unknown;
  alertId?: string;
  inviteStatus?: string;
  ready?: boolean;
}

const DEBOUNCE_MS = 200;
const MAX_WAIT_MS = 500;
const INVITE_CAUSE: Record<string, string> = { sent: 'invite_sent', delivered: 'invite_delivered', failed: 'invite_failed', bounced: 'invite_failed', complaint: 'invite_failed' };

/**
 * Domain events → socket events (R-10…R-20). Events are handled FIFO; payloads are built after commit by re-reading ids.
 * Listener errors are caught and logged, never propagated to the emitter.
 */
@Injectable()
export class LiveFanout {
  private readonly logger = new Logger('Realtime');
  private chain: Promise<void> = Promise.resolve();
  private readonly dirty = new Map<string, { first: number; timer?: NodeJS.Timeout }>();
  private readonly pendingPasses = new Set<number>();

  constructor(
    private readonly emitter: LiveEmitter,
    private readonly live: LiveReadService,
    private readonly dashboard: DashboardQueryService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  /** Resolves when every queued handler has finished (tests). */
  idle(): Promise<void> {
    return this.chain;
  }

  private enqueue(name: string, e: DomainLike, fn: () => Promise<void>): void {
    this.chain = this.chain.then(async () => {
      try {
        await fn();
        if (e.occurredAt) {
          const ms = this.clock.now().getTime() - new Date(e.occurredAt).getTime();
          if (ms > 1000) this.logger.warn(`fanout_ms=${ms} for ${name}`);
        }
      } catch (err) {
        this.logger.error(`listener failed {eventName:${name}, eventId:${e.eventId}}: ${(err as Error).message}`);
      }
    });
  }

  // ───────── visits ─────────
  private async upsert(visitId: string, date: string, cause: string): Promise<void> {
    const staffRoom = room.staff(date);
    const gateRoom = room.gate(date);
    if (this.emitter.hasMembers(staffRoom)) {
      const [visit] = await this.live.visitsByIds([visitId]);
      if (visit) this.emitter.emitTo(staffRoom, 'visit.upsert', { visit, cause });
    }
    if (this.emitter.hasMembers(gateRoom)) {
      const [visit] = await this.live.gateVisitsByIds([visitId]);
      if (visit) this.emitter.emitTo(gateRoom, 'visit.upsert', { visit, cause });
    }
    this.markDirty(date);
  }

  private async dateOf(e: DomainLike): Promise<{ id: string; date: string } | null> {
    const id = e.ref?.visitId ?? e.visitId;
    if (!id) return null;
    const date = e.ref?.visitDate ?? e.visitDate;
    if (date) return { id, date };
    const v = await this.prisma.visit.findUnique({ where: { id }, select: { visitDate: true } });
    return v ? { id, date: dbDateToIso(v.visitDate) } : null;
  }

  private visitEvent(name: string, e: DomainLike, cause: (e: DomainLike) => string): void {
    this.enqueue(name, e, async () => {
      const t = await this.dateOf(e);
      if (t) await this.upsert(t.id, t.date, cause(e));
    });
  }

  @OnDomainEvent(EventNames.VisitCreated) onCreated(e: DomainLike) { this.visitEvent('visit.created', e, () => 'created'); }
  @OnDomainEvent(EventNames.VisitUpdated) onUpdated(e: DomainLike) { this.visitEvent('visit.updated', e, () => 'updated'); }
  @OnDomainEvent(EventNames.VisitArrived) onArrived(e: DomainLike) { this.visitEvent('visit.arrived', e, () => 'arrived'); }
  @OnDomainEvent(EventNames.VisitAdmitted) onAdmitted(e: DomainLike) { this.visitEvent('visit.admitted', e, () => 'admitted'); }
  @OnDomainEvent(EventNames.VisitSteppedOut) onSteppedOut(e: DomainLike) { this.visitEvent('visit.stepped_out', e, () => 'stepped_out'); }
  @OnDomainEvent(EventNames.VisitExited) onExited(e: DomainLike) { this.visitEvent('visit.exited', e, () => 'exited'); }
  @OnDomainEvent(EventNames.VisitLeftBeforeAdmit) onLeft(e: DomainLike) { this.visitEvent('visit.left_before_admit', e, () => 'left_before_admit'); }
  @OnDomainEvent(EventNames.VisitLateFlagged) onLate(e: DomainLike) { this.visitEvent('visit.late_flagged', e, () => 'late_flagged'); }
  @OnDomainEvent(EventNames.VisitNoShowConfirmed) onNoShow(e: DomainLike) { this.visitEvent('visit.no_show_confirmed', e, () => 'no_show_confirmed'); }
  @OnDomainEvent(EventNames.VisitNoShowUndone) onNoShowUndone(e: DomainLike) { this.visitEvent('visit.no_show_undone', e, () => 'no_show_undone'); }
  @OnDomainEvent(EventNames.VisitPulledForward) onPulled(e: DomainLike) { this.visitEvent('visit.pulled_forward', e, () => 'pulled_forward'); }
  @OnDomainEvent(EventNames.VisitCancelled) onCancelled(e: DomainLike) { this.visitEvent('visit.cancelled', e, () => 'cancelled'); }
  @OnDomainEvent(EventNames.VisitCorrected) onCorrected(e: DomainLike) { this.visitEvent('visit.corrected', e, () => 'corrected'); }
  @OnDomainEvent(EventNames.VisitContactNoted) onContactNoted(e: DomainLike) { this.visitEvent('visit.contact_noted', e, () => 'contact_noted'); }
  @OnDomainEvent(EventNames.VisitReadyChanged) onReady(e: DomainLike) { this.visitEvent('visit.ready_changed', e, (x) => (x.ready ? 'ready_marked' : 'ready_cleared')); }
  @OnDomainEvent(EventNames.InviteStatusChanged) onInvite(e: DomainLike) { this.visitEvent('invite.status_changed', e, (x) => INVITE_CAUSE[x.inviteStatus ?? ''] ?? 'updated'); }

  /** R-12: old visit to the old date (rescheduled), new visit to the new date (created). */
  @OnDomainEvent(EventNames.VisitRescheduled)
  onRescheduled(e: DomainLike) {
    this.enqueue('visit.rescheduled', e, async () => {
      const old = await this.dateOf(e);
      if (old) await this.upsert(old.id, old.date, 'rescheduled');
      if (e.newVisit) await this.upsert(e.newVisit.visitId, e.newVisit.visitDate, 'created');
    });
  }

  // ───────── counters (R-13) ─────────
  markDirty(date: string): void {
    const cur = this.dirty.get(date);
    const now = this.clock.now().getTime();
    if (cur?.timer) clearTimeout(cur.timer);
    const first = cur?.first ?? now;
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - (now - first)));
    const timer = setTimeout(() => void this.flushCounters(date), wait);
    timer.unref?.();
    this.dirty.set(date, { first, timer });
  }

  async flushCounters(date: string): Promise<void> {
    const d = this.dirty.get(date);
    if (d?.timer) clearTimeout(d.timer);
    this.dirty.delete(date);
    const r = room.staff(date);
    if (!this.emitter.hasMembers(r)) return;
    try {
      const counters = await this.dashboard.counters(date);
      const passes = date === todayIst(this.clock) ? await this.live.passSummary() : null;
      this.emitter.emitTo(r, 'counters.updated', { date, counters, passes });
    } catch (err) {
      this.logger.error(`counters flush failed: ${(err as Error).message}`);
    }
  }

  // ───────── passes (R-14) ─────────
  @OnDomainEvent(EventNames.PassStateChanged)
  onPassState(e: DomainLike) {
    if (typeof e.number === 'number') this.pendingPasses.add(e.number);
  }

  @OnDomainEvent(EventNames.PassPoolChanged)
  onPassPool(e: DomainLike) {
    this.enqueue('pass.pool_changed', e, async () => {
      const numbers = [...this.pendingPasses];
      this.pendingPasses.clear();
      const [passes, changed] = await Promise.all([this.live.passSummary(), this.live.passesByNumbers(numbers)]);
      this.emitter.emitTo(room.staffAll, 'passes.updated', { passes, changed });
      this.emitter.emitTo(room.gateAll, 'passes.updated', { passes, changed });
      this.markDirty(todayIst(this.clock));
    });
  }

  // ───────── alerts (payload built by coordination, forwarded unchanged; R-16) ─────────
  @OnDomainEvent(EventNames.AlertCreated)
  onAlertCreated(e: DomainLike) {
    this.enqueue('alert.created', e, async () => { if (e.alert) this.emitter.emitTo(room.staffAll, 'alert.created', { alert: e.alert }); });
  }

  @OnDomainEvent(EventNames.AlertUpdated)
  onAlertUpdated(e: DomainLike) {
    this.enqueue('alert.updated', e, async () => { if (e.alert) this.emitter.emitTo(room.staffAll, 'alert.updated', { alert: e.alert }); });
  }

  // ───────── unscheduled (R-17) ─────────
  private unscheduled(name: string, e: DomainLike): void {
    this.enqueue(name, e, async () => {
      if (!e.unscheduledId) return;
      const u = await this.live.unscheduledById(e.unscheduledId);
      if (!u) return;
      this.emitter.emitTo(room.staff(u.staff.visitDate), 'unscheduled.upsert', { unscheduled: u.staff });
      this.emitter.emitTo(room.gate(u.staff.visitDate), 'unscheduled.upsert', { unscheduled: u.gate });
      this.markDirty(u.staff.visitDate);
    });
  }

  @OnDomainEvent(EventNames.UnscheduledRecorded) onUnscheduledRecorded(e: DomainLike) { this.unscheduled('unscheduled.recorded', e); }
  @OnDomainEvent(EventNames.UnscheduledResolved) onUnscheduledResolved(e: DomainLike) { this.unscheduled('unscheduled.resolved', e); }

  // ───────── settings (R-18) ─────────
  @OnDomainEvent(EventNames.SettingsUpdated)
  onSettings(e: DomainLike) {
    this.enqueue('settings.updated', e, async () => {
      const s = await this.settings.get();
      const pub = { passTotal: s.passTotal, graceMinutes: s.graceMinutes, officeOpenTime: s.officeOpenTime, officeCloseTime: s.officeCloseTime, endOfDayTime: s.endOfDayTime, officeDays: s.officeDays };
      this.emitter.emitTo(room.staffAll, 'settings.updated', { settings: pub });
      this.emitter.emitTo(room.gateAll, 'settings.updated', { settings: pub });
      this.markDirty(todayIst(this.clock));
    });
  }

  // ───────── sessions (R-23…R-25) ─────────
  @OnDomainEvent(EventNames.SessionLocked)
  onSessionLocked(e: DomainLike) {
    this.enqueue('session.locked', e, async () => {
      if (!e.sessionId) return;
      const ns = this.emitter.namespace;
      const sockets = await ns.in(room.session(e.sessionId)).fetchSockets();
      for (const s of sockets) {
        (s.data as { locked: boolean }).locked = true;
        // Remove from data rooms first so no data event follows the notification (R-25).
        for (const r of [...s.rooms]) if (r !== s.id && r !== room.user(e.userId ?? '') && r !== room.session(e.sessionId)) s.leave(r);
        s.emit('session.locked', { ts: this.emitter.ts(), reason: e.reason });
      }
    });
  }

  @OnDomainEvent(EventNames.SessionRevoked)
  onSessionRevoked(e: DomainLike) {
    this.enqueue('session.revoked', e, async () => {
      if (!e.sessionId) return;
      const sockets = await this.emitter.namespace.in(room.session(e.sessionId)).fetchSockets();
      for (const s of sockets) s.emit('session.revoked', { ts: this.emitter.ts(), reason: e.reason });
      setTimeout(() => { for (const s of sockets) s.disconnect(true); }, 50).unref?.();
    });
  }
}
