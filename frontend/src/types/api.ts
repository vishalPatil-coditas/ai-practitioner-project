/** Wire types, mirroring backend/SPEC.md §6.2. Dates are ISO strings (IST offsets) or YYYY-MM-DD. */
export type Role = 'admin' | 'ta' | 'security';
export type VisitStatus = 'scheduled' | 'arrived_waiting' | 'inside' | 'stepped_out' | 'exited' | 'no_show' | 'cancelled' | 'rescheduled';
export type PassOutcome = 'returned' | 'not_returned' | 'lost';
export type InviteStatus = 'not_applicable' | 'pending' | 'sent' | 'delivered' | 'failed' | 'bounced' | 'complaint';

export interface Me {
  user: { id: string; username: string; displayName: string; role: Role; mustChangeCredential: boolean };
  session: { expiresAt: string; locked?: boolean; idleLockMinutes: number | null };
}

export interface VisitDTO {
  id: string; version: number; visitDate: string; slotStart: string; slotEnd: string | null;
  status: VisitStatus; source: 'manual' | 'import' | 'unscheduled'; late: boolean; lateAt: string | null; ready: boolean; readyAt: string | null;
  backEntered: boolean; leftBeforeAdmit: boolean;
  candidate: { id: string; name: string; email: string | null; phone: string | null };
  requirement: { id: string; code: string; title: string };
  panelText: string | null; notes: string | null; inviteStatus: InviteStatus;
  passNumber: number | null; currentPassNumber: number | null; passOutcome: PassOutcome | null;
  firstArrivedAt: string | null; arrivedAt: string | null; firstAdmittedAt: string | null; admittedAt: string | null; steppedOutAt: string | null; exitedAt: string | null;
  waitSeconds: number; insideSeconds: number; asOf: string;
  noShowAt: string | null; cancelledAt: string | null; cancelReason: string | null;
  rescheduledFromId: string | null; rescheduledToId: string | null; lastContactOutcome: string | null; unscheduledArrivalId: string | null;
  updatedAt: string;
}

export type GateAction = 'arrive' | 'admit' | 'exit' | 'step_out' | 'left_before_admit';
export interface GateVisitDTO {
  id: string; version: number; visitDate: string; slotStart: string; status: VisitStatus; source: string;
  late: boolean; ready: boolean; readyAt: string | null; candidateName: string; phoneLast4: string | null; requirementTitle: string;
  passNumber: number | null; arrivedAt: string | null; admittedAt: string | null; steppedOutAt: string | null; backEntered: boolean;
  waitSeconds: number; asOf: string; actions: GateAction[]; admitBlockedReason: 'not_ready' | 'pool_full' | null;
}

export interface PassSummary { total: number; inUse: number; free: number; blocked: number }
export interface PassDTO { number: number; active: boolean; state: 'free' | 'in_use' | 'blocked'; blockedReason: string | null; holder?: { visitId: string; candidateName: string }; stateChangedAt: string; version: number }

export interface UnscheduledDTO {
  id: string; version: number; visitDate: string; name: string | null; phone: string | null; note?: string | null;
  status: 'pending_ta' | 'added' | 'linked' | 'turned_away'; suspectedVisitId: string | null; recordedAt: string;
  recordedBy: { id: string; displayName: string }; resolvedVisitId: string | null; resolutionReason: string | null;
}

export type AlertType = 'visit_arrived' | 'visit_late' | 'unscheduled_arrival' | 'passes_full' | 'pass_not_returned' | 'eod_open_items';
export interface AlertDTO {
  id: string; type: AlertType; severity: 'info' | 'warning' | 'critical'; requiresAck: boolean; title: string;
  visit?: { id: string; candidateName: string; requirementTitle: string; slotStart: string };
  unscheduledArrivalId: string | null; passNumber: number | null; payload: Record<string, unknown>;
  createdAt: string; resolvedAt: string | null; resolvedReason: string | null; acknowledgedAt: string | null;
  acknowledgedBy?: { id: string; displayName: string }; version: number;
}

export interface Counters {
  scheduled: number; arrived: number; waiting: number; waitingReady: number; inside: number; steppedOut: number; left: number;
  leftBeforeAdmit: number; noShow: number; late: number; lateTotal: number; cancelled: number; unscheduledPending: number; computedAt: string;
}

export interface DashboardSnapshot {
  serverTime: string; asOf: string; date: string; counters: Counters; passes: PassSummary | null; passList: PassDTO[];
  visits: VisitDTO[]; alerts: AlertDTO[]; unscheduledPending: UnscheduledDTO[]; settings: { graceMinutes: number };
}

export interface GateSnapshot {
  serverTime: string; date: string; passes: PassSummary; passList: PassDTO[]; visits: GateVisitDTO[];
  unscheduledPending: UnscheduledDTO[]; settings: { graceMinutes: number; passTotal: number };
}

export interface RequirementDTO { id: string; code: string; title: string; hiringManager: string | null; panelText: string | null; active: boolean; version: number }
export interface DayView { date: string; groups: { requirement: { id: string; code: string; title: string }; visits: VisitDTO[] }[] }
export interface UserDTO { id: string; username: string; displayName: string; role: Role; active: boolean; lockedUntil: string | null; lastLoginAt: string | null; version: number; mustChangeCredential: boolean }

export interface MetricsRow {
  scheduled: number; arrived: number; noShow: number; noShowRate: number | null; late: number; lateRate: number | null;
  avgWaitSec: number | null; maxWaitSec: number | null; avgInsideSec: number | null; leftBeforeAdmit: number; peakPassesInUse: number;
}
export interface SettingsDTO {
  passNumbers: number[]; graceMinutes: number; retentionMonths: number; officeDays: number[]; officeOpenTime: string; officeCloseTime: string;
  endOfDayTime: string; passesFullAlertMinutes: number; officeName: string; officeAddress: string; reportingInstructions: string; privacyNotice: string;
  inviteSubject: string; inviteBody: string; cancellationSubject: string; cancellationBody: string; version: number;
}
export interface AuditRow {
  source: 'audit_log' | 'visit_event'; id: string; at: string; actor: { kind: string; id: string | null; displayName: string | null; role: string | null };
  actorName: string | null; action: string; entityType: string; entityId: string | null; reason: string | null; meta: unknown;
}
