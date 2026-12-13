# `backend/src/database/` — Prisma setup, schema layout, transactions, raw SQL (SPEC)

**Status:** v1.1 · Conforms to `backend/SPEC.md` §3 (data model), §5.2 (atomic admit), §1.3 (layering). Layer **L0**. Product decisions of 2026-12-13 (`product-decisions.md`) applied. **The root §3.2 schema text is canonical** — this file does not restate field lists; it fixes how the schema is organised, constrained, accessed and evolved. Any field/enum change = change root first, then `schema.prisma`, then a migration.

## 1. Purpose
Own the persistence foundation: `schema.prisma` (16 models, 16 enums), the `PrismaService`, the transaction + after-commit hook mechanism, advisory-lock and raw-SQL helpers, Prisma error classification, and the conventions (naming, IST, versioning) all modules follow. Migrations and seeds have their own specs (`migrations/`, `seeds/`).

## 2. Requirements traced
| ID | Requirement | Where |
|---|---|---|
| N3 | Atomic pass allocation, never > N, no reuse | `withPoolLock`, conditional UPDATEs, `Pass.currentVisitId UNIQUE`, `chk_pass_state` (§4.6–4.7) |
| N4 | 300 visits/day, 30 users | index set (§4.3), pool sizing (§4.8) |
| N7 | Audit in same tx | `transaction()` is the only way to get a `TxClient`; AuditLog/VisitEvent tables + `audit_feed` |
| N8 | PII minimisation, anonymisation | PII columns nullable; no ID fields (O4); audit tables PII-free (S3) |
| N10 | IST | `timestamptz(3)` UTC + `date` IST rule (§4.9) |
| N11 | Backups | `pgboss` schema shares the DB (one backup) |
| D21 | One active visit/candidate/day | `uq_visit_candidate_date` |
| D23 | Pass states | `PassState`, `chk_pass_state` |
| D24 | `leftBeforeAdmit` only when exited | `chk_visit_lba` |
| D30 | Prisma + raw SQL for atomic admit | §4.7 |
| D29 | pg-boss in same Postgres | separate `pgboss` schema, not Prisma-managed |
| D35 | Per-folder spec | this file |
| S1–S5, S7, S8, S14 | Table split, VisitEvent/AuditLog, flags, capacity rule, versioning, `stateChangedAt` | §4.2–4.7 |
| O22 | Optimistic locking | `version` column + `versioning.ts` helpers |

## 3. Planned files (`backend/src/database/`)
| File | Role |
|---|---|
| `schema.prisma` | Single schema file (generator `prisma-client-js`, datasource `postgresql` using `env("DATABASE_URL")`); content = root §3.2 verbatim, sections in the same order |
| `database.module.ts` | `@Global()` module exporting `PrismaService` |
| `prisma.service.ts` | `PrismaClient` subclass: connect/disconnect, slow-query logging, `transaction()`, `client(tx?)` |
| `tx.ts` | `TxClient` type, brand check, `onCommit(tx, cb)` registry (WeakMap) |
| `advisory-locks.ts` | `AdvisoryLock` constants (`PASS_POOL = 7301`), `withPoolLock(tx, fn)`, `lockXact(tx, key)` |
| `versioning.ts` | `versionedWhere(id, expected?)`, `bumpVersion` (`{version:{increment:1}}`) |
| `prisma-errors.ts` | `classifyPrismaError(e)` → `{kind:'unique'\|'check'\|'fk'\|'notfound'\|'serialization'\|'other', constraint?}` |
| `raw.ts` | Re-exports `Prisma.sql`/`Prisma.join`, identifier-safe helpers (camelCase columns are always double-quoted). No id helper is needed: UUID PKs have a DB default (R6) |
| `index.ts` | Barrel |
| `migrations/` · `seeds/` | See their specs |
| `*.spec.ts` | Unit tests (error classification, versioning, hook registry) |

## 4. Contracts

### 4.1 Schema organisation
Sections of `schema.prisma`, in order: generator/datasource · enums · identity (`User`, `Session`) · scheduling (`JobRequirement`, `Candidate`, `Visit`, `VisitEvent`, `ImportBatch`) · gate (`Pass`, `UnscheduledArrival`) · coordination (`Alert`, `ContactNote`) · invites (`EmailMessage`) · admin/cross-cutting (`Settings`, `AuditLog`, `IdempotencyRecord`, `JobExecution`). Prisma preview features: **none**. Prisma 6.x pinned; schema path set in `package.json#prisma.schema = src/database/schema.prisma` so `migrations/` is its sibling.

### 4.2 Enums (15; Postgres enum types, member names = wire values, no `@map`)
`Role` · `VisitStatus` · `VisitSource` · `InviteStatus` · `VisitEventType` · `ActorKind` · `PassState` · `PassBlockedReason` · `PassOutcome` · `AlertType` · `AlertSeverity` · `ContactOutcome` · `UnscheduledStatus` · `EmailKind` · `EmailStatus` · `ImportBatchStatus` — members exactly as root §3.2 / §4 (a unit test parses `schema.prisma` and compares to the root §4 table kept in `test/fixtures/enums.ts`). `PassOutcome` (`returned not_returned lost`, L1) is a **Prisma/DB enum** that types the nullable `Visit.passOutcome` column (it replaces the old `passReturned` boolean everywhere); `GateTab`, `GateAction` and admit-block reasons are **API-level** enums (Zod), not DB enums.

### 4.3 Models, keys, relations, indexes
All field names/types/lengths per root §3.2. "Prisma idx" = declared in `schema.prisma`; "raw" = hand-written (see §4.4).
| Model | PK | Unique | FKs | Prisma `@@index` | Raw (migrations) | Sole writer (root §1.3) |
|---|---|---|---|---|---|---|
| `User` | uuid | `username` | — | `(role,active)` | — | users (+auth via UsersService) |
| `Session` | uuid | `tokenHash` | `userId→User` | `(userId,revokedAt)`, `(deviceId,revokedAt)`, `(expiresAt)` | — | auth |
| `JobRequirement` | uuid | `code` | — | — | — | scheduling |
| `Candidate` | uuid | `email` (nullable) | — | `(phone)` | `idx_candidate_name_trgm`, `idx_candidate_phone_trgm` | scheduling (+admin anonymise) |
| `Visit` | uuid | `qrToken`, `rescheduledFromId` | `candidateId`, `requirementId`, `rescheduledFromId→Visit` | `(visitDate,status)`, `(visitDate,slotStart)`, `(requirementId,visitDate)`, `(candidateId,visitDate)`, `(status,visitDate)`, `(importBatchId)` | `uq_visit_candidate_date`, `uq_visit_date_phone` (SCHED-Q6, §4.4), `idx_visit_ready_queue`, `idx_visit_late_scan`, `idx_visit_invite_problem`, `chk_visit_inside/waiting/exited/ready/lba` | scheduling (`VisitsService.transition`) |
| `VisitEvent` | bigint serial | — | `visitId→Visit` | `(visitId,id)`, `(type,occurredAt)`, `(occurredAt)`, `(recordedAt)` (R6; serves the `audit_feed` keyset on `at = recordedAt`) | `trg_visitevent_immutable` (§4.4) | scheduling (`appendEvent`) |
| `ImportBatch` | uuid | — | — (`createdById` plain) | — | — | scheduling |
| `Pass` | `number` (int, manual) | `currentVisitId` | `currentVisitId→Visit` | `(state,active)` | `chk_pass_state` | **gate.PassService only** |
| `UnscheduledArrival` | uuid | `resolvedVisitId` | `resolvedVisitId→Visit` | `(visitDate,status)` | — | gate (record) / coordination (resolve via `UnscheduledService`) |
| `Alert` | uuid | `dedupeKey` | `visitId→Visit` | `(acknowledgedAt,requiresAck,createdAt)`, `(visitId)`, `(type,createdAt)` | `idx_alert_open` | **coordination.AlertsService only** |
| `ContactNote` | uuid | — | `visitId→Visit` | `(visitId,createdAt)` | — | coordination |
| `EmailMessage` | uuid | — | `visitId→Visit` | `(visitId,queuedAt)`, `(status,queuedAt)`, `(providerMessageId)` | — | invites |
| `Settings` | int, default 1 | — | — | — | `chk_settings` | admin |
| `AuditLog` | bigint serial | — | — | `(entityType,entityId,at)`, `(actorId,at)`, `(action,at)`, `(at)` | `audit_feed` view, `trg_auditlog_immutable` (§4.4) | **audit.AuditService only** |
| `IdempotencyRecord` | uuid | `(userId,key)` | — | `(createdAt)` | — | common |
| `JobExecution` | `key` varchar(80) | — | — | — | — | jobs / reporting |

Intentional non-FKs (root §3.2): actor/creator/author columns (`createdById`, `readyById`, `actorId`, `recordedById`, `resolvedById`, `blockedById`, `acknowledgedById`, `updatedById`), `Visit.importBatchId`, `Alert.unscheduledArrivalId`, `UnscheduledArrival.suspectedVisitId`, `Alert.passNumber`, `Visit.passNumber` — audit/history rows must survive entity changes and never block deletes/anonymisation. **No `onDelete: Cascade` anywhere**: rows are never deleted by the app (retention anonymises; housekeeping deletes only `Session`, `IdempotencyRecord`, `ImportBatch`, `JobExecution`).

### 4.4 Hand-written SQL objects (authoritative list = root §3.3; created by migrations)
Extensions `pg_trgm`, `pgcrypto` · `uq_visit_candidate_date` (partial unique) · **`uq_visit_date_phone`** (partial unique, SCHED-Q6) · `chk_visit_inside`, `chk_visit_waiting`, `chk_visit_exited`, `chk_visit_ready`, `chk_visit_lba`, `chk_pass_state`, `chk_settings` · `idx_visit_ready_queue`, `idx_visit_late_scan`, `idx_visit_invite_problem`, `idx_candidate_name_trgm`, `idx_candidate_phone_trgm`, `idx_alert_open` · view `audit_feed` · **triggers `trg_auditlog_immutable`, `trg_visitevent_immutable`** (AUDIT-Q15). All identifiers in these statements are **double-quoted camelCase** (root §3.3 prints some unquoted; Postgres would fold them). The additions marked bold are product decisions of 2026-12-13 and need root §3.2/§3.3 to list them (see §10).

**`uq_visit_date_phone` and `Visit.phoneE164`.** The phone number lives on `Candidate`, and a unique index cannot span two tables, so `Visit` carries a **denormalised** `"phoneE164" varchar(16) NULL` (E.164, `+91…`, PD-R9). Index: `CREATE UNIQUE INDEX uq_visit_date_phone ON "Visit"("visitDate","phoneE164") WHERE status NOT IN ('cancelled','rescheduled') AND "phoneE164" IS NOT NULL;` — two non-cancelled visits with the same phone on the same date cannot both exist, so parallel creates with one phone cannot both succeed (D21 holds even when the app-level check races). `scheduling` (sole writer of `Visit`) sets `phoneE164` from the candidate's normalised phone inside the create transaction, re-syncs it on every non-terminal and all non-cancelled visits of a candidate when the candidate's phone is edited (SCHED-Q7: a PATCH changes the candidate's name/phone on all of their visits), and sets it to NULL on anonymisation. A violation is classified `unique` with constraint `uq_visit_date_phone` and mapped to `DUPLICATE_VISIT` (`details.match:"phone"`).

**Audit immutability (AUDIT-Q15), in every environment including test.** `trg_auditlog_immutable`: `BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION audit_reject_change()` raising `audit_immutable: AuditLog is append-only` (ERRCODE `integrity_constraint_violation`). `trg_visitevent_immutable`: the same function on `"VisitEvent"` rejects every DELETE and every UPDATE except one that changes only the PII-scrubbing columns (`reason`, `data`), which the retention/anonymisation path needs (root §10.7); any change to another column is rejected. No `TRUNCATE` trigger exists, so the test harness' `resetDb()` (`TRUNCATE … RESTART IDENTITY CASCADE`) keeps working; production ops additionally revoke `TRUNCATE`/`DELETE` on these tables from the application role. Audit write routes do not exist (404, not 405). Migrations never `UPDATE`/`DELETE` audit rows; removing a trigger needs `-- DESTRUCTIVE-OK` and Legal sign-off.

### 4.5 Naming conventions
| Object | Convention |
|---|---|
| Table / enum type | Prisma model/enum name, PascalCase, quoted in raw SQL (`"Visit"`); **no `@@map`/`@map`** |
| Column | camelCase as in schema, quoted in raw SQL |
| Prisma-generated index/constraint | Prisma defaults (`Visit_visitDate_status_idx`, `…_key`, `…_fkey`) — never renamed |
| Hand-written | lowercase snake: `idx_<table>_<purpose>`, `uq_<table>_<purpose>`, `chk_<table>_<rule>`, view `audit_feed` |
| Timestamps | `timestamptz(3)` UTC; business dates `@db.Date` |
| IDs | UUID PKs: `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid` (**DB-generated default**, so raw INSERTs need no id, R6); `bigint` serial for `VisitEvent`/`AuditLog` |
| Versioning | `version Int @default(1)` on mutable aggregates, +1 on every write |
| Flags/booleans | positive names (`ready`, `late`, `active`), never `isX` |

### 4.6 Versioning, conditional writes
* Preferred: Prisma `updateMany({ where: versionedWhere(id, expected) + state predicates, data: {…, ...bumpVersion} })`; `count === 0` ⇒ re-read and classify (`VERSION_CONFLICT` | `INVALID_TRANSITION` | …). Never read-then-write.
* `@updatedAt` is **client-side** in Prisma: raw `UPDATE`/`INSERT` on `User`, `JobRequirement`, `Candidate`, `Visit`, `Settings`, `Pass` (and any table with `updatedAt`) must still set `"updatedAt"` explicitly (R6; the root §5.2 SQL does). Inside `PassService` the value is the explicit `at` parameter, never SQL `now()`.
* Raw `INSERT`s omit `id`: every UUID PK has a DB default `gen_random_uuid()` (R6), so `Alert`, `IdempotencyRecord`, etc. need no id in raw SQL.
* Quote every camelCase identifier in raw SQL (`"updatedAt"`, `"visitDate"`) (R6).
* Failed-login counters on `User` do not bump `User.version` (R12); `version` increments only on real aggregate changes. A save that changes nothing does **not** bump the version (PD-R5).
* **`Visit.version` bump rules (REPORTING-Q13).** Besides every `Visit` write, the version of the **affected visits** is bumped (same transaction, set-based, raw spot #13) when (a) a `JobRequirement` field shown on visits (title, hiring manager, panel text, archive state) really changes: all visits with that `requirementId`; (b) a `Candidate` field shown on visits (name, phone, email) really changes or the candidate is anonymised: all visits with that `candidateId`. This makes the ETag change so open screens and `If-Match` writers see the edit (stale writers get 412). `updatedAt` is set explicitly in the same statement. The existing `(requirementId,visitDate)` and `(candidateId,visitDate)` indexes serve it. Past-day metric caches are invalidated by an Admin correction or anonymisation (reporting/admin; no schema change).

### 4.7 Raw SQL spots (everything else uses the Prisma client)
| # | Spot (owner) | Why raw | Statement shape |
|---|---|---|---|
| 1 | **Atomic admit** (gate) | subquery count vs `cardinality("passNumbers")`, `COALESCE`, interval maths | root §5.2 verbatim: `pg_advisory_xact_lock(7301)` → conditional `UPDATE "Visit" … RETURNING` → conditional `UPDATE "Pass" … RETURNING` (counts + `Settings` subquery) |
| 2 | Pass release / block (gate) | `CASE` on `passOutcome` (`returned`→free, `not_returned`/`lost`→blocked), `WHERE "currentVisitId"=$visit AND state='in_use'` | §5.2 release SQL (no pool lock); `"stateChangedAt"`/`"updatedAt"` bound from `$at` (R6) |
| 3 | `PassService.syncPassNumbers` (admin→gate) | multi-row diff under the pool lock | `withPoolLock(tx, …)` then inserts/deactivations (timestamps from `$at`; ids from the DB default) |
| 4 | Admin correction to `inside` | needs free pass + capacity check under the lock | same locked sequence as #1, via `VisitsService.transition(tx, id, 'correct', {set, reason})` + `PassService` run by admin (R13) |
| 5 | `late-check` (coordination) | set-based `UPDATE … WHERE status='scheduled' AND late=false AND "visitDate"=$today AND "slotStart" + $grace <= $now RETURNING id,…` | uses `idx_visit_late_scan` |
| 6 | Alert raise (coordination) | need "was it inserted?" | `INSERT … ON CONFLICT ("dedupeKey") DO NOTHING RETURNING id` |
| 7 | `JobExecution` marker (reporting/jobs) | insert-or-skip | `INSERT … ON CONFLICT (key) DO NOTHING RETURNING key` |
| 8 | Idempotency claim (common) | claim/stale re-claim | `INSERT … ON CONFLICT ("userId",key) DO NOTHING RETURNING id`; conditional `UPDATE` for stale claim |
| 9 | Fuzzy search (`/gate/search`, `/gate/match`, `/matches`) | trigram operators / `ILIKE` on `lower(name)`, `phone` | `lower(c.name) ILIKE $q OR c.phone ILIKE $q`, ranked by `similarity()` |
| 10 | `audit_feed` queries (audit) | view not modelled in Prisma | `$queryRaw` with keyset on `(at DESC, source, id DESC)`; `source` ∈ `audit_log\|visit_event`; `at` = `recordedAt` for visit rows; `from`/`to` are inclusive IST days (R11) |
| 11 | Reporting aggregates (reporting) | `FILTER`, `percentile`, group by IST day | optional; must stay read-only |
| 12 | Retention batches / housekeeping deletes (admin/jobs) | `WHERE id IN (SELECT … LIMIT 500)` | batched, idempotent predicates (never on `AuditLog`/`VisitEvent` rows, AUDIT-Q15) |
| 13 | `Visit.version` bump on requirement/candidate edits (scheduling) | set-based `UPDATE "Visit" SET version = version + 1, "updatedAt" = $at [, "phoneE164" = $phone] WHERE "requirementId" = $id` / `WHERE "candidateId" = $id` | REPORTING-Q13, SCHED-Q7; only when a value really changed |

Raw-SQL rules: only via `Prisma.sql` tagged templates (parameterised; string concatenation of user input is lint-banned); lives in the owning module's `*.queries.ts`; never uses `CURRENT_DATE`/`now()::date` (today/“now” come from `Clock` and are bound as parameters — keeps tests deterministic and TZ-independent); SQL `now()` is allowed only for bookkeeping columns outside `PassService` (`"updatedAt"`, `recordedAt`-style defaults). `"stateChangedAt"` and every other `Pass` timestamp are bound from `PassService`'s explicit `at` parameter (R6) so tests can freeze time.

### 4.8 `PrismaService` and transactions
```
PrismaService extends PrismaClient
  transaction<T>(fn:(tx:TxClient)=>Promise<T>, opts?:{ isolation?: 'ReadCommitted'(default)|'Serializable', maxWaitMs=5000, timeoutMs=10000 }): Promise<T>
  client(tx?: TxClient): TxClient | this         // "use the caller's tx if given"
TxClient = Prisma.TransactionClient (branded)
onCommit(tx, cb): void                          // registry used by EventBus; callbacks run after COMMIT, in registration order; dropped on rollback
withPoolLock(tx, fn)                            // SELECT pg_advisory_xact_lock(7301) then fn()
```
* `transaction()` wraps `$transaction(interactive)`; on success runs `onCommit` callbacks (errors caught + logged); on failure discards them. Retries up to 2× on `40001`/`40P01`/`P2034` with 25–100 ms jitter — callbacks must therefore be re-runnable (no external side effects inside).
* Services expose `…(tx?)` variants; cross-module calls always pass the caller's `tx` (state-machine rule, root §1.3 #3).
* **Lock order** (deadlock avoidance): pool advisory lock **first**, then `Visit` row, then `Pass` row; never take the pool lock after row updates.
* Pool: `DATABASE_URL` carries `connection_limit` (prod 10, test 40 for concurrency tests) and `pool_timeout=10`; pg-boss uses its own pool (≤ 10). Total < `max_connections` − 20.
* Slow-query log: queries > 250 ms logged at `warn` with duration and SQL text, **never parameters** (PII).
* Shutdown: `onModuleDestroy` → `$disconnect()` after HTTP drain and pg-boss stop.

### 4.9 IST handling
* Instants: stored UTC `timestamptz(3)`; Node `TZ=Asia/Kolkata` is cosmetic — never rely on it.
* `visitDate`/`UnscheduledArrival.visitDate`: `date` = IST calendar date. Convert only via `common/time` `isoToDbDate`/`dbDateToIso` (Date at UTC midnight ⇄ `YYYY-MM-DD`); never `new Date(y,m,d)`.
* "Events of day D" = range `[startOfIstDay(D), startOfIstDay(D+1))` on `occurredAt`; visits of day D = `"visitDate" = D`.
* DB session timezone is irrelevant (no `timestamp without time zone` columns exist).

### 4.10 Error classification (`prisma-errors.ts`)
`P2002` → `unique` (constraint from `meta.target`, includes `uq_visit_candidate_date`, `uq_visit_date_phone`, `Candidate_email_key`, `Visit_qrToken_key`); a trigger exception whose message contains `audit_immutable` → `check` kind with that name (never reachable from services; asserted by tests); SQLSTATE `23514` (raw `P2010` or unknown-request error whose message contains `chk_*`) → `check` + constraint name; `23503`/`P2003` → `fk`; `P2025` → `notfound`; `40001`/`40P01`/`P2034` → `serialization`. Services translate expected kinds into `AppError`s (`DUPLICATE_VISIT` for both `uq_visit_candidate_date` and `uq_visit_date_phone`, `CODE_TAKEN`, `USERNAME_TAKEN`, `INVALID_TRANSITION`); unexpected kinds surface as 500.

## 5. Rules
1. `schema.prisma` equals root §3.2 (field names, types, lengths, defaults, relations, indexes, enums); a CI test diffs a normalised parse of both.
2. Only `PrismaService` is injected; no module constructs its own `PrismaClient`; writes to a table happen only in its owner module (§4.3 last column); reads of foreign tables go through the owner's `*QueryService`.
3. Every mutating service method runs in `PrismaService.transaction()`; audit/event/idempotency writes happen inside it; after-commit events via `EventBus.publishAfterCommit`.
4. State changes use a conditional write (`WHERE` on current state and, when supplied, `version`) and bump `version` in the same statement; `0 rows` is always re-classified, never ignored.
5. Admit/pool-changing operations take `withPoolLock` first; the admit SQL is exactly root §5.2.
6. All hand-written objects of root §3.3 exist after `migrate deploy` (verified by catalogue test); no DB object is created outside a migration.
7. No raw SQL string concatenation; no `CURRENT_DATE`; raw inserts omit `id` (DB default, R6) but set `"updatedAt"` where Prisma would; camelCase columns are quoted.
8. Audit-bearing JSON (`VisitEvent.data`, `AuditLog.before/after/meta`) never contains PII (S3); `PrismaService` logging never prints parameters.
9. No cascade deletes; no hard-delete of `Visit`, `Candidate`, `VisitEvent`, `AuditLog`, `Pass`. `AuditLog` rows are never updated; `VisitEvent` rows are only ever scrubbed in `reason`/`data` by anonymisation; the triggers enforce this in **every** environment including test (AUDIT-Q15).
10. Time rule: business timestamps come from `Clock`, passed as parameters (`PassService` takes an explicit `at`, R6); DB `now()` only for bookkeeping columns outside `PassService`.
11. `Settings` is a singleton: `id = 1` enforced by `chk_settings`; written with `updateMany where {id:1, version}`.
12. `Pass.number` is assigned by seeds/`syncPassNumbers` only (no autoincrement); `Pass` rows are never deleted (`active=false` instead).
13. Schema changes ship with a migration in the same PR (CI drift check, migrations spec).
14. `Visit.phoneE164` is written only by `scheduling` together with the candidate/visit write, and is NULL on anonymisation. An anonymised `Candidate` row is **never re-identified** (ADMIN-Q14): its email/phone are NULL, so lookups by email or phone cannot match it and a later visit with the same contact creates a **new** `Candidate`; no code path writes PII back to an anonymised row.
15. Requirement/candidate edits that really change a visit-visible value bump `Visit.version` of the affected visits in the same transaction (REPORTING-Q13, §4.6).

## 6. Dependencies
`@prisma/client`, `prisma` (CLI), PostgreSQL 16 (`pg_trgm`, `pgcrypto`). Internal: `config/app-config` (read `DATABASE_URL`, pool log level) only. **No import of `common`** (R4: `config/app-config.ts` has no imports, `config/settings.service.ts` → `database`, `common` → `config` + `database`, `database` never imports `common`). Consumed by all modules; `common.EventBus` registers via `onCommit`.

## 7. Edge cases
| # | Case | Handling |
|---|---|---|
| 1 | Two admits race (N3) | advisory lock serialises; loser gets `POOL_FULL`/`PASS_IN_USE` (§5.2) |
| 2 | Same pass number, two visits | `state='free'` guard + `currentVisitId UNIQUE` ⇒ second gets 0 rows ⇒ `PASS_IN_USE` |
| 3 | Admin lowers N below `in_use` (E8) | `chk_settings` allows; admit precondition 7 blocks |
| 4 | Two visits same candidate/day (D21) | partial unique index ⇒ `unique` kind ⇒ `DUPLICATE_VISIT` even if the app-level check raced |
| 5 | Re-booking after cancel/reschedule same day | partial index excludes `cancelled`,`rescheduled` |
| 6 | `Candidate.email` null (unscheduled/anonymised) | multiple NULLs allowed by the unique index |
| 7 | Prisma tx timeout (10 s) mid-admit | rollback; no partial pass/visit state (single tx) |
| 8 | Deadlock/serialization error | auto-retry ≤ 2× then 500 |
| 9 | `migrate dev` proposes dropping hand-written indexes | handled by the drift allow-list (migrations spec) |
| 10 | Visit slot at 00:30 IST | `visitDate` is the IST date even though UTC date differs (§4.9) |
| 11 | CHECK violation from a buggy correction | `check` kind ⇒ `CORRECTION_INVALID` (admin maps) |
| 12 | Anonymisation vs unique email | email set to NULL ⇒ no collision; name `"Anonymised"` not unique; later same email ⇒ new `Candidate` (ADMIN-Q14) |
| 13 | Two parallel creates, different emails, same phone, same date | `uq_visit_date_phone` ⇒ one 201, one `DUPLICATE_VISIT` (SCHED-Q6) |
| 14 | Same phone, first visit cancelled/rescheduled, or anonymised (`phoneE164` NULL) | index excludes cancelled/rescheduled and NULLs ⇒ allowed |
| 15 | Candidate phone edited to a number already booked that date | the re-sync UPDATE violates `uq_visit_date_phone` ⇒ whole edit rolls back, `DUPLICATE_VISIT` |
| 16 | `UPDATE`/`DELETE` on `AuditLog` (any role, test included); non-scrub `UPDATE` or any `DELETE` on `VisitEvent` | rejected by trigger; `TRUNCATE` (test `resetDb`) is not blocked |

## 8. Acceptance criteria
| # | Given / When / Then |
|---|---|
| A1 | Given a fresh Postgres 16, when `prisma migrate deploy` runs, then all 16 tables, 16 enums, every index of §4.3 (including `VisitEvent(recordedAt)`) and every object of root §3.3 exist (catalogue query on `pg_catalog`), and every UUID PK column has default `gen_random_uuid()`. |
| A2 | Given a `Visit` insert with `status='inside'` and `passNumber` NULL, then it fails with `chk_visit_inside`; likewise waiting/exited/ready/lba cases. |
| A3 | Given two active visits for one candidate+date, then the second insert fails `uq_visit_candidate_date`; given the first is `cancelled`, then it succeeds. |
| A4 | Given a `Pass` with `state='in_use'` and no `currentVisitId`, or `blocked` without reason, then `chk_pass_state` rejects it. |
| A5 | Given a second `Settings` row (`id=2`) or `passNumbers=[]`, then `chk_settings` rejects it. |
| A6 | Given `publishAfterCommit` callbacks registered via `onCommit`, when the tx commits they run in order; when it throws, none run. |
| A7 | Given 30 concurrent admit statements for 30 ready visits with N=15, then exactly 15 succeed, 15 fail, `count(in_use)=15`, all `currentVisitId` distinct (see `test/` concurrency suite). |
| A8 | Given a stale `version` in `versionedWhere`, then `updateMany` returns count 0 and the row is unchanged. |
| A9 | Given `visitDate` `2026-12-12` written via `isoToDbDate`, then reading it back via `dbDateToIso` yields the same string under `TZ=UTC` and `TZ=Asia/Kolkata`. |
| A10 | Given `audit_feed` with one AuditLog row and one VisitEvent row, then it returns both with `source` `audit_log`/`visit_event` and `action` `visit.<type>` for the latter, and `at` = `recordedAt` for the visit row (R11). |
| A11 | Given a unique violation on `uq_visit_candidate_date`, then `classifyPrismaError` returns `{kind:'unique', constraint:'uq_visit_candidate_date'}`. |
| A12 | Given a schema edit without a migration, then CI drift check fails. |
| A13 | Given a raw `INSERT` into `"Alert"`, `"IdempotencyRecord"` or `"Pass"`-family tables without an `id` column (and with `"updatedAt"` set where the model has it), then it succeeds and the id is a DB-generated UUID (R6). |
| A15 | Given two non-cancelled visits with the same `visitDate` and `phoneE164` for different candidates, then the second fails `uq_visit_date_phone`; given the first is `cancelled`/`rescheduled` or its `phoneE164` is NULL, then it succeeds (SCHED-Q6). |
| A16 | Given an `AuditLog` row, then `UPDATE` and `DELETE` raise `audit_immutable` (in the test database too); given a `VisitEvent`, then `DELETE` and an `UPDATE` of `type`/`occurredAt` raise, while an `UPDATE` of only `reason`/`data` succeeds; `TRUNCATE` still works (AUDIT-Q15). |
| A17 | Given a requirement title edit (really changed) with 5 visits, then all 5 have `version` +1 in the same transaction; given an edit to the same value, then no version changes (REPORTING-Q13, PD-R5). |
| A14 | Given `schema.prisma`, then every UUID PK uses `@default(dbgenerated("gen_random_uuid()")) @db.Uuid` and no `@default(uuid())` remains (parse test, R6). |

## 9. Out of scope
Migration workflow and CI (see `migrations/SPEC.md`) · seed data (see `seeds/SPEC.md`) · pg-boss schema management (library-owned) · read replicas, partitioning, multi-tenant · repository abstractions beyond Prisma · DB-level row security · backup/restore infra (N11 is infra).

## 10. Contract gaps
1. Resolved: R6 (all UUID PKs use `@default(dbgenerated("gen_random_uuid()")) @db.Uuid`; raw INSERTs need no id; raw SQL still sets `"updatedAt"`).
2. Resolved: R6 (raw SQL quotes camelCase columns; migrations quote the §3.3 definitions).
3. Resolved: R6 and R11 (`@@index([recordedAt])` added on `VisitEvent`; `audit_feed.at` = `recordedAt` for visit rows, `source` ∈ `audit_log|visit_event`).
4. `Visit.importBatchId` etc. have no FK in the root schema; kept as is (§4.3). `AuditLog.entityType` / `action` are free `VarChar`, not enums (taxonomy enforced in code, §10.6).
5. Slow-query threshold (250 ms), tx timeout (10 s), retry count (2) are fixed constants here, not env vars (root §10.4 has none).
6. Resolved: R6 (`PassService` methods take an explicit `at`; no SQL `now()`, so tests freeze time instead of backdating via direct UPDATE).
7. Hand-written partial/trigram indexes are invisible to `schema.prisma`; drift is handled by an allow-list (migrations spec) — to be validated against the pinned Prisma version in the first migration PR.
8. Resolved: L1. `PassOutcome` is a DB enum and `Visit.passOutcome` (nullable) replaces `passReturned` (an earlier line of this spec listed `PassOutcome` as API-level only).
9. Resolved: SCHED-Q6 (unique (visit date, phone) for non-cancelled visits, built as `uq_visit_date_phone` on a denormalised `Visit.phoneE164`). **Needs root `backend/SPEC.md` §3.2** (`Visit.phoneE164 String? @db.VarChar(16)`) **and §3.3** (the index); until then `schema.prisma` cannot match root verbatim (rule 1).
10. Resolved: AUDIT-Q15 (audit tables reject UPDATE/DELETE via trigger in every environment, test included). `VisitEvent` keeps the narrow scrub exception because anonymisation edits `reason`/`data` (root §10.7); confirm the column list against root §3.2 in the first migration PR. **Needs root §3.3** (triggers).
11. Resolved: REPORTING-Q13 (Visit.version bump rules, §4.6) and ADMIN-Q14 (anonymised candidate rows never re-identified, rule 14). No new index is needed for either: the existing `(requirementId,visitDate)`/`(candidateId,visitDate)` indexes serve the bump, and NULL email/phone keep anonymised rows out of every lookup. `chk_settings` also tightens `passesFullAlertMinutes` to 1–240 (COORD-Q12; migrations spec; root §3.3 change).