-- HAND-WRITTEN: extensions and partial/trigram indexes Prisma cannot model (root §3.3)
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE UNIQUE INDEX "uq_visit_candidate_date" ON "Visit"("candidateId", "visitDate") WHERE "status" NOT IN ('cancelled', 'rescheduled');
CREATE UNIQUE INDEX "uq_visit_date_phone" ON "Visit"("visitDate", "phoneE164") WHERE "status" NOT IN ('cancelled', 'rescheduled') AND "phoneE164" IS NOT NULL;

CREATE INDEX "idx_visit_ready_queue" ON "Visit"("visitDate", "readyAt") WHERE "ready";
CREATE INDEX "idx_visit_late_scan" ON "Visit"("visitDate", "slotStart") WHERE "status" = 'scheduled' AND "late" = false;
CREATE INDEX "idx_visit_invite_problem" ON "Visit"("inviteStatus") WHERE "inviteStatus" IN ('failed', 'bounced', 'complaint');

CREATE INDEX "idx_candidate_name_trgm" ON "Candidate" USING GIN (lower("name") gin_trgm_ops);
CREATE INDEX "idx_candidate_phone_trgm" ON "Candidate" USING GIN ("phone" gin_trgm_ops);

CREATE INDEX "idx_alert_open" ON "Alert"("createdAt") WHERE "acknowledgedAt" IS NULL AND "requiresAck";
