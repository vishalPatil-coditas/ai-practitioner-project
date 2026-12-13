export type Role = 'admin' | 'ta' | 'security';
export type VisitStatus = 'scheduled' | 'arrived_waiting' | 'inside' | 'stepped_out' | 'exited' | 'no_show' | 'cancelled' | 'rescheduled';
export type InviteState = 'delivered' | 'sent' | 'bounced' | 'failed' | 'pending';
export type PassOutcome = 'returned' | 'not_returned' | 'lost';

export interface Visit {
  id: string;
  name: string;
  email: string;
  phone: string; // E.164
  requirement: string;
  reqCode: string;
  panel: string;
  date: string; // IST YYYY-MM-DD
  slot: string; // HH:mm IST
  status: VisitStatus;
  ready: boolean;
  readyAt?: number;
  invite: InviteState;
  arrivedAt?: number;
  admittedAt?: number;
  exitedAt?: number;
  pass?: number;
  passOutcome?: PassOutcome;
  leftBeforeAdmit?: boolean;
  noShowAt?: number;
  notes?: string;
}

export interface Pass {
  number: number;
  state: 'free' | 'in_use' | 'blocked';
  visitId?: string;
}

export interface Alert {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  icon: string;
  title: string;
  sub: string;
  at: number;
  requiresAck: boolean;
  ackAt?: number;
}

export interface DemoUser {
  username: string;
  name: string;
  role: Role;
}

export interface DemoState {
  visits: Visit[];
  passes: Pass[];
  alerts: Alert[];
  graceMinutes: number;
  version: number;
}
