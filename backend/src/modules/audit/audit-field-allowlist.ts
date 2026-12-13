import type { AuditEntityType } from './audit-actions';

/** Fields whose VALUES may appear in before/after (rule 8). */
export const AUDIT_VALUE_FIELDS: Record<AuditEntityType, readonly string[]> = {
  user: ['role', 'active', 'displayName', 'username', 'mustChangeCredential', 'lockedUntil', 'failedAttempts'],
  session: [],
  settings: ['passNumbers', 'graceMinutes', 'retentionMonths', 'officeDays', 'officeOpenTime', 'officeCloseTime', 'endOfDayTime', 'passesFullAlertMinutes'],
  pass: ['state', 'blockedReason', 'currentVisitId', 'active', 'number'],
  alert: ['acknowledgedAt', 'acknowledgedById'],
  requirement: ['code', 'title', 'active'],
  candidate: ['anonymisedAt'],
  import: ['status', 'totalRows', 'validRows', 'errorRows'],
  unscheduled: ['status', 'resolvedVisitId'],
  export: [],
  invite: [],
  system: [],
};

/** Long text fields: only the NAME is recorded (in meta.changedFields), never the value (rule 8). */
export const AUDIT_TEXT_ONLY_FIELDS: Partial<Record<AuditEntityType, readonly string[]>> = {
  settings: ['officeName', 'officeAddress', 'reportingInstructions', 'privacyNotice', 'inviteSubject', 'inviteBody', 'cancellationSubject', 'cancellationBody'],
};

const DENY = ['name', 'email', 'phone', 'note', 'panel', 'token', 'credential', 'hash', 'subject'];
const DENY_EXCEPT = ['displayname', 'officename', 'username', 'candidateid'];

/** Rule 7(b): keys that must never carry data, whatever the allow-list says. */
export function isDeniedKey(key: string): boolean {
  const k = key.toLowerCase();
  if (DENY_EXCEPT.includes(k)) return false;
  return DENY.some((d) => k.includes(d));
}

/** Rule 17: meta keys per action. `changedFields` is allowed everywhere. */
export const AUDIT_META_KEYS: Record<string, readonly string[]> = {
  'export.visits_csv': ['filters', 'rowCount'],
  'export.metrics_csv': ['filters', 'rowCount'],
  'export.eod_csv': ['filters', 'rowCount'],
  'retention.run': ['trigger', 'counts'],
  'auth.session_revoked': ['reason', 'sessionId'],
  'auth.session_locked': ['reason'],
  'auth.login_failed': ['attempts'],
  'auth.locked_out': ['attempts'],
  'alert.acknowledged': ['bulk'],
  'invite.resent': ['messageId'],
  'user.credential_reset': ['mustChangeCredential'],
};
