-- HAND-WRITTEN: audit tables are append-only in every environment, test included (AUDIT-Q15)
CREATE FUNCTION "audit_reject_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'VisitEvent' AND TG_OP = 'UPDATE' THEN
    -- retention scrub: only "reason" and "data" may change
    IF (to_jsonb(NEW) - 'reason' - 'data') = (to_jsonb(OLD) - 'reason' - 'data') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'audit_immutable: % is append-only', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "trg_auditlog_immutable" BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION "audit_reject_change"();
CREATE TRIGGER "trg_visitevent_immutable" BEFORE UPDATE OR DELETE ON "VisitEvent" FOR EACH ROW EXECUTE FUNCTION "audit_reject_change"();
