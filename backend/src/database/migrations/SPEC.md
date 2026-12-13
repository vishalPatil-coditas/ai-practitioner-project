# `backend/src/database/migrations/` — Migration workflow & hand-written SQL (SPEC)

**Status:** v1.1 · Conforms to root `backend/SPEC.md` §3.3 and `database/SPEC.md`. Product decisions of 2026-12-13 applied. This folder holds Prisma Migrate output (`<timestamp>_<name>/migration.sql` + `migration_lock.toml`), a drift allow-list and a linter config (both defined here).

## 1. Purpose
Define how the schema evolves: how migrations are created, named, reviewed, applied and verified; how hand-written SQL (extensions, partial indexes, CHECKs, the `audit_feed` view) lives next to Prisma-generated SQL; and the **forward-only** policy plus the CI gates that enforce it.

## 2. Requirements traced
| ID | Requirement | Where |
|---|---|---|
| D30 | Prisma ORM, raw SQL where needed | §4.1, §4.3 |
| D21 | One active visit/candidate/day (partial unique) | migration `…_extensions_and_indexes` |
| D23/D24 | Pass-state and left-before-admit invariants | migration `…_check_constraints` |
| N3 | Atomic allocation backstops (CHECK, UNIQUE) | `chk_pass_state`, `Pass.currentVisitId` unique (init) |
| N4 | Indexes for 300 visits/day | partial/trigram indexes |
| N7/F-A4 | Admin audit viewer | migration `…_audit_feed_view` |
| N11 | Backups before deploy; 30-day retention | §4.5 deploy runbook |
| D35 | Per-folder spec | this file |
| Root §3.3 | Hand-written SQL list is binding | §4.3 |

## 3. Planned files
| Path (under `backend/src/database/migrations/`) | Role |
|---|---|
| `migration_lock.toml` | Prisma provider lock (`postgresql`), committed |
| `<ts>_init/migration.sql` | **Generated** from `schema.prisma`: 16 enums (including `PassOutcome`, typing `Visit.passOutcome`), 16 tables, FKs, all Prisma-modelled indexes/uniques, including `VisitEvent("recordedAt")` and, for every UUID PK, `DEFAULT gen_random_uuid()` (from `@default(dbgenerated("gen_random_uuid()")) @db.Uuid`, R6). `gen_random_uuid()` is built into PostgreSQL 13+, so it needs no extension and is valid in the init migration, before `pgcrypto` is created |
| `<ts>_extensions_and_indexes/migration.sql` | **Hand-written**: `pg_trgm`, `pgcrypto`, `uq_visit_candidate_date`, `uq_visit_date_phone` (SCHED-Q6; on the denormalised `Visit.phoneE164` column that the init migration creates from `schema.prisma`), `idx_visit_ready_queue`, `idx_visit_late_scan`, `idx_visit_invite_problem`, `idx_candidate_name_trgm`, `idx_candidate_phone_trgm`, `idx_alert_open` |
| `<ts>_check_constraints/migration.sql` | **Hand-written**: `chk_visit_inside`, `chk_visit_waiting`, `chk_visit_exited`, `chk_visit_ready`, `chk_visit_lba`, `chk_pass_state`, `chk_settings` |
| `<ts>_audit_feed_view/migration.sql` | **Hand-written**: `CREATE VIEW audit_feed` (§4.4) |
| `<ts>_audit_immutability_triggers/migration.sql` | **Hand-written** (AUDIT-Q15): function `audit_reject_change()` and triggers `trg_auditlog_immutable`, `trg_visitevent_immutable` (§4.3 rule 7). Applied in **every** environment, test included |
| `drift-allowlist.txt` | One line per hand-written object Prisma cannot model (name + object type) — used by the drift check |
| `.migration-rules.json` | Config for the CI linter (destructive-keyword list, header marker, allowed single-statement files) |

The first five directories are created in this order with consecutive timestamps (e.g. `20261212000000`, `…0100`, `…0200`, `…0300`, `…0400`).

## 4. Contracts

### 4.1 Workflow (scripts in `backend/package.json`)
| Step | Command | Notes |
|---|---|---|
| Edit schema | edit `src/database/schema.prisma` (root §3.2 first if the contract changes) | |
| Create (dev) | `npm run db:migrate:create -- --name <snake_name>` → `prisma migrate dev --create-only --name …` | needs `CREATEDB` privilege locally (Prisma shadow DB) |
| Review/edit SQL | inspect generated SQL; **remove** any `DROP INDEX`/`DROP CONSTRAINT` of allow-listed objects; replace generated drop+add of a renamed column by `RENAME` | mandatory review |
| Apply (dev) | `npm run db:migrate:dev` → `prisma migrate dev` | regenerates client |
| Apply (CI/prod) | `npm run db:migrate:deploy` → `prisma migrate deploy` | never `migrate dev`/`db push` outside local |
| Status | `npm run db:migrate:status` | |
| Reset (dev/test only) | `npm run db:reset` → `prisma migrate reset --skip-seed` then `db:seed` | refuses when `NODE_ENV=production` |

`prisma db push` is forbidden (no migration trail). The `pgboss` schema is created and versioned by pg-boss itself on start; Prisma is pinned to `schema=public` via `DATABASE_URL` and never touches it.

### 4.2 Naming
* Directory: `<UTC timestamp YYYYMMDDHHMMSS>_<snake_case_name>`, name ≤ 60 chars, verb-first: `add_visit_source_index`, `create_…`, `backfill_…`, `drop_…`. Hand-written migrations are suffixed by what they contain (`…_check_constraints`).
* Hand-written objects follow database spec §4.5 (`idx_`, `uq_`, `chk_`, view `audit_feed`).
* One concern per migration; hand-written and generated changes are not mixed unless unavoidable (then the header marker applies).

### 4.3 Hand-written SQL rules
1. First line of any migration containing a non-Prisma object: `-- HAND-WRITTEN: <reason>` (CI-enforced).
2. Quote every identifier (`"Visit"`, `"candidateId"`); reference enum literals as strings (R6: camelCase columns are always quoted).
3. Statements (binding definitions from root §3.3):
   * `CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;`
   * `CREATE UNIQUE INDEX uq_visit_candidate_date ON "Visit"("candidateId","visitDate") WHERE status NOT IN ('cancelled','rescheduled');`
   * `CREATE UNIQUE INDEX uq_visit_date_phone ON "Visit"("visitDate","phoneE164") WHERE status NOT IN ('cancelled','rescheduled') AND "phoneE164" IS NOT NULL;` (SCHED-Q6; excludes cancelled/rescheduled and anonymised rows)
   * `idx_visit_ready_queue ON "Visit"("visitDate","readyAt") WHERE ready;` · `idx_visit_late_scan ON "Visit"("visitDate","slotStart") WHERE status='scheduled' AND late=false;` · `idx_visit_invite_problem ON "Visit"("inviteStatus") WHERE "inviteStatus" IN ('failed','bounced','complaint');`
   * `idx_candidate_name_trgm ON "Candidate" USING GIN (lower(name) gin_trgm_ops);` · `idx_candidate_phone_trgm ON "Candidate" USING GIN (phone gin_trgm_ops);`
   * `idx_alert_open ON "Alert"("createdAt") WHERE "acknowledgedAt" IS NULL AND "requiresAck";`
   * `ALTER TABLE "Visit" ADD CONSTRAINT chk_visit_inside CHECK (status <> 'inside' OR ("admittedAt" IS NOT NULL AND "passNumber" IS NOT NULL AND "exitedAt" IS NULL));` and `chk_visit_waiting`, `chk_visit_exited`, `chk_visit_ready` (`NOT ready OR ("readyAt" IS NOT NULL AND status IN ('scheduled','arrived_waiting'))`), `chk_visit_lba` (`NOT "leftBeforeAdmit" OR status='exited'`).
   * `ALTER TABLE "Pass" ADD CONSTRAINT chk_pass_state CHECK ((state='in_use') = ("currentVisitId" IS NOT NULL) AND (state='blocked') = ("blockedReason" IS NOT NULL));`
   * `ALTER TABLE "Settings" ADD CONSTRAINT chk_settings CHECK (id = 1 AND cardinality("passNumbers") >= 1 AND "graceMinutes" BETWEEN 0 AND 240 AND "retentionMonths" >= 1 AND "passesFullAlertMinutes" BETWEEN 1 AND 240);` (COORD-Q12: the upper bound 240 is new)
   * Audit immutability (AUDIT-Q15): `CREATE FUNCTION audit_reject_change() RETURNS trigger …` raises `audit_immutable: <table> is append-only` (ERRCODE `integrity_constraint_violation`) for every DELETE and, on `"AuditLog"`, every UPDATE; on `"VisitEvent"` an UPDATE is allowed only when all columns other than `reason` and `data` are unchanged (anonymisation scrub). `CREATE TRIGGER trg_auditlog_immutable BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION audit_reject_change();` and `trg_visitevent_immutable` likewise on `"VisitEvent"`. **No** `TRUNCATE` trigger (the test `resetDb()` truncates); no environment switch or `session_replication_role` bypass is permitted.
4. Constraints added **after go-live** to populated tables use `ADD CONSTRAINT … NOT VALID` then (separate migration) `VALIDATE CONSTRAINT`.
5. `CREATE INDEX CONCURRENTLY` (future, large tables) must be the **only** statement of its migration (cannot run inside Prisma's implicit transaction with other statements).
6. New enum values: `ALTER TYPE … ADD VALUE` in its own migration; values are not used (CHECKs/indexes/data) until a later migration.

### 4.4 `audit_feed` view (root §3.3, S2) — defined by migration `…_audit_feed_view`
Columns (exact, camelCase quoted): `source, id, at, "actorKind", "actorId", "actorRole", "deviceId", action, "entityType", "entityId", before, after, reason`.
```
CREATE VIEW audit_feed AS
SELECT 'audit_log'::text AS source, a.id, a."at" AS at, a."actorKind", a."actorId", a."actorRole", a."deviceId",
       a.action::text, a."entityType"::text, a."entityId"::text, a.before, a.after, a.reason::text
  FROM "AuditLog" a
UNION ALL
SELECT 'visit_event'::text, e.id, e."recordedAt", e."actorKind", e."actorId", e."actorRole", e."deviceId",
       'visit.' || e.type::text, 'visit', e."visitId"::text,
       COALESCE(e.data->'before', CASE WHEN e."fromStatus" IS NOT NULL THEN jsonb_build_object('status', e."fromStatus") END),
       COALESCE(e.data->'after',  CASE WHEN e."toStatus"   IS NOT NULL THEN jsonb_build_object('status', e."toStatus")   END),
       e.reason::text
  FROM "VisitEvent" e;
```
`source` ∈ `audit_log | visit_event` and `at` = `recordedAt` for visit rows (R11). `actorName` of `AuditFeedRow` is not a view column: the audit module joins `User` at query time (the view's 13-column list stays unchanged). `from`/`to` filters are inclusive IST days. Ids are unique only per `source`; consumers order/paginate by `(at DESC, source, id DESC)`. Changing the view = new migration `CREATE OR REPLACE VIEW` (column list is append-only).

### 4.5 Forward-only policy and deploy runbook
* **No down migrations.** Applied migration files are immutable (CI compares to `origin/main`). Rollback = a new forward migration; catastrophic failure = restore the pre-deploy managed snapshot (N11; RPO 24 h / RTO 4 h).
* **Expand → migrate → contract** for any destructive/incompatible change: (1) add nullable/new object, deploy code that writes both; (2) backfill (separate migration or job); (3) after code no longer reads old, drop in a later release. Column renames and type changes are never single-step.
* Destructive SQL (`DROP TABLE|COLUMN|TYPE|INDEX` of non-allow-listed objects, `TRUNCATE`, `ALTER COLUMN … TYPE`, `DELETE`/`UPDATE` without `WHERE`) requires the line `-- DESTRUCTIVE-OK: <reason/ticket>`.
* Deploy: managed-DB snapshot → stop old instance → `migrate deploy` → baseline seed (idempotent; seeds spec) → start new instance. Run outside office hours (Mon–Sat 09:00–19:00 IST) for anything beyond metadata-only DDL. Prisma's own advisory lock prevents concurrent `deploy`.
* Failed migration in prod: do not edit it; `prisma migrate resolve --rolled-back <name>` after manual cleanup, fix-forward with a new migration; record in the ops log.
* Seeds never run from migrations; data fixes needing business logic go to a one-off job, not SQL migrations (SQL data backfills only when set-based and idempotent).

### 4.6 CI checks (all required on every PR touching `src/database/`)
| # | Check | Command / mechanism | Fails when |
|---|---|---|---|
| C1 | Schema valid & formatted | `prisma validate`; `prisma format` + `git diff --exit-code` | invalid/unformatted |
| C2 | Migrations apply cleanly | `prisma migrate deploy` on empty Postgres 16 (service container) | any error |
| C3 | Drift | `prisma migrate diff --from-migrations src/database/migrations --to-schema-datamodel src/database/schema.prisma --shadow-database-url $SHADOW --script`; output minus `drift-allowlist.txt` entries must be empty | schema edited without migration, or unexpected object |
| C4 | Immutability | `git diff --name-status origin/main -- src/database/migrations` | any `M`/`D`/`R` on an existing migration; new timestamp ≤ newest on main |
| C5 | Header/lint | `.migration-rules.json` linter | hand-written object without `-- HAND-WRITTEN`; destructive SQL without `-- DESTRUCTIVE-OK`; `CONCURRENTLY` mixed with other statements; unquoted camelCase identifier |
| C6 | Catalogue | integration test queries `pg_catalog` for every object of root §3.3 (+ enums, indexes of database spec §4.3 including `VisitEvent("recordedAt")`; every UUID PK column default is `gen_random_uuid()`, R6) | missing/extra object |
| C7 | Constraint behaviour | integration tests insert violating rows (`chk_*`, `uq_visit_candidate_date`, `uq_visit_date_phone`, `Pass.currentVisitId`) and attempt `UPDATE`/`DELETE` on `AuditLog` and `VisitEvent` (trigger must reject; scrub-only `UPDATE` of `reason`/`data` must pass) | any violation accepted |
| C8 | View contract | integration test selects from `audit_feed` and asserts column names/order and union semantics | mismatch |
| C9 | Client generation | `prisma generate` + `tsc --noEmit` | type errors |
| C10 | Seed after migrate | baseline seed twice on migrated DB (idempotency) | non-zero exit or changed row counts |

## 5. Rules
1. Every schema change ships as a migration in the same PR as the `schema.prisma` edit; CI C3 enforces it.
2. Applied migrations are never edited, renamed, reordered or deleted.
3. Never use `prisma db push`, `migrate reset` or `migrate dev` against production (script guards on `NODE_ENV`).
4. Hand-written migrations carry the `-- HAND-WRITTEN` header and quote all identifiers.
5. Any destructive statement carries `-- DESTRUCTIVE-OK` and follows expand → migrate → contract.
6. Generated SQL that drops an allow-listed hand-written object is corrected before commit.
7. Hand-written objects equal root §3.3 exactly (names and predicates); a change there precedes the migration.
8. `audit_feed` column list is append-only.
9. Migrations contain DDL (and set-based idempotent backfills; their raw INSERTs omit `id`, which the DB generates, but set `"updatedAt"` and quote camelCase columns, R6); no application logic, no seed data, no `Settings`/`Pass` inserts.
10. A migration touching a populated table states its lock impact in a comment (`-- LOCKS: …`) when it is not metadata-only.
11. Deploys snapshot the DB first and run outside office hours when DDL is not metadata-only.
12. Migrations never `UPDATE`/`DELETE` rows of `AuditLog`/`VisitEvent`; dropping or altering `trg_auditlog_immutable`/`trg_visitevent_immutable` needs `-- DESTRUCTIVE-OK` plus Legal sign-off recorded in the ticket (AUDIT-Q15).

## 6. Dependencies
Prisma CLI, PostgreSQL 16, shadow DB (Prisma temp or CI `$SHADOW`), `database/schema.prisma`, root §3.3. CI service container / Testcontainers (see `test/SPEC.md`). Seeds (C10).

## 7. Edge cases
| # | Case | Handling |
|---|---|---|
| 1 | Prisma reports hand-written partial/trigram index as drift or tries to drop it | `drift-allowlist.txt` filters C3; reviewer strips the `DROP` from the generated SQL |
| 2 | Two branches add migrations | later branch rebases, regenerates its migration so the timestamp is newest; C4 enforces |
| 3 | Column rename generated as drop+create | hand-edit to `RENAME`, or expand/contract; C5 flags the `DROP` |
| 4 | Enum value added and used in same migration | fails in Postgres; split per §4.3 rule 6 |
| 5 | Extension creation lacks privilege (managed PG) | DB owner suffices for `pg_trgm`/`pgcrypto` (trusted extensions in PG ≥ 13); otherwise `rds_superuser` once |
| 6 | Migration run while old app instance is up | deploy runbook stops the old instance first (single-instance system) |
| 7 | Developer edits DB manually | `migrate dev` detects drift and wants reset: fix in a migration instead |
| 8 | New CHECK on populated table finds violating rows | `NOT VALID` first, repair data, then `VALIDATE` |
| 9 | pg-boss upgrade changes its own schema | handled by pg-boss on start; not a Prisma migration |
| 10 | Failed prod migration leaves `_prisma_migrations` row "failed" | `migrate resolve` runbook (§4.5), never hand-edit the table otherwise |

## 8. Acceptance criteria
| # | Given / When / Then |
|---|---|
| A1 | Given an empty DB, when `migrate deploy` runs the five initial migrations, then C2/C6/C7/C8 pass (including `uq_visit_date_phone`, the two audit triggers and `chk_settings` with `passesFullAlertMinutes` 1–240). |
| A11 | Given an empty DB after `migrate deploy`, then an `UPDATE`/`DELETE` on `"AuditLog"` fails with `audit_immutable`, a `DELETE` on `"VisitEvent"` fails, and two non-cancelled visits with the same `visitDate` and `phoneE164` fail `uq_visit_date_phone` (AUDIT-Q15, SCHED-Q6). |
| A2 | Given a PR changes `schema.prisma` without a migration, then C3 fails. |
| A3 | Given a PR edits an already-merged migration, then C4 fails. |
| A4 | Given a migration with `DROP COLUMN` and no `-- DESTRUCTIVE-OK`, then C5 fails. |
| A5 | Given `audit_feed` after migrate, then `SELECT * FROM audit_feed LIMIT 0` exposes exactly the 13 columns of §4.4 in order, one inserted `AuditLog` row has `source='audit_log'` and one `VisitEvent` row has `source='visit_event'` with `at` = its `recordedAt`. |
| A10 | Given an empty DB after `migrate deploy`, then `\d "Alert"` (and every other UUID-PK table) shows `id` default `gen_random_uuid()`, an `INSERT` omitting `id` succeeds, and an index on `"VisitEvent"("recordedAt")` exists (R6). |
| A6 | Given a visit in `cancelled` and a new visit same candidate/date, then insert succeeds; with the first `scheduled`, then it fails `uq_visit_candidate_date`. |
| A7 | Given `migrate deploy` is run twice, then the second is a no-op. |
| A8 | Given `NODE_ENV=production`, when `npm run db:reset` is invoked, then it aborts without touching the DB. |
| A9 | Given the deploy runbook is executed on a DB at the previous release, then app boot succeeds and `GET /api/health/ready` is 200 (R5). |

## 9. Out of scope
Seed data (see `seeds/SPEC.md`) · schema content (see `database/SPEC.md` + root §3.2) · pg-boss schema · backup tooling and infra · blue/green or zero-downtime deploys (single instance) · data warehouse exports.

## 10. Contract gaps
1. Root says migrations "incl. hand-written SQL" but not how they are split: decided four initial migrations (generated init + three hand-written) so reviews and failures are isolated.
2. The drift allow-list approach is a safeguard because Prisma's treatment of partial/trigram indexes varies by version; confirm the exact behaviour on the pinned Prisma version in the first migration PR (allow-list may turn out empty).
3. Deploy ordering (snapshot → stop → migrate → baseline seed → start) and the "outside office hours" rule are not in root; derived from N5/N11.
4. Resolved: R11 (`audit_feed.source` is `audit_log | visit_event`; `at` = `recordedAt` for visit rows; sort `at desc` with keyset `(at, source, id)`).
5. Resolved: R6 (UUID PKs use a DB default `gen_random_uuid()`; `@@index([recordedAt])` on `VisitEvent`; camelCase quoting in raw SQL).
6. Resolved: SCHED-Q6 (`uq_visit_date_phone` in `…_extensions_and_indexes`, on the denormalised `Visit.phoneE164`; needs root §3.2/§3.3 to list the column and index first, rule 7).
7. Resolved: AUDIT-Q15 (fifth initial migration `…_audit_immutability_triggers`; present in every environment including test). Root §3.3 must list the triggers; the `VisitEvent` scrub exception (`reason`, `data`) is to be confirmed against root §3.2 in the first migration PR.
8. Resolved: COORD-Q12 (`chk_settings` upper bound 240 for `passesFullAlertMinutes`; root §3.3 change needed). REPORTING-Q13 and ADMIN-Q14 need no migration object (version bumps and anonymisation are application writes).
