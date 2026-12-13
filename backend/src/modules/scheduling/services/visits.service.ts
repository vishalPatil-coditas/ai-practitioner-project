import { Injectable } from '@nestjs/common';
import type { InviteStatus, PassOutcome, Prisma, Visit, VisitEventType, VisitSource, VisitStatus } from '@prisma/client';
import {
  AppError, Clock, EventBus, RequestContext, dbDateToIso, generateQrToken, isOfficeDay, isoToDbDate, istDateOf, maskContactText,
  startOfIstDay, todayIst, toIstIso, versionConflict,
} from '../../../common';
import { SettingsService } from '../../../config';
import { classifyPrismaError, PrismaService, Prisma as P, type TxClient } from '../../../database';
import { VISIT_INCLUDE, toVisitDto, type VisitDTO } from '../dto/visit.dto';
import type { CancelInput, CreateVisitInput, RescheduleInput, UpdateVisitInput } from '../dto/scheduling.schemas';
import { VisitCancelledEvent, VisitCreatedEvent, VisitRescheduledEvent, VisitUpdatedEvent } from '../events/visit-events';
import { findTransition, isCloseOnly, type VisitOp } from '../visit-state-machine';
import { CandidatesService } from './candidates.service';
import { DuplicateCheckService } from './duplicate-check.service';

export interface CorrectionSet {
  status?: VisitStatus;
  arrivedAt?: Date | null;
  admittedAt?: Date | null;
  steppedOutAt?: Date | null;
  exitedAt?: Date | null;
  slotStart?: Date;
  slotEnd?: Date | null;
  passNumber?: number | null;
  passOutcome?: PassOutcome | null;
}

export interface TransitionCtx {
  expectedVersion?: number;
  occurredAt?: Date;
  reason?: string;
  passOutcome?: PassOutcome;
  passNumber?: number;
  /** exit under close-open (T14): event `eod_closed`, back-entered. */
  closeOpen?: boolean;
  slotStart?: Date;
  slotEnd?: Date | null;
  /** Extra non-PII keys merged into the event data (e.g. pull-forward `replacesVisitId`). */
  extra?: Record<string, unknown>;
  set?: CorrectionSet;
  /** Linked arrivals use the recorded time without flagging back-entry (C-29). */
  silentBackdate?: boolean;
  /** Explicit "now" (jobs, tests). Defaults to the Clock. */
  at?: Date;
}

export interface TransitionResult {
  visit: Visit;
  previous: Visit;
  changed: boolean;
}

type SettingsSnapshot = Awaited<ReturnType<SettingsService['get']>>;
type SlotSettings = Pick<SettingsSnapshot, 'officeDays' | 'officeOpenTime' | 'officeCloseTime'>;

const sec = (a: Date | null, b: Date): number => (a ? Math.max(0, Math.floor((b.getTime() - a.getTime()) / 1000)) : 0);
const NEEDS_TODAY: VisitOp[] = ['pull_forward', 'arrive', 'admit', 'exit', 'step_out', 'left_before_admit', 'no_show', 'no_show_undo', 'ready_mark', 'ready_clear'];
const KEEP_EVENT_KEYS = ['before', 'after', 'changedFields', 'passNumber', 'passOutcome', 'reEntry', 'source', 'requirementId', 'rescheduledFromId', 'inviteStatus'];

export function assertSlotEnd(visitDate: string, slotStart: Date, slotEnd?: Date | null): void {
  if (slotEnd && (slotEnd <= slotStart || istDateOf(slotEnd) !== visitDate)) {
    throw new AppError('VALIDATION_ERROR', { message: 'slotEnd must be after slotStart on the same date', details: [{ path: 'slotEnd', message: 'must be after slotStart on the same date' }] });
  }
}

/** Date and slot rules shared by create, reschedule and import (R7). */
export function assertVisitSlot(s: SlotSettings, today: string, visitDate: string, slotStart: Date, slotEnd?: Date | null): void {
  if (visitDate < today || !isOfficeDay(visitDate, s.officeDays)) {
    throw new AppError('VISIT_DATE_INVALID', { message: 'Visit date must be an upcoming office day', details: [{ path: 'visitDate', message: 'must be today or later on an office day' }] });
  }
  if (istDateOf(slotStart) !== visitDate) {
    throw new AppError('VALIDATION_ERROR', { message: 'slotStart must be on the visit date', details: [{ path: 'slotStart', message: 'must be on the visit date' }] });
  }
  const t = toIstIso(slotStart).slice(11, 16);
  if (t < s.officeOpenTime || t >= s.officeCloseTime) {
    throw new AppError('VALIDATION_ERROR', { message: 'slotStart is outside office hours', details: [{ path: 'slotStart', message: `must be between ${s.officeOpenTime} and ${s.officeCloseTime}` }] });
  }
  assertSlotEnd(visitDate, slotStart, slotEnd);
}

@Injectable()
export class VisitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
    private readonly settings: SettingsService,
    private readonly candidates: CandidatesService,
    private readonly duplicates: DuplicateCheckService,
  ) {}

  // ───────── primitives ─────────
  private actor() {
    const c = this.ctx.current();
    const a = c?.actor;
    if (!c || !a) throw new Error('VisitsService: no request or system actor in context');
    return {
      actorKind: a.kind,
      actorId: a.kind === 'user' ? (a.id ?? null) : null,
      actorRole: a.kind === 'user' ? (a.role ?? null) : null,
      deviceId: c.deviceId ?? null,
      ip: c.ip ?? null,
    };
  }

  /** Row lock + read (serialises writers of one visit). */
  async load(tx: TxClient, id: string): Promise<Visit> {
    await tx.$queryRaw`SELECT "id" FROM "Visit" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const v = await tx.visit.findUnique({ where: { id } });
    if (!v) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    return v;
  }

  async dto(tx: TxClient | PrismaService, id: string): Promise<VisitDTO> {
    const v = await tx.visit.findUniqueOrThrow({ where: { id }, include: VISIT_INCLUDE });
    return toVisitDto(v, this.clock.now());
  }

  /** Root-sanctioned VisitEvent insert (L7). `bumpVersion` also bumps Visit.version (contact notes). */
  async appendEvent(
    tx: TxClient,
    visitId: string,
    type: VisitEventType,
    data: Record<string, unknown> | null,
    opts: { bumpVersion?: boolean; fromStatus?: VisitStatus | null; toStatus?: VisitStatus | null; occurredAt?: Date; reason?: string | null; backEntered?: boolean } = {},
  ): Promise<void> {
    const now = this.clock.now();
    const reason = opts.reason?.trim() ? maskContactText(opts.reason.trim()).slice(0, 500) : null;
    await tx.visitEvent.create({
      data: {
        visitId,
        type,
        fromStatus: opts.fromStatus ?? null,
        toStatus: opts.toStatus ?? null,
        occurredAt: opts.occurredAt ?? now,
        recordedAt: now,
        backEntered: opts.backEntered ?? false,
        reason,
        data: (data ?? undefined) as Prisma.InputJsonValue | undefined,
        ...this.actor(),
      },
    });
    if (opts.bumpVersion) await tx.visit.update({ where: { id: visitId }, data: { version: { increment: 1 } } });
  }

  private ref(v: Pick<Visit, 'id' | 'visitDate' | 'version'>) {
    return { visitId: v.id, visitDate: dbDateToIso(v.visitDate), version: v.version };
  }

  private recomputeLate(v: Pick<Visit, 'late'>, slotStart: Date, grace: number, now: Date): { late?: boolean; lateAt?: null } {
    if (v.late && now.getTime() < slotStart.getTime() + grace * 60_000) return { late: false, lateAt: null };
    return {};
  }

  /** R56 / G-14: bounds for a supplied occurredAt; within 60 s of now it is treated as now (not back-entered). */
  private async resolveOccurredAt(tx: TxClient, v: Visit, c: TransitionCtx, now: Date): Promise<{ at: Date; backEntered: boolean }> {
    if (!c.occurredAt) return { at: now, backEntered: false };
    const at = c.occurredAt;
    const bad = (reason: string) => new AppError('BACKDATE_INVALID', { message: 'occurredAt is outside the allowed range', details: { reason, path: 'occurredAt' } });
    if (at > now) {
      if (at.getTime() - now.getTime() <= 60_000) return { at: now, backEntered: false };
      throw bad('future');
    }
    if (at < startOfIstDay(dbDateToIso(v.visitDate))) throw bad('before_visit_date');
    const last = await tx.visitEvent.findFirst({ where: { visitId: v.id, toStatus: { not: null } }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true } });
    if (last && at < last.occurredAt) throw bad('before_previous_event');
    if (c.silentBackdate) return { at, backEntered: false };
    if (now.getTime() - at.getTime() <= 60_000) return { at: now, backEntered: false };
    return { at, backEntered: true };
  }

  // ───────── state machine ─────────
  /** Conditional, versioned transition + VisitEvent. Publishes nothing and never writes Pass (R59). */
  async transition(tx: TxClient, visitId: string, op: VisitOp, c: TransitionCtx = {}): Promise<TransitionResult> {
    const now = c.at ?? this.clock.now();
    const previous = await this.load(tx, visitId);
    if (c.expectedVersion !== undefined && previous.version !== c.expectedVersion) throw versionConflict(await this.dto(tx, visitId));
    const settings = await this.settings.get();
    const today = todayIst(this.clock);
    const visitDay = dbDateToIso(previous.visitDate);
    if (NEEDS_TODAY.includes(op) && visitDay !== today) {
      throw new AppError('VISIT_NOT_TODAY', { message: 'This visit is not scheduled for today', details: { visitDate: visitDay } });
    }
    const invalid = (extra: Record<string, unknown> = {}) =>
      new AppError('INVALID_TRANSITION', { message: `Not allowed in status ${previous.status}`, details: { status: previous.status, ...extra } });

    switch (op) {
      case 'ready_mark':
      case 'ready_clear': {
        if (previous.status !== 'scheduled' && previous.status !== 'arrived_waiting') throw invalid();
        const want = op === 'ready_mark';
        if (previous.ready === want) return { visit: previous, previous, changed: false };
        const a = this.actor();
        const visit = await this.write(tx, previous, want ? { ready: true, readyAt: now, readyById: a.actorKind === 'user' ? a.actorId : null } : { ready: false });
        await this.appendEvent(tx, visitId, want ? 'ready_marked' : 'ready_cleared', null, { fromStatus: previous.status, toStatus: previous.status, occurredAt: now });
        return { visit, previous, changed: true };
      }
      case 'late_flag': {
        if (previous.status !== 'scheduled' || previous.late) return { visit: previous, previous, changed: false };
        const visit = await this.write(tx, previous, { late: true, lateAt: now });
        await this.appendEvent(tx, visitId, 'late_flagged', null, { fromStatus: 'scheduled', toStatus: 'scheduled', occurredAt: now });
        return { visit, previous, changed: true };
      }
      case 'pull_forward': {
        if (previous.status !== 'scheduled') throw invalid();
        if (previous.ready) throw invalid({ reason: 'READY' });
        const slot = c.slotStart;
        if (!slot) throw new Error('pull_forward needs slotStart');
        const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
        if (istDateOf(slot) !== visitDay || slot < minute) {
          throw new AppError('VALIDATION_ERROR', { message: 'Invalid pull-forward slot', details: [{ path: 'slotStart', message: 'must be on the same date and not in the past' }] });
        }
        if (slot >= previous.slotStart) throw new AppError('SLOT_NOT_EARLIER', { message: 'The new slot must be earlier than the current one', details: [{ path: 'slotStart', message: 'must be earlier than the current slot' }] });
        const slotEnd = c.slotEnd !== undefined ? c.slotEnd : previous.slotEnd ? new Date(slot.getTime() + (previous.slotEnd.getTime() - previous.slotStart.getTime())) : null;
        assertSlotEnd(visitDay, slot, slotEnd);
        const patch: Prisma.VisitUncheckedUpdateInput = {
          slotStart: slot,
          slotEnd,
          ...this.recomputeLate(previous, slot, settings.graceMinutes, now),
        };
        const visit = await this.write(tx, previous, patch);
        await this.appendEvent(
          tx, visitId, 'pulled_forward',
          { before: { slotStart: previous.slotStart.toISOString() }, after: { slotStart: slot.toISOString() }, oldSlotStart: previous.slotStart.toISOString(), newSlotStart: slot.toISOString(), changedFields: ['slotStart', 'slotEnd'], ...(c.extra ?? {}) },
          { fromStatus: previous.status, toStatus: previous.status, occurredAt: now },
        );
        return { visit, previous, changed: true };
      }
      case 'correct':
        return this.correct(tx, previous, c, now, settings);
      default:
        break;
    }

    const tableOp = op as 'arrive' | 'admit' | 'exit' | 'step_out' | 'left_before_admit' | 'no_show' | 'no_show_undo' | 'cancel';
    const t = findTransition(tableOp, previous.status, { closeOpen: c.closeOpen });
    if (!t || (isCloseOnly(t) && !c.closeOpen)) throw invalid();
    const resolved = await this.resolveOccurredAt(tx, previous, c, now);
    const at = resolved.at;
    const backEntered = resolved.backEntered || t.event === 'eod_closed';
    const patch: Prisma.VisitUncheckedUpdateInput = { status: t.to };
    const data: Record<string, unknown> = {};
    let reason = c.reason?.trim() || undefined;
    let eventType: VisitEventType = t.event;

    switch (tableOp) {
      case 'arrive':
        Object.assign(patch, { arrivedAt: at, firstArrivedAt: previous.firstArrivedAt ?? at });
        if (previous.status === 'stepped_out') data.reEntry = true;
        break;
      case 'admit':
        if (!previous.ready) throw new AppError('NOT_READY_TO_ADMIT', { message: 'The visit has not been marked ready' });
        if (c.passNumber === undefined) throw new Error('admit needs passNumber');
        Object.assign(patch, { admittedAt: at, firstAdmittedAt: previous.firstAdmittedAt ?? at, passNumber: c.passNumber, ready: false, totalWaitSec: { increment: sec(previous.arrivedAt, at) } });
        data.passNumber = c.passNumber;
        break;
      case 'exit':
      case 'step_out': {
        const fromInside = previous.status === 'inside';
        if (fromInside && !c.passOutcome) throw new AppError('VALIDATION_ERROR', { message: 'passOutcome is required', details: [{ path: 'passOutcome', message: 'is required' }] });
        Object.assign(patch, tableOp === 'exit' ? { exitedAt: at } : { steppedOutAt: at, ready: false });
        if (fromInside) Object.assign(patch, { totalInsideSec: { increment: sec(previous.admittedAt, at) }, passOutcome: c.passOutcome });
        if (c.passOutcome) data.passOutcome = c.passOutcome;
        break;
      }
      case 'left_before_admit':
        // G-17 / I6: the sub-flag only applies when the visit was never admitted; a re-entry that leaves again is a plain exit.
        Object.assign(patch, { exitedAt: at, leftBeforeAdmit: !previous.firstAdmittedAt, ready: false, totalWaitSec: { increment: sec(previous.arrivedAt, at) } });
        if (previous.firstAdmittedAt) { eventType = 'exited'; data.reEntryAbandoned = true; }
        break;
      case 'no_show':
        if (!previous.late) throw invalid({ reason: 'not_late' });
        Object.assign(patch, { noShowAt: at, ready: false });
        break;
      case 'no_show_undo':
        if (!reason || reason.length < 5) {
          throw new AppError('VALIDATION_ERROR', { message: 'A reason of at least 5 characters is required', details: [{ path: 'reason', message: 'must be at least 5 characters' }] });
        }
        Object.assign(patch, { noShowAt: null });
        break;
      case 'cancel':
        reason = reason ? maskContactText(reason).slice(0, 300) : undefined;
        Object.assign(patch, { cancelledAt: now, cancelReason: reason ?? null, ready: false, qrInvalidatedAt: now });
        break;
    }
    if (backEntered) patch.backEntered = true;
    const visit = await this.write(tx, previous, patch);
    await this.appendEvent(tx, visitId, eventType, Object.keys(data).length ? data : null, { fromStatus: previous.status, toStatus: t.to, occurredAt: at, backEntered, reason });
    return { visit, previous, changed: true };
  }

  /** Guarded UPDATE: status and version must still match, else re-read and report precisely. */
  private async write(tx: TxClient, previous: Visit, patch: Prisma.VisitUncheckedUpdateInput): Promise<Visit> {
    const r = await tx.visit.updateMany({ where: { id: previous.id, status: previous.status, version: previous.version }, data: { ...patch, version: { increment: 1 } } });
    if (r.count !== 1) {
      const cur = await tx.visit.findUniqueOrThrow({ where: { id: previous.id } });
      if (cur.status !== previous.status) throw new AppError('INVALID_TRANSITION', { message: `Not allowed in status ${cur.status}`, details: { status: cur.status } });
      throw versionConflict(await this.dto(tx, previous.id));
    }
    return tx.visit.findUniqueOrThrow({ where: { id: previous.id } });
  }

  /** T15 (res. R13): admin correction. Pass side effects are the caller's (admin) job. */
  private async correct(tx: TxClient, previous: Visit, c: TransitionCtx, now: Date, settings: SettingsSnapshot): Promise<TransitionResult> {
    const bad = (path: string, message: string) => new AppError('CORRECTION_INVALID', { message, details: [{ path, message }] });
    const reason = c.reason?.trim() ?? '';
    if (reason.length < 10) {
      throw new AppError('VALIDATION_ERROR', { message: 'A reason of at least 10 characters is required', details: [{ path: 'reason', message: 'must be at least 10 characters' }] });
    }
    if (previous.status === 'rescheduled') throw bad('status', 'A rescheduled visit cannot be corrected');
    const set = c.set ?? {};
    const day = dbDateToIso(previous.visitDate);
    for (const k of ['arrivedAt', 'admittedAt', 'steppedOutAt', 'exitedAt'] as const) {
      const v = set[k];
      if (v) {
        if (v > now) throw bad(k, 'must not be in the future');
        if (istDateOf(v) !== day) throw bad(k, 'must be on the visit date');
      }
    }
    if (set.slotStart && istDateOf(set.slotStart) !== day) throw bad('slotStart', 'must be on the visit date');
    if (set.slotEnd && istDateOf(set.slotEnd) !== day) throw bad('slotEnd', 'must be on the visit date');
    const target = set.status ?? previous.status;
    if (target === 'rescheduled') throw bad('status', 'rescheduled is not a valid target');
    const next = {
      status: target,
      arrivedAt: set.arrivedAt === undefined ? previous.arrivedAt : set.arrivedAt,
      admittedAt: set.admittedAt === undefined ? previous.admittedAt : set.admittedAt,
      steppedOutAt: set.steppedOutAt === undefined ? previous.steppedOutAt : set.steppedOutAt,
      exitedAt: set.exitedAt === undefined ? previous.exitedAt : set.exitedAt,
      slotStart: set.slotStart ?? previous.slotStart,
      slotEnd: set.slotEnd === undefined ? previous.slotEnd : set.slotEnd,
      passNumber: set.passNumber === undefined ? previous.passNumber : set.passNumber,
      passOutcome: set.passOutcome === undefined ? previous.passOutcome : set.passOutcome,
    };
    if (target === 'exited' && !next.exitedAt) throw bad('exitedAt', 'is required when setting exited');
    if (target === 'inside') {
      if (next.passNumber == null) throw bad('passNumber', 'is required when moving to inside');
      if (!next.admittedAt) throw bad('admittedAt', 'is required when moving to inside');
      next.exitedAt = null;
    }
    if (target === 'arrived_waiting' && !next.arrivedAt) throw bad('arrivedAt', 'is required when moving to arrived_waiting');
    if (previous.status === 'inside' && target !== 'inside' && !set.passOutcome) throw bad('passOutcome', 'is required when leaving inside');
    const stamps = [next.arrivedAt, next.admittedAt, next.exitedAt].filter((x): x is Date => !!x);
    if (stamps.some((s, i) => i > 0 && s < (stamps[i - 1] as Date))) throw bad('timestamps', 'must be in order: arrived ≤ admitted ≤ exited');

    const fields = ['status', 'arrivedAt', 'admittedAt', 'steppedOutAt', 'exitedAt', 'slotStart', 'slotEnd', 'passNumber', 'passOutcome'] as const;
    const same = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? (a as Date | null)?.getTime() === (b as Date | null)?.getTime() : a === b);
    const changed = fields.filter((f) => !same(next[f], previous[f]));
    if (changed.length === 0) return { visit: previous, previous, changed: false };
    const show = (o: Record<string, unknown>) => Object.fromEntries(changed.map((f) => [f, o[f] instanceof Date ? (o[f] as Date).toISOString() : o[f]]));
    const patch: Prisma.VisitUncheckedUpdateInput = Object.fromEntries(changed.map((f) => [f, next[f]]));
    if (target === 'inside') patch.exitedAt = null;
    if (target !== 'scheduled' && target !== 'arrived_waiting') patch.ready = false;
    if (changed.includes('slotStart')) Object.assign(patch, this.recomputeLate(previous, next.slotStart, settings.graceMinutes, now));
    let visit: Visit;
    try {
      visit = await this.write(tx, previous, patch);
    } catch (e) {
      if (!(e instanceof AppError) && classifyPrismaError(e).kind === 'check') throw bad('status', 'The corrected values violate a visit invariant');
      throw e;
    }
    await this.appendEvent(tx, previous.id, 'corrected', { before: show(previous as unknown as Record<string, unknown>), after: show(next as unknown as Record<string, unknown>), changedFields: changed }, { fromStatus: previous.status, toStatus: target, reason });
    return { visit, previous, changed: true };
  }

  // ───────── create ─────────
  async createVisitTx(
    tx: TxClient,
    input: {
      candidate: { name: string; email?: string | null; phone: string | null; id?: string };
      requirementId: string;
      visitDate: string;
      slotStart: Date;
      slotEnd?: Date | null;
      panelText?: string | null;
      notes?: string | null;
    },
    opts: { source: VisitSource; initialStatus?: 'scheduled' | 'arrived_waiting'; arrivedAt?: Date; rescheduledFromId?: string; importBatchId?: string; allowArchivedRequirement?: boolean },
  ): Promise<Visit> {
    const req = await tx.jobRequirement.findUnique({ where: { id: input.requirementId } });
    if (!req) throw new AppError('VALIDATION_ERROR', { message: 'Unknown requirement', details: [{ path: 'requirementId', message: 'does not exist' }] });
    if (!req.active && !opts.allowArchivedRequirement) throw new AppError('REQUIREMENT_ARCHIVED', { message: 'This requirement is archived' });
    const phone = input.candidate.phone ?? null;
    await this.duplicates.assertNone(tx, { email: input.candidate.email, phone, visitDate: input.visitDate });
    const candidate = input.candidate.id
      ? await tx.candidate.findUniqueOrThrow({ where: { id: input.candidate.id } })
      : input.candidate.email
      ? (await this.candidates.resolve(tx, { name: input.candidate.name, email: input.candidate.email, phone: phone ?? '' })).candidate
      : await tx.candidate.create({ data: { name: input.candidate.name, email: null, phone } });
    const unscheduled = opts.source === 'unscheduled';
    const status = opts.initialStatus ?? 'scheduled';
    const arrivedAt = status === 'arrived_waiting' ? (opts.arrivedAt ?? this.clock.now()) : null;
    const visit = await tx.visit.create({
      data: {
        candidateId: candidate.id,
        requirementId: req.id,
        visitDate: isoToDbDate(input.visitDate),
        slotStart: input.slotStart,
        slotEnd: input.slotEnd ?? null,
        status,
        source: opts.source,
        panelText: input.panelText ?? req.panelText ?? null,
        notes: input.notes ?? null,
        phoneE164: candidate.phone,
        qrToken: unscheduled ? null : generateQrToken(),
        inviteStatus: (unscheduled ? 'not_applicable' : 'pending') as InviteStatus,
        arrivedAt,
        firstArrivedAt: arrivedAt,
        rescheduledFromId: opts.rescheduledFromId ?? null,
        importBatchId: opts.importBatchId ?? null,
        createdById: this.actor().actorId,
      },
    });
    await this.appendEvent(
      tx, visit.id, 'created',
      { source: opts.source, requirementId: req.id, ...(opts.rescheduledFromId ? { rescheduledFromId: opts.rescheduledFromId } : {}) },
      { toStatus: status, occurredAt: arrivedAt ?? this.clock.now() },
    );
    return visit;
  }

  /** A lost race on the unique indexes is reported as DUPLICATE_VISIT (R12). */
  private async guardDuplicates<T>(visitDate: string, who: { email?: string | null; phone?: string | null }, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof AppError) && classifyPrismaError(e).kind === 'unique') {
        const existing = await this.prisma.$transaction((tx) => this.duplicates.find(tx, { ...who, visitDate }));
        throw new AppError('DUPLICATE_VISIT', { message: 'This candidate already has a visit on that date', details: { existingVisitId: existing[0]?.visitId ?? null } });
      }
      throw e;
    }
  }

  async createVisit(input: CreateVisitInput): Promise<VisitDTO> {
    const settings = await this.settings.get();
    assertVisitSlot(settings, todayIst(this.clock), input.visitDate, input.slotStart, input.slotEnd);
    return this.guardDuplicates(input.visitDate, { email: input.candidate.email, phone: input.candidate.phone }, () =>
      this.prisma.transaction(async (tx) => {
        const v = await this.createVisitTx(tx, { ...input, slotEnd: input.slotEnd ?? null }, { source: 'manual' });
        this.bus.publishAfterCommit(tx, new VisitCreatedEvent(this.ref(v), 'manual'));
        return this.dto(tx, v.id);
      }),
    );
  }

  // ───────── edit ─────────
  async updateVisit(id: string, input: UpdateVisitInput, expectedVersion: number): Promise<VisitDTO> {
    const settings = await this.settings.get();
    const now = this.clock.now();
    try {
      return await this.prisma.transaction(async (tx) => {
        const v = await this.load(tx, id);
        const day = dbDateToIso(v.visitDate);
        for (const k of ['slotStart', 'slotEnd'] as const) {
          const val = input[k];
          if (val && istDateOf(val) !== day) {
            throw new AppError('VALIDATION_ERROR', { message: 'Use Reschedule to change the date', details: [{ path: k, message: 'use Reschedule to change the date' }] });
          }
        }
        if (v.version !== expectedVersion) throw versionConflict(await this.dto(tx, id));
        if (v.anonymisedAt) throw new AppError('INVALID_TRANSITION', { message: 'The visit is anonymised', details: { reason: 'ANONYMISED', status: v.status } });
        const candidate = await tx.candidate.findUniqueOrThrow({ where: { id: v.candidateId } });
        const slotTouching = input.slotStart !== undefined || input.slotEnd !== undefined || input.requirementId !== undefined || input.candidate?.email !== undefined;
        if (slotTouching && v.status !== 'scheduled') {
          throw new AppError('INVALID_TRANSITION', { message: 'Only a scheduled visit can change slot, requirement or e-mail', details: { status: v.status } });
        }

        const changed: string[] = [];
        const vPatch: Prisma.VisitUncheckedUpdateInput = {};
        const cPatch: Prisma.CandidateUncheckedUpdateInput = {};
        const { email, phone, name } = input.candidate ?? {};
        if (email !== undefined && email !== candidate.email) {
          await this.candidates.assertEmailFree(tx, email, candidate.id);
          cPatch.email = email;
          changed.push('candidate.email');
        }
        if (name !== undefined && name !== candidate.name) { cPatch.name = name; changed.push('candidate.name'); }
        if (phone !== undefined && phone !== candidate.phone) { cPatch.phone = phone; changed.push('candidate.phone'); }
        if (cPatch.email !== undefined || cPatch.phone !== undefined) {
          await this.duplicates.assertNone(tx, { email: cPatch.email as string | undefined, phone: cPatch.phone as string | undefined, visitDate: day, excludeVisitId: id });
        }
        if (input.requirementId !== undefined && input.requirementId !== v.requirementId) {
          const req = await tx.jobRequirement.findUnique({ where: { id: input.requirementId } });
          if (!req) throw new AppError('VALIDATION_ERROR', { message: 'Unknown requirement', details: [{ path: 'requirementId', message: 'does not exist' }] });
          if (!req.active) throw new AppError('REQUIREMENT_ARCHIVED', { message: 'This requirement is archived' });
          vPatch.requirementId = req.id;
          changed.push('requirementId');
        }
        const slotStart = input.slotStart ?? v.slotStart;
        const slotEnd = input.slotEnd === undefined ? v.slotEnd : input.slotEnd;
        assertSlotEnd(day, slotStart, slotEnd);
        let slotChanged = false;
        if (input.slotStart !== undefined && input.slotStart.getTime() !== v.slotStart.getTime()) { vPatch.slotStart = input.slotStart; changed.push('slotStart'); slotChanged = true; }
        if (input.slotEnd !== undefined && (input.slotEnd?.getTime() ?? null) !== (v.slotEnd?.getTime() ?? null)) { vPatch.slotEnd = input.slotEnd; changed.push('slotEnd'); slotChanged = true; }
        if (input.panelText !== undefined && (input.panelText || null) !== v.panelText) { vPatch.panelText = input.panelText || null; changed.push('panelText'); }
        if (input.notes !== undefined && (input.notes || null) !== v.notes) { vPatch.notes = input.notes || null; changed.push('notes'); }
        if (changed.length === 0) return this.dto(tx, id);

        if (Object.keys(cPatch).length > 0) {
          const updated = await tx.candidate.update({ where: { id: candidate.id }, data: { ...cPatch, version: { increment: 1 } } });
          await tx.visit.updateMany({
            where: { candidateId: candidate.id, id: { not: id } },
            data: { version: { increment: 1 }, ...(cPatch.phone !== undefined ? { phoneE164: updated.phone } : {}) },
          });
          if (cPatch.phone !== undefined) vPatch.phoneE164 = updated.phone;
        }
        if (slotChanged) {
          const fix = this.recomputeLate(v, slotStart, settings.graceMinutes, now);
          if (fix.late === false) { Object.assign(vPatch, fix); changed.push('late'); }
        }
        const updated = await tx.visit.update({ where: { id }, data: { ...vPatch, version: { increment: 1 } } });
        const emailChanged = changed.includes('candidate.email');
        await this.appendEvent(tx, id, 'updated', { changedFields: changed, slotChanged, emailChanged }, { fromStatus: v.status, toStatus: v.status });
        this.bus.publishAfterCommit(tx, new VisitUpdatedEvent(this.ref(updated), changed, slotChanged, emailChanged, input.notifyCandidate ?? false));
        return this.dto(tx, id);
      });
    } catch (e) {
      if (!(e instanceof AppError) && classifyPrismaError(e).kind === 'unique') {
        const v = await this.prisma.visit.findUnique({ where: { id }, select: { visitDate: true } });
        const day = v ? dbDateToIso(v.visitDate) : '';
        const existing = v ? await this.prisma.$transaction((tx) => this.duplicates.find(tx, { email: input.candidate?.email, phone: input.candidate?.phone, visitDate: day, excludeVisitId: id })) : [];
        throw new AppError('DUPLICATE_VISIT', { message: 'This candidate already has a visit on that date', details: { existingVisitId: existing[0]?.visitId ?? null } });
      }
      throw e;
    }
  }

  // ───────── cancel / reschedule ─────────
  async cancel(id: string, input: CancelInput, expectedVersion: number): Promise<VisitDTO> {
    return this.prisma.transaction(async (tx) => {
      const { visit } = await this.transition(tx, id, 'cancel', { expectedVersion, reason: input.reason });
      this.bus.publishAfterCommit(tx, new VisitCancelledEvent(this.ref(visit)));
      return this.dto(tx, id);
    });
  }

  /** T10 body: new visit on another date, old visit rescheduled. Shared by POST reschedule and unscheduled linking (T12c). */
  async rescheduleTx(
    tx: TxClient,
    old: Visit,
    input: { visitDate: string; slotStart: Date; slotEnd?: Date | null },
    opts: { initialStatus?: 'scheduled' | 'arrived_waiting'; arrivedAt?: Date; skipSlotRules?: boolean } = {},
  ): Promise<{ old: Visit; created: Visit }> {
    const now = this.clock.now();
    const cand = await tx.candidate.findUniqueOrThrow({ where: { id: old.candidateId } });
    const created = await this.createVisitTx(
      tx,
      { candidate: { id: cand.id, name: cand.name, email: cand.email, phone: cand.phone }, requirementId: old.requirementId, visitDate: input.visitDate, slotStart: input.slotStart, slotEnd: input.slotEnd ?? null, panelText: old.panelText, notes: old.notes },
      { source: 'manual', rescheduledFromId: old.id, allowArchivedRequirement: true, initialStatus: opts.initialStatus, arrivedAt: opts.arrivedAt },
    );
    const oldUpdated = await this.write(tx, old, { status: 'rescheduled', ready: false, qrInvalidatedAt: now });
    await this.appendEvent(
      tx, old.id, 'rescheduled',
      { before: { visitId: old.id, visitDate: dbDateToIso(old.visitDate) }, after: { visitId: created.id, visitDate: input.visitDate } },
      { fromStatus: old.status, toStatus: 'rescheduled' },
    );
    return { old: oldUpdated, created };
  }

  async reschedule(id: string, input: RescheduleInput, expectedVersion: number): Promise<{ old: VisitDTO; new: VisitDTO }> {
    const settings = await this.settings.get();
    const today = todayIst(this.clock);
    return this.guardDuplicates(input.visitDate, {}, () =>
      this.prisma.transaction(async (tx) => {
        const old = await this.load(tx, id);
        if (old.version !== expectedVersion) throw versionConflict(await this.dto(tx, id));
        if (old.status !== 'scheduled' && old.status !== 'no_show') {
          throw new AppError('INVALID_TRANSITION', { message: `Not allowed in status ${old.status}`, details: { status: old.status } });
        }
        if (input.visitDate === dbDateToIso(old.visitDate)) {
          throw new AppError('VISIT_DATE_INVALID', { message: 'The new date must differ from the current one', details: [{ path: 'visitDate', message: 'must differ from the current date' }] });
        }
        assertVisitSlot(settings, today, input.visitDate, input.slotStart, input.slotEnd);
        const r = await this.rescheduleTx(tx, old, input);
        this.bus.publishAfterCommit(tx, new VisitRescheduledEvent(this.ref(r.old), this.ref(r.created)));
        return { old: await this.dto(tx, old.id), new: await this.dto(tx, r.created.id) };
      }),
    );
  }

  // ───────── invites, late batch, anonymise ─────────
  async setInviteStatus(tx: TxClient, visitId: string, status: InviteStatus, o: { emailMessageId?: string; reason?: string } = {}): Promise<Visit> {
    const v = await this.load(tx, visitId);
    if (v.inviteStatus === 'not_applicable' || status === 'not_applicable') {
      throw new AppError('INVALID_TRANSITION', { message: 'No invite for this visit', details: { status: v.status, reason: 'NOT_APPLICABLE' } });
    }
    const updated = await tx.visit.update({ where: { id: visitId }, data: { inviteStatus: status, inviteUpdatedAt: this.clock.now(), version: { increment: 1 } } });
    const type: VisitEventType | null = status === 'sent' ? 'invite_sent' : ['failed', 'bounced', 'complaint'].includes(status) ? 'invite_failed' : null;
    if (type) {
      await this.appendEvent(tx, visitId, type, { inviteStatus: status, ...(o.emailMessageId ? { emailMessageId: o.emailMessageId } : {}) }, { fromStatus: v.status, toStatus: v.status, reason: o.reason });
    }
    return updated;
  }

  /** R61: one guarded UPDATE, then a late_flagged event per flagged visit. Returns the ids flagged. */
  async flagLateBatch(tx: TxClient, visitIds: string[], at: Date): Promise<string[]> {
    if (visitIds.length === 0) return [];
    const settings = await this.settings.get();
    const rows = await tx.$queryRaw<{ id: string }[]>(P.sql`
      UPDATE "Visit" SET "late" = true, "lateAt" = ${at}, "version" = "version" + 1, "updatedAt" = ${at}
      WHERE "id" = ANY(${visitIds}::uuid[]) AND "visitDate" = ${isoToDbDate(istDateOf(at))}::date AND "status" = 'scheduled'::"VisitStatus" AND "late" = false
        AND "slotStart" + (${settings.graceMinutes} * interval '1 minute') <= ${at}
      RETURNING "id"`);
    for (const r of rows) await this.appendEvent(tx, r.id, 'late_flagged', null, { fromStatus: 'scheduled', toStatus: 'scheduled', occurredAt: at });
    return rows.map((r) => r.id);
  }

  /** R70: PII scrub only; never touches status, flags, timestamps, durations, pass or requirement. */
  async anonymiseCandidate(tx: TxClient, p: { candidateId: string; visitIds: string[]; candidateToo: boolean }): Promise<void> {
    const now = this.clock.now();
    if (p.candidateToo) {
      await tx.candidate.update({ where: { id: p.candidateId }, data: { name: 'Anonymised', email: null, phone: null, anonymisedAt: now, version: { increment: 1 } } });
    }
    if (p.visitIds.length === 0) return;
    const batches = await tx.visit.findMany({ where: { id: { in: p.visitIds }, importBatchId: { not: null } }, select: { importBatchId: true } });
    await tx.visit.updateMany({
      where: { id: { in: p.visitIds } },
      data: { notes: null, panelText: null, qrToken: null, phoneE164: null, qrInvalidatedAt: now, anonymisedAt: now, version: { increment: 1 } },
    });
    await tx.$executeRaw(P.sql`
      UPDATE "VisitEvent" SET "reason" = NULL,
        "data" = (SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(COALESCE("data", '{}'::jsonb)) AS t(k, v) WHERE k = ANY(${KEEP_EVENT_KEYS}::text[]))
      WHERE "visitId" = ANY(${p.visitIds}::uuid[])`);
    const ids = [...new Set(batches.map((b) => b.importBatchId as string))];
    if (ids.length) await tx.importBatch.updateMany({ where: { id: { in: ids } }, data: { rows: P.DbNull } });
  }
}
