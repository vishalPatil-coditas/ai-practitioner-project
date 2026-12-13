-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('admin', 'ta', 'security');

-- CreateEnum
CREATE TYPE "VisitStatus" AS ENUM ('scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled', 'rescheduled');

-- CreateEnum
CREATE TYPE "VisitSource" AS ENUM ('manual', 'import', 'unscheduled');

-- CreateEnum
CREATE TYPE "InviteStatus" AS ENUM ('not_applicable', 'pending', 'sent', 'delivered', 'failed', 'bounced', 'complaint');

-- CreateEnum
CREATE TYPE "VisitEventType" AS ENUM ('created', 'updated', 'invite_sent', 'invite_failed', 'late_flagged', 'ready_marked', 'ready_cleared', 'arrived', 'admitted', 'stepped_out', 'exited', 'left_before_admit', 'no_show_confirmed', 'no_show_undone', 'cancelled', 'rescheduled', 'pulled_forward', 'contact_noted', 'unscheduled_linked', 'eod_closed', 'corrected');

-- CreateEnum
CREATE TYPE "ActorKind" AS ENUM ('user', 'system');

-- CreateEnum
CREATE TYPE "PassState" AS ENUM ('free', 'in_use', 'blocked');

-- CreateEnum
CREATE TYPE "PassBlockedReason" AS ENUM ('not_returned', 'lost');

-- CreateEnum
CREATE TYPE "PassOutcome" AS ENUM ('returned', 'not_returned', 'lost');

-- CreateEnum
CREATE TYPE "AlertType" AS ENUM ('visit_arrived', 'visit_late', 'unscheduled_arrival', 'passes_full', 'pass_not_returned', 'eod_open_items');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('info', 'warning', 'critical');

-- CreateEnum
CREATE TYPE "ContactOutcome" AS ENUM ('running_late', 'not_reachable', 'withdrawn', 'agreed_earlier_slot', 'declined_earlier_slot', 'other');

-- CreateEnum
CREATE TYPE "UnscheduledStatus" AS ENUM ('pending_ta', 'added', 'linked', 'turned_away');

-- CreateEnum
CREATE TYPE "EmailKind" AS ENUM ('invite', 'updated_invite', 'reschedule', 'cancellation');

-- CreateEnum
CREATE TYPE "EmailStatus" AS ENUM ('queued', 'sending', 'sent', 'delivered', 'bounced', 'complaint', 'failed');

-- CreateEnum
CREATE TYPE "ImportBatchStatus" AS ENUM ('previewed', 'committed', 'discarded', 'expired');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "username" TEXT NOT NULL,
    "displayName" VARCHAR(100) NOT NULL,
    "role" "Role" NOT NULL,
    "credentialHash" TEXT NOT NULL,
    "mustChangeCredential" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "lastLoginAt" TIMESTAMPTZ(3),
    "deactivatedAt" TIMESTAMPTZ(3),
    "createdById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "deviceId" VARCHAR(64),
    "userAgent" VARCHAR(300),
    "ip" VARCHAR(45),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "lastActivityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "revokedReason" VARCHAR(40),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobRequirement" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(40) NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "hiringManager" VARCHAR(150),
    "panelText" VARCHAR(200),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "archivedAt" TIMESTAMPTZ(3),
    "createdById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JobRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Candidate" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254),
    "phone" VARCHAR(20),
    "anonymisedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Visit" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "candidateId" UUID NOT NULL,
    "requirementId" UUID NOT NULL,
    "visitDate" DATE NOT NULL,
    "slotStart" TIMESTAMPTZ(3) NOT NULL,
    "slotEnd" TIMESTAMPTZ(3),
    "status" "VisitStatus" NOT NULL DEFAULT 'scheduled',
    "source" "VisitSource" NOT NULL DEFAULT 'manual',
    "panelText" VARCHAR(200),
    "notes" VARCHAR(1000),
    "late" BOOLEAN NOT NULL DEFAULT false,
    "lateAt" TIMESTAMPTZ(3),
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "readyAt" TIMESTAMPTZ(3),
    "readyById" UUID,
    "backEntered" BOOLEAN NOT NULL DEFAULT false,
    "leftBeforeAdmit" BOOLEAN NOT NULL DEFAULT false,
    "qrToken" VARCHAR(64),
    "phoneE164" VARCHAR(16),
    "qrInvalidatedAt" TIMESTAMPTZ(3),
    "inviteStatus" "InviteStatus" NOT NULL DEFAULT 'pending',
    "inviteUpdatedAt" TIMESTAMPTZ(3),
    "firstArrivedAt" TIMESTAMPTZ(3),
    "arrivedAt" TIMESTAMPTZ(3),
    "firstAdmittedAt" TIMESTAMPTZ(3),
    "admittedAt" TIMESTAMPTZ(3),
    "steppedOutAt" TIMESTAMPTZ(3),
    "exitedAt" TIMESTAMPTZ(3),
    "totalWaitSec" INTEGER NOT NULL DEFAULT 0,
    "totalInsideSec" INTEGER NOT NULL DEFAULT 0,
    "passNumber" INTEGER,
    "passOutcome" "PassOutcome",
    "noShowAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" VARCHAR(300),
    "rescheduledFromId" UUID,
    "importBatchId" UUID,
    "createdById" UUID,
    "anonymisedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Visit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitEvent" (
    "id" BIGSERIAL NOT NULL,
    "visitId" UUID NOT NULL,
    "type" "VisitEventType" NOT NULL,
    "fromStatus" "VisitStatus",
    "toStatus" "VisitStatus",
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "backEntered" BOOLEAN NOT NULL DEFAULT false,
    "actorKind" "ActorKind" NOT NULL,
    "actorId" UUID,
    "actorRole" "Role",
    "deviceId" VARCHAR(64),
    "ip" VARCHAR(45),
    "reason" VARCHAR(500),
    "data" JSONB,

    CONSTRAINT "VisitEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportBatch" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "createdById" UUID NOT NULL,
    "filename" VARCHAR(200) NOT NULL,
    "status" "ImportBatchStatus" NOT NULL DEFAULT 'previewed',
    "totalRows" INTEGER NOT NULL,
    "validRows" INTEGER NOT NULL,
    "errorRows" INTEGER NOT NULL,
    "rows" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "committedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pass" (
    "number" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "state" "PassState" NOT NULL DEFAULT 'free',
    "blockedReason" "PassBlockedReason",
    "blockedNote" VARCHAR(300),
    "blockedById" UUID,
    "currentVisitId" UUID,
    "assignedAt" TIMESTAMPTZ(3),
    "stateChangedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Pass_pkey" PRIMARY KEY ("number")
);

-- CreateTable
CREATE TABLE "UnscheduledArrival" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "visitDate" DATE NOT NULL,
    "name" VARCHAR(120),
    "phone" VARCHAR(20),
    "note" VARCHAR(300),
    "status" "UnscheduledStatus" NOT NULL DEFAULT 'pending_ta',
    "suspectedVisitId" UUID,
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deviceId" VARCHAR(64),
    "resolvedById" UUID,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedVisitId" UUID,
    "resolutionReason" VARCHAR(300),
    "anonymisedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "UnscheduledArrival_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "type" "AlertType" NOT NULL,
    "severity" "AlertSeverity" NOT NULL,
    "requiresAck" BOOLEAN NOT NULL DEFAULT true,
    "visitId" UUID,
    "unscheduledArrivalId" UUID,
    "passNumber" INTEGER,
    "dedupeKey" VARCHAR(120) NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolvedReason" VARCHAR(40),
    "acknowledgedAt" TIMESTAMPTZ(3),
    "acknowledgedById" UUID,
    "acknowledgedDeviceId" VARCHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactNote" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "visitId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "outcome" "ContactOutcome" NOT NULL,
    "etaMinutes" INTEGER,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailMessage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "visitId" UUID NOT NULL,
    "kind" "EmailKind" NOT NULL,
    "toEmail" VARCHAR(254),
    "subject" VARCHAR(300),
    "status" "EmailStatus" NOT NULL DEFAULT 'queued',
    "provider" VARCHAR(20) NOT NULL,
    "providerMessageId" VARCHAR(120),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" VARCHAR(500),
    "bounceType" VARCHAR(40),
    "queuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),
    "deliveredAt" TIMESTAMPTZ(3),
    "failedAt" TIMESTAMPTZ(3),
    "createdById" UUID,

    CONSTRAINT "EmailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "passNumbers" INTEGER[],
    "graceMinutes" INTEGER NOT NULL DEFAULT 15,
    "retentionMonths" INTEGER NOT NULL DEFAULT 6,
    "officeDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "officeOpenTime" TEXT NOT NULL DEFAULT '09:00',
    "officeCloseTime" TEXT NOT NULL DEFAULT '19:00',
    "endOfDayTime" TEXT NOT NULL DEFAULT '19:30',
    "passesFullAlertMinutes" INTEGER NOT NULL DEFAULT 15,
    "officeName" VARCHAR(150) NOT NULL,
    "officeAddress" VARCHAR(500) NOT NULL,
    "reportingInstructions" VARCHAR(2000) NOT NULL,
    "privacyNotice" VARCHAR(2000) NOT NULL,
    "inviteSubject" VARCHAR(200) NOT NULL,
    "inviteBody" VARCHAR(5000) NOT NULL,
    "cancellationSubject" VARCHAR(200) NOT NULL,
    "cancellationBody" VARCHAR(5000) NOT NULL,
    "updatedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorKind" "ActorKind" NOT NULL,
    "actorId" UUID,
    "actorRole" "Role",
    "deviceId" VARCHAR(64),
    "ip" VARCHAR(45),
    "requestId" VARCHAR(40),
    "action" VARCHAR(60) NOT NULL,
    "entityType" VARCHAR(40) NOT NULL,
    "entityId" VARCHAR(64),
    "before" JSONB,
    "after" JSONB,
    "reason" VARCHAR(500),
    "meta" JSONB,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "path" VARCHAR(200) NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "responseStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobExecution" (
    "key" VARCHAR(80) NOT NULL,
    "jobName" VARCHAR(40) NOT NULL,
    "completedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobExecution_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE INDEX "User_role_active_idx" ON "User"("role", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "Session_deviceId_revokedAt_idx" ON "Session"("deviceId", "revokedAt");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "JobRequirement_code_key" ON "JobRequirement"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Candidate_email_key" ON "Candidate"("email");

-- CreateIndex
CREATE INDEX "Candidate_phone_idx" ON "Candidate"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "Visit_qrToken_key" ON "Visit"("qrToken");

-- CreateIndex
CREATE UNIQUE INDEX "Visit_rescheduledFromId_key" ON "Visit"("rescheduledFromId");

-- CreateIndex
CREATE INDEX "Visit_visitDate_status_idx" ON "Visit"("visitDate", "status");

-- CreateIndex
CREATE INDEX "Visit_visitDate_slotStart_idx" ON "Visit"("visitDate", "slotStart");

-- CreateIndex
CREATE INDEX "Visit_requirementId_visitDate_idx" ON "Visit"("requirementId", "visitDate");

-- CreateIndex
CREATE INDEX "Visit_candidateId_visitDate_idx" ON "Visit"("candidateId", "visitDate");

-- CreateIndex
CREATE INDEX "Visit_status_visitDate_idx" ON "Visit"("status", "visitDate");

-- CreateIndex
CREATE INDEX "Visit_importBatchId_idx" ON "Visit"("importBatchId");

-- CreateIndex
CREATE INDEX "VisitEvent_visitId_id_idx" ON "VisitEvent"("visitId", "id");

-- CreateIndex
CREATE INDEX "VisitEvent_type_occurredAt_idx" ON "VisitEvent"("type", "occurredAt");

-- CreateIndex
CREATE INDEX "VisitEvent_occurredAt_idx" ON "VisitEvent"("occurredAt");

-- CreateIndex
CREATE INDEX "VisitEvent_recordedAt_idx" ON "VisitEvent"("recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Pass_currentVisitId_key" ON "Pass"("currentVisitId");

-- CreateIndex
CREATE INDEX "Pass_state_active_idx" ON "Pass"("state", "active");

-- CreateIndex
CREATE UNIQUE INDEX "UnscheduledArrival_resolvedVisitId_key" ON "UnscheduledArrival"("resolvedVisitId");

-- CreateIndex
CREATE INDEX "UnscheduledArrival_visitDate_status_idx" ON "UnscheduledArrival"("visitDate", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Alert_dedupeKey_key" ON "Alert"("dedupeKey");

-- CreateIndex
CREATE INDEX "Alert_acknowledgedAt_requiresAck_createdAt_idx" ON "Alert"("acknowledgedAt", "requiresAck", "createdAt");

-- CreateIndex
CREATE INDEX "Alert_visitId_idx" ON "Alert"("visitId");

-- CreateIndex
CREATE INDEX "Alert_type_createdAt_idx" ON "Alert"("type", "createdAt");

-- CreateIndex
CREATE INDEX "ContactNote_visitId_createdAt_idx" ON "ContactNote"("visitId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailMessage_visitId_queuedAt_idx" ON "EmailMessage"("visitId", "queuedAt");

-- CreateIndex
CREATE INDEX "EmailMessage_status_queuedAt_idx" ON "EmailMessage"("status", "queuedAt");

-- CreateIndex
CREATE INDEX "EmailMessage_providerMessageId_idx" ON "EmailMessage"("providerMessageId");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_at_idx" ON "AuditLog"("entityType", "entityId", "at");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_at_idx" ON "AuditLog"("actorId", "at");

-- CreateIndex
CREATE INDEX "AuditLog_action_at_idx" ON "AuditLog"("action", "at");

-- CreateIndex
CREATE INDEX "AuditLog_at_idx" ON "AuditLog"("at");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_createdAt_idx" ON "IdempotencyRecord"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyRecord_userId_key_key" ON "IdempotencyRecord"("userId", "key");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "JobRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_rescheduledFromId_fkey" FOREIGN KEY ("rescheduledFromId") REFERENCES "Visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitEvent" ADD CONSTRAINT "VisitEvent_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_currentVisitId_fkey" FOREIGN KEY ("currentVisitId") REFERENCES "Visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnscheduledArrival" ADD CONSTRAINT "UnscheduledArrival_resolvedVisitId_fkey" FOREIGN KEY ("resolvedVisitId") REFERENCES "Visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactNote" ADD CONSTRAINT "ContactNote_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

