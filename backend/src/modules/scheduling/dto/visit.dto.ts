import type { Candidate, ContactNote, JobRequirement, Pass, UnscheduledArrival, Visit, VisitEvent } from '@prisma/client';

export type VisitRow = Visit & {
  candidate: Candidate;
  requirement: JobRequirement;
  heldPass: Pass | null;
  rescheduledTo: { id: string } | null;
  unscheduledOrigin: Pick<UnscheduledArrival, 'id'> | null;
  contactNotes: Pick<ContactNote, 'outcome'>[];
};

export const VISIT_INCLUDE = {
  candidate: true,
  requirement: true,
  heldPass: true,
  rescheduledTo: { select: { id: true } },
  unscheduledOrigin: { select: { id: true } },
  contactNotes: { select: { outcome: true }, orderBy: { createdAt: 'desc' as const }, take: 1 },
} as const;

const sec = (a: Date, b: Date): number => Math.max(0, Math.floor((b.getTime() - a.getTime()) / 1000));
const ymd = (d: Date): string => d.toISOString().slice(0, 10);

/** Pure mapper; `asOf` is the server time the live durations were computed at (R72). */
export function toVisitDto(v: VisitRow, asOf: Date) {
  const waiting = v.status === 'arrived_waiting' && v.arrivedAt ? sec(v.arrivedAt, asOf) : 0;
  const inside = v.status === 'inside' && v.admittedAt ? sec(v.admittedAt, asOf) : 0;
  return {
    id: v.id,
    version: v.version,
    visitDate: ymd(v.visitDate),
    slotStart: v.slotStart,
    slotEnd: v.slotEnd,
    status: v.status,
    source: v.source,
    late: v.late,
    lateAt: v.lateAt,
    ready: v.ready,
    readyAt: v.readyAt,
    backEntered: v.backEntered,
    leftBeforeAdmit: v.leftBeforeAdmit,
    candidate: { id: v.candidate.id, name: v.candidate.name, email: v.candidate.email, phone: v.candidate.phone },
    requirement: { id: v.requirement.id, code: v.requirement.code, title: v.requirement.title },
    panelText: v.panelText,
    notes: v.notes,
    inviteStatus: v.inviteStatus,
    passNumber: v.passNumber,
    currentPassNumber: v.heldPass?.number ?? null,
    passOutcome: v.passOutcome,
    firstArrivedAt: v.firstArrivedAt,
    arrivedAt: v.arrivedAt,
    firstAdmittedAt: v.firstAdmittedAt,
    admittedAt: v.admittedAt,
    steppedOutAt: v.steppedOutAt,
    exitedAt: v.exitedAt,
    waitSeconds: v.totalWaitSec + waiting,
    insideSeconds: v.totalInsideSec + inside,
    asOf,
    noShowAt: v.noShowAt,
    cancelledAt: v.cancelledAt,
    cancelReason: v.cancelReason,
    rescheduledFromId: v.rescheduledFromId,
    rescheduledToId: v.rescheduledTo?.id ?? null,
    lastContactOutcome: v.contactNotes[0]?.outcome ?? null,
    unscheduledArrivalId: v.unscheduledOrigin?.id ?? null,
    updatedAt: v.updatedAt,
  };
}
export type VisitDTO = ReturnType<typeof toVisitDto>;

export function toVisitEventDto(e: VisitEvent) {
  return {
    id: e.id.toString(),
    type: e.type,
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    occurredAt: e.occurredAt,
    recordedAt: e.recordedAt,
    backEntered: e.backEntered,
    actor: { kind: e.actorKind, id: e.actorId, role: e.actorRole },
    deviceId: e.deviceId,
    reason: e.reason,
    data: e.data,
  };
}
export type VisitEventDTO = ReturnType<typeof toVisitEventDto>;

export const toRequirementDto = (r: { id: string; code: string; title: string; hiringManager: string | null; panelText: string | null; active: boolean; archivedAt: Date | null; version: number; createdAt: Date; updatedAt: Date }) => ({
  id: r.id, code: r.code, title: r.title, hiringManager: r.hiringManager, panelText: r.panelText, active: r.active, archivedAt: r.archivedAt, version: r.version, createdAt: r.createdAt, updatedAt: r.updatedAt,
});
export type RequirementDTO = ReturnType<typeof toRequirementDto>;
