export const DEAD_LETTER_QUEUE = 'dead-letter';

export const JobNames = {
  EmailSend: 'email-send',
  InvitesReconcile: 'invites-reconcile',
  LateCheck: 'late-check',
  PassesFullCheck: 'passes-full-check',
  AlertsReconcile: 'alerts-reconcile',
  DailyTick: 'daily-tick',
  EodReport: 'eod-report',
  MorningCarryover: 'morning-carryover',
  RetentionPurge: 'retention-purge',
  Housekeeping: 'housekeeping',
} as const;
export type JobName = (typeof JobNames)[keyof typeof JobNames];

export const QUEUE_DEFAULTS = { retryLimit: 2, retryDelay: 30, retryBackoff: true, expireInSeconds: 300, retentionDays: 7, deadLetter: DEAD_LETTER_QUEUE } as const;

export interface JobOptions {
  /** pg-boss queue policy: `short` = at most one queued, `singleton` = one active/queued. */
  policy?: 'standard' | 'short' | 'singleton';
  retryLimit?: number;
  retryDelay?: number;
  retryBackoff?: boolean;
  expireInSeconds?: number;
  localConcurrency?: number;
}
