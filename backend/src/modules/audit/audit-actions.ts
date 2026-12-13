/** Single source of truth for the audit taxonomy (root §10.6). `visit.*` lives in VisitEvent, never here. */
export const AUDIT_ACTIONS = [
  'auth.login_succeeded', 'auth.login_failed', 'auth.locked_out', 'auth.logout', 'auth.session_revoked',
  'auth.session_locked', 'auth.session_unlocked', 'auth.credential_changed', 'auth.device_mismatch',
  'user.created', 'user.updated', 'user.deactivated', 'user.activated', 'user.credential_reset', 'user.unlocked',
  'requirement.created', 'requirement.updated', 'requirement.archived', 'requirement.unarchived',
  'candidate.anonymised',
  'import.previewed', 'import.committed', 'import.discarded',
  'invite.resent',
  'settings.updated',
  'pass.assigned', 'pass.released', 'pass.blocked', 'pass.unblocked', 'pass.pool_synced',
  'alert.acknowledged',
  'unscheduled.recorded', 'unscheduled.resolved',
  'export.visits_csv', 'export.metrics_csv', 'export.eod_csv',
  'retention.run',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ENTITY_TYPES = [
  'user', 'session', 'settings', 'pass', 'alert', 'requirement', 'candidate', 'import', 'unscheduled', 'export', 'invite', 'system',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/** Entity types the feed filter accepts (the above plus `visit` from VisitEvent). */
export const FEED_ENTITY_TYPES = [...AUDIT_ENTITY_TYPES, 'visit'] as const;

export const isAuditAction = (s: string): s is AuditAction => (AUDIT_ACTIONS as readonly string[]).includes(s);
