export interface AuditFeedRow {
  source: 'audit_log' | 'visit_event';
  id: string;
  at: string;
  actor: { kind: 'user' | 'system'; id: string | null; displayName: string | null; role: string | null };
  actorName: string | null;
  deviceId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  meta: unknown;
}
