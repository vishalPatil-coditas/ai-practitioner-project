-- HAND-WRITTEN: audit_feed view (root §3.3, R11). Column list is append-only.
CREATE VIEW "audit_feed" AS
SELECT 'audit_log'::text AS "source", a."id", a."at" AS "at", a."actorKind", a."actorId", a."actorRole", a."deviceId",
       a."action"::text AS "action", a."entityType"::text AS "entityType", a."entityId"::text AS "entityId",
       a."before", a."after", a."reason"::text AS "reason", a."meta"
  FROM "AuditLog" a
UNION ALL
SELECT 'visit_event'::text, e."id", e."recordedAt", e."actorKind", e."actorId", e."actorRole", e."deviceId",
       'visit.' || e."type"::text, 'visit', e."visitId"::text,
       COALESCE(e."data"->'before', CASE WHEN e."fromStatus" IS NOT NULL THEN jsonb_build_object('status', e."fromStatus") END),
       COALESCE(e."data"->'after',  CASE WHEN e."toStatus"   IS NOT NULL THEN jsonb_build_object('status', e."toStatus")   END),
       e."reason"::text, NULL::jsonb
  FROM "VisitEvent" e;
