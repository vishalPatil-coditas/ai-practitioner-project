import type { UnscheduledArrival } from '@prisma/client';
import type { VisitRow } from '../../scheduling';

export type GateAction = 'arrive' | 'admit' | 'exit' | 'step_out' | 'left_before_admit';
export type GateTab = 'ready_queue' | 'waiting' | 'inside' | 'stepped_out' | 'expected_next_hour' | 'all';
export const GATE_TABS: readonly GateTab[] = ['ready_queue', 'waiting', 'inside', 'stepped_out', 'expected_next_hour', 'all'];

const sec = (a: Date, b: Date) => Math.max(0, Math.floor((b.getTime() - a.getTime()) / 1000));
const last4 = (p: string | null) => (p ? p.replace(/\D/g, '').slice(-4) || null : null);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** G-6: actions per status, only for today's visits. */
export function actionsFor(v: Pick<VisitRow, 'status' | 'visitDate'>, today: string, blocked: string | null): GateAction[] {
  if (ymd(v.visitDate) !== today) return [];
  switch (v.status) {
    case 'scheduled':
    case 'stepped_out': return ['arrive'];
    case 'arrived_waiting': return blocked === null ? ['admit', 'left_before_admit'] : ['left_before_admit'];
    case 'inside': return ['exit', 'step_out'];
    default: return [];
  }
}

/** G-7. */
export function admitBlockedReason(v: Pick<VisitRow, 'status' | 'ready'>, passesFree: number): 'not_ready' | 'pool_full' | null {
  if (v.status !== 'arrived_waiting') return null;
  if (!v.ready) return 'not_ready';
  return passesFree === 0 ? 'pool_full' : null;
}

/** Security-safe: no e-mail, notes, invite status, full phone. */
export function toGateVisitDto(v: VisitRow, asOf: Date, today: string, passesFree: number) {
  const blocked = admitBlockedReason(v, passesFree);
  const waiting = v.status === 'arrived_waiting' && v.arrivedAt ? sec(v.arrivedAt, asOf) : 0;
  return {
    id: v.id, version: v.version, visitDate: ymd(v.visitDate), slotStart: v.slotStart, status: v.status, source: v.source,
    late: v.late, ready: v.ready, readyAt: v.readyAt,
    candidateName: v.candidate.anonymisedAt ? 'Anonymised' : v.candidate.name,
    phoneLast4: last4(v.candidate.phone),
    requirementTitle: v.requirement.title,
    passNumber: v.heldPass?.number ?? null,
    arrivedAt: v.arrivedAt, admittedAt: v.admittedAt, steppedOutAt: v.steppedOutAt, backEntered: v.backEntered,
    waitSeconds: v.totalWaitSec + waiting, asOf,
    actions: actionsFor(v, today, blocked), admitBlockedReason: blocked,
  };
}
export type GateVisitDTO = ReturnType<typeof toGateVisitDto>;

export type UnscheduledRow = UnscheduledArrival & { recordedBy?: { id: string; displayName: string } | null };

export function toUnscheduledDto(u: UnscheduledRow) {
  return {
    id: u.id, version: u.version, visitDate: ymd(u.visitDate),
    name: u.anonymisedAt ? 'Anonymised' : u.name, phone: u.anonymisedAt ? null : u.phone, note: u.anonymisedAt ? null : u.note,
    status: u.status, suspectedVisitId: u.suspectedVisitId, recordedAt: u.recordedAt,
    recordedBy: u.recordedBy ?? { id: u.recordedById, displayName: '' },
    resolvedVisitId: u.resolvedVisitId, resolutionReason: u.resolutionReason,
  };
}
export type UnscheduledArrivalDTO = ReturnType<typeof toUnscheduledDto>;
