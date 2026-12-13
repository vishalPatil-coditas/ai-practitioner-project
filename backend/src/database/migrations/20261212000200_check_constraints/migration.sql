-- HAND-WRITTEN: CHECK constraints for state invariants (root §3.3)
ALTER TABLE "Visit" ADD CONSTRAINT "chk_visit_inside" CHECK ("status" <> 'inside' OR ("admittedAt" IS NOT NULL AND "passNumber" IS NOT NULL AND "exitedAt" IS NULL));
ALTER TABLE "Visit" ADD CONSTRAINT "chk_visit_waiting" CHECK ("status" <> 'arrived_waiting' OR "arrivedAt" IS NOT NULL);
ALTER TABLE "Visit" ADD CONSTRAINT "chk_visit_exited" CHECK ("status" <> 'exited' OR "exitedAt" IS NOT NULL);
ALTER TABLE "Visit" ADD CONSTRAINT "chk_visit_ready" CHECK (NOT "ready" OR ("readyAt" IS NOT NULL AND "status" IN ('scheduled', 'arrived_waiting')));
ALTER TABLE "Visit" ADD CONSTRAINT "chk_visit_lba" CHECK (NOT "leftBeforeAdmit" OR "status" = 'exited');
ALTER TABLE "Pass" ADD CONSTRAINT "chk_pass_state" CHECK (("state" = 'in_use') = ("currentVisitId" IS NOT NULL) AND ("state" = 'blocked') = ("blockedReason" IS NOT NULL));
ALTER TABLE "Settings" ADD CONSTRAINT "chk_settings" CHECK ("id" = 1 AND cardinality("passNumbers") >= 1 AND "graceMinutes" BETWEEN 0 AND 240 AND "retentionMonths" BETWEEN 1 AND 120 AND "passesFullAlertMinutes" BETWEEN 1 AND 240);
