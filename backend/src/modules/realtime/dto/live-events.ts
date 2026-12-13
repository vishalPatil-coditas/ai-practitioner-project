/** Shared with the frontend contract tests. All payloads are flat `{ts, …data}`; `ts` is ISO with +05:30. */
export const LIVE_NAMESPACE = '/live';

export type LiveEventName =
  | 'server.hello' | 'server.tick' | 'server.day_changed'
  | 'visit.upsert' | 'counters.updated' | 'passes.updated'
  | 'alert.created' | 'alert.updated' | 'unscheduled.upsert'
  | 'settings.updated' | 'session.locked' | 'session.revoked';

export type SubscribeAck = { ok: true; date?: string; serverTime?: string } | { ok: false; code: 'FORBIDDEN' | 'VALIDATION_ERROR' | 'INVALID_DATE' | 'SUBSCRIPTION_LIMIT' | 'RATE_LIMITED' };

export const MAX_SOCKETS_PER_SESSION = 5;
export const MAX_EXTRA_DATES = 3;
export const MESSAGE_LIMIT = { count: 20, windowMs: 10_000 } as const;

export interface SocketData {
  sessionId: string;
  userId: string;
  role: 'admin' | 'ta' | 'security';
  deviceId: string | null;
  expiresAt: Date;
  locked: boolean;
  /** Dates joined through `subscribe` (not counting the automatic today). */
  extraDates: Set<string>;
  /** Date of the auto-joined rooms. */
  autoDate: string;
  messageTimes: number[];
}

export const room = {
  staff: (d: string) => `staff:${d}`,
  gate: (d: string) => `gate:${d}`,
  staffAll: 'staff:all',
  gateAll: 'gate:all',
  user: (id: string) => `user:${id}`,
  session: (id: string) => `session:${id}`,
} as const;

export const VISIT_CAUSES: Record<string, string> = {
  'visit.created': 'created', 'visit.updated': 'updated', 'visit.arrived': 'arrived', 'visit.admitted': 'admitted', 'visit.stepped_out': 'stepped_out',
  'visit.exited': 'exited', 'visit.left_before_admit': 'left_before_admit', 'visit.late_flagged': 'late_flagged', 'visit.no_show_confirmed': 'no_show_confirmed',
  'visit.no_show_undone': 'no_show_undone', 'visit.pulled_forward': 'pulled_forward', 'visit.cancelled': 'cancelled', 'visit.corrected': 'corrected', 'visit.contact_noted': 'contact_noted',
};
