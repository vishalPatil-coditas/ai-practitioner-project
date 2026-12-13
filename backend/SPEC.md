# Backend — Root Specification (canonical)

**Status:** v1.1 (reconciled, see §13) · **Date:** 2026-12-12 · **Source of truth:** `requirement.md` (§2 D1–D20, §14 D21–D35; §14 overrides earlier [R]/[O] items). Resolutions R1–R15 and L1–L12 (§13) are binding and override any folder spec. **Product decisions of 2026-12-13** (`product-decisions.md`, accepted by the product owner; global rules R1–R12 there are cited below as "PD R1"…"PD R12", row decisions by their ID such as GATE-Q3) are applied in §3–§13 and logged in §13 (PD-1…PD-10); where they conflict with older text, they win.

This file defines the **shared contracts** of the backend (data model, enums, state machine, REST, Socket.IO, jobs, domain events). Every per-folder `SPEC.md` (D35) MUST conform to it. If a folder spec needs a contract change, change **this file first**.

Conventions used below: roles `A` = admin, `T` = ta, `S` = security. `A` implicitly includes everything `T` can do (role implication `admin ⊇ ta`; **not** `security`). `*` = any authenticated role. All wire enum values are lowercase `snake_case`. All dates/times are IST (N10) — see §6.1.

---

## 1. Purpose & architecture overview

### 1.1 Purpose
NestJS + TypeScript **modular monolith** (single deployable, single instance) that is the single source of truth for interview-day coordination between TA and Security: scheduling, invites, gate events, pass allocation, ready/late/no-show coordination, alerts, reporting, admin. Stack (decided): PostgreSQL, Prisma (D30), pg-boss (D29), Socket.IO single instance (D29), server-side sessions in an httpOnly cookie (D28), `EmailProvider` adapter — AWS SES first, Mailpit locally (D31). Validation: **Zod via `nestjs-zod`** (mirrors frontend D33; also feeds OpenAPI).

### 1.2 Modules and ownership

| Module | Owns (tables / capabilities) | Exposes to other modules (internal services) |
|---|---|---|
| `common` (not a Nest feature module) | Event bus, error envelope, `RolesGuard` + role decorators, request context, clock/IST time utils, pagination, idempotency interceptor, health controller (`/api/health`), template placeholder whitelist + template Zod schema (shared by `admin`, `invites`), the `HOUSEKEEPING_TASKS` and `HEALTH_CONTRIBUTORS` multi-provider tokens (**defined here**, L0; any module contributes, L6), the `IdempotencyRecord` purge task (registered by `common` itself) | `EventBus`, `Clock`, `RequestContext`, `Roles`/`Public` decorators, `RolesGuard`, `AppError`, `HOUSEKEEPING_TASKS`, `HEALTH_CONTRIBUTORS`, template schema |
| `config` | Env validation (Zod), `SettingsService` (reads/caches the `Settings` singleton, **cache TTL ≤ 60 s** on top of event invalidation, JOBS-Q4/Q13; the `settings.updated` → cache-invalidate listener lives in `config/settings.service.ts`, L6) | `AppConfig`, `SettingsService.get()` (cache invalidated on `settings.updated`) |
| `database` | `schema.prisma`, `PrismaService`, migrations, seeds | `PrismaService`, `TxClient` type |
| `jobs` | pg-boss lifecycle, cron registry, retry defaults, `JobExecution`, `daily-tick`, `housekeeping` (**consumes** the `HOUSEKEEPING_TASKS` token defined in `common` and runs every contributed task), fills `HEALTH_CONTRIBUTORS` (pg-boss check) | `JobsService.register()/enqueue()/schedule()`, `runJob(name)` test helper (the two tokens are defined in `common`, not here) |
| `audit` | `AuditLog`, `audit_feed` view | `AuditService.record(tx, entry)`, `AuditQueryService` |
| `users` | `User` | `UsersService` (create/update/deactivate/reset/unlock) |
| `auth` | `Session`, login/lockout/auto-lock, `SessionGuard` (the `RolesGuard` lives in `common`) | `SessionService.validate()`, `AuthContext` |
| `scheduling` | `JobRequirement`, `Candidate`, `Visit`, `VisitEvent`, `ImportBatch`; **the Visit state machine**; **owns all writes to its tables** | `VisitsService.transition(tx, visitId, op, ctx)` (named ops, §1.3 R4), `setInviteStatus`, `appendEvent(tx, visitId, type, data, {bumpVersion?})`, `flagLateBatch(tx, visitIds, at)`, `createVisitTx(tx, …)`, `anonymiseCandidate(tx, {candidateId, visitIds, candidateToo})`, pure DTO mappers, `VisitsQueryService` |
| `invites` | `EmailMessage`, QR payload/image generation, template rendering, `EmailProvider` adapters, SES/SNS webhook | `InvitesService` (resend), `anonymiseEmailMessages` (called by admin's `AnonymisationService`, L6), listens to visit events; may call scheduling's write methods above (L2) |
| `gate` | `Pass`, `UnscheduledArrival`; QR scan/search, arrive/admit/exit/step-out, atomic pass allocation | `PassService` (allocate/release/block/unblock; every method takes an explicit `at` timestamp, no SQL `now()`), `PassQueryService`, `UnscheduledService.record()/markResolved()`, `anonymiseUnscheduled`; `GateQueryService` (GateVisitDTO assembly) is **internal to gate**, used by gate controllers only, and is not exported (L9) |
| `coordination` | `Alert`, `ContactNote`; ready flag, Late check, no-show (+undo), pull-forward, unscheduled resolution, alerts | `AlertsService.raise()/resolve()`, `anonymiseContactNotes` |
| `reporting` | Read models only: dashboard snapshot/counters, history, metrics, CSV export, EOD report (+ EOD/carry-over jobs) | `DashboardQueryService.counters(date)`, `LiveReadService` (DTO facade for `realtime`) |
| `admin` | Settings write (`PUT /admin/settings`), audit viewer, status/timestamp correction (via `transition(op='correct')`), pass unblock, candidate anonymisation, **retention purge** (`AnonymisationService` orchestrates each owner's `anonymise*` method) | — |
| `realtime` | Socket.IO gateway, rooms, fan-out of domain events | — (leaf) |

### 1.3 Allowed dependency direction (enforced by lint: `dependency-cruiser`/`import/no-restricted-paths`)

```
L0  common · config · database
L1  audit · users · auth · jobs          (L1 may import L0 and, among L1: auth → users, auth → audit, users → audit)
L2  scheduling · invites                  (scheduling → L1;  invites → scheduling[read-only queries + the sanctioned write methods of rule 6], L1)
L3  gate                                  (gate → scheduling, L1)
L4  coordination                          (coordination → scheduling, gate[PassService + PassQueryService + UnscheduledService only], L1)
L5  reporting · admin                     (reporting → scheduling, gate, coordination[AlertsService], L1;  admin → users, scheduling, gate, coordination[anonymiseContactNotes], invites[anonymiseEmailMessages], audit, config, L1)
L6  realtime                              (realtime → reporting[LiveReadService, counters], auth[session validation], common)
```
L0 internal import order (no cycles): `config/app-config.ts` has no imports → `config/settings.service.ts` → `database` → `common` → `config` + `database`. `database` never imports `common`.

Rules:
1. **Imports only go downward.** No cycles, no sibling imports within L2–L6. In particular **`gate` never imports `coordination`** (gate side effects reach coordination via events); `coordination → gate` is read-only except `UnscheduledService.markResolved` and `PassService`/`PassQueryService`.
2. **Upward communication = domain events** (§9). Downward = direct service call.
3. **Only `scheduling.VisitsService.transition()` may change `Visit.status`** (single state-machine implementation, table in `scheduling/visit-state-machine.ts`). Gate, coordination and admin call it, passing their open Prisma transaction. `transition()` **publishes no events and never writes `Pass`**: callers run `PassService` and append to the after-commit event queue in the same transaction.
4. **Only `gate.PassService` may write `Pass`.** Only `coordination.AlertsService` writes `Alert`. Only `audit.AuditService` writes `AuditLog`. Only `scheduling` writes `VisitEvent` (other modules via `VisitsService.appendEvent`).
5. Modules never import another module's Prisma models directly for **writes**; reads across modules go through the owner's `*QueryService`. The only exceptions are rules 6–10.
6. **Sanctioned scheduling write API (R4).** Scheduling owns all writes to its tables and exposes: `VisitsService.transition(tx, visitId, op, ctx)` with the named ops `arrive`, `admit{passNumber,occurredAt,backEntered,expectedVersion}`, `exit`, `step_out`, `left_before_admit`, `ready_mark`, `ready_clear`, `late_flag`, `no_show`, `no_show_undo`, `pull_forward`, `unscheduled_add`, `unscheduled_link`, `cancel`, `correct{set,reason}`; plus `setInviteStatus`, `appendEvent(tx, visitId, type, data, {bumpVersion?})` (contact notes call it with `type='contact_noted'`, `bumpVersion:true`), `flagLateBatch(tx, visitIds, at)` (batch form of `late_flag`), `createVisitTx(tx, …)`, `anonymiseCandidate(tx, {candidateId, visitIds, candidateToo})` and pure DTO mappers. Gate close-open uses op `exit` and records VisitEvent type `eod_closed`. Invites (L2) may call these scheduling write methods.
7. **Anonymisation.** Admin's `AnonymisationService` orchestrates retention and on-request anonymisation by calling each owning module's `anonymise*` method (`scheduling.anonymiseCandidate`, `gate.anonymiseUnscheduled`, `coordination.anonymiseContactNotes`, `invites.anonymiseEmailMessages`, …). The admin (L5) → invites (L2) import is an allowed downward import. No direct cross-module writes.
8. **Realtime reads** only through `reporting.LiveReadService` (DTO facade). Reporting may run **read-only** SQL across tables for aggregates (bounded exception); it never writes (besides `AuditLog export.*` via `AuditService`, `JobExecution`, alerts via `AlertsService`).
9. The template placeholder whitelist and the template Zod schema live in `common/` (used by `admin` and `invites`).
10. **Tokens.** `HOUSEKEEPING_TASKS` and `HEALTH_CONTRIBUTORS` are multi-provider tokens **defined in `common`** (L0). Any module contributes to them: each table owner contributes a purge task to `HOUSEKEEPING_TASKS`, and `jobs` (L1) only consumes it and runs the tasks; `jobs` also fills `HEALTH_CONTRIBUTORS` (pg-boss check). `common`'s `IdempotencyRecord` purge task is registered by `common` itself. `RolesGuard` and the role decorators live in `common`; `SessionGuard` lives in `auth`.

### 1.4 Cross-module side effects
* **Atomic part (inside the same DB transaction)**: state change, `VisitEvent`, `AuditLog`, pass allocation/release, idempotency record. These are never event-driven.
* **After-commit part (in-process event bus, `@nestjs/event-emitter`)**: realtime fan-out, alert creation/resolution, invite queueing, counter recomputation. Emitted via `EventBus.publishAfterCommit(tx, event)` (events buffered on the tx context and flushed only after a successful commit; listener errors are caught and logged, never propagate to the emitter). Listeners MUST be idempotent.
* **Loss protection**: because after-commit listeners can be lost on a crash, durable derivable state is reconciled by jobs (`alerts-reconcile`, `invites-reconcile`, `late-check`, `passes-full-check`; §8).

### 1.5 Decisions made by this spec (gap-fillers; [R] unless noted)

| # | Decision |
|---|---|
| S1 | Unscheduled arrivals are a separate table `UnscheduledArrival` (statuses `pending_ta/added/linked/turned_away`), **not** Visit rows. Resolution by TA creates/links a real `Visit`. Keeps the Visit state machine free of pre-visit states. |
| S2 | `VisitEvent` is the audit trail for everything visit-scoped; `AuditLog` covers everything else. Admin audit viewer reads the SQL view `audit_feed` (UNION). Both are written in the mutation's own transaction (N7). |
| S3 | `AuditLog`/`VisitEvent.data` never store candidate PII (only `changedFields` names and non-PII values), so retention anonymisation (D16/O17) needs no audit rewriting. |
| S4 | No `ExportLog` table: every CSV export writes an `AuditLog` row `export.*` (D26). |
| S5 | `Visit.late`, `ready`, `backEntered`, `leftBeforeAdmit` are boolean flags on `Visit` (not statuses). Pass states `free/in_use/blocked` + `blockedReason` (D23). |
| S6 | Late candidates arrive normally; `late` stays `true` for reporting. `no_show` confirm requires `late = true`. |
| S7 | Admit capacity rule: `free active pass exists AND in_use count < N` (covers E8 where N is lowered while more people are inside). |
| S8 | Optimistic locking (O22): `If-Match: "<version>"` **required** on field edits/corrections/reschedule/cancel/settings; **optional** on gate transitions & ready/no-show (state preconditions in the conditional `UPDATE` are the guard; if supplied it is enforced too). Failed-login counters never bump `User.version` (R12). Format `"<n>"` or `W/"<n>"` only (PD R3). A save that changes nothing returns 200 with current data and bumps no version, writes no audit row, emits no event (PD R5). |
| S9 | `visit_arrived` alerts are informational (`requiresAck=false`: toast + sound + feed, not in the unacked badge). All other alert types require ack (D27). |
| S10 | One active Security session per gate `deviceId`; logging in revokes the previous session on that device (shift change, E15). A Security session must match `X-Device-Id` on **every** request (R12); a mismatch is **401 `UNAUTHENTICATED`** (GATE-Q10/AUTH-Q1) and does not revoke the session (AUTH-Q10). |
| S11 | Security session absolute TTL 12 h (D28 silent) in addition to the 10-min idle auto-lock; TA/Admin 8 h absolute. Lock/auto-lock exists for **Security sessions only**; TA/Admin sessions have no lock (REALTIME-Q11). |
| S12 | Back-entry (N5/D32): gate actions accept optional `occurredAt` (≤ now, ≥ start of visit date, ≥ previous event); such events/visits get `backEntered=true`. `backEntered` is reserved for paper-fallback back-entry: admin corrections (R13) never set it. |
| S13 | Realtime resync = REST snapshot on every (re)connect + entity `version` guards; no event replay buffer (§7.4). |
| S14 | Passes-full alert uses `max(Pass.stateChangedAt)` as "full since" (stateless job). |

---

## 2. Folder map

Every folder below has its own `SPEC.md` (D35: Purpose · Requirements traced · Data / API contracts · Business rules · Events · Edge cases · Acceptance criteria · Out of scope).

| Folder | Contents |
|---|---|
| `backend/` | `SPEC.md` (this file), `package.json`, `tsconfig*.json`, `nest-cli.json`, `Dockerfile`, `docker-compose.yml` (postgres + mailpit), `.env.example` |
| `backend/src/main.ts`, `app.module.ts` | Bootstrap (helmet, cookie-parser, Zod pipe, pino, trust proxy, graceful shutdown), root module wiring |
| `backend/src/common/` | `EventBus`, `AppError`+exception filter (error envelope), `RequestContext` (AsyncLocalStorage: actor/device/ip/requestId), `RolesGuard` & decorators (`@Public`, `@Roles`), `Clock` + IST helpers, pagination/ETag helpers, idempotency interceptor, health controller (`/api/health`, `/api/health/ready`, outside `/api/v1`) + `HEALTH_CONTRIBUTORS` and `HOUSEKEEPING_TASKS` tokens, template placeholder whitelist + template Zod schema, shared event & DTO types |
| `backend/src/config/` | Zod env schema, `AppConfig`, `SettingsService` (DB singleton + cache) |
| `backend/src/database/` | `schema.prisma`, `PrismaService`, raw-SQL helpers (`withPoolLock`) |
| `backend/src/database/migrations/` | Prisma migrations incl. hand-written SQL (extensions, CHECKs, partial indexes, `audit_feed` view — §3.3) |
| `backend/src/database/seeds/` | Idempotent seed: Settings defaults (D34), Pass rows 1–15, first Admin from env; dev-only sample data |
| `backend/src/modules/auth/` | Login/logout/lock/unlock, sessions, lockout, `SessionGuard` |
| `backend/src/modules/users/` | User CRUD, credential reset, activate/deactivate |
| `backend/src/modules/audit/` | `AuditService`, `AuditQueryService`, action taxonomy |
| `backend/src/modules/jobs/` | pg-boss wiring, cron registry, `daily-tick`, `housekeeping` |
| `backend/src/modules/scheduling/` | Requirements, candidates, visits CRUD, import, **state machine**, `VisitEvent` |
| `backend/src/modules/invites/` | Invite/cancel/update emails, QR, templates, provider adapters, SNS webhook |
| `backend/src/modules/gate/` | Scan/search/arrive/admit/exit/step-out, passes, unscheduled recording |
| `backend/src/modules/coordination/` | Ready flag, Late check, no-show, pull-forward, contact notes, unscheduled resolution, alerts |
| `backend/src/modules/reporting/` | Dashboard snapshot/counters, history, metrics, CSV, EOD report |
| `backend/src/modules/admin/` | Settings write, audit viewer, corrections, pass unblock, anonymise, retention |
| `backend/src/modules/realtime/` | Socket.IO gateway `/live`, rooms, event fan-out |
| `backend/test/` | Integration + e2e suites, Testcontainers harness, fixtures, fake `EmailProvider` |

Per-module internal layout (mandatory): `<module>.module.ts`, `controllers/`, `services/`, `dto/` (Zod schemas), `events/` (event classes it emits), `listeners/`, `jobs/`, `*.spec.ts` colocated unit tests.

---

## 3. Canonical data model

### 3.1 Conventions
* PKs: `uuid` declared as `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid` (so raw `INSERT`s need no id; raw SQL must still set `"updatedAt"` and must quote camelCase columns), except `VisitEvent.id`/`AuditLog.id` = `bigint` identity (ordering), `Pass.number` = int, `Settings.id` = 1.
* Timestamps: `timestamptz(3)`, stored UTC, rendered IST. `visitDate` = `date` (IST calendar date, never shifted).
* Every mutable aggregate has `version Int @default(1)` incremented on **every** write (`version = version + 1` in the same `UPDATE`) — O22.
* Enum members in Prisma are the lowercase wire values (no `@map` needed).
* Hand-written SQL (extensions, partial indexes, CHECKs, view) lives in migrations; listed in §3.3.

### 3.2 Prisma schema (canonical; field names are binding)

```prisma
generator client { provider = "prisma-client-js" }
datasource db   { provider = "postgresql"; url = env("DATABASE_URL") }

// ───────── enums (see §4 for semantics) ─────────
enum Role               { admin ta security }
enum VisitStatus        { scheduled arrived_waiting inside stepped_out exited no_show cancelled rescheduled }
enum VisitSource        { manual import unscheduled }
enum InviteStatus       { not_applicable pending sent delivered failed bounced complaint }
enum VisitEventType     { created updated invite_sent invite_failed late_flagged ready_marked ready_cleared
                          arrived admitted stepped_out exited left_before_admit no_show_confirmed no_show_undone
                          cancelled rescheduled pulled_forward contact_noted unscheduled_linked eod_closed corrected }
enum ActorKind          { user system }
enum PassState          { free in_use blocked }
enum PassBlockedReason  { not_returned lost }
enum PassOutcome        { returned not_returned lost }        // R2: recorded at exit / step-out / close-open
enum AlertType          { visit_arrived visit_late unscheduled_arrival passes_full pass_not_returned eod_open_items }
enum AlertSeverity      { info warning critical }
enum ContactOutcome     { running_late not_reachable withdrawn agreed_earlier_slot declined_earlier_slot other }
enum UnscheduledStatus  { pending_ta added linked turned_away }
enum EmailKind          { invite updated_invite reschedule cancellation }
enum EmailStatus        { queued sending sent delivered bounced complaint failed }
enum ImportBatchStatus  { previewed committed discarded expired }

// ───────── identity ─────────
model User {
  id                   String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  username             String    @unique                 // lowercase, 3–32 chars [a-z0-9._-]
  displayName          String    @db.VarChar(100)
  role                 Role
  credentialHash       String                           // argon2id(pepper + password|PIN); PIN = exactly 6 digits for security
  mustChangeCredential Boolean   @default(false)        // true after admin reset / first login (ta, admin); ALWAYS false for security (R12)
  active               Boolean   @default(true)
  failedAttempts       Int       @default(0)                // counter updates never bump `version` (R12)
  lockedUntil          DateTime? @db.Timestamptz(3)
  lastLoginAt          DateTime? @db.Timestamptz(3)
  deactivatedAt        DateTime? @db.Timestamptz(3)
  createdById          String?   @db.Uuid
  version              Int       @default(1)
  createdAt            DateTime  @default(now()) @db.Timestamptz(3)
  updatedAt            DateTime  @updatedAt @db.Timestamptz(3)
  sessions             Session[]
  @@index([role, active])
}

model Session {
  id             String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tokenHash      String    @unique                        // sha256(random 256-bit cookie value); raw token never stored
  userId         String    @db.Uuid
  user           User      @relation(fields: [userId], references: [id])
  deviceId       String?   @db.VarChar(64)                // client-generated id from X-Device-Id, format ^[A-Za-z0-9-]{8,64}$ (a UUID fits; PD R8)
  userAgent      String?   @db.VarChar(300)
  ip             String?   @db.VarChar(45)
  createdAt      DateTime  @default(now()) @db.Timestamptz(3)
  expiresAt      DateTime  @db.Timestamptz(3)             // absolute: 8h (ta/admin), 12h (security)
  lastActivityAt DateTime  @default(now()) @db.Timestamptz(3)
  lockedAt       DateTime? @db.Timestamptz(3)             // gate auto-lock / manual lock; null = unlocked; only ever set on Security sessions (REALTIME-Q11)
  revokedAt      DateTime? @db.Timestamptz(3)
  revokedReason  String?   @db.VarChar(40)                // logout | expired | deactivated | superseded | admin_reset | role_changed (AUTH-Q14/USERS-Q10); a credential change by the user revokes all OTHER sessions with reason `credential_changed` (AUTH-Q2)
  @@index([userId, revokedAt])
  @@index([deviceId, revokedAt])
  @@index([expiresAt])
}

// ───────── scheduling ─────────
model JobRequirement {
  id             String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  code           String    @unique @db.VarChar(40)        // "internal ID"; stored upper-cased, format ^[A-Z0-9._-]{2,40}$; immutable after create (R7; a PATCH containing `code` → 422, SCHED-Q1)
  title          String    @db.VarChar(150)
  hiringManager  String?   @db.VarChar(150)               // free text
  panelText      String?   @db.VarChar(200)               // default panel text, free text
  active         Boolean   @default(true)
  archivedAt     DateTime? @db.Timestamptz(3)
  createdById    String?   @db.Uuid
  version        Int       @default(1)
  createdAt      DateTime  @default(now()) @db.Timestamptz(3)
  updatedAt      DateTime  @updatedAt @db.Timestamptz(3)
  visits         Visit[]
}

model Candidate {                                         // person record; PII (N8): only name, email, phone
  id            String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  name          String    @db.VarChar(120)
  email         String?   @unique @db.VarChar(254)        // lowercase; null only for unscheduled-origin or anonymised; candidates are matched by e-mail ONLY (R7)
  phone         String?   @db.VarChar(20)                 // normalised E.164 (+91…); indexed trigram
  anonymisedAt  DateTime? @db.Timestamptz(3)              // D16/O17: name="Anonymised", email/phone=null; an anonymised row is never re-identified: a later visit with the same e-mail/phone creates a NEW candidate (ADMIN-Q14)
  version       Int       @default(1)
  createdAt     DateTime  @default(now()) @db.Timestamptz(3)
  updatedAt     DateTime  @updatedAt @db.Timestamptz(3)
  visits        Visit[]
  @@index([phone])
}

model Visit {
  id                 String      @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  candidateId        String      @db.Uuid
  candidate          Candidate   @relation(fields: [candidateId], references: [id])
  requirementId      String      @db.Uuid
  requirement        JobRequirement @relation(fields: [requirementId], references: [id])
  visitDate          DateTime    @db.Date                 // IST date
  slotStart          DateTime    @db.Timestamptz(3)
  slotEnd            DateTime?   @db.Timestamptz(3)
  status             VisitStatus @default(scheduled)
  source             VisitSource @default(manual)
  panelText          String?     @db.VarChar(200)         // interviewer / panel, free text (anonymised)
  notes              String?     @db.VarChar(1000)        // free text (anonymised)

  // flags
  late               Boolean     @default(false)          // F-T2; stays true after arrival
  lateAt             DateTime?   @db.Timestamptz(3)
  ready              Boolean     @default(false)          // F-T1 "Ready to admit"
  readyAt            DateTime?   @db.Timestamptz(3)       // last time ready was set; queue order key
  readyById          String?     @db.Uuid
  backEntered        Boolean     @default(false)          // N5: any event of this visit was back-entered
  leftBeforeAdmit    Boolean     @default(false)          // E12 / D24 sub-count of "Left"

  // QR (W2): random 256-bit, base64url, opaque, no PII; valid only on visitDate and while not invalidated
  qrToken            String?     @unique @db.VarChar(64)  // null after anonymisation (a scan then returns QR_UNKNOWN, GATE-Q3)
  phoneE164          String?     @db.VarChar(16)          // SCHED-Q6: denormalised copy of Candidate.phone (normalised E.164), kept in sync by scheduling on create, candidate phone edit (all of the candidate's visits) and anonymisation (→ null); exists only to back `uq_visit_date_phone` (§3.3)
  qrInvalidatedAt    DateTime?   @db.Timestamptz(3)       // set on cancel/reschedule/anonymise

  // invite (F-I3)
  inviteStatus       InviteStatus @default(pending)       // `not_applicable` for source=unscheduled
  inviteUpdatedAt    DateTime?   @db.Timestamptz(3)

  // timings (denormalised from VisitEvent for fast dashboard; events are the truth)
  firstArrivedAt     DateTime?   @db.Timestamptz(3)
  arrivedAt          DateTime?   @db.Timestamptz(3)       // latest arrival (re-entry resets)
  firstAdmittedAt    DateTime?   @db.Timestamptz(3)
  admittedAt         DateTime?   @db.Timestamptz(3)       // latest admit
  steppedOutAt       DateTime?   @db.Timestamptz(3)
  exitedAt           DateTime?   @db.Timestamptz(3)
  totalWaitSec       Int         @default(0)              // closed waiting intervals (arrived→admit | →left)
  totalInsideSec     Int         @default(0)              // closed inside intervals (admit→exit|step-out)
  passNumber         Int?                                 // LAST assigned pass (history); current holder = Pass.currentVisitId
  passOutcome        PassOutcome?                         // result of last exit/step-out/close-open (R2); null until first release
  noShowAt           DateTime?   @db.Timestamptz(3)
  cancelledAt        DateTime?   @db.Timestamptz(3)
  cancelReason       String?     @db.VarChar(300)

  rescheduledFromId  String?     @unique @db.Uuid         // new visit → old visit
  rescheduledFrom    Visit?      @relation("Reschedule", fields: [rescheduledFromId], references: [id])
  rescheduledTo      Visit?      @relation("Reschedule")  // reverse (derived)
  importBatchId      String?     @db.Uuid
  createdById        String?     @db.Uuid
  anonymisedAt       DateTime?   @db.Timestamptz(3)
  version            Int         @default(1)
  createdAt          DateTime    @default(now()) @db.Timestamptz(3)
  updatedAt          DateTime    @updatedAt @db.Timestamptz(3)

  events             VisitEvent[]
  contactNotes       ContactNote[]
  emails             EmailMessage[]
  alerts             Alert[]
  unscheduledOrigin  UnscheduledArrival? @relation("UnscheduledResolvedVisit")
  heldPass           Pass?       @relation("PassHolder")

  @@index([visitDate, status])
  @@index([visitDate, slotStart])
  @@index([requirementId, visitDate])
  @@index([candidateId, visitDate])
  @@index([status, visitDate])
  @@index([importBatchId])
}

model VisitEvent {                                        // N7 audit trail + source of all timings
  id          BigInt      @id @default(autoincrement())
  visitId     String      @db.Uuid
  visit       Visit       @relation(fields: [visitId], references: [id])
  type        VisitEventType
  fromStatus  VisitStatus?
  toStatus    VisitStatus?
  occurredAt  DateTime    @db.Timestamptz(3)              // business time (may be back-entered)
  recordedAt  DateTime    @default(now()) @db.Timestamptz(3)
  backEntered Boolean     @default(false)
  actorKind   ActorKind
  actorId     String?     @db.Uuid                        // null when actorKind=system
  actorRole   Role?
  deviceId    String?     @db.VarChar(64)
  ip          String?     @db.VarChar(45)
  reason      String?     @db.VarChar(500)                // mandatory for no_show_undone, corrected, eod_closed
  data        Json?                                      // {before,after,changedFields,passNumber,passOutcome,reEntry,…} — NO PII (S3)
  @@index([visitId, id])
  @@index([type, occurredAt])
  @@index([occurredAt])
  @@index([recordedAt])                                      // R6: audit_feed ordering / keyset
}

model ImportBatch {                                       // F-S3 preview → commit
  id          String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  createdById String   @db.Uuid
  filename    String   @db.VarChar(200)
  status      ImportBatchStatus @default(previewed)
  totalRows   Int
  validRows   Int
  errorRows   Int
  rows        Json?                                      // preview rows {rowNumber,status valid|invalid|duplicate,errors[{field,code,message}],data} (PII); nulled on commit/discard/expiry
                                                         // errorRows = invalid + duplicate rows (R7)
  createdAt   DateTime @default(now()) @db.Timestamptz(3)
  expiresAt   DateTime @db.Timestamptz(3)                // +24h
  committedAt DateTime? @db.Timestamptz(3)
}

// ───────── gate ─────────
model Pass {
  number         Int       @id                            // physical card number
  active         Boolean   @default(true)                // false = removed from pool (kept for history)
  state          PassState @default(free)
  blockedReason  PassBlockedReason?
  blockedNote    String?   @db.VarChar(300)
  blockedById    String?   @db.Uuid
  currentVisitId String?   @unique @db.Uuid               // holder when in_use
  currentVisit   Visit?    @relation("PassHolder", fields: [currentVisitId], references: [id])
  assignedAt     DateTime? @db.Timestamptz(3)
  stateChangedAt DateTime  @default(now()) @db.Timestamptz(3)   // S14
  version        Int       @default(1)
  @@index([state, active])
}

model UnscheduledArrival {                                // D13/D25/S1; PII (name, phone)
  id                String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  visitDate         DateTime @db.Date
  name              String?  @db.VarChar(120)             // null after anonymisation
  phone             String?  @db.VarChar(20)
  note              String?  @db.VarChar(300)
  status            UnscheduledStatus @default(pending_ta)
  suspectedVisitId  String?  @db.Uuid                     // visit the guard picked from auto-suggest (informational)
  recordedById      String   @db.Uuid
  recordedAt        DateTime @default(now()) @db.Timestamptz(3)
  deviceId          String?  @db.VarChar(64)
  resolvedById      String?  @db.Uuid
  resolvedAt        DateTime? @db.Timestamptz(3)
  resolvedVisitId   String?  @unique @db.Uuid             // set for added | linked
  resolvedVisit     Visit?   @relation("UnscheduledResolvedVisit", fields: [resolvedVisitId], references: [id])
  resolutionReason  String?  @db.VarChar(300)
  anonymisedAt      DateTime? @db.Timestamptz(3)
  version           Int      @default(1)
  @@index([visitDate, status])
}

// ───────── coordination ─────────
model Alert {                                             // F-T7 + D27
  id                  String        @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  type                AlertType
  severity            AlertSeverity
  requiresAck         Boolean       @default(true)        // false only for visit_arrived (S9)
  visitId             String?       @db.Uuid
  visit               Visit?        @relation(fields: [visitId], references: [id])
  unscheduledArrivalId String?      @db.Uuid
  passNumber          Int?
  dedupeKey           String        @unique @db.VarChar(120) // exactly one alert per episode (INSERT … ON CONFLICT DO NOTHING)
  payload             Json?                               // ids and non-PII values only (L8); candidateName/name/phoneLast4 are read-time projections in AlertDTO
  createdAt           DateTime      @default(now()) @db.Timestamptz(3)
  resolvedAt          DateTime?     @db.Timestamptz(3)    // underlying condition cleared by system (still needs ack if requiresAck)
  resolvedReason      String?       @db.VarChar(40)
  acknowledgedAt      DateTime?     @db.Timestamptz(3)    // D27 shared ack state
  acknowledgedById    String?       @db.Uuid
  acknowledgedDeviceId String?      @db.VarChar(64)
  version             Int           @default(1)
  @@index([acknowledgedAt, requiresAck, createdAt])
  @@index([visitId])
  @@index([type, createdAt])
}

model ContactNote {                                       // F-T5
  id        String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  visitId   String   @db.Uuid
  visit     Visit    @relation(fields: [visitId], references: [id])
  authorId  String   @db.Uuid
  outcome   ContactOutcome
  etaMinutes Int?                                         // for running_late
  note      String?  @db.VarChar(500)                    // free text (anonymised)
  createdAt DateTime @default(now()) @db.Timestamptz(3)
  @@index([visitId, createdAt])
}

// ───────── invites / delivery log ─────────
model EmailMessage {                                      // F-I3 delivery log; PII (toEmail)
  id                String      @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  visitId           String      @db.Uuid
  visit             Visit       @relation(fields: [visitId], references: [id])
  kind              EmailKind
  toEmail           String?     @db.VarChar(254)           // nulled on anonymisation
  subject           String?     @db.VarChar(300)
  status            EmailStatus @default(queued)
  provider          String      @db.VarChar(20)            // ses | smtp
  providerMessageId String?     @db.VarChar(120)
  attempts          Int         @default(0)
  lastError         String?     @db.VarChar(500)
  bounceType        String?     @db.VarChar(40)            // Permanent | Transient | Complaint
  queuedAt          DateTime    @default(now()) @db.Timestamptz(3)
  sentAt            DateTime?   @db.Timestamptz(3)
  deliveredAt       DateTime?   @db.Timestamptz(3)
  failedAt          DateTime?   @db.Timestamptz(3)
  createdById       String?     @db.Uuid                   // null = system
  @@index([visitId, queuedAt])
  @@index([status, queuedAt])
  @@index([providerMessageId])
}

// ───────── admin / cross-cutting ─────────
model Settings {                                          // singleton, id = 1 (CHECK)
  id                     Int      @id @default(1)
  passNumbers            Int[]                            // valid pass numbers; N = cardinality (D34: 1..15); each 1–9999, ≤ 200 entries, no duplicates (R14)
  graceMinutes           Int      @default(15)
  retentionMonths        Int      @default(6)             // 1–120 (R14)
  officeDays             Int[]    @default([1,2,3,4,5,6])  // ISO weekday, 1=Mon (D34: Mon–Sat)
  officeOpenTime         String   @default("09:00")       // HH:mm IST
  officeCloseTime        String   @default("19:00")       // officeOpenTime < officeCloseTime ≤ endOfDayTime (R14)
  endOfDayTime           String   @default("19:30")
  passesFullAlertMinutes Int      @default(15)             // integer 1–240 in UI and API (ADMIN-Q2/COORD-Q12); clock = max(stateChangedAt) over ANY pass change
                                                          // idleLockMinutes is NOT a Setting: environment-only (GATE_IDLE_LOCK_MINUTES, 10 min, D28; ADMIN-Q11)
  officeName             String   @db.VarChar(150)
  officeAddress          String   @db.VarChar(500)
  reportingInstructions  String   @db.VarChar(2000)        // optional in the PUT body (0–2000, ADMIN-Q3)
  privacyNotice          String   @db.VarChar(2000)        // D26 editable block; REQUIRED, 1–2000, trimmed (ADMIN-Q3)
  inviteSubject          String   @db.VarChar(200)
  inviteBody             String   @db.VarChar(5000)        // placeholders (one set for all templates, L5): {{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}; {{privacyNotice}} is MANDATORY in the invite body (server 422 if missing, R8/L5). Reschedule/updated invites reuse this template with a prefix line.
  cancellationSubject    String   @db.VarChar(200)
  cancellationBody       String   @db.VarChar(5000)        // same placeholder set as above (L5), any of them except {{qrImage}}
  updatedById            String?  @db.Uuid
  version                Int      @default(1)
  updatedAt              DateTime @updatedAt @db.Timestamptz(3)
}

model AuditLog {                                          // N7 for everything that is not visit-scoped (S2)
  id          BigInt    @id @default(autoincrement())
  at          DateTime  @default(now()) @db.Timestamptz(3)
  actorKind   ActorKind
  actorId     String?   @db.Uuid
  actorRole   Role?
  deviceId    String?   @db.VarChar(64)
  ip          String?   @db.VarChar(45)
  requestId   String?   @db.VarChar(40)
  action      String    @db.VarChar(60)                   // taxonomy in §10.6
  entityType  String    @db.VarChar(40)                   // user|session|settings|pass|alert|requirement|candidate|import|unscheduled|export|system
  entityId    String?   @db.VarChar(64)
  before      Json?                                      // no PII (S3)
  after       Json?
  reason      String?   @db.VarChar(500)                  // free text: the server masks e-mail- and phone-like values before writing (AUDIT-Q13)
  meta        Json?                                      // allow-listed, non-personal keys only (AUDIT-Q1, §10.6); exposed to Admin in the feed
  @@index([entityType, entityId, at])
  @@index([actorId, at])
  @@index([action, at])
  @@index([at])
}

model IdempotencyRecord {                                 // §6.7
  id             String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  userId         String   @db.Uuid
  key            String   @db.VarChar(64)
  method         String   @db.VarChar(8)
  path           String   @db.VarChar(200)
  requestHash    String   @db.VarChar(64)
  responseStatus Int?
  responseBody   Json?
  createdAt      DateTime @default(now()) @db.Timestamptz(3)
  completedAt    DateTime? @db.Timestamptz(3)
  @@unique([userId, key])
  @@index([createdAt])
}

model JobExecution {                                      // idempotency marker for daily jobs (§8)
  key         String   @id @db.VarChar(80)               // e.g. eod:2026-12-12
  jobName     String   @db.VarChar(40)
  completedAt DateTime @default(now()) @db.Timestamptz(3)
}
```

### 3.3 Hand-written SQL in migrations (binding)

| Name | Definition | Purpose |
|---|---|---|
| ext | `CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;` | search, uuid |
| `uq_visit_candidate_date` | `UNIQUE (candidateId, visitDate) WHERE status NOT IN ('cancelled','rescheduled')` | D21 one active visit / candidate / day (backstop to the email/phone duplicate check) |
| `uq_visit_date_phone` | `UNIQUE ("visitDate", "phoneE164") WHERE status NOT IN ('cancelled','rescheduled') AND "phoneE164" IS NOT NULL` | SCHED-Q6/D21: parallel creates with the same normalised phone on one day cannot both succeed (409 `DUPLICATE_VISIT`); needs the denormalised `Visit.phoneE164` column (§3.2) |
| `trg_audit_immutable` | trigger on `AuditLog` rejecting every `UPDATE` and `DELETE`; on `VisitEvent` rejecting `DELETE` and any `UPDATE` except the retention scrub of `reason`/`data` (§10.7). **Created in every environment, including test** | AUDIT-Q15 (audit write routes do not exist → 404, not 405) |
| `chk_visit_inside` | `CHECK (status <> 'inside' OR (admittedAt IS NOT NULL AND passNumber IS NOT NULL AND exitedAt IS NULL))` | invariant |
| `chk_visit_waiting` | `CHECK (status <> 'arrived_waiting' OR arrivedAt IS NOT NULL)` | invariant |
| `chk_visit_exited` | `CHECK (status <> 'exited' OR exitedAt IS NOT NULL)` | invariant |
| `chk_visit_ready` | `CHECK (NOT ready OR (readyAt IS NOT NULL AND status IN ('scheduled','arrived_waiting')))` | D22 |
| `chk_visit_lba` | `CHECK (NOT "leftBeforeAdmit" OR status = 'exited')` | D24 |
| `chk_pass_state` | `CHECK ((state='in_use') = ("currentVisitId" IS NOT NULL) AND (state='blocked') = ("blockedReason" IS NOT NULL))` | D23 |
| `chk_settings` | `CHECK (id = 1 AND cardinality("passNumbers") >= 1 AND "graceMinutes" BETWEEN 0 AND 240 AND "retentionMonths" BETWEEN 1 AND 120 AND "passesFullAlertMinutes" BETWEEN 1 AND 240)` | singleton + sanity (R14; the strict full-body Zod schema enforces the rest: pass numbers 1–9999, ≤ 200 entries, `officeCloseTime ≤ endOfDayTime`) |
| `idx_visit_ready_queue` | `(visitDate, readyAt) WHERE ready` | ready queue |
| `idx_visit_late_scan` | `(visitDate, slotStart) WHERE status='scheduled' AND late=false` | `late-check` |
| `idx_visit_invite_problem` | `(inviteStatus) WHERE inviteStatus IN ('failed','bounced','complaint')` | F-I3 / E14 |
| `idx_candidate_name_trgm` / `idx_candidate_phone_trgm` | `GIN (lower(name) gin_trgm_ops)`, `GIN (phone gin_trgm_ops)` | F-G2 partial match |
| `idx_alert_open` | `(createdAt) WHERE "acknowledgedAt" IS NULL AND "requiresAck"` | badge/panel |
| `audit_feed` (view) | `UNION ALL` of `AuditLog` and `VisitEvent` projected to `(source, id, at, actorKind, actorId, actorRole, deviceId, action, entityType, entityId, before, after, reason, meta)` (`meta` = the allow-listed non-personal keys of `AuditLog`, `NULL` for `VisitEvent`; AUDIT-Q1); VisitEvent → `action='visit.'||type`, `entityType='visit'`, **`at = recordedAt`** (R11); `source ∈ audit_log \| visit_event`; keyset `(at, source, id)`; the actor name is joined from `User` at read time, and shows **"Former user"** when that staff user has been anonymised (AUDIT-Q14, pending Legal under O17) | F-A4 |

---

## 4. Canonical enums (exact wire strings)

| Enum | Values | Notes |
|---|---|---|
| `Role` | `admin` `ta` `security` | |
| `VisitStatus` | `scheduled` `arrived_waiting` `inside` `stepped_out` `exited` `no_show` `cancelled` `rescheduled` | Terminal: `exited`, `no_show`*, `cancelled`, `rescheduled` (*no_show can be undone, D9/E9). `late`, `ready`, `backEntered`, `leftBeforeAdmit` are flags, not statuses. |
| `VisitSource` | `manual` `import` `unscheduled` | |
| `InviteStatus` | `not_applicable` `pending` `sent` `delivered` `failed` `bounced` `complaint` | UI shows sent/failed/bounced (F-I3); `failed` = retries exhausted; `bounced`/`complaint` from SNS |
| `VisitEventType` | `created` `updated` `invite_sent` `invite_failed` `late_flagged` `ready_marked` `ready_cleared` `arrived` `admitted` `stepped_out` `exited` `left_before_admit` `no_show_confirmed` `no_show_undone` `cancelled` `rescheduled` `pulled_forward` `contact_noted` `unscheduled_linked` `eod_closed` `corrected` | `arrived` with `data.reEntry=true` on return from stepped_out |
| `ActorKind` | `user` `system` | system = jobs, webhooks |
| `PassState` | `free` `in_use` `blocked` | D23 |
| `PassBlockedReason` | `not_returned` `lost` | D23 |
| `AlertType` | `visit_arrived` `visit_late` `unscheduled_arrival` `passes_full` `pass_not_returned` `eod_open_items` | |
| `AlertSeverity` | `info` `warning` `critical` | arrived=info; late/unscheduled/not_returned/eod=warning; passes_full=critical |
| `ContactOutcome` | `running_late` `not_reachable` `withdrawn` `agreed_earlier_slot` `declined_earlier_slot` `other` | W6.3 / E13 |
| `UnscheduledStatus` | `pending_ta` `added` `linked` `turned_away` | D13/D25 |
| `EmailKind` | `invite` `updated_invite` `reschedule` `cancellation` | |
| `EmailStatus` | `queued` `sending` `sent` `delivered` `bounced` `complaint` `failed` | |
| `ImportBatchStatus` | `previewed` `committed` `discarded` `expired` | |
| Gate `GateTab` (query param of `GET /gate/visits`) | `ready_queue` `waiting` `inside` `expected_next_hour` `stepped_out` `all` | §7.2 of requirements. Clients derive tabs from `GET /gate/snapshot`; the endpoint stays for parity and tests (R10) |
| Gate `GateAction` (in DTO `actions[]`) | `arrive` `admit` `exit` `step_out` `left_before_admit` | |
| Admit block reason | `not_ready` `pool_full` `null` | `GateVisitDTO.admitBlockedReason` |
| `PassOutcome` (Prisma enum `PassOutcome`; body of exit, step-out, close-open; `Visit.passOutcome`) | `returned` `not_returned` `lost` | R2. `returned` → pass `free`; `not_returned` / `lost` → pass `blocked` with that `blockedReason` |

---

## 5. State machine

### 5.1 Visit transition table (single implementation: `scheduling/visit-state-machine.ts`)

"Now" = server clock, "today" = IST date. Every transition runs in one DB transaction that: performs a **conditional UPDATE** (`WHERE id=? AND status=<from> [AND version=?]`, 0 rows ⇒ re-read and return the precise error), bumps `version`, writes `VisitEvent` (actor, device, `occurredAt`, `backEntered`). **`transition()` publishes no events and never writes `Pass`** (R4): the caller (gate, coordination, admin), inside the same open transaction, runs `PassService` (allocate/release/block, each with an explicit `at` timestamp, no SQL `now()`, so tests can freeze time) and appends the domain events to the after-commit queue (§1.4). `occurredAt` defaults to now; gate actions may supply it (S12).

Named ops (`VisitsService.transition(tx, visitId, op, ctx)`): `arrive` (T1/T2), `admit{passNumber,occurredAt,backEntered,expectedVersion}` (T3), `exit` (T4, T14), `step_out` (T5), `left_before_admit` (T6), `no_show` (T7), `no_show_undo` (T8), `cancel` (T9), `unscheduled_add` (T11), `unscheduled_link` (T12), `correct{set,reason}` (T15), `pull_forward`, `ready_mark`, `ready_clear`, `late_flag`. Reschedule (T10) runs inside scheduling (new visit via `createVisitTx`; old visit marked `rescheduled`) under the same table.

| # | From → To | Endpoint | Actor | Preconditions | Side effects | Emits |
|---|---|---|---|---|---|---|
| T1 | `scheduled` → `arrived_waiting` | `POST /gate/visits/:id/arrive` | S | `visitDate = today`; (if via scan) QR valid; early arrival allowed (E1) | `arrivedAt`, `firstArrivedAt` (if null), `ready` untouched; `late` untouched | `visit.arrived` |
| T2 | `stepped_out` → `arrived_waiting` | same | S | `visitDate = today` | `arrivedAt = now`, `steppedOutAt` kept, `ready=false` already (D22) — TA must re-mark | `visit.arrived` (`reEntry`) |
| T3 | `arrived_waiting` → `inside` | `POST …/admit` | S | **§5.2 admit preconditions** | `admittedAt`, `firstAdmittedAt` (if null), `passNumber`, `Pass`→`in_use`, `totalWaitSec += admittedAt−arrivedAt`, `ready=false` | `visit.admitted`, `pass.state_changed`, `pass.pool_changed` |
| T4 | `inside` → `exited` | `POST …/exit` | S | `visitDate = today` (earlier days → T14/T15); body `passOutcome: returned\|not_returned\|lost` (required, R2) | `exitedAt`, `totalInsideSec += exitedAt−admittedAt`, `passOutcome`; pass → `free` if `returned` (audit `pass.released`), else `blocked(not_returned\|lost)` (`not_returned` and `lost` block the pass; **one** `pass.blocked` AuditLog row carrying the reason, plus the visit event, GATE-Q12) | `visit.exited`, `pass.state_changed`, `pass.pool_changed` |
| T5 | `inside` → `stepped_out` | `POST …/step-out` | S | `visitDate = today`; body `passOutcome` (as T4) | `steppedOutAt`, `totalInsideSec +=`, `passOutcome`, **`ready=false`** (D22), pass released/blocked as T4 | `visit.stepped_out`, `pass.*` |
| T6 | `arrived_waiting` → `exited` (left before admit) | `POST …/left-before-admit` | S | `visitDate = today` | `exitedAt`, `leftBeforeAdmit=true`, `totalWaitSec +=`, `ready=false` | `visit.left_before_admit` |
| T7 | `scheduled` → `no_show` | `POST /visits/:id/no-show` | T | `late = true`; `visitDate = today` | `noShowAt`, `ready=false`; QR left valid but gate refuses arrive (409 `INVALID_TRANSITION`) | `visit.no_show_confirmed` |
| T8 | `no_show` → `scheduled` (undo, E9) | `POST /visits/:id/no-show/undo` | T | `reason` ≥ 5 chars mandatory; `visitDate = today` (earlier ⇒ Admin correction) | `noShowAt=null`; `late` stays; event reason | `visit.no_show_undone` |
| T9 | `scheduled` → `cancelled` | `POST /visits/:id/cancel` | T | status **must be** `scheduled` (D24); `If-Match` | `cancelledAt`, `cancelReason`, `ready=false`, `qrInvalidatedAt=now`; cancellation email | `visit.cancelled` |
| T10 | `scheduled`/`no_show` → `rescheduled` | `POST /visits/:id/reschedule` | T | new `visitDate ≠ old` and ≥ today; duplicate check on new date (D21); `If-Match` | **creates new visit** (status `scheduled`, new `qrToken`, `rescheduledFromId`=old, carries candidate/requirement/panel/notes); old: `qrInvalidatedAt`, `ready=false`; reschedule email for new visit | `visit.rescheduled` |
| T11 | `unscheduled_arrival` `pending_ta` → `added` | `POST /unscheduled-arrivals/:id/resolve {action:"add_to_today"}` | T | `requirementId` required; `slotStart` defaults to `recordedAt` (minute-truncated) | creates `Candidate` (or reuses by email/phone; **never an anonymised row**, ADMIN-Q14) + `Visit(source=unscheduled, status=arrived_waiting, arrivedAt=firstArrivedAt=recordedAt, inviteStatus=not_applicable)` | `unscheduled.resolved`, `visit.arrived` |
| T12 | `pending_ta` → `linked` | same `{action:"link_visit", linkVisitId}` | T | match must be: today `scheduled` (→ arrive), today `no_show` (→ undo no-show then arrive), or other-date `scheduled`/`no_show` (→ T10 reschedule to today, new visit created already `arrived_waiting`) | arrival timestamps = `recordedAt`; `UnscheduledArrival.resolvedVisitId` set; `VisitEvent unscheduled_linked`; the response returns the resulting **today** visit (for an other-date match: the new visit, R11) | `unscheduled.resolved`, `visit.arrived` |
| T13 | `pending_ta` → `turned_away` | same `{action:"turn_away", reason?}` | T | — | no Visit created | `unscheduled.resolved` |
| T14 | `inside`/`stepped_out` → `exited` (EOD close, today) | `POST /gate/visits/:id/close-open` | S, A | `visitDate = today`; body `exitedAt`, `reason` (mandatory), `passOutcome` (**required when the visit is `inside`**, R2/L1); a past-day visit ⇒ 409 `VISIT_NOT_TODAY` for S and A (Admin uses T15, L9) | as T4 with `exitedAt` back-entered (`backEntered=true`), writes `Visit.passOutcome` (L1); runs through `transition()` op `exit` with VisitEvent type `eod_closed` (L7) | `visit.exited`, `pass.*` |
| T15 | any → any (admin correction, R13) | `POST /admin/visits/:id/correct` | A | op `correct{set, reason}`; `reason` ≥ 10 chars; `rescheduled` visits **cannot** be corrected (**422 `CORRECTION_INVALID`**, ADMIN-Q1; `rescheduled` is never a source or target status); every supplied **event** timestamp (arrived, admitted, stepped-out, exited…) must be ≤ now and fall on the visit date, whereas a corrected `slotStart` must be on the visit date but **may be later than now** (it is a plan, ADMIN-Q5); `visitDate` cannot be changed (use Reschedule); after a slot correction `late` is recomputed; from→to rules (ADMIN-Q7): moving **to `inside`** needs a free active `passNumber` (else 422 `CORRECTION_INVALID`) and clears `exitedAt`; moving **away from `inside`** needs `passOutcome` and releases or blocks the pass; moving **to `exited`** needs `exitedAt`; `passOutcome` when no pass is released → 422; correcting to the stored value is a no-op (PD R5); resulting row must satisfy invariants I1–I6 (below); `If-Match` | recorded as a `corrected` `VisitEvent` with original values in `data.before/after`; does **NOT** set `backEntered` (reserved for paper-fallback back-entry); pass side-effects obey §5.2 (`in_use` result requires free pass + pool capacity) | `visit.corrected` |
| — | slot edit (not a status change) | `PATCH /visits/:id` / `POST /visits/:id/pull-forward` | T | status `scheduled`, same `visitDate` (a PATCH moving `slotStart` to another date → 422 `VALIDATION_ERROR`, "use Reschedule", SCHED-Q15) | recompute `late` (JOBS-Q6): if `now < newSlotStart + grace` then `late=false`; raising grace does **not** clear flags already set; pull-forward: new slot must be earlier than old **and ≥ now**; a `ready` target is rejected (409 `INVALID_TRANSITION`); `slotEnd < slotStart` → 422; a slot outside office hours is allowed (UI warning, COORD-Q4/SCHED-Q14) | `visit.updated` / `visit.pulled_forward` |
| — | ready flag | `POST`/`DELETE /visits/:id/ready` | T | status ∈ {`scheduled`,`arrived_waiting`}, `visitDate = today`; no-op if already in that state (`DELETE /ready` on a visit that is not Ready → 200 unchanged, COORD-Q2) | `ready`, `readyAt=now` (reset on each mark), `readyById`; `ready_marked`/`ready_cleared` event | `visit.ready_changed` |
| — | `late` flag | job `late-check` | system | status `scheduled`, `late=false`, `now ≥ slotStart + graceMinutes`, **only on office days and only for visits dated today (IST); a threshold that falls after midnight never flags** (COORD-Q17) | `late=true`, `lateAt`, event `late_flagged` | `visit.late_flagged` |
| — | contact note (not a status change) | `POST /visits/:id/contact-notes` | T | any status except an anonymised candidate (409 `INVALID_TRANSITION{reason:"ANONYMISED"}`; existing notes are listed as "[removed]", COORD-Q6) | inserts `ContactNote`, **bumps `Visit.version`**, `VisitEvent contact_noted` | `visit.contact_noted` (→ `visit.upsert`) |

**Not allowed (return 409 `INVALID_TRANSITION` with `details.status`)**: cancel after arrival (D24); arrive on `no_show`/`cancelled`/`rescheduled`/`inside`/`exited`; admit from anything but `arrived_waiting`; Security transitions on non-today visits. (Correction of a `rescheduled` visit is **not** this error: it is 422 `CORRECTION_INVALID`, ADMIN-Q1.) Precedence for no-show (COORD-Q3): 404 → `VISIT_NOT_TODAY` → `INVALID_TRANSITION{status}` → `INVALID_TRANSITION{not_late}`.

**Invariants (DB CHECKs + service asserts), used by corrections:** I1 `inside` ⇒ `admittedAt`, `passNumber` set, `exitedAt` null and the pass is held by this visit. I2 `arrived_waiting` ⇒ `arrivedAt` set. I3 `exited` ⇒ `exitedAt` set and no pass held. I4 timestamps monotonic: `firstArrivedAt ≤ firstAdmittedAt ≤ exitedAt`. I5 `ready` only in `scheduled`/`arrived_waiting`. I6 `leftBeforeAdmit` ⇒ `exited` and `firstAdmittedAt` null.

Gate action availability (`GateVisitDTO.actions`): `scheduled`→[`arrive`]; `stepped_out`→[`arrive`]; `arrived_waiting`→[`admit`(only if `admitBlockedReason=null`), `left_before_admit`]; `inside`→[`exit`,`step_out`]; others→[].

### 5.2 Admit preconditions and atomic pass allocation (N3, E8, F-G4, D30)

**All must hold at the instant of admit** (checked inside one transaction):
1. `visit.status = 'arrived_waiting'`; 2. `visit.ready = true`; 3. `visit.visitDate = today`; 4. optional `If-Match` version matches; 5. `passNumber` ∈ active pass numbers; 6. that pass `state='free'`; 7. `count(Pass WHERE state='in_use') < N` where `N = cardinality(Settings.passNumbers)` (S7 / E8).

```sql
BEGIN;                                              -- Prisma interactive $transaction, READ COMMITTED
SELECT pg_advisory_xact_lock(7301);                 -- PASS_POOL_LOCK: serialises concurrent admissions (count check is otherwise racy)

UPDATE "Visit"
   SET status='inside', "admittedAt"=$at, "firstAdmittedAt"=COALESCE("firstAdmittedAt",$at),
       "passNumber"=$pass, ready=false,
       "totalWaitSec"="totalWaitSec" + GREATEST(0, EXTRACT(EPOCH FROM ($at-"arrivedAt"))::int),
       "backEntered"="backEntered" OR $back, version=version+1, "updatedAt"=now()
 WHERE id=$visit AND status='arrived_waiting' AND ready=true AND "visitDate"=$today
   AND ($version::int IS NULL OR version=$version)
RETURNING *;                                        -- 0 rows → ROLLBACK; re-read: INVALID_TRANSITION | NOT_READY_TO_ADMIT | VISIT_NOT_TODAY | VERSION_CONFLICT

UPDATE "Pass"
   SET state='in_use', "currentVisitId"=$visit, "assignedAt"=$at, "stateChangedAt"=$at, version=version+1
 WHERE number=$pass AND active AND state='free'
   AND (SELECT count(*) FROM "Pass" WHERE state='in_use')
       < (SELECT cardinality("passNumbers") FROM "Settings" WHERE id=1)
RETURNING number;                                   -- 0 rows → ROLLBACK; classify: PASS_INVALID | PASS_BLOCKED | PASS_IN_USE | POOL_FULL

INSERT INTO "VisitEvent" … ;  INSERT INTO "AuditLog" … (pass.assigned);
COMMIT;
```
* Two guards admitting simultaneously: the advisory lock serialises them; the second sees the updated `in_use` count and fails with `POOL_FULL` or `PASS_IN_USE`. `Pass.currentVisitId` is `UNIQUE`, so a visit can never hold two passes, and `state='free'` guard prevents two visits holding one pass.
* **`at` parameter (R6):** every `PassService` method takes an explicit `at` timestamp for `assignedAt`/`stateChangedAt` (no SQL `now()`), so tests can freeze time. Raw SQL must still set `"updatedAt"` where the table has one and quote camelCase columns.
* **Release (T4/T5/T6/T14)** needs no pool lock: `UPDATE "Pass" SET state=CASE WHEN $outcome='returned' THEN 'free' ELSE 'blocked' END, "blockedReason"=CASE WHEN $outcome='returned' THEN NULL ELSE $outcome::"PassBlockedReason" END, "currentVisitId"=NULL, "stateChangedAt"=$at WHERE "currentVisitId"=$visit AND state='in_use'` where `$outcome` is the `PassOutcome` (`not_returned` and `lost` block the pass) (0 rows on `inside` ⇒ data corruption ⇒ 500 + alert in logs). T6 (left before admit) holds no pass, so no release.
* **Pass free count** shown to UI: `passesFree = max(0, min(count(free ∧ active), N − count(in_use)))`; `passesTotal = N`; also `passesInUse`, `passesBlocked`.
* **Settings change (E8):** `PUT /admin/settings` (strict full body, R14: pass numbers 1–9999, ≤ 200 entries, no duplicates) with new `passNumbers` runs `PassService.syncPassNumbers(tx)` under the same advisory lock: new numbers → insert `free`; removed numbers → `active=false` (an `in_use`/`blocked` removed pass stays until returned/unblocked; it never becomes free-and-active again); **re-adding a removed number that still exists reactivates the same pass row and keeps its state and holder** (ADMIN-Q13). Lowering N below current `in_use` is allowed; admissions blocked by precondition 7 until count drops.
* Admin unblock: `blocked → free` (`POST /admin/passes/:n/unblock`); Security may only block (`free → blocked(lost|not_returned)`) or exit / step out / close-open with `passOutcome ∈ {not_returned, lost}`.

### 5.3 Unscheduled arrival resolution (D13, D25, S1)
1. While Security types name/phone, `GET /gate/match?q=` returns matching visits (today + other dates, limited fields). Pick **today's `scheduled`** visit ⇒ normal T1 (no unscheduled record). Anything else ⇒ `POST /unscheduled-arrivals` creates `UnscheduledArrival(pending_ta, suspectedVisitId?)`; event `unscheduled.recorded` ⇒ alert `unscheduled_arrival`. When a QR scan fails with `QR_WRONG_DATE` / `QR_INVALIDATED` / `QR_CANCELLED`, the error `details` (`visitId, candidateName, visitDate, slotStart, phoneLast4`, R3) let the gate prefill the unscheduled form with `suspectedVisitId`.
2. TA opens `GET /unscheduled-arrivals/:id/matches` (all possible matches by phone/email-like/name trigram, any date) and resolves via T11/T12/T13. Security can never admit an unscheduled person (anti-goal 1.4): the new Visit appears `arrived_waiting` with `ready=false` until TA marks ready.

---

## 6. REST API catalogue

### 6.1 Conventions
| Topic | Rule |
|---|---|
| Base | `/api/v1`, JSON (`application/json; charset=utf-8`), HTTPS only (HSTS). Health is served **outside** `/api/v1`: `GET /api/health` (liveness) and `GET /api/health/ready` (DB + `HEALTH_CONTRIBUTORS`, e.g. pg-boss), public, unversioned (R5). |
| Auth | Cookie `ivm_sid` (httpOnly, Secure, `SameSite=Strict`, path `/`). Mutations additionally require header `X-Requested-With: ivm` and a same-origin `Origin` (CSRF); a CSRF rejection is **403 `FORBIDDEN` with `details.reason:"csrf"`**, is not a failed login and is not audited (GATE-Q10/AUTH-Q4). Default-deny: every route needs `@Roles()` or `@Public()`. |
| Order of checks (PD R1) | On every request: 401 session → 400 `DEVICE_ID_REQUIRED` (Security only) → 403 role → 404 unknown/malformed id → 428 missing `If-Match` → 422 body/query validation → 412 stale version → 409 business rule. |
| Device | Header `X-Device-Id` (client-generated, stored in localStorage/IndexedDB) on every request, format `^[A-Za-z0-9-]{8,64}$` (a 36-char UUID fits; PD R8); **required** for `security` (400 `DEVICE_ID_REQUIRED`); for TA/Admin it is optional and a malformed value is **ignored**, not rejected. A Security session must match its `X-Device-Id` on **every** request (R12): a mismatch is **401 `UNAUTHENTICATED`** (not 403), the real session is **not** revoked, and an `auth.device_mismatch` AuditLog row is written (throttled to 1/min/session; AUTH-Q10). Persisted in `Session`, `VisitEvent`, `AuditLog` (N7). |
| Success envelope | `{ "data": <object\|array>, "meta"?: {…} }`; `201` on create (+`Location`), `202` on async accept, `204` no body (logout). |
| Error envelope | `{ "error": { "code": "VERSION_CONFLICT", "message": "…", "details"?: {…}, "requestId": "…", "current"?: <resource> } }`. `details` for validation: `[{path, message}]`. `current` returned with `VERSION_CONFLICT` so the UI can merge. Codes in §6.8. |
| IDs / enums | UUID strings; enum values per §4. |
| Dates & times | `visitDate`: `YYYY-MM-DD` (IST). Timestamps in responses: ISO-8601 **with `+05:30` offset** (`2026-12-12T10:00:00+05:30`). Inputs: any ISO-8601 with offset; **offset-less values are interpreted as IST**. Query params `date`, `dateFrom`, `dateTo` = `YYYY-MM-DD`; range params (`dateFrom`/`dateTo`, audit `from`/`to`) are **inclusive IST days** (a 366-day limit counts inclusive days); accepted date range 2000-01-01 to today + 366 days, outside → 422 (REPORTING-Q2). **Durations** are returned as seconds; UIs display them rounded to the nearest minute (`36m`, `1h 12m`, `<1m`, never seconds; PD R10). Server runs with `TZ=Asia/Kolkata`; DB stores UTC. **Live durations (R11):** every DTO that carries live durations (`waitSeconds`, `insideSeconds`) includes `asOf` (server time, `+05:30`); clients extrapolate as `seconds + (now − asOf)`. |
| Pagination (PD R4) | Offset: `page` (≥1, default 1), `pageSize` (default **25**, max **100**; `/reports/visits` and the audit/export-style feeds: default 50, max 200) → `meta:{page,pageSize,total}`. `page`/`limit` < 1 or non-numeric → 422; a page past the last → 200 with an empty list. Cursor (audit, events): `cursor`, `limit` (audit: 1–200, default 50) → `meta:{nextCursor}` present only when more rows exist; a cursor reused with different filters → 422 `INVALID_CURSOR`; audit feed sorts `at desc` with keyset `(at, source, id)`. Sort: `sort=field` (asc) / `-field` (desc) from an allow-list per endpoint; **NULLs sort last in both directions**. Alerts: `limit` 1–50, default 20. |
| Filtering | Enum filters accept comma lists (`status=scheduled,arrived_waiting`); flags are separate booleans (`late=true`, `ready=true`). `q` = partial case-insensitive match on name/phone/email (trimmed, 2–64 chars, 1 char → 422; `%` and `_` are literal; the phone clause applies only when `q` has ≥ 2 digits). |
| Optimistic locking (O22/S8) | Every resource DTO has `version`. Clients send `If-Match: "<n>"` or `W/"<n>"` (PD R3). Missing where required → `428 PRECONDITION_REQUIRED`; `*`, unquoted, empty or non-numeric → 422; stale → `412 VERSION_CONFLICT` (+`current`). A save that changes nothing → 200 with current data, **no version bump, no audit row, no event** (PD R5). Responses carry `ETag: "<version>"`. List/snapshot endpoints support `If-None-Match` weak ETag → `304` (used by polling fallback). |
| Idempotency | See §6.7. |
| Rate limits (PD R6) | `@nestjs/throttler`, 429 `RATE_LIMITED` + `Retry-After`. Default 300/min/user; login 20/min/IP; gate scan + search 120/min/user; sensitive writes (user create/reset/unlock, change-credential, unlock-screen) 10/min/user; exports 6/min/user **shared** across the three export routes (≤ 2 concurrent per process); admin routes 60/min/user, manual retention run 2/min; invite resend 1/min/visit. A 429 is **not** a failed login and is **not** audited (it is logged). |
| Validation (PD R2/R9) | Zod; **unknown keys in a body → 422 `VALIDATION_ERROR`** (`strict()`); unknown **query** params ignored, a known param with a bad value → 422; a malformed id in the path (not a UUID / not an integer) → **404 `NOT_FOUND`**; text fields trimmed, whitespace-only counts as empty; a missing body on `{}`-bodied routes is treated as `{}`; emails lowercased. **Phones (MVP: India only):** a 10-digit mobile starting 6–9, optionally prefixed `+91`, `0091` or `0`, spaces and dashes stripped, stored as E.164 `+91…`; anything else → 422. Same rule in UI and API. |
| Visibility | Security-role responses use `GateVisitDTO` (no email, notes, invite status, full phone of **scheduled candidates** — only `phoneLast4`, E4). TA/Admin use `VisitDTO`. A **walk-in** (`UnscheduledArrivalDTO`) is shown to Security with the name and phone **as the guard entered them** (REALTIME-Q5). Walk-ins are never rows in the dashboard visit table (REPORTING-Q11). |

### 6.2 DTO shapes (binding field names)

`VisitDTO` (T,A): `id, version, visitDate, slotStart, slotEnd, status, source, late, lateAt, ready, readyAt, backEntered, leftBeforeAdmit, candidate{id,name,email,phone}, requirement{id,code,title}, panelText, notes, inviteStatus, passNumber (last), currentPassNumber (holder or null), passOutcome (`returned|not_returned|lost|null`), firstArrivedAt, arrivedAt, firstAdmittedAt, admittedAt, steppedOutAt, exitedAt, waitSeconds (live: totalWaitSec + running), insideSeconds (live), asOf (server time the live durations were computed at), noShowAt, cancelledAt, cancelReason, rescheduledFromId, rescheduledToId, lastContactOutcome, unscheduledArrivalId, updatedAt`.

`GateVisitDTO` (S; also T,A on `/gate/*`): `id, version, visitDate, slotStart, status, source, late, ready, readyAt, candidateName, phoneLast4, requirementTitle, passNumber (current holder or null), arrivedAt, admittedAt, steppedOutAt, backEntered, waitSeconds, asOf, actions: GateAction[], admitBlockedReason`.

`PassSummary`: `{ total (N), inUse, free, blocked }`. `PassDTO`: `{ number, active, state, blockedReason, holder?: {visitId, candidateName}, stateChangedAt, version }`.

`Counters` (per `date`, computed by `reporting`): `scheduled` (non-cancelled/rescheduled, source≠unscheduled), `arrived` (firstArrivedAt not null), `waiting` (`arrived_waiting`), `waitingReady`, `inside`, `steppedOut`, `left` (`exited`, includes left-before-admit), `leftBeforeAdmit`, `noShow`, `late` (status `scheduled` ∧ late — outstanding), `lateTotal` (late=true any status), `cancelled`, `unscheduledPending`, plus `computedAt`.

`AlertDTO`: `id, type, severity, requiresAck, visit?: {id,candidateName,requirementTitle,slotStart}, unscheduledArrivalId?, passNumber?, payload, createdAt, resolvedAt, resolvedReason, acknowledgedAt, acknowledgedBy?: {id,displayName}, version`. `payload` per `type` (R11). `Alert.payload` in the database stores **only ids and non-PII values**; `candidateName`, `name` and `phoneLast4` in `AlertDTO.payload` are **read-time projections** added when the DTO is built (L8):

| `type` | `payload` |
|---|---|
| `unscheduled_arrival` | `{unscheduledId, name, phoneLast4}` |
| `passes_full` | `{since, inUse, total}` |
| `pass_not_returned` | `{passNumber, visitId}` (raised only when an exit / step-out / close-open outcome is `not_returned`; never for `lost`, L8, and **never for a free pass blocked manually** by the guard, COORD-Q7) |
| `eod_open_items` | `{date, count, kind: 'eod' \| 'carryover'}` (L8); titles "End of day: N open items" (`eod`) / "Carried over: N open items from earlier days" (`carryover`), COORD-Q8 |
| `visit_late` / `visit_arrived` | `{visitId, candidateName, slotStart}` |

`UnscheduledArrivalDTO`: `id, version, visitDate, name, phone, note, status, suspectedVisitId, recordedAt, recordedBy{id,displayName}, resolvedVisitId`. Used by `snapshot.unscheduledPending`, `GET /unscheduled-arrivals` and the `unscheduled.upsert` event.

`AuditFeedRow` (AUDIT-Q3): `source` (`audit_log` \| `visit_event`), `id`, `at` (= `recordedAt` for `visit_event` rows), **nested `actor: {kind, id, displayName, role}`** plus a flat convenience `actorName` (same value as `actor.displayName`; **"Former user"** for an anonymised staff user, AUDIT-Q14), `deviceId`, `action`, `entityType`, `entityId`, `before`, `after`, `reason`, and an allow-listed non-personal `meta` (export filters and row count, retention counts and trigger, revoke reason, bulk-ack flag; AUDIT-Q1). There are no flat `actorKind` / `actorId` / `actorRole` fields (R11 superseded).

### 6.3 Auth, users (modules `auth`, `users`)

| Endpoint | Module | Roles | Request → Response | Errors |
|---|---|---|---|---|
| `POST /auth/login` | auth | public | `{username, secret}` (R12: one field for password or PIN; the server knows the account type; **no mode toggle and no login-mode endpoint**, to avoid user enumeration) → `{data:{user{id,username,displayName,role,mustChangeCredential}, session{expiresAt, idleLockMinutes?}}}` + cookie | 401 `INVALID_CREDENTIALS` (`details.attemptsRemaining`; same shape and timing for an unknown username, L10, and for a wrongly formatted username, AUTH-Q3: no format oracle; median timing of unknown vs known within 20 %, AUTH-Q6), 423 `ACCOUNT_LOCKED` (`details.retryAfterSeconds` + `Retry-After` header), 403 `ACCOUNT_DEACTIVATED`, 429 |
| `POST /auth/logout` | auth | * | → 204; revokes session | — |
| `GET /auth/me` | auth | * (also when locked) | → `{user, session{expiresAt, locked, idleLockMinutes}}` | 401 |
| `POST /auth/lock` | auth | S | → 204 (sets `lockedAt`); called by the client's idle timer (and manually); the server idle sweep is the backstop. **Security sessions only** (REALTIME-Q11). On an already locked session: 200, no change (idempotent, AUTH-Q9). Audit `auth.session_locked` with `meta.reason` = `manual` \| `idle` | — |
| `POST /auth/unlock` | auth | S | `{secret}` (the session user's PIN) → 204; counts toward lockout (a malformed secret → 401 `INVALID_CREDENTIALS`, counted, AUTH-Q7) | 401 `INVALID_CREDENTIALS` (`details.attemptsRemaining`), 423 `ACCOUNT_LOCKED` (`details.retryAfterSeconds` + `Retry-After`) |
| `POST /auth/activity` | auth | S | → 204; bumps `lastActivityAt` (client sends on touch, ≤1/min) | 423 `SESSION_LOCKED` |
| `POST /auth/change-credential` | auth | T,A | `{currentSecret, newSecret}` → 204; policy: password 10–128 chars with at least one non-space character; secrets are **not trimmed** (AUTH-Q12). **Revokes all OTHER sessions of the user and keeps the current one** (AUTH-Q2; audit `auth.session_revoked`). **Security cannot change its own PIN** (Admin resets it, `mustChangeCredential` is always `false` for Security) | 422, 401, 403 `FORBIDDEN` (Security) |
| `GET /users` | users | A | `?role&active&q&page&sort` → `UserDTO[]` (`id,username,displayName,role,active,lockedUntil,lastLoginAt,version`); paging per PD R4 (25/100, `-field` desc, null `lastLoginAt` last); `q` trimmed, empty = no filter, `%` `_` literal | — |
| `POST /users` | users | A | `{username,displayName,role}` (username `^[a-z0-9._-]{3,32}$`, looked up case-insensitively; a bad format → 422, AUTH-Q3) → 201 `{user, initialCredential}` (server-generated, shown **once**; staff get `mustChangeCredential=true`) | 409 `USERNAME_TAKEN`, 422 |
| `GET /users/:id` | users | A | → `UserDTO` | 404 |
| `PATCH /users/:id` | users | A | `{displayName?, role?}` + `If-Match` → `UserDTO`. Security ↔ staff (`ta`/`admin`) role switches are rejected (R12). A TA ↔ Admin role change **revokes that user's sessions** (emits `user.role_changed {userId, from, to}`; auth revokes with reason `role_changed`, AuditLog `auth.session_revoked`; AUTH-Q14/USERS-Q10). A PATCH with unchanged values → 200, no bump/audit/event (PD R5); PATCH on a deactivated user is allowed. **Self-action:** a role change on yourself → 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (USERS-Q5) | 412, 409 `LAST_ADMIN`, 409 `INVALID_TRANSITION` (`SELF_ACTION`), 422 `VALIDATION_ERROR` (role switch across Security/staff) |
| `POST /users/:id/reset-credential` | users | A | → `{initialCredential}`; emits `user.credential_reset {userId}`; auth listens and revokes that user's sessions (AuditLog `auth.session_revoked`). On your own user → 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (change your own password via change-credential). Two racing resets: the last write wins, both are audited. Rate limit 10/min | 404, 409 (`SELF_ACTION`) |
| `POST /users/:id/unlock` | users | A | → `UserDTO` (clears lockout); on a user who is not locked → 200, no change, no audit row (PD R5). Audit `user.unlocked` may carry `before.failedAttempts` (a count, allow-listed, AUDIT-Q11) | 404 |
| `POST /users/:id/deactivate` / `/activate` | users | A | → `UserDTO`; deactivate revokes sessions; deactivate on your own user → 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`; activate does **not** change a lock (USERS-Q11) | 409 `LAST_ADMIN`, 409 (`SELF_ACTION`) |

### 6.4 Scheduling and invites

| Endpoint | Module | Roles | Request → Response | Errors |
|---|---|---|---|---|
| `GET /requirements` | scheduling | T,A | `?active=true\|false\|all&q&page` → `RequirementDTO[]` (`id,code,title,hiringManager,panelText,active,version`); "Show archived" off = active only, on = `active=all` (SCHED-Q13) | — |
| `POST /requirements` | scheduling | T,A | `{code,title,hiringManager?,panelText?}` → 201; `code` matches `^[A-Z0-9._-]{2,40}$`, is upper-cased and **immutable after create** (R7; a PATCH containing `code` → 422 `VALIDATION_ERROR`, SCHED-Q1); `hiringManager` ≤ 150, `panelText` ≤ 200 | 409 `CODE_TAKEN` |
| `GET /requirements/:id` · `PATCH /requirements/:id` | scheduling | T,A | PATCH needs `If-Match`; `code` is not patchable | 412 |
| `POST /requirements/:id/archive` / `/unarchive` | scheduling | T,A | → `RequirementDTO` (archived blocks new visits only) | — |
| `GET /visits` | scheduling | T,A | `?date\|dateFrom&dateTo&requirementId&status&late&ready&inviteStatus&q&sort&page` → `VisitDTO[]`; an invalid `sort`/`status`/date → 422; `dateFrom` without `dateTo` is allowed (open-ended; SCHED-Q12) | 422 |
| `GET /schedule/day` | scheduling | T,A | `?date` → `{date, groups:[{requirement, visits:VisitDTO[] (slot order)}]}` (F-S5); returns **all statuses**, the UI filters (R7) | — |
| `POST /visits` | scheduling | T,A | `{candidate{name,email,phone}, requirementId, visitDate, slotStart, slotEnd?, panelText?, notes?}` → 201 `VisitDTO` (status `scheduled`, `inviteStatus=pending`, QR generated, invite queued via event). The candidate is matched by **e-mail only**; the visit date must be an office day and the slot must fall within office hours (R7); e-mail required (A5); limits: `panelText` 200, `notes` 1000, e-mail 254 (SCHED-Q8); phone per PD R9; `Visit.phoneE164` + `uq_visit_date_phone` make parallel creates with the same normalised phone fail with 409 (SCHED-Q6) | 409 `DUPLICATE_VISIT` (`details.existingVisitId`), 409 `REQUIREMENT_ARCHIVED`, 422 `VISIT_DATE_INVALID` (not an office day / outside office hours / past) |
| `POST /visits/duplicate-check` | scheduling | T,A | `{email?, phone?, visitDate, excludeVisitId?}` → `{duplicates:[{visitId,status,slotStart}]}` (F-S4); `excludeVisitId` omits that visit (edit/reschedule forms, R7) | — |
| `GET /visits/:id` | scheduling | T,A | → `VisitDTO` | 404 |
| `GET /visits/:id/events` | scheduling | T,A | cursor → `VisitEventDTO[]` (type, from/to, occurredAt, recordedAt, actor{id,displayName,role}, deviceId, backEntered, reason, data) | — |
| `PATCH /visits/:id` | scheduling | T,A | `{candidate{name?,email?,phone?}, requirementId?, slotStart?, slotEnd?, panelText?, notes?, notifyCandidate?}` + `If-Match`; slot/email/requirement only while `scheduled` & same date (a `slotStart` on another date → 422 `VALIDATION_ERROR`, "use Reschedule", SCHED-Q15); `panelText`/`notes` any status; candidate name/phone belong to the **candidate**, so a PATCH changes them on all of that candidate's visits (SCHED-Q7); requirement or candidate edits bump `Visit.version` of every affected visit (REPORTING-Q13); the QR token is unchanged by edits (SCHED-Q5) → `VisitDTO` | 412, 409 `INVALID_TRANSITION`, 409 `DUPLICATE_VISIT` |
| `POST /visits/:id/reschedule` | scheduling | T,A | `{visitDate, slotStart, slotEnd?}` + `If-Match` → 201 `{old: VisitDTO, new: VisitDTO}` (new date must be an office day and the slot within office hours, as for create) | 409 `DUPLICATE_VISIT`, `INVALID_TRANSITION`, 412, 422 `VISIT_DATE_INVALID` |
| `POST /visits/:id/cancel` | scheduling | T,A | `{reason?}` + `If-Match` → `VisitDTO` | 409 `INVALID_TRANSITION` (not `scheduled`) |
| `GET /imports/visits/template` | scheduling | T,A | `?format=csv\|xlsx` → file (columns: `name,email,phone,requirementCode,visitDate,slotStart,slotEnd,panelText,notes`). Format (R7): `visitDate` = IST `YYYY-MM-DD`; `slotStart`/`slotEnd` = `HH:mm`; `phone` per PD R9 (India-only mobile, normalised to E.164). Only comma-separated CSV and `.xlsx` (SCHED-Q4) | — |
| `POST /imports/visits/preview` | scheduling | T,A | multipart `file` (≤2 MB, ≤500 rows) → 201 `{batchId, totalRows, validRows, errorRows, rows:[{rowNumber, status:"valid"\|"invalid"\|"duplicate", errors:[{field,code,message}], data}]}`; a `duplicate` row counts as invalid (in `errorRows`). SCHED-Q4: extra columns ignored with a warning; blank rows skipped and **not** counted in `totalRows`; `rowNumber` = spreadsheet row (header = 1, first data row = 2); Excel time cells and `HH:mm` text both accepted; `errors[].code` ∈ `REQUIRED`, `INVALID_FORMAT`, `DUPLICATE_IN_FILE`, `DUPLICATE_VISIT`, `UNKNOWN_REQUIREMENT`, `PAST_DATE` | 422 `IMPORT_INVALID` (unreadable/bad header; header-only file → `details.reason:"empty_file"`) |
| `GET /imports/visits/:batchId` | scheduling | T,A | → preview again; on a **committed** batch → 200 read-only summary (SCHED-Q9) | 404, 410 `IMPORT_EXPIRED` |
| `POST /imports/visits/:batchId/commit` | scheduling | T,A | `{skipInvalid?: boolean=false}` → 200 `{created, skipped, visitIds[]}` (single tx; `source=import`; each emits `visit.created`) | 409 `IMPORT_HAS_ERRORS` (`details:{invalidRows, validRows}`) when invalid rows exist and `skipInvalid=false`; 410 `IMPORT_EXPIRED` |
| `DELETE /imports/visits/:batchId` | scheduling | T,A | → 204; sets the batch status to `discarded` and nulls `rows` (R7); audit `import.discarded` (AUDIT-Q6). On a **committed** batch → 409 `INVALID_TRANSITION{status:"committed"}`; on an expired, already discarded or unknown batch → 404; discard racing commit: whichever takes the batch lock first wins, the other gets 409 (SCHED-Q9) | 404, 409 |
| `POST /visits/:id/invites/resend` | invites | T,A | → 202 `{emailMessageId}` (only status `scheduled`). `EmailMessage.kind` is `invite` until an invite for the visit has reached `sent` or `delivered`, then `updated_invite` (R8). INVITES-Q1: within 60 s of the last resend → 429 (the throttle wins); after 60 s, if a queued message already exists → 202 with that existing id (no duplicate). An accepted resend that creates a message writes AuditLog `invite.resent`; 429 and coalesced 202 write none | 409 `INVITE_NOT_APPLICABLE`, 429 |
| `GET /visits/:id/invites` | invites | T,A | → `EmailMessageDTO[]` (kind,status,attempts,sentAt,deliveredAt,lastError,bounceType) | — |
| `POST /invites/template/preview` | invites | A | `{inviteSubject?, inviteBody?, …}` → `{subject, html, text}` rendered with sample data. `{{privacyNotice}}` is mandatory in the invite body; all templates share one placeholder set `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`; the cancellation template may use any of them except `{{qrImage}}` (L5, replaces the R8 `{{visitDate}}`/`{{slotStart}}` names). Placeholder whitelist + Zod schema live in `common/`. Placeholders are case-sensitive, spaces inside the braces are tolerated (`{{ date }}` = `{{date}}`); `{{{x}}}`, an unclosed `{{` or an unknown name → 422; invalid `kind` or empty-string field → 422; same limits as the Settings PUT (INVITES-Q5/Q6, ADMIN-Q10) | 422 (unknown placeholder, or invite body without `{{privacyNotice}}`) |
| `POST /webhooks/ses` | invites | public (SNS signature) | SNS envelope (`SubscriptionConfirmation` / `Notification`: Bounce, Complaint, Delivery) → 200. `SNS_VERIFY_SIGNATURE=false` skips only the RSA signature check (topic ARN, cert-URL and SubscribeURL checks always run; the server refuses to boot with it off in production, INVITES-Q3). A Delivery/Bounce/Complaint for a message already `failed` is ignored and logged; Complaint outranks Bounce (INVITES-Q7/Q12). A Delivery emits `visit.upsert` with cause `invite_delivered` and writes no VisitEvent row (INVITES-Q9) | 403 `WEBHOOK_SIGNATURE_INVALID`; 400 `VALIDATION_ERROR` for a missing or unrecognised `x-amz-sns-message-type` (INVITES-Q4) |

No public QR image endpoint: the QR PNG is generated server-side and embedded in the email (CID). QR payload = `IVM1.<qrToken>`.

### 6.5 Gate (module `gate`; `S` = actor; `T,A` read-only unless stated)

| Endpoint | Roles | Request → Response | Errors |
|---|---|---|---|
| `GET /gate/snapshot` | S,T,A | `?date=today` (S: today only; any other date → 403 `FORBIDDEN`) → `{serverTime, date, passes:PassSummary, passList:PassDTO[], visits:GateVisitDTO[], unscheduledPending:UnscheduledArrivalDTO[], settings:{graceMinutes,passTotal}}` (ETag). Gate tabs are derived **client-side** from this snapshot (R10) | 403 (S, other date) |
| `GET /gate/visits` | S,T,A | `?tab=GateTab&q&date` (S: today only; any other date → 403 `FORBIDDEN`, GATE-Q5) → `GateVisitDTO[]` (kept for parity and tests, R10); `ready_queue` ordered `readyAt` asc then `slotStart` asc (W4.2); `expected_next_hour` = `scheduled` with slot in [now, now+60min] **plus late, not-yet-arrived visits** | 403 (S, other date) |
| `POST /gate/scan` | S | `{token}` → `{data: GateVisitDTO}`. `token` is the full decoded QR string `IVM1.<token>`; the server strips the prefix, a bare token is also accepted (R3). A missing/empty `token` → 422 `VALIDATION_ERROR`; a present but badly formed token → 404 `QR_UNKNOWN` (GATE-Q4). An **anonymised** visit has no token, so its scan is `QR_UNKNOWN` (GATE-Q3). Rate limit 120/min/user with search | 404 `QR_UNKNOWN`; 409 `QR_WRONG_DATE` / `QR_INVALIDATED` (`details.reason: "rescheduled"` only) / `QR_CANCELLED` — the three carry `details:{visitId, candidateName, visitDate, slotStart, phoneLast4, canRecordUnscheduled:true}` so the gate can prefill the unscheduled form with `suspectedVisitId` (R3); `QR_UNKNOWN` carries `details.canRecordUnscheduled=true` only |
| `GET /gate/search` | S,T,A | `?q` (≥2 chars, rate limit shared with scan; partial name/phone; today's visits) → `GateVisitDTO[]` incl. `phoneLast4`, requirement, slot (E4) | — |
| `GET /gate/match` | S | `?q` (≥2) → `[{visitId, candidateName, phoneLast4, visitDate, requirementTitle, status}]` today + other dates (D25) | — |
| `POST /gate/visits/:id/arrive` | S | `{occurredAt?}` → `GateVisitDTO` (T1/T2) | 409 `INVALID_TRANSITION`, `VISIT_NOT_TODAY`; 422 `BACKDATE_INVALID` |
| `POST /gate/visits/:id/admit` | S | `{passNumber, occurredAt?}` → `{visit, pass:PassDTO, passes:PassSummary}` (T3, §5.2) | 409 `NOT_READY_TO_ADMIT`, `POOL_FULL` (`details:{free,total}`), `PASS_IN_USE`, `PASS_BLOCKED`, `INVALID_TRANSITION`, `VISIT_NOT_TODAY`; 422 `PASS_INVALID` |
| `POST /gate/visits/:id/exit` | S | `{passOutcome: returned\|not_returned\|lost, occurredAt?}` → `GateVisitDTO` (T4); `not_returned` and `lost` block the pass (R2) | 409, 422 |
| `POST /gate/visits/:id/step-out` | S | `{passOutcome: returned\|not_returned\|lost, occurredAt?}` → `GateVisitDTO` (T5); `not_returned` and `lost` block the pass (R2) | 409, 422 |
| `POST /gate/visits/:id/left-before-admit` | S | `{occurredAt?}` → `GateVisitDTO` (T6) | 409 |
| `POST /gate/visits/:id/close-open` | S,A | `{exitedAt, reason, passOutcome}` → `GateVisitDTO` (T14; `passOutcome` is **required when the visit is `inside`** (it releases the pass); a `stepped_out` visit keeps the outcome recorded at step-out. **Today only** for S and A: a past day returns 409 `VISIT_NOT_TODAY` and Admin uses `/admin/visits/:id/correct` instead, L9) | 409 (`VISIT_NOT_TODAY`, `INVALID_TRANSITION`), 422 |
| `GET /gate/passes` | S,T,A | → `{summary:PassSummary, passes:PassDTO[]}` | — |
| `POST /gate/passes/:number/block` | S,A | `{reason:"not_returned"\|"lost", note?}` → `PassDTO` (only from `free`; audit `pass.blocked`; raises **no** `pass_not_returned` alert, COORD-Q7) | 409 `PASS_IN_USE`, `PASS_BLOCKED` |
| `POST /unscheduled-arrivals` | S | `{name, phone, note?, suspectedVisitId?}` (phone per PD R9) → 201 `UnscheduledArrivalDTO` (`pending_ta`) | 409 `ALREADY_SCHEDULED_TODAY` (`details.visitId`; use scan/arrive instead) |
| `GET /unscheduled-arrivals` | S (today, `pending_ta` only, name+phone), T,A | `?date&status` (S: any date other than today → 403 `FORBIDDEN`, GATE-Q5) → `UnscheduledArrivalDTO[]` | 403 (S) |

### 6.6 Coordination, reporting, admin

| Endpoint | Module | Roles | Request → Response | Errors |
|---|---|---|---|---|
| `POST /visits/:id/ready` | coordination | T,A | `{}` (If-Match optional) → `VisitDTO` | 409 `INVALID_TRANSITION` |
| `DELETE /visits/:id/ready` | coordination | T,A | → `VisitDTO`; on a visit that is not Ready → 200 unchanged (idempotent, COORD-Q2) | 409 |
| `POST /visits/:id/no-show` | coordination | T,A | `{note?}` → `VisitDTO` | 409 `INVALID_TRANSITION` (not scheduled / not late); precedence 404 → `VISIT_NOT_TODAY` → `INVALID_TRANSITION{status}` → `INVALID_TRANSITION{reason:"not_late"}` (COORD-Q3) |
| `POST /visits/:id/no-show/undo` | coordination | T,A | `{reason}` → `VisitDTO` | 409, 422 |
| `GET /visits/:id/pull-forward-suggestions` | coordination | T,A | `?limit=10` → `[{visit: VisitDTO, lastContactOutcome}]`: same `requirementId` (O6), same `visitDate`, `status=scheduled`, `slotStart > thisVisit.slotStart`, not `ready`, ordered `slotStart` asc | 404 |
| `POST /visits/:id/pull-forward` | coordination | T,A | `{slotStart, slotEnd?, replacesVisitId?, notifyCandidate?=false}` + `If-Match` → `VisitDTO`. New slot must be earlier than the current one **and ≥ now**; a `ready` target is rejected; `slotEnd < slotStart` → 422; audit: one `visit.pulled_forward` row plus its VisitEvent (AUDIT-Q8, COORD-Q1/Q4) | 409 `INVALID_TRANSITION`, 422 `SLOT_NOT_EARLIER` |
| `GET /visits/:id/contact-notes` | coordination | T,A | → `ContactNoteDTO[]` | — |
| `POST /visits/:id/contact-notes` | coordination | T,A | `{outcome, etaMinutes?, note?}` → 201 `ContactNoteDTO`; `etaMinutes` is 1–480 (server-validated, R11). Bumps `Visit.version`, emits `visit.contact_noted` ⇒ `visit.upsert` (R1). Note text trimmed (whitespace-only rejected); on an anonymised candidate → 409 `INVALID_TRANSITION{reason:"ANONYMISED"}` (COORD-Q6) | 422, 409 |
| `GET /unscheduled-arrivals/:id/matches` | coordination | T,A | → `[{visit: VisitDTO, matchedOn:["phone"\|"email"\|"name"]}]` (any date) | — |
| `POST /unscheduled-arrivals/:id/resolve` | coordination | T,A | `{action:"add_to_today"\|"link_visit"\|"turn_away", requirementId?, slotStart?, panelText?, linkVisitId?, reason?}` + `If-Match` → `{unscheduled: UnscheduledArrivalDTO, visit?: VisitDTO}`; for `link_visit` to an other-date visit, `visit` is the resulting **today** visit (R11). Unknown `requirementId` / `linkVisitId` → 404; a field not allowed for the chosen action (e.g. `requirementId` with `turn_away`) → 422 (COORD-Q15) | 409 `INVALID_TRANSITION` (not pending), 409 `DUPLICATE_VISIT`, 404, 422 |
| `GET /alerts` | coordination | T,A | `?state=unacked\|open\|all&type&dateFrom&dateTo&page&limit` → `AlertDTO[]` (`open` = unacked ∪ still-unresolved infos); `limit` 1–50 default 20; an inverted date range or bad enum → 422 (COORD-Q11) | 422 |
| `GET /alerts/summary` | coordination | T,A | `?type` → `{unacked: n, byType:{…}}` (the count shown in the "Acknowledge all" dialog comes from the server, COORD-Q14) | — |
| `POST /alerts/:id/ack` | coordination | T,A | `{}` → `AlertDTO` — **idempotent** (already acked ⇒ 200 with current state; first ack wins) | 404 |
| `POST /alerts/ack` | coordination | T,A | `{ids:[…]}` (≤100) **or** `{all:true, type?}` → `{acknowledged:n}`; "Acknowledge all" acts on **all open alerts matching the active type filter**, ignoring pagination (COORD-Q14); audit meta carries a bulk-ack flag | — |
| `GET /dashboard/snapshot` | reporting | T,A | `?date=YYYY-MM-DD` (default today; **any date** from 2000-01-01 to today + 366 days, R10; a **future** date is allowed and shows scheduled visits; `carriedOver`, `passList` current-state data and `passesBlocked` are included **only for today** and `[]` otherwise, REPORTING-Q2) → `{serverTime, date, counters, passes:PassSummary, passList, visits:VisitDTO[], alerts:AlertDTO[] (unacked + the date's), unscheduledPending:UnscheduledArrivalDTO[], settings{graceMinutes}}` (ETag). Past days are read-only and include `cancelled` and `rescheduled` visits | 422 bad date |
| `GET /reports/visits` | reporting | T,A | `?dateFrom&dateTo&requirementId&status&late&q&sort&page` → `VisitDTO[]`. `sort` allow-list: `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds`; default `visitDate desc, slotStart asc` (R9); `pageSize` 1–200, default 50, `page=0` → 422, a page past the last → empty list, nulls last; the 366-day limit counts inclusive days; running waiting/inside intervals are measured **to the request time**, and CSV rows include the status (REPORTING-Q4/Q6) | 422 range > 366 days, 422 unknown sort |
| `GET /reports/metrics` | reporting | T,A | `?dateFrom&dateTo&requirementId` → `{totals:{scheduled,arrived,noShow,noShowRate,late,lateRate,avgWaitSec,maxWaitSec,avgInsideSec,peakPassesInUse,leftBeforeAdmit}, byDay:[{date,…}]}`; formulas in §6.6.1. Rates are fractions 0–1, `null` when the denominator is 0 | 422 |
| `GET /reports/export/visits.csv` | reporting | T,A | same filters → streamed CSV (UTF-8 BOM, IST timestamps, formula-injection-safe); `Content-Disposition: attachment; filename="visits_<from>_<to>.csv"`; the `export.visits_csv` audit row is written **before** streaming (only when streaming actually starts; a 422 or 429 writes none); 6/min/user shared across the three export routes | 422, 429 |
| `GET /reports/export/metrics.csv` | reporting | T,A | → CSV, `filename="metrics_<from>_<to>.csv"`; audited `export.metrics_csv` before streaming | 422, 429 |
| `GET /reports/eod` | reporting | S (today only), T,A | `?date=today` → `{date, inside[], steppedOut[], passesBlocked[], passNotReturned[], scheduledNoArrival[], carriedOver[]}` (W8; section shapes in §6.6.1). T/A: any date (for a date other than today `passesBlocked` and `carriedOver` are `[]`, REPORTING-Q2). S: today only, gets `GateVisitDTO` and `[]` for `scheduledNoArrival` and `carriedOver` | 403 (S, other date) |
| `GET /reports/eod/export.csv` | reporting | T,A | `?date` → CSV, `filename="eod_<date>.csv"` with the actual IST date (`eod_2026-12-14.csv`, never `eod_today.csv`, REPORTING-Q9); audited `export.eod_csv` before streaming; a pass appears **once** per number with reasons joined (`blocked;not_returned`); carried-over pass rows fill `passNumber`, `reason`, `since` and leave the visit columns empty (REPORTING-Q8) | 422, 429 |
| `GET /settings/public` | admin | * | → `{passTotal, graceMinutes, officeOpenTime, officeCloseTime, endOfDayTime, officeDays}` (exactly these keys, the same `PublicSettings` as the socket `settings.updated`; **no** `idleLockMinutes`, which comes only from `POST /auth/login` and `GET /auth/me`, and no `officeName`; REALTIME-Q2/ADMIN-Q11) | — |
| `GET /admin/settings` | admin | A | → full `Settings` + `version` | — |
| `PUT /admin/settings` | admin | A | **strict full body** + `If-Match` → `Settings` (syncs passes, E8; emits `settings.updated`). Validation (R14): pass numbers 1–9999, ≤ 200 entries, no duplicates; `retentionMonths` ≤ 120; `officeCloseTime ≤ endOfDayTime`; invite body must contain `{{privacyNotice}}`; `privacyNotice` required 1–2000, `reportingInstructions` optional 0–2000, `passesFullAlertMinutes` integer 1–240, text fields trimmed and whitespace-only rejected (ADMIN-Q2/Q3/Q10); a PUT that changes nothing → 200, no version bump, no audit row, no `settings.updated` (PD R5); array settings (`passNumbers`, `officeDays`) appear in audit as full before/after lists (≤ 200 numbers), text fields as `changedFields` only (ADMIN-Q12); admin routes 60/min/user | 412, 422 (`passNumbers` duplicates/≤0/>9999/>200, retention > 120, close > end-of-day, template errors) |
| `GET /admin/audit` | admin | A | `?from&to&source&entityType&entityId&actorId&action&cursor&limit` → `AuditFeedRow[]` (nested `actor{kind,id,displayName,role}` plus flat `actorName`, AUDIT-Q3); `limit` 1–200 default 50, 0/negative/non-numeric → 422; invalid filter values → 422; a cursor reused with different filters → 422 `INVALID_CURSOR`; `nextCursor` only when more rows exist (AUDIT-Q4/Q5); `from`/`to` are inclusive IST days; `source` ∈ `audit_log\|visit_event`; sort `at desc`, keyset `(at, source, id)` (R11) | — |
| `POST /admin/visits/:id/correct` | admin | A | `{reason, set:{status?, firstArrivedAt?, arrivedAt?, admittedAt?, steppedOutAt?, exitedAt?, passNumber?, passOutcome?, ready?, late?, leftBeforeAdmit?, slotStart?}}` + `If-Match` → `VisitDTO` (T15 = `transition(op='correct', {set, reason})`, R13; full rules in §5.1 T15): a `rescheduled` visit cannot be corrected (**422 `CORRECTION_INVALID`**, ADMIN-Q1); event timestamps ≤ now and on the visit date, a corrected `slotStart` on the visit date but may be later than now; `exitedAt` required when setting `exited`; a `passNumber` that is not free → 422 `CORRECTION_INVALID`; unknown body keys → 422; recorded as a `corrected` `VisitEvent`; does not set `backEntered` | 422 `CORRECTION_INVALID`, 409 `POOL_FULL`, 412 |
| `POST /admin/passes/:number/unblock` | admin | A | `{note?}` → `PassDTO` (`blocked → free`) | 409 `INVALID_TRANSITION` |
| `POST /admin/candidates/:id/anonymise` | admin | A | `{reason}` → 204 (DPDP deletion request; immediate; run by `AnonymisationService`; a later visit with the same e-mail/phone creates a **new** candidate, ADMIN-Q14) | 404, 409 `INVALID_TRANSITION` (`details.reason="ACTIVE_VISITS"` when the candidate has live or future visits, R14) |
| `POST /admin/retention/run` | admin | A | → 202 `{data:{queued:true, jobId}}` (enqueues `retention-purge` now; the audit actor is the Admin who clicked, `requestedById`; an extra body → 422; 2/min; JOBS-Q11) | 422, 429 |
| `GET /api/health` · `GET /api/health/ready` | common | public (outside `/api/v1`, R5) | liveness · DB + `HEALTH_CONTRIBUTORS` (pg-boss) check; `ready` also reports `jobs.queueLagSeconds` and `jobs.deadLetterCount` (JOBS-Q5: the only job-failure visibility in the MVP besides logs) | 503 |

#### 6.6.1 Reporting definitions (R9, canonical; the `reporting` module spec elaborates)

**Rates** are fractions 0–1 rounded to 4 decimals, or `null` when the denominator is 0 (never percentages, never 0).

**Counters** (per `date`, one pass over `Visit WHERE visitDate = :date` plus one count on `UnscheduledArrival`): `scheduled` = `status NOT IN (cancelled, rescheduled) AND source <> 'unscheduled'`; `arrived` = `firstArrivedAt IS NOT NULL` (any source/status); `waiting` = `arrived_waiting` (`waitingReady` = of those `ready`); `inside`; `steppedOut` (separate from `left`); `left` = `status = exited` (includes left-before-admit); `leftBeforeAdmit` = flag count (sub-count of `left`); `noShow`; `late` = `status = scheduled AND late` (outstanding); `lateTotal` = `late = true` any status; `cancelled`; `unscheduledPending` = `pending_ta` for the date. Identity: `arrived = waiting + inside + steppedOut + left`.

**Metrics** (base set *B* = visits in `[dateFrom, dateTo]`, optional `requirementId`, `status NOT IN (cancelled, rescheduled)` and `source <> 'unscheduled'`, i.e. the `scheduled` counter):

| Field | Formula |
|---|---|
| `scheduled` | `|B|` |
| `arrived` | visits in range (same requirement filter, any source/status) with `firstArrivedAt IS NOT NULL` |
| `noShow` / `noShowRate` | `|{v∈B: status = no_show}|` / `noShow / scheduled` |
| `late` / `lateRate` | `|{v∈B: late = true}|` (flag stays after arrival) / `late / scheduled` |
| `avgWaitSec`, `maxWaitSec` | over visits with `firstArrivedAt` and a **closed** waiting interval (`firstAdmittedAt IS NOT NULL OR leftBeforeAdmit`); value = `totalWaitSec`; `avg` = rounded mean, `max` = max; `null` if the sample is empty; visits still waiting are excluded |
| `avgInsideSec` | over visits with `firstAdmittedAt IS NOT NULL AND status <> 'inside'`; value = `totalInsideSec`; rounded mean; `null` if empty |
| `leftBeforeAdmit` | count of `leftBeforeAdmit = true` in range |
| `peakPassesInUse` | `0` when there are no admits (REPORTING-Q1); otherwise max over days of the per-day max concurrency from events: `admitted` = +1, `inside → stepped_out\|exited` (incl. `eod_closed`) = −1; sort by `occurredAt`, **−1 before +1 at equal instants**, clamp at ≥ 0; never-closed intervals count until end of day; `corrected` events ignored; with `requirementId` it is that requirement's own concurrency |

`byDay` = one entry per `visitDate` with ≥ 1 visit, ascending, same fields. Past-day aggregates may be cached in-process; today never. Aggregates run in SQL.

**EOD sections** (`GET /reports/eod`, date = D): `inside` = visits `visitDate = D`, `status = inside`; `steppedOut` = `status = stepped_out`; `passesBlocked[]` = every `Pass` with `state = blocked` (`PassDTO`); `passNotReturned[]` = **today's visits whose `passOutcome = not_returned`**; `scheduledNoArrival` = `visitDate = D`, `status = scheduled` (late or not); `carriedOver` = tagged items from **earlier** dates: `{kind:"visit", visit}` for `status IN (inside, stepped_out)` and `{kind:"pass", pass}` for blocked passes whose `stateChangedAt` IST date `< D`. `passesBlocked` and `passNotReturned` may overlap; the UI de-duplicates by `passNumber`. Security (today only) receives `GateVisitDTO` for `inside`, `steppedOut`, `passNotReturned`, plus `passesBlocked`; `scheduledNoArrival` and `carriedOver` are `[]`. The report never mutates state; resolution happens through gate `close-open` / `block`.

**CSV** (visits, metrics, EOD): UTF-8 BOM, CRLF, RFC 4180 quoting, IST timestamps, text cells starting with `= + - @ TAB CR` prefixed with `'` (validated E.164 phones exempt). Order: validate → pre-count → write the `AuditLog export.*` row (own committed tx; failure ⇒ 500 and no data) → stream with keyset pagination. Audit `meta` carries the filters with `q` replaced by `hasQuery`, plus `rowCount`. Throttle 6/min/user shared across the three export routes, ≤ 2 concurrent exports per process (else 429 `RATE_LIMITED`); a 429 or 422 writes no audit row. Past-day metric caches are invalidated by an Admin correction or anonymisation (REPORTING-Q13).

### 6.7 Idempotency
Optional header `Idempotency-Key: <uuid>` on **every** mutating route (SCHED-Q10; e.g. visit create, import commit, resend, gate actions, unscheduled create, resolve, no-show, ready, PATCH, cancel). Stored in `IdempotencyRecord (userId,key)` with request hash + final response for 24 h. Replay → stored status/body + `Idempotent-Replay: true`. Same key, different payload → `422 IDEMPOTENCY_KEY_REUSED`; in-flight duplicate → `409 IDEMPOTENCY_IN_PROGRESS`. Natural idempotency additionally: ack is idempotent; `arrive` on a visit already `arrived_waiting` returns `409 INVALID_TRANSITION` with `details.status` (UI treats as already done) — double QR scans never create two events.

### 6.8 Error codes

| Code | HTTP | Meaning |
|---|---|---|
| `MALFORMED_REQUEST` / `DEVICE_ID_REQUIRED` | 400 | bad JSON / missing device header (S) |
| `UNAUTHENTICATED` / `INVALID_CREDENTIALS` | 401 | no/expired session **or Security device-id mismatch** (GATE-Q10/AUTH-Q1) / bad login |
| `FORBIDDEN` / `ACCOUNT_DEACTIVATED` / `CREDENTIAL_CHANGE_REQUIRED` / `WEBHOOK_SIGNATURE_INVALID` | 403 | RBAC (also Security asking another date, GATE-Q5) / account / must change credential first / bad SNS signature; CSRF rejection = `FORBIDDEN` with `details.reason:"csrf"` |
| `NOT_FOUND` | 404 | |
| `QR_UNKNOWN` | 404 | token not found |
| `IMPORT_EXPIRED` | 410 | batch older than 24 h |
| `VERSION_CONFLICT` | 412 | stale `If-Match` |
| `VALIDATION_ERROR`, `IMPORT_INVALID`, `PASS_INVALID`, `BACKDATE_INVALID`, `CORRECTION_INVALID` (also: correcting a `rescheduled` visit), `VISIT_DATE_INVALID`, `SLOT_NOT_EARLIER`, `IDEMPOTENCY_KEY_REUSED`, `INVALID_CURSOR` | 422 | `INVALID_CURSOR` = audit cursor reused with different filters. (`VALIDATION_ERROR` is 400 only for the SNS webhook with a missing/unrecognised `x-amz-sns-message-type`, INVITES-Q4.) |
| `ACCOUNT_LOCKED` / `SESSION_LOCKED` | 423 | 5 failures lockout (`details.retryAfterSeconds` + `Retry-After` header) / gate idle-lock |
| `PRECONDITION_REQUIRED` | 428 | `If-Match` missing |
| `RATE_LIMITED` | 429 | limits per §6.1 (PD R6); also a socket ack code (§7.1) |
| `SUBSCRIPTION_LIMIT`, `INVALID_DATE` | socket ack only | `ok:false` codes of the socket `subscribe` message (§7.1, REALTIME-Q3), never an HTTP status |
| `INVALID_TRANSITION`, `NOT_READY_TO_ADMIT`, `POOL_FULL`, `PASS_IN_USE`, `PASS_BLOCKED`, `VISIT_NOT_TODAY`, `DUPLICATE_VISIT`, `QR_WRONG_DATE`, `QR_INVALIDATED`, `QR_CANCELLED`, `REQUIREMENT_ARCHIVED`, `CODE_TAKEN`, `USERNAME_TAKEN`, `LAST_ADMIN`, `INVITE_NOT_APPLICABLE`, `ALREADY_SCHEDULED_TODAY`, `IDEMPOTENCY_IN_PROGRESS`, `IMPORT_HAS_ERRORS` | 409 | state/uniqueness conflicts |
| `INTERNAL_ERROR` / `SERVICE_UNAVAILABLE` | 500 / 503 | |

**`error.details` shapes (binding):**

| Code | `details` |
|---|---|
| `VALIDATION_ERROR` | `[{path, message}]` |
| `INVALID_CREDENTIALS` | `{attemptsRemaining}`; for an unknown username the same shape, with `attemptsRemaining` taken from a per-username throttle counter (Postgres or in-memory) so timing and shape match a real user (L10, closes the enumeration gap) |
| `ACCOUNT_LOCKED` | `{retryAfterSeconds}` (plus `Retry-After` response header) |
| `INVALID_TRANSITION` | `{status}`; or `{reason}` with `reason` ∈ `ACTIVE_VISITS` (anonymise-on-request with live/future visits, R14), `ANONYMISED` (contact note on an anonymised candidate, COORD-Q6), `SELF_ACTION` (Admin reset / deactivate / role change on their own user, USERS-Q5), `not_late` (no-show on a visit that is not late, COORD-Q3); `{status:"committed"}` for DELETE on a committed import batch (SCHED-Q9) |
| `FORBIDDEN` | `{reason:"csrf"}` for a CSRF rejection (GATE-Q10); otherwise none |
| `POOL_FULL` | `{free, total}` |
| `QR_WRONG_DATE` / `QR_INVALIDATED` / `QR_CANCELLED` | `{visitId, candidateName, visitDate, slotStart, phoneLast4, canRecordUnscheduled:true}`; `QR_INVALIDATED` adds `reason: "rescheduled"` (the former `anonymised` reason is removed: an anonymised visit has no token, so the scan is `QR_UNKNOWN`, GATE-Q3); `QR_CANCELLED` = the visit was cancelled; `QR_WRONG_DATE` = valid, but for another date |
| `QR_UNKNOWN` | `{canRecordUnscheduled:true}` |
| `DUPLICATE_VISIT` | `{existingVisitId}` |
| `ALREADY_SCHEDULED_TODAY` | `{visitId}` |
| `IMPORT_HAS_ERRORS` | `{invalidRows, validRows}` (commit with invalid rows and `skipInvalid=false`, R7) |

---

## 7. Socket.IO contract

### 7.1 Connection and rooms
* Server: single instance, path `/socket.io`, namespace **`/live`**. Transports `websocket` then `polling` fallback. `pingInterval=5000`, `pingTimeout=5000`. (Scale-out later = Redis adapter; no contract change.)
* **Auth**: handshake reads the `ivm_sid` cookie (same origin) and the device id from the handshake `auth` payload `{deviceId}` (browsers cannot set `X-Device-Id` on a WebSocket; a Security session must match it); invalid ⇒ `connect_error` message `UNAUTHENTICATED`. **Lock (R12, corrected by REALTIME-Q1/Q11):** lock exists for **Security sessions only** (the shared gate device); TA/Admin sessions have no lock. On lock the server emits `session.locked`, removes the session's sockets from all data rooms and **keeps them connected on `user:{id}` only**; a handshake by a still-locked session receives `server.hello {locked:true}`, joins **only** `user:{id}` and **stays connected** (it is not disconnected). After unlock the client re-opens its socket so it re-joins the data rooms. Revoked/expired sessions are disconnected (`session.revoked` first). Limits: **max 5 sockets per session** (a 6th is rejected `TOO_MANY_CONNECTIONS`; a slot is freed within 15 s of a tab closing or the network dying, REALTIME-Q9) and **3 extra distinct subscribed dates** per socket; at most 20 client messages per 10 s (a message over the limit gets an ack `{ok:false, code:"RATE_LIMITED"}`; an oversized message closes the connection, REALTIME-Q12). The X-Device-Id handling in the handshake follows PD R8 (format `^[A-Za-z0-9-]{8,64}$`; mismatch for Security ⇒ `connect_error` `UNAUTHENTICATED`). Server re-validates the session at every `visit/alert` fan-out batch cheaply via an in-memory session cache invalidated on lock/revoke events.
* Rooms (joined automatically on connect; the date room follows the server's IST "today"):

| Room | Members | Carries |
|---|---|---|
| `staff:{YYYY-MM-DD}` | T, A | `visit.upsert` (`VisitDTO`), `counters.updated`, `unscheduled.upsert` for that date |
| `gate:{YYYY-MM-DD}` | S | `visit.upsert` (`GateVisitDTO`), `unscheduled.upsert` (pending only) |
| `staff:all` | T, A | `alert.*`, `passes.updated`, `settings.updated` |
| `gate:all` | S | `passes.updated`, `settings.updated` |
| `user:{userId}` | that user | `session.*` |

Client → server messages: `subscribe {date}` (T/A only, to view another date; joins `staff:{date}`; ack `{ok:true, date, serverTime}` or `{ok:false, code}` with `code` ∈ `FORBIDDEN`, `VALIDATION_ERROR`, `INVALID_DATE`, `SUBSCRIPTION_LIMIT`, `RATE_LIMITED`). Today's room is automatic and does not count against the limit; up to **3 extra distinct dates**; a duplicate subscribe is a no-op `ok:true`; a date outside today ± 366 days → `ok:false, code:"INVALID_DATE"`; a 4th extra date → `ok:false, code:"SUBSCRIPTION_LIMIT"` (REALTIME-Q3). `unsubscribe {date}` (unsubscribing today is a no-op `ok:true`). Security cannot subscribe to other dates (`FORBIDDEN`).

### 7.2 Server → client events
Every payload is `{ ts: ISO+05:30, …data }`. Visit/alert entities carry `version` (or `updatedAt`) so clients apply **only newer** state.

| Event | Rooms | Payload `data` | Emitted when |
|---|---|---|---|
| `server.hello` | socket | `{serverTime, user:{id,role}, today, locked:boolean}` | on connect |
| `server.tick` | all | `{serverTime}` every 10 s | liveness / clock skew |
| `server.day_changed` | all | `{today}` | IST midnight; clients resubscribe + refetch snapshot |
| `visit.upsert` | `staff:{d}` (VisitDTO) and `gate:{d}` (GateVisitDTO) | `{visit, cause: VisitEventType \| "invite_delivered"}` | after commit of any visit change (incl. flags, invite status, contact notes → `cause: contact_noted`). `invite_delivered` (a Delivery notification, INVITES-Q9) exists **only as an emit cause**: it is not a `VisitEventType` and writes no VisitEvent row |
| `counters.updated` | `staff:{d}` | `{date, counters: Counters, passes: PassSummary}` | debounced ≤500 ms after visit/pass change |
| `passes.updated` | `staff:all`, `gate:all` | `{passes: PassSummary, changed: PassDTO[]}` | any pass state change, settings pass sync |
| `alert.created` | `staff:all` | `{alert: AlertDTO}` | client plays sound once + toast (auto-hide) + badge++ |
| `alert.updated` | `staff:all` | `{alert: AlertDTO}` | ack (by anyone, shared state) or system resolve |
| `unscheduled.upsert` | `staff:{d}`, `gate:{d}` | `{unscheduled: UnscheduledArrivalDTO}` | recorded / resolved |
| `settings.updated` | `staff:all`, `gate:all` | `{settings: PublicSettings}` = `{passTotal, graceMinutes, officeOpenTime, officeCloseTime, endOfDayTime, officeDays}` (never `idleLockMinutes`, REALTIME-Q2) | `PUT /admin/settings` that changed something |
| `session.locked` | `user:{id}` | `{reason:"idle"\|"manual"}` | gate lock of a **Security** session (client idle timer calling `POST /auth/lock`, or the server idle sweep); the socket is removed from data rooms and **stays connected** on `user:{id}` (REALTIME-Q1; replaces the R12 "disconnect") |
| `session.revoked` | `user:{id}` | `{reason}` | deactivate, credential reset (`user.credential_reset`), **role change** (`user.role_changed`, reason `role_changed`), credential change (other sessions only), superseded on device, expiry |

### 7.3 Latency (N1 ≤ 3 s)
Events are emitted synchronously in the post-commit flush (typically < 100 ms end to end); `counters.updated` debounce: trailing 200 ms, max wait 500 ms. Alert creation is a listener (< 300 ms). Budget: commit→emit ≤ 1 s p99, network ≤ 1 s, leaving ≥ 1 s margin. **Job-driven items (PD R12)** appear on screen within **2 minutes** of their threshold (cron tick ≤ 60 s + processing + socket ≤ 3 s); first invite e-mail within 2 min of save; a 100-row import fully sent within 10 min; the end-of-day result is visible by 19:32.

### 7.4 Reconnect / resync strategy (S13)
1. Client: `reconnection=true`, `reconnectionDelay=500`, `reconnectionDelayMax=3000`, `randomizationFactor=0.2` (so recovery attempts ≤ 3 s apart). UI shows a "Reconnecting…" indicator after 3 s offline (gate: also "Offline: use paper log" per D32 and blocks actions).
2. **On every connect/reconnect**: wait for `server.hello`, then fetch the REST snapshot (`GET /dashboard/snapshot` for T/A, `GET /gate/snapshot` for S) and **replace** local state; events received while the fetch is in flight are buffered and applied afterwards if their `version`/`updatedAt` is newer than the snapshot's entity. This covers server restarts and any missed events; no server-side replay buffer.
3. **While disconnected**: client polls the same snapshot endpoint every 3 s using `If-None-Match` (cheap `304`) so staleness never exceeds ~3 s even if the socket is down (polling stops on reconnect).
4. Tab becomes visible / device wakes from sleep / `online` event ⇒ immediate snapshot refetch.
5. `server.tick` missing for > 25 s ⇒ client forces a reconnect.
6. Idempotent apply rules: `visit.upsert` replaces the cached visit iff `incoming.version >= cached.version`; `alert.*` iff `updatedAt`/`version` newer; `counters.updated` iff `computedAt` newer.

---

## 8. Jobs catalogue (pg-boss)

pg-boss uses the same Postgres (`pgboss` schema), started in `JobsModule`, cron `tz: 'Asia/Kolkata'`. **Defaults** (override per job): `retryLimit=2`, `retryDelay=30 s`, `retryBackoff=true` (exponential), `expireInSeconds=300`, `retentionDays=7`, `deadLetter='dead-letter'`. Handlers live in the owning module and are registered through `JobsService.register(name, opts, handler)`. All handlers must be idempotent (workers may run twice). Every job reads `Settings` fresh at each run (settings cache ≤ 60 s; the MVP is single-instance; JOBS-Q4/Q13). Job failures are visible in logs and in `/api/health/ready` (`jobs.queueLagSeconds`, `jobs.deadLetterCount`); no jobs UI in the MVP (JOBS-Q5). **In `NODE_ENV=test` the pg-boss cron schedules are not registered**; tests trigger a job with the `runJob(name)` helper exported by `jobs` (R15).

| Job | Trigger / schedule | Owner | Idempotency | Retry / limits | Action |
|---|---|---|---|---|---|
| `email-send` | enqueued on `visit.created` / `visit.updated`(notify) / `visit.rescheduled` / `visit.cancelled` / `visit.pulled_forward`(notify) / resend (D31) | invites | `singletonKey = email:{emailMessageId}`; handler skips if status already `sent`/`delivered` | **3 retries**, `retryDelay 30 s`, backoff ×2 (30/60/120 s) (D31); `localConcurrency=1` + token-bucket `SES_MAX_SEND_RATE` (default 10/s) to fit SES limits; final failure → `EmailMessage.failed`, `Visit.inviteStatus=failed`, event `invite.status_changed` | render template + inline QR PNG, send via `EmailProvider`, store `providerMessageId`, set `sent`/`inviteStatus=sent` |
| `invites-reconcile` | cron `*/5 * * * *` | invites | per-visit: only visits with `inviteStatus=pending` and no `queued/sending/sent` EmailMessage older than 2 min | retryLimit 0 | enqueue missing invites (protects against lost after-commit events) |
| `late-check` | cron `* * * * *` (D29: every minute) | coordination | predicate `late=false` in `UPDATE … RETURNING` | retryLimit 0 (next minute re-runs) | flags Late for `status=scheduled ∧ now ≥ slotStart + grace` on today's date, **office days only; nothing flags across midnight** (COORD-Q17); writes `late_flagged` events (actor system); emits `visit.late_flagged` |
| `passes-full-check` | cron `* * * * *` | coordination | `Alert.dedupeKey = passes_full:{epoch(episode start = max stateChangedAt at raise time)}` | retryLimit 0 | if office day, between `officeOpenTime` and `endOfDayTime` ∧ `passesFree=0` ∧ `now − max(stateChangedAt)` (any pass change: exit, block, unblock, pool change; COORD-Q12) `≥ passesFullAlertMinutes` (D34: 15) ∧ **no unresolved `passes_full` alert exists** (an acknowledged but unresolved alert still blocks a new one until a pass becomes free; JOBS-Q3) ⇒ raise `passes_full` (critical) to all TA/Admin; auto-resolve open one when a pass frees |
| `alerts-reconcile` | cron `* * * * *` | coordination | dedupeKey upserts | retryLimit 0 | ensures every `pending_ta` unscheduled arrival and every pass blocked `not_returned` **by an exit / step-out / close-open outcome** has an alert (a free pass blocked manually raises none, COORD-Q7); resolves alerts whose condition cleared |
| `daily-tick` | cron `* * * * *` | jobs | dispatcher; enqueues the jobs below with `singletonKey` | retryLimit 0 | if office day ∧ `now ≥ endOfDayTime` ⇒ enqueue `eod-report` (key `eod:{date}`); if office day ∧ `now ≥ officeOpenTime` ⇒ enqueue `morning-carryover` (key `carryover:{date}`) — reads `Settings` so Admin edits apply (D34: 19:30) |
| `eod-report` | from `daily-tick` (D34: 19:30 IST) | reporting | `JobExecution` key `eod:{date}` insert-or-skip | default | builds W8 items for today; raises `eod_open_items` alert (warning; `payload:{date, count, kind:'eod'}`, `count` = inside + steppedOut + passesBlocked + scheduledNoArrival; title "End of day: N open items") if any; with zero open items → no alert, the run marker is still written; a blocked pass is counted once per alert (JOBS-Q7, REPORTING-Q16); **never mutates visit status** |
| `morning-carryover` | from `daily-tick` (≥ office open) | reporting | `JobExecution` key `carryover:{date}` | default | items from earlier days still `inside`/`stepped_out`/pass `blocked` ⇒ `eod_open_items` alert with `payload:{date, count, kind:'carryover'}`, title "Carried over: N open items from earlier days" (W8.2, L8, COORD-Q8) |
| `retention-purge` | cron `0 2 * * *` IST; also `POST /admin/retention/run` (→ 202 `{queued:true, jobId}`) | admin | predicate `anonymisedAt IS NULL AND visitDate < today − retentionMonths`, **skipping visits that are not in a terminal state** (`inside`, `stepped_out`, waiting) or that hold a pass, which it lists in the run summary (JOBS-Q10) | retryLimit 2; batches of 500 | `AnonymisationService` anonymises per §10.7 by calling each owner's `anonymise*`; writes **one** `AuditLog retention.run {counts}` per executed run, even with zero counts, idempotent on the run marker (a retry after a crash writes no second row; JOBS-Q12); actor = the Admin for a manual run (`requestedById`), System for cron (JOBS-Q11) |
| `housekeeping` | cron `0 3 * * *` | jobs | predicates | retryLimit 1 | runs every task contributed to the multi-provider `HOUSEKEEPING_TASKS` token, each owner contributing its own purge: auth `Session` expired/revoked > 7 d (writes `auth.session_revoked` for expiry), idempotency `IdempotencyRecord` > 24 h (task registered by `common` itself), scheduling nulls `ImportBatch.rows` > 24 h and deletes batches > 30 d, jobs `JobExecution` > 60 d |

Delivery of late alerts etc. is event-driven off the job's emitted events (§9); jobs never talk to Socket.IO directly.

---

## 9. Domain events (in-process)

Every event extends `DomainEvent { eventId, occurredAt, actor:{kind,id?,role?,deviceId?}, requestId? }`. Emitted **after commit** via `EventBus.publishAfterCommit`. `VisitsService.transition()` publishes nothing (R4): the calling module (gate, coordination, admin) appends the events below to the after-commit queue inside the same transaction. Realtime listeners re-read the entity (by id) to build DTOs (via `reporting.LiveReadService`), so payloads carry ids, not snapshots.

| Event | Payload (besides base) | Emitters | Listeners |
|---|---|---|---|
| `visit.created` | `visitId, visitDate, source` | scheduling | invites (queue `invite`), realtime |
| `visit.updated` | `visitId, visitDate, changedFields[], slotChanged, emailChanged, notifyCandidate` | scheduling | invites (queue `updated_invite` if `notifyCandidate`∨`emailChanged`), coordination (re-evaluate `visit_late`/alerts on slot change), realtime |
| `visit.rescheduled` | `oldVisitId, newVisitId, oldDate, newDate` | scheduling | invites (reschedule email for new), coordination (resolve alerts of old), realtime (both dates) |
| `visit.cancelled` | `visitId, visitDate` | scheduling | invites (cancellation email), coordination (resolve alerts), realtime |
| `visit.late_flagged` | `visitId, visitDate` | coordination (`late-check`) | coordination (raise `visit_late`), realtime |
| `visit.arrived` | `visitId, visitDate, reEntry, backEntered, source` | gate, coordination (T11/T12) | coordination (raise `visit_arrived`; resolve `visit_late`), realtime |
| `visit.ready_changed` | `visitId, visitDate, ready` | coordination | realtime |
| `visit.admitted` | `visitId, visitDate, passNumber` | gate | coordination (resolve `visit_arrived`), realtime |
| `visit.stepped_out` / `visit.exited` / `visit.left_before_admit` | `visitId, visitDate, passOutcome?` | gate | coordination (resolve `visit_arrived`), realtime |
| `visit.no_show_confirmed` / `visit.no_show_undone` | `visitId, visitDate` | coordination | coordination (resolve `visit_late`), realtime |
| `visit.pulled_forward` | `visitId, visitDate, oldSlotStart, newSlotStart, replacesVisitId?, notifyCandidate` | coordination | invites (updated invite if notify), coordination (re-evaluate late alerts for the moved slot), realtime |
| `visit.contact_noted` | `visitId, visitDate, version` | coordination (`POST /visits/:id/contact-notes`, which bumps `Visit.version`) | realtime (`visit.upsert`) |
| `visit.corrected` | `visitId, visitDate, changedFields[]` | admin | coordination (resolve stale alerts), realtime |
| `pass.state_changed` | `number, from, to, reason?, visitId?, cause` (`cause` ∈ admit, exit, step_out, close_open, block, unblock, pool_sync) | gate, admin | coordination (`pass_not_returned` raise/resolve), realtime |
| `pass.pool_changed` | `summary: PassSummary` | gate, admin | coordination (resolve `passes_full` on free), realtime (`passes.updated` + counters) |
| `unscheduled.recorded` | `unscheduledId, visitDate` | gate | coordination (raise `unscheduled_arrival`), realtime |
| `unscheduled.resolved` | `unscheduledId, status, visitId?` | coordination | coordination (resolve alert), realtime |
| `alert.created` / `alert.updated` | `alertId` | coordination | realtime |
| `invite.status_changed` | `visitId, emailMessageId, inviteStatus` | invites | realtime (visit.upsert; a Delivery uses cause `invite_delivered`, no VisitEvent row, INVITES-Q9) |
| `settings.updated` | `changedFields[]` (not emitted by a PUT that changes nothing, PD R5) | admin | config (cache invalidation; TTL ≤ 60 s as a backstop), coordination (re-evaluate `late`/`passes_full` thresholds), realtime |
| `user.deactivated` | `userId` | users | auth (revoke sessions → `session.revoked`) |
| `user.credential_reset` | `userId` | users (on `reset-credential`) | auth (revoke that user's sessions → `session.revoked`; AuditLog `auth.session_revoked`) |
| `user.role_changed` | `userId, from, to` | users (on a TA ↔ Admin `PATCH` that changes `role`) | auth (revoke that user's sessions, reason `role_changed` → `session.revoked`; AuditLog `auth.session_revoked`; AUTH-Q14/USERS-Q10) |
| `session.locked` / `session.revoked` | `userId, sessionId, reason` | auth | realtime (`session.locked`: deliver, drop from data rooms, stay connected on `user:{id}`; `session.revoked`: deliver + disconnect) |
| `retention.completed` | `anonymisedVisits, anonymisedCandidates` | admin | — (logged) |

Ordering: per-process FIFO; delivery is at-most-once (hence the reconcile jobs); listeners never throw into emitters.

---

## 10. Cross-cutting

### 10.1 Auth, sessions, lockout (D12, D15, D28, N6)

| Item | Value |
|---|---|
| Credentials | Security: **6-digit PIN** `^\d{6}$`; TA/Admin: **password 10–128 chars with at least one non-space character** (secrets are never trimmed, AUTH-Q12); username `^[a-z0-9._-]{3,32}$`, lookup case-insensitive (AUTH-Q3). Hashed with argon2id (`m=19MiB,t=2,p=1` default, env-tunable) **plus server-side pepper** (`CREDENTIAL_PEPPER`) — essential for 6-digit PINs. |
| Login | `username` + `secret` (one field; password or PIN, the server knows the account type; **no login-mode toggle or endpoint**, so account types cannot be enumerated). Constant-time path for unknown users; identical 401 message. |
| Lockout | **5 consecutive failures ⇒ locked 15 min** (`failedAttempts`, `lockedUntil`); reset on success; Admin can unlock. Applies to `/auth/unlock` too. IP throttle 20/min on top. `INVALID_CREDENTIALS` returns `details.attemptsRemaining` (also for an unknown username: same body shape, value from a per-username throttle counter, Postgres or in-memory, L10); `ACCOUNT_LOCKED` returns `details.retryAfterSeconds` plus a `Retry-After` header. Failed-login counter updates do **not** bump `User.version` (R12). **Audit (AUDIT-Q10):** attempts 1–4 write `auth.login_failed`; the **5th writes `auth.locked_out` only** (`meta.attempts = 5`), never also `login_failed`. Attempts while the account is locked (423), 429s and CSRF rejections are neither counted nor audited (PD R7). |
| Session | Random 256-bit token in cookie `ivm_sid` (httpOnly, Secure, SameSite=Strict); DB stores only `sha256`. TA/Admin **8 h absolute**; Security **12 h absolute** (S11). Revoked on logout, deactivate, credential reset (`user.credential_reset`), supersede by new login on same `deviceId` (S10); revocation and expiry write AuditLog `auth.session_revoked` (not `auth.logout`). Also revoked when a TA ↔ Admin role change happens (`role_changed`) and, for all OTHER sessions, when the user changes their own credential (AUTH-Q2/Q14). A Security session must match `X-Device-Id` on **every** request (mismatch ⇒ **401 `UNAUTHENTICATED`**; the real session is **not** revoked; an `auth.device_mismatch` AuditLog row is written, throttled to 1/min/session; AUTH-Q10, GATE-Q10). |
| Gate auto-lock | **10 min idle** (D28): the **client idle timer calls `POST /auth/lock`**; `lastActivityAt` is updated by REST mutations and `/auth/activity`, and the server marks `lockedAt` on first request after the idle window (plus a 30 s sweep) as a backstop. Security sessions only (TA/Admin have no lock, REALTIME-Q11). On lock the server emits `session.locked`; the socket leaves the data rooms and stays connected on `user:{id}` (REALTIME-Q1, replaces the R12 disconnect); audit `auth.session_locked` with `meta.reason` = `manual` \| `idle`. While locked, every route except `/auth/unlock`, `/auth/logout`, `/auth/me` returns `423 SESSION_LOCKED`; `/auth/me` works while locked and returns `idleLockMinutes`; locked sessions are removed from data rooms. |
| First login | TA/Admin accounts created/reset by Admin have `mustChangeCredential=true` ⇒ only `/auth/change-credential`, `/auth/me`, `/auth/logout` allowed (`403 CREDENTIAL_CHANGE_REQUIRED`). **Security accounts have `mustChangeCredential=false` always and cannot change their own PIN**; the system generates the PIN on create and on Admin reset and shows it once to the Admin (an Admin cannot choose a PIN). `POST /auth/change-credential` is TA/Admin only. Security↔staff role switches are rejected with 422. |
| Transport | HTTPS only, HSTS, `helmet`, CORS allow-list from env (same-origin in production). |

### 10.2 RBAC
`SessionGuard` (global, default-deny; lives in `auth`) loads session → user (active, role) into `RequestContext`; `RolesGuard` (lives in `common`, with the role decorators) enforces `@Roles(...)` with implication `admin ⊇ ta`. Additional **data-scope rules in services** (not just guards): Security reads only today's data (`GateVisitDTO`), never email/notes/history; Security cannot `GET /visits`, `/reports/*` (except `/reports/eod` today), `/alerts`. Role enforcement is server-side only (N6); frontend hiding is cosmetic.

### 10.3 Audit on every mutation (N7)
`AuditService.record(tx, {action, entityType, entityId, before, after, reason, meta})` and `VisitsService.appendEvent(tx, …)` are called **inside the mutating transaction**; actor/device/ip/requestId come from `RequestContext` (AsyncLocalStorage), so no service can forget them. An integration test asserts: for every mutating route in the catalogue, exactly one `AuditLog` or `VisitEvent` row appears with non-null actor, `deviceId` (when header sent) and old→new data. `before/after` contain no PII (S3).

**Binding audit rules (product decisions):** (1) *What is audited* (PD R7): successful mutations, plus security events (failed login 1–4, lockout, unlock, device mismatch, session revoked/locked); **not** audited: 403/409/412/422/429 on business routes, requests rejected while locked, CSRF rejections. (2) *No-change saves* (PD R5): no audit row, no version bump, no event. (3) *One row per mutating request* (AUDIT-Q8): reschedule writes one `visit.rescheduled` row naming both visits plus a VisitEvent on each visit; pull-forward one `visit.pulled_forward` row plus its VisitEvent; an exit/step-out/close-open with `returned` writes `pass.released`, with `not_returned`/`lost` **one** `pass.blocked` row (reason in the row) plus the visit event (GATE-Q12). (4) *PII*: free-text `reason` values get a UI hint ("Don't enter phone numbers or emails") and the server **masks** e-mail- and phone-like values when writing audit rows (AUDIT-Q13). (5) `before.failedAttempts` (a count) is allowed on `user.unlocked` (AUDIT-Q11). (6) Staff names are read at read time; for an anonymised staff user the feed shows "Former user" (AUDIT-Q14; needs Legal confirmation under O17). (7) The feed exposes an allow-listed non-personal `meta` (export filters and row count, retention counts and trigger, revoke reason, bulk-ack flag); `retention.run` is written even with zero counts (AUDIT-Q1).

### 10.4 Configuration / environment variables (validated by Zod at boot; app fails fast)

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV`, `PORT` (3000), `TZ` (`Asia/Kolkata`), `LOG_LEVEL` (`info`) | | runtime |
| `APP_BASE_URL`, `CORS_ORIGINS`, `TRUST_PROXY` (`1`) | | web/cookies |
| `DATABASE_URL`, `PGBOSS_SCHEMA` (`pgboss`) | | Postgres (pg-boss shares the DB) |
| `COOKIE_NAME` (`ivm_sid`), `COOKIE_SECURE` (`true`; `false` only in local dev) | | session cookie |
| `CREDENTIAL_PEPPER` (required), `ARGON2_MEMORY_KIB` (19456), `ARGON2_TIME_COST` (2) | | hashing |
| `LOGIN_MAX_FAILURES` (5), `LOGIN_LOCK_MINUTES` (15) | D28 | lockout |
| `SESSION_TTL_STAFF_HOURS` (8), `SESSION_TTL_GATE_HOURS` (12), `GATE_IDLE_LOCK_MINUTES` (10) | D28/S11 | sessions; `GATE_IDLE_LOCK_MINUTES` is **environment-only**, not an Admin setting (ADMIN-Q11); it reaches clients only via `POST /auth/login` / `GET /auth/me` |
| `EMAIL_PROVIDER` (`ses`\|`smtp`), `EMAIL_FROM`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO` | O9 | sender |
| `SMTP_HOST`/`SMTP_PORT` (Mailpit `localhost:1025`) | | local email |
| `AWS_REGION` (`ap-south-1`), `SES_CONFIGURATION_SET`, `SES_MAX_SEND_RATE` (10) | D31 | SES |
| `SNS_TOPIC_ARN`, `SNS_VERIFY_SIGNATURE` (`true`) | D31 | bounce webhook (only configured topic accepted); `SNS_VERIFY_SIGNATURE=false` skips only the RSA check and the server **refuses to boot with it off in production** (INVITES-Q3) |
| `EMAIL_QUEUE_RETRY_LIMIT` (3), `EMAIL_QUEUE_RETRY_DELAY_SEC` (30) | D31 | pg-boss |
| `IMPORT_MAX_ROWS` (500), `IMPORT_MAX_BYTES` (2097152) | | import |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD` | | first Admin (seed only) |

Business values that Admin may edit live in `Settings` (§3.2), **not** env. `.env.example` must list all of the above.

### 10.5 Logging and observability
`nestjs-pino` JSON logs, `requestId` (uuid, echoed as `X-Request-Id`), per-request actor id/role/deviceId. **Redaction**: cookies, `authorization`, `secret`, `currentSecret`, `newSecret`, `initialCredential`, `token`, `qrToken`, `email`, `phone`, `name`, `note(s)` fields. Log levels: 4xx `warn` (no body), 5xx `error` with stack. Metrics endpoint is out of MVP; health: `/api/health/ready` (outside `/api/v1`) checks DB + the `HEALTH_CONTRIBUTORS` (pg-boss); CloudWatch alarms on 5xx rate, pg-boss queue age (`email-send` > 5 min), failed jobs (O26).

### 10.6 Audit action taxonomy (`AuditLog.action`)
`auth.login_succeeded|login_failed|locked_out|logout|session_locked|session_unlocked|session_revoked|credential_changed|device_mismatch` (`auth.session_revoked` = revocation and expiry; never reuse `auth.logout` for it, R1; attempts 1–4 write `login_failed`, the **5th writes `locked_out` only** with `meta.attempts=5`; `session_locked` carries `meta.reason` = `manual`\|`idle`; `device_mismatch` is throttled to 1/min/session, AUDIT-Q10/AUTH-Q10) · `user.created|updated|deactivated|activated|credential_reset|unlocked` (`user.unlocked` may carry `before.failedAttempts`, a count, AUDIT-Q11) · `requirement.created|updated|archived|unarchived` · `candidate.anonymised` · `import.previewed|committed|discarded` (**`import.discarded` is audited**, AUDIT-Q6) · `invite.resent` (a resend that creates a message; no e-mail address in the row, AUDIT-Q7) · `settings.updated` · `pass.assigned|released|blocked|unblocked|pool_synced` (`pass.released` for an outcome `returned`; **one** `pass.blocked` row, with the reason, for an outcome `not_returned`/`lost` or a manual block, GATE-Q12) · `alert.acknowledged` · `unscheduled.recorded|resolved` · `export.visits_csv|metrics_csv|eod_csv` (meta: filters with `q` replaced by `hasQuery`, `rowCount`) · `retention.run` (one row per executed run, even with zero counts; JOBS-Q12). Visit-scoped actions appear in `audit_feed` as `visit.<VisitEventType>`; `visit.rescheduled` names both visits and `visit.pulled_forward` is one row per request (AUDIT-Q8). `meta` is an allow-list of non-personal keys only, exposed to Admin in the feed (AUDIT-Q1).

### 10.7 Retention / anonymisation (D16, O17, N8, W9)
Job `retention-purge` (and `POST /admin/candidates/:id/anonymise`, immediate) **anonymises in place** for visits older than `retentionMonths`. Admin's `AnonymisationService` orchestrates both paths by calling each owning module's `anonymise*` method (no cross-module writes, root §1.3 rule 7). The retention job skips visits that are not in a terminal state or that hold a pass (JOBS-Q10); an anonymised row is never re-identified (ADMIN-Q14); an anonymised visit's QR scan is `QR_UNKNOWN` (GATE-Q3); contact notes on an anonymised candidate are rejected and existing notes show "[removed]" (COORD-Q6). On-request anonymisation is rejected with 409 `INVALID_TRANSITION` (`details.reason="ACTIVE_VISITS"`) if the candidate has live or future visits (R14). Scope:
`Candidate` (name→`"Anonymised"`, email/phone→null, `anonymisedAt`; only if the candidate has no newer non-anonymised visit) · `Visit` (`notes`,`panelText`→null, `qrToken`→null, `qrInvalidatedAt`, `anonymisedAt`) · `VisitEvent` (`reason`, `data`→null/scrubbed keys) · `ContactNote.note`→null · `EmailMessage` (`toEmail`,`subject`,`lastError`→null) · `UnscheduledArrival` (`name`,`phone`,`note`→null, `anonymisedAt`) · `ImportBatch.rows`→null. **Kept**: statuses, flags, all timestamps/durations, requirement, pass numbers, aggregates → reports and metrics unchanged. `AuditLog` needs no scrub (S3). Pending Legal confirmation (O7/O17).

### 10.8 Validation
Zod schemas colocated in each module's `dto/`; `nestjs-zod` `ZodValidationPipe` global; `strict()` objects (unknown body keys → 422; unknown query params ignored; malformed path ids → 404; see §6.1, PD R2); the engineering check that strict bodies do not break existing client code is done before the rule is switched on; OpenAPI generated from the schemas (`/api/docs`, disabled in production). Shared primitive schemas (`IsoDate`, `IstDateTime`, `Phone`, `Email`, `Uuid`, `Pagination`) live in `common/`.

### 10.9 Testing strategy

| Level | Tooling | Scope |
|---|---|---|
| Unit | Jest, colocated `*.spec.ts` | state-machine table (parameterised over **every** from×to cell: allowed/denied, actor, preconditions), IST date math, QR validity, DTO mapping, template rendering, lockout logic; `Clock` is injected |
| Integration | Jest + **Testcontainers (`@testcontainers/postgresql`, real Postgres 16)**, `prisma migrate deploy` once per worker, truncate-between-tests; in-memory fake `EmailProvider` | repositories/services with real SQL: **admit concurrency** (N parallel admits ⇒ never > N, never duplicate pass; E8 lowered-N case), unique-visit-per-day index, optimistic locking (`412`), idempotency replay, pg-boss jobs (`late-check`, `email-send` retry/backoff, `retention-purge`), audit-completeness test (§10.3), CHECK constraints |
| e2e | Jest + supertest + `socket.io-client` against the full Nest app + Testcontainers + Mailpit container (optional) | login/lock/lockout flows; full day scenario (schedule → invite → scan → ready → admit → step-out → re-entry → exit → EOD); RBAC matrix (every route × role); socket fan-out latency assertion (< 1 s) and reconnect+snapshot; SNS webhook with signed fixtures |
| Contract | OpenAPI snapshot test | catalogue §6 vs generated spec drift check |
| Load smoke (N4) | k6, 30 virtual users, 300 visits/day replay | p95 REST < 300 ms; admit p95 < 500 ms |

**Test-harness rules (R15, binding):**
* In `NODE_ENV=test` the pg-boss cron schedules are **not registered**; tests run jobs with the `runJob(name)` helper from `jobs`.
* The SNS signing-certificate fetcher is an overridable provider (tests substitute a fixture cert; no network).
* E2E reads `Visit.qrToken` through a SQL helper (no test-only HTTP endpoints). Test `Settings`: `graceMinutes = 0` and all 7 days as office days.
* `PassService` methods take an explicit `at`, and `Clock` is injected, so time is frozen without patching SQL `now()`.
* The `trg_audit_immutable` trigger (§3.3) exists in **every** environment including test (AUDIT-Q15).

### 10.10 QA tooling (QA/staging only, never production; PD R11)
(a) `npm run qa:run-job -- <name>` runs any job now; `npm run qa:reset-job -- <name> <date>` clears the run marker. (b) `npm run qa:seed -- past-visits` creates old/past-dated visits and stale states. (c) Env presets with idle lock 1 min and a short session TTL. (d) Mail fault injection: recipient domains `fail-temp.example.test` (retryable) and `fail-perm.example.test` (permanent). (e) A tool that sends validly signed SNS notifications. (f) `qa:set-clock`, which moves IST time forward on staging. None of these is registered when `NODE_ENV=production`.

CI order: lint (incl. dependency-cruiser layering) → typecheck → unit → integration → e2e. Coverage gates: state machine 100 %, gate/pass services ≥ 90 %, overall ≥ 80 %.

---

## 11. NFR mapping

| NFR | How satisfied | Owner |
|---|---|---|
| N1 ≤3 s real-time | Post-commit Socket.IO push (§7.3), debounced counters, snapshot-on-reconnect + 3 s ETag polling fallback (§7.4) | realtime, reporting |
| N2 scan→arrived ≤5 s | `POST /gate/scan` single indexed lookup on `qrToken`; `arrive` is one conditional UPDATE; `GateVisitDTO.actions` lets UI do ≤2 taps (F-G7); no external calls in the path | gate |
| N3 atomic pass allocation | §5.2: advisory lock + conditional UPDATEs + UNIQUE `currentVisitId` + CHECK constraints | gate |
| N4 300 visits/day, 30 users | Indexes in §3, snapshot ≤ ~400 rows, single Node instance + managed PG; k6 smoke | all |
| N5 availability / paper fallback | `/api/health` + `/api/health/ready`; graceful shutdown; pg-boss retries; back-entry via `occurredAt` + `backEntered` flag (S12); offline banner is frontend (D32); no sync | gate, common |
| N6 security | HTTPS/HSTS, argon2id+pepper, lockout 5/15 min, 8 h/12 h sessions + 10 min gate auto-lock, Security device binding (`X-Device-Id` on every request), server-side RBAC, CSRF (Origin + custom header), throttling, helmet | auth, common |
| N7 audit | `VisitEvent` + `AuditLog` in the mutation tx with actor, role, device, ip, old→new, reason (§10.3) | audit, scheduling |
| N8 privacy | Only name/email/phone stored; PII-free audit; log redaction; retention anonymisation + on-request anonymise; export audited; no ID fields (O4) | admin, audit |
| N9 devices | REST+Socket.IO only; CORS/cookies fit Chrome/Edge; camera handled by frontend | — |
| N10 IST | `TZ=Asia/Kolkata`, `visitDate` as IST `date`, `+05:30` wire format, cron `tz` IST, single `Clock`/IST helper in `common` | common |
| N11 backups | Managed PG daily snapshots kept 30 days, restore drill (infra); `pgboss` schema in same DB so one backup covers jobs | infra |
| N12 usability | Small, explicit gate API (`actions[]`, `admitBlockedReason`, specific error codes `QR_WRONG_DATE`/`POOL_FULL`) so UI can show clear messages | gate |
| D5/F-T1, D6/F-T2 | `ready` flag; `late-check` job | coordination |
| D14/D22 re-entry | T2 + T5 (`ready` cleared on step-out) | scheduling, gate |
| D21 duplicates | Check + partial unique index | scheduling |
| D23 pass states | `PassState` + `blocked` reasons; Security block/exit-not-returned, Admin unblock | gate, admin |
| D24 | Cancel only `scheduled`; `leftBeforeAdmit` sub-count | scheduling, reporting |
| D25 | `/gate/match`, `/unscheduled-arrivals/:id/matches` | gate, coordination |
| D26 | Export audit; `privacyNotice` template block | reporting, invites |
| D27 | `Alert` ack fields, idempotent ack, no repeat (unique `dedupeKey`) | coordination |
| D31 | `EmailProvider` adapter, `email-send` job, SNS webhook verified | invites |

---

## 12. Remaining open questions (default assumed)

| # | Question | Default assumed in this spec |
|---|---|---|
| O4 | ID verification at gate | **Excluded.** Schema has no ID fields; adding it later = new migration + DPDP review. |
| O6 | Pull-forward scope | **Same `requirementId`, same day** only (W6.5). Suggestion query isolated in `coordination` so widening to "same panel" is a one-function change. |
| O7 / O17 | Retention, deletion request | **6 months, anonymise in place** (§10.7); keep aggregates; admin endpoint for on-request deletion; audit tables carry no PII by design. Audit rows show staff names read at read time, "Former user" once a staff user is anonymised, and free-text reasons are masked server-side (AUDIT-Q13/Q14). Pending Legal. |
| O9 | Sender address / branding | `EMAIL_FROM` env (placeholder `noreply@<domain>`), display name from `Settings.officeName`; SPF/DKIM via SES domain identity to be set up by IT. |
| O10 | Gate device / Wi-Fi | Android/iPad tablet with Chrome/Edge + camera, Wi-Fi assumed reliable; outage ⇒ paper log + back-entry (D32). No offline sync. |
| O22 | Concurrency | Optimistic locking, stale write rejected with `412` (§6.1) [R]. |
| O26 | RPO/RTO, monitoring | **RPO 24 h / RTO 4 h** [R]; daily managed backups 30 d; `/api/health/ready` + log/alarm monitoring (§10.5). |
| O27 | Market check | Not blocking; no backend impact. |
| New | Security session TTL (D28 silent) | 12 h absolute + 10 min idle lock (S11). |
| New | Should `no_show` be allowed before `late`? | No — requires `late=true` (S6); Admin correction otherwise. |

---

## 13. Reconciliation log (2026-12-12)

Binding resolutions R1–R15 resolved the "Contract gaps" reported by the folder specs; the final sweep L1–L12 (shared + backend) closed the remaining leftovers. They override any conflicting text in any folder `SPEC.md`; folder specs replace their gap with "Resolved: Rn" / "Resolved: Ln".

| R-id | What changed | Sections touched |
|---|---|---|
| R1 Events | Added `user.credential_reset` (users → auth revokes sessions), AuditLog `auth.session_revoked` (revocation + expiry, not `auth.logout`), `visit.contact_noted` (contact notes bump `Visit.version`, ⇒ `visit.upsert`); coordination also consumes `visit.updated`, `visit.pulled_forward`, `settings.updated` | §5.1, §6.3, §6.6, §7.2, §9, §10.1, §10.6 |
| R2 Pass outcome | `passReturned:boolean` replaced by `passOutcome: returned\|not_returned\|lost` (new Prisma enum `PassOutcome`, `Visit.passOutcome`) on exit, step-out, close-open (required when `inside`); `not_returned` and `lost` block the pass | §3.2, §4, §5.1 (T4, T5, T14, T15), §5.2, §6.2, §6.5, §6.6, §9 |
| R3 QR scan | `POST /gate/scan` accepts `IVM1.<token>` or a bare token; `QR_WRONG_DATE`/`QR_INVALIDATED`/`QR_CANCELLED` carry `details:{visitId, candidateName, visitDate, slotStart, phoneLast4}` for the unscheduled-form prefill | §5.3, §6.5, §6.8 |
| R4 Layering | Sanctioned scheduling write API (`transition()` named ops; publishes no events, never writes `Pass`), invites may call it, `AnonymisationService` orchestration, `reporting.LiveReadService` + read-only SQL exception, template whitelist in `common`, `HOUSEKEEPING_TASKS`/`HEALTH_CONTRIBUTORS` tokens, L0 import order, `RolesGuard` in `common` / `SessionGuard` in `auth` | §1.2, §1.3 (rules 3–10), §2, §5.1, §8, §9, §10.2 |
| R5 Health | `/api/health` and `/api/health/ready`, outside `/api/v1` | §2, §6.1, §6.6, §10.5, §11, §12 |
| R6 Schema | All UUID PKs `@default(dbgenerated("gen_random_uuid()"))`; raw SQL sets `"updatedAt"` and quotes camelCase; `@@index([recordedAt])` on `VisitEvent`; `PassService` methods take explicit `at` | §3.1, §3.2, §5.2 |
| R7 Scheduling API | `excludeVisitId` on duplicate-check; import preview rows `{rowNumber, status valid\|invalid\|duplicate, errors[{field,code,message}], data}`; `IMPORT_HAS_ERRORS` (409); `DELETE /imports/visits/:batchId` (→ `discarded`); import file formats; requirement `code` upper-cased and immutable; office-day / office-hours rule; e-mail-only candidate matching; `GET /schedule/day` returns all statuses | §3.2, §6.4, §6.8 |
| R8 Resend / templates | Resend kind is `invite` until an invite reached `sent`/`delivered`, then `updated_invite`; reschedule/updated reuse the invite template with a prefix line; cancellation template has its own placeholders; `{{privacyNotice}}` mandatory (422) | §3.2 (Settings), §6.4, §6.6 |
| R9 Reporting | Metric formulas, EOD section shapes, CSV rules copied into root as §6.6.1; rates are fractions or `null`; `/reports/visits` sort allow-list and default; EOD scope per role; `passesBlocked[]` vs `passNotReturned[]` (UI de-duplicates by `passNumber`); `Content-Disposition` filenames; audit row before streaming | §6.6, §6.6.1, §8 |
| R10 Snapshots | `GET /dashboard/snapshot?date=` for any date (past = read-only, includes cancelled/rescheduled); gate tabs derived client-side, `GET /gate/visits?tab=` kept; `expected_next_hour` includes late not-yet-arrived; `unscheduledPending` is `UnscheduledArrivalDTO[]` | §4, §6.2, §6.5, §6.6 |
| R11 DTOs | `asOf` on every DTO with live durations; `AuditFeedRow.actorName`; `audit_feed.source` and `at = recordedAt`; inclusive IST `from`/`to`, keyset `(at, source, id)`; `AlertDTO.payload` per type; `link_visit` to an other-date visit returns the resulting today visit; `etaMinutes` 1–480 | §3.3, §5.1 (T12), §6.1, §6.2, §6.6, §8 |
| R12 Auth | Login `{username, secret}`, no mode toggle/endpoint; `attemptsRemaining` / `retryAfterSeconds` + `Retry-After`; Security `mustChangeCredential=false`, cannot change own PIN, `change-credential` TA/Admin only; `/auth/me` returns `idleLockMinutes`; client idle timer calls `POST /auth/lock`; `X-Device-Id` match on every request; socket lock = `session.locked` + disconnect, `server.hello.locked`, ≤ 5 sockets/session and 3 extra dates; failed-login counters do not bump `User.version`; Security↔staff role switch ⇒ 422 (superseded in part by PD-2/PD-3: device mismatch is 401, a locked socket stays connected on `user:{id}`) | §1.5, §3.2, §6.1, §6.3, §6.8, §7.1, §7.2, §10.1 |
| R13 Correction | `transition(op='correct', {set, reason})`; `rescheduled` visits not correctable; timestamps ≤ now and on the visit date; `exitedAt` required for `exited`; `corrected` VisitEvent; does not set `backEntered` | §1.5 (S12), §5.1 (T15), §6.6 |
| R14 Settings / anonymise | `PUT /admin/settings` strict full body (pass numbers 1–9999, ≤ 200, retention ≤ 120, `officeCloseTime ≤ endOfDayTime`); anonymise-on-request ⇒ 409 `INVALID_TRANSITION` (`details.reason="ACTIVE_VISITS"`); `POST /admin/retention/run` ⇒ 202 `{data:{queued:true, jobId}}` | §3.2, §3.3, §5.2, §6.6, §8, §10.7 |
| R15 Tests | No pg-boss cron in `NODE_ENV=test` (`runJob(name)`); overridable SNS cert fetcher; E2E reads `qrToken` via SQL helper (settings: grace 0, 7 office days) | §8, §10.9 |
| L1 Pass outcome on Visit | `Visit.passOutcome` (`PassOutcome`, nullable) replaces `passReturned` everywhere; gate writes it on exit, step-out and close-open (required whenever the op releases a pass, no default); reporting `passNotReturned[]` = today's visits with `passOutcome = not_returned`, read from the column, not from event data | §3.2, §5.1 (T4, T5, T14), §6.6.1 |
| L2 DTO name | `UnscheduledArrivalDTO`, never `UnscheduledDTO` | §6.2, §6.5 |
| L3 QR error codes | `QR_CANCELLED` (visit cancelled), `QR_INVALIDATED` (`details.reason` = `rescheduled\|anonymised`), `QR_WRONG_DATE` (valid, other date); all three carry the R3 details | §6.5, §6.8 |
| L4 Credential fields | Login `{username, secret}`; unlock `{secret}`; change-credential `{currentSecret, newSecret}`; no request body uses `credential` (replaces the earlier "unlock keeps `credential`" decision) | §6.3, §10.5 |
| L5 Template placeholders | One placeholder set for all templates: `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`; cancellation may use any except `{{qrImage}}`; `{{privacyNotice}}` required in the invite body; replaces the R8 `{{visitDate}}`/`{{slotStart}}` names | §3.2, §6.4 |
| L6 Layering | admin (L5) → invites (L2) allowed (`invites.anonymiseEmailMessages`); `HOUSEKEEPING_TASKS` and `HEALTH_CONTRIBUTORS` tokens defined in `common` (L0), any module contributes, `jobs` consumes `HOUSEKEEPING_TASKS`; `common` registers its own `IdempotencyRecord` purge; `settings.updated` cache-invalidate listener lives in `config/settings.service.ts` | §1.2, §1.3 (rules 7, 10), §8 |
| L7 Scheduling API | Added `appendEvent(tx, visitId, type, data, {bumpVersion?})` (contact notes: `contact_noted`, `bumpVersion:true`), `flagLateBatch(tx, visitIds, at)`, `anonymiseCandidate(tx, {candidateId, visitIds, candidateToo})`; close-open uses op `exit` with VisitEvent type `eod_closed` | §1.2, §1.3 (rule 6), §5.1 (T14) |
| L8 Alerts | `Alert.payload` stores ids and non-PII values only; `candidateName`/`name`/`phoneLast4` in `AlertDTO.payload` are read-time projections; `eod_open_items` payload `{date, count, kind:'eod'\|'carryover'}`; `pass_not_returned` raised only for `blocked(not_returned)`, not `lost` | §3.2, §6.2, §8 |
| L9 Gate | Close-open is today only: past day ⇒ 409 `VISIT_NOT_TODAY` (S and A), Admin uses correction (T15); `GateQueryService` is internal to gate, realtime reads only through `reporting.LiveReadService` | §1.2, §5.1 (T14), §6.5 |
| L10 Auth | Unknown username: `INVALID_CREDENTIALS` with the same shape, `attemptsRemaining` from a per-username throttle counter (Postgres or in-memory), so timing and shape match a real user; closes the enumeration gap | §6.3, §6.8, §10.1 |
| L11 Jobs | The singleton key for retention is `retention-purge` | §8 |
| L12 Import errors | `IMPORT_HAS_ERRORS.details` = `{invalidRows, validRows}` (already in §6.4/§6.8, confirmed) | §6.4, §6.8 |
| **Product decisions 2026-12-12/13** | Applied from `product-decisions.md` (accepted by the product owner; they override any older text above): | |
| PD-1 Global rules | Order of checks (R1); strict bodies → 422, unknown query ignored, malformed path id → 404, trim (R2); `If-Match` format (R3); paging 25/100, `-field`, nulls last, `INVALID_CURSOR` (R4); no-change saves = 200, no bump/audit/event (R5); rate-limit table (R6); what is audited (R7); `X-Device-Id` format and TA/Admin leniency (R8); India-only phones (R9); duration display (R10); QA tooling (R11, §10.10); 2-minute response target (R12) | §6.1, §7.3, §10.3, §10.10 |
| PD-2 Auth/session | Device mismatch = **401 `UNAUTHENTICATED`** (was 403), session kept, `auth.device_mismatch` audit; CSRF = 403 `FORBIDDEN` `details.reason:"csrf"` (GATE-Q10/AUTH-Q1/Q10); change-credential revokes other sessions (AUTH-Q2); password 10–128, secrets untrimmed, username format with no login oracle (AUTH-Q3/Q12); role change revokes sessions via `user.role_changed {userId, from, to}` and revoke reason `role_changed` (AUTH-Q14/USERS-Q10); self-actions → 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (USERS-Q5); lock is Security-only (REALTIME-Q11) | §3.2, §6.1, §6.3, §6.8, §9, §10.1 |
| PD-3 Realtime | A locked session stays connected on `user:{id}` only, `server.hello{locked:true}` (REALTIME-Q1, §7.1 corrected); subscribe limits and ack codes `INVALID_DATE` / `SUBSCRIPTION_LIMIT` / `RATE_LIMITED` (Q3, Q12); public settings = `passTotal, graceMinutes, officeOpenTime, officeCloseTime, endOfDayTime, officeDays`, no `idleLockMinutes`/`officeName` (Q2, ADMIN-Q11); walk-in name/phone as entered (Q5); `invite_delivered` is an emit cause only (INVITES-Q9) | §6.1, §6.6, §7.1, §7.2 |
| PD-4 Gate/QR | Anonymised visit scan = `QR_UNKNOWN`; `QR_INVALIDATED.details.reason` is `rescheduled` only (GATE-Q3); Security asking another date → 403 (GATE-Q5); exit/step-out/close-open with `not_returned`/`lost` writes one `pass.blocked` row, `returned` writes `pass.released` (GATE-Q12) | §5.1, §6.5, §6.8 |
| PD-5 Admin/correction | Correcting a `rescheduled` visit → **422 `CORRECTION_INVALID`** (was 409); `slotStart` may be later than now; from→to rules; `visitDate` not correctable (ADMIN-Q1/Q5/Q7); `privacyNotice` required, `reportingInstructions` optional, `passesFullAlertMinutes` 1–240 (ADMIN-Q2/Q3); `idleLockMinutes` env-only (ADMIN-Q11); re-adding a pass number reactivates the row (Q13); anonymised candidates never re-identified (Q14) | §3.2, §3.3, §5.1 (T15), §5.2, §6.6, §10.4 |
| PD-6 Audit | Feed row = nested `actor{kind,id,displayName,role}` + flat `actorName`, plus allow-listed `meta` (AUDIT-Q1/Q3); taxonomy: `import.discarded`, `invite.resent`, `auth.device_mismatch`, `pass.blocked` for `not_returned`/`lost`, `auth.locked_out` replaces the 5th `login_failed`, `before.failedAttempts` on `user.unlocked` (Q6/Q7/Q10/Q11); one row per mutating request (Q8); reason masking and "Former user" (Q13/Q14, Legal pending); immutability trigger in all environments (Q15) | §3.2, §3.3, §6.2, §6.6, §10.3, §10.6 |
| PD-7 Scheduling | Unique index on (visit date, normalised phone) for non-cancelled visits via denormalised `Visit.phoneE164` (SCHED-Q6); requirement code `^[A-Z0-9._-]{2,40}$`, PATCH `code` → 422 (Q1); import rules and error codes (Q4); QR unchanged by edits (Q5); candidate edits apply to all visits (Q7); limits 200/1000/150/254 (Q8); batch discard/commit conflicts (Q9); `Idempotency-Key` on every mutating route (Q10); `active=all` (Q13); PATCH slot on another date → 422 (Q15) | §3.2, §3.3, §6.4, §6.7 |
| PD-8 Coordination/jobs | `DELETE /ready` idempotent; no-show precedence; pull-forward ≥ now and not onto a Ready target; contact note on anonymised → `ANONYMISED`; manual block raises no `pass_not_returned`; EOD/carry-over titles; alerts `limit` 1–50 and ack-all by filter; Late only on office days, today (COORD-Q1…Q17); passes-full clock from any pass change, acknowledged-unresolved still dedupes; retention skips non-terminal/pass-holding visits, one `retention.run` row per run; settings cache ≤ 60 s; job health in `/api/health/ready` (JOBS-Q3…Q13) | §5.1, §6.6, §8 |
| PD-9 Reporting | Future date allowed, past-date current-state sections `[]`, date range 2000-01-01…today+366 (REPORTING-Q2); `q` rules (Q3); paging (Q4); running intervals to request time (Q6); EOD CSV merge and real-date filename (Q8/Q9); `peakPassesInUse` 0 (Q1); cache invalidation (Q13) | §6.1, §6.6, §6.6.1 |
| PD-10 Invites | Resend throttle wins / coalesced 202 (INVITES-Q1); SNS flag scope, 400 on bad message type, failed-ignored, Complaint outranks Bounce (Q3/Q4/Q7/Q12); placeholder strictness (Q5/Q6) | §6.4 |

Product-decision items that remain with Legal / others: audit "Former user" and reason masking (Legal, O17); India-only phones (TA lead); strict-body check against existing client code (Engineering).

Decisions taken while applying (not spelled out in the resolutions): `passOutcome` is required on exit/step-out (no default); `QR_CANCELLED` is the code for a cancelled visit and `QR_INVALIDATED` (`reason: rescheduled|anonymised`) for the rest; `IMPORT_HAS_ERRORS.details` is `{invalidRows, validRows}`; `UnscheduledDTO` is renamed `UnscheduledArrivalDTO` (L2); `/auth/unlock` now takes `{secret}` (L4; the earlier decision to keep `credential` is superseded).
