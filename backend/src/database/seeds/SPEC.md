# `backend/src/database/seeds/` — Idempotent seed data (SPEC)

**Status:** v1.1 · Conforms to root `backend/SPEC.md` §3, §5, §10.4 and D34. Product decisions of 2026-12-13 applied. Seeds are an **entrypoint** (like `main.ts`): they run as a standalone Nest application context, so they may import `config`, `database` and the pure credential-hashing utility of `auth` without violating the layering of runtime modules.

## 1. Purpose
Provide (a) the **baseline seed** every environment needs to boot and operate — `Settings` defaults (D34), the `Pass` pool, the first Admin — safe to run on every deploy, and (b) **dev/demo fixtures** (requirements, users per role, ~100 visits across statuses, alerts, unscheduled arrivals) for local development, demos and UI/e2e tests. All seeds are **idempotent**: re-running never duplicates, never overwrites Admin edits, never alters live pass state.

## 2. Requirements traced
| ID | Requirement | Where |
|---|---|---|
| D34 | N=15 (passes 1–15), grace 15 min, Mon–Sat 09:00–19:00 IST, EOD 19:30, passes-full 15 min | §4.2 |
| D16 | Retention default 6 months | `retentionMonths=6` |
| D19 | Admin role manages users/settings | bootstrap Admin |
| D28 | 6-digit PIN (security), ≥10-char password (TA/Admin) | fixture credentials, bootstrap validation |
| D26 | Editable privacy notice block | `privacyNotice` default |
| D31 | Invite templates with placeholders | template defaults |
| D21 | One visit/candidate/day | fixture generator respects `uq_visit_candidate_date` |
| D22–D25, E8, E9, E12, E14 | State variety (ready, stepped out, blocked pass, left-before-admit, bounced invite, unscheduled) | fixture distribution §4.4 |
| N3, S7 | Pool invariants | fixtures never exceed N inside |
| N7 | Audit | seed writes `AuditLog` for users/settings/pass pool (actor `system`, `meta.seed=true`) |
| N8 | No real PII | fixtures use `@example.test` emails and reserved fake phone range |
| S9, S14 | Alert semantics | alert fixtures (info vs requires-ack) |
| Root §10.4 | `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD` | §4.3 |
| D35 | Per-folder spec | this file |

## 3. Planned files (`backend/src/database/seeds/`)
| File | Role |
|---|---|
| `seed.ts` | CLI entry (`prisma db seed` → `ts-node`); parses flags; boots context; runs baseline then optional dev fixtures |
| `seed.module.ts` | Minimal Nest module (config + database + hashing util) |
| `seed-env.schema.ts` | Zod schema for `SEED_ADMIN_*` (not part of `AppConfig`) |
| `baseline/seed-settings.ts` | Settings row from `SETTINGS_DEFAULTS` |
| `baseline/seed-passes.ts` | Missing `Pass` rows for `Settings.passNumbers` |
| `baseline/seed-admin.ts` | Bootstrap Admin |
| `baseline/index.ts` | `runBaselineSeed(db, cfg, clock)` — also called by test harness |
| `dev/seed-users.ts` | Demo users per role |
| `dev/seed-requirements.ts` | Demo requirements |
| `dev/seed-visits.ts` | Candidates, visits, events, passes, emails, alerts, unscheduled, import batch |
| `dev/distribution.ts` | Declarative status distribution (§4.4) |
| `dev/names.ts`, `dev/rng.ts` | Fixed name pools; seeded PRNG (mulberry32, seed `20261212`) |
| `dev/reset.ts` | `--reset`: truncates all application tables then re-runs baseline (dev/test only; row `DELETE` on audit tables is rejected by the immutability triggers, AUDIT-Q15) |
| `qa/seed-past-visits.ts`, `qa/qa-guard.ts`, `qa/scenarios.ts` | QA staging seed `qa:seed -- past-visits` (PD-R11b, §4.4a); `qa-guard.ts` refuses unless `QA_TOOLS_ENABLED=true` and `DEPLOY_ENV≠production` |
| `dev/invariants.ts` | Post-seed validator (I1–I6, pool, CHECK-equivalent) used by tests |
| `*.spec.ts` | Unit tests (distribution sums, name pools, rng determinism) |

## 4. Contracts

### 4.1 Commands and flags
| Command (package.json) | Effect |
|---|---|
| `npm run db:seed` | **Baseline only** (safe in production; run after every `migrate deploy`) |
| `npm run db:seed:dev` | Baseline + dev fixtures; **refuses** when `NODE_ENV=production` |
| `npm run qa:seed -- past-visits` | **QA staging only** (PD-R11b): additive, idempotent creation of old/past-dated visits and stale states (§4.4a). Refuses in production (`DEPLOY_ENV=production`) and when `QA_TOOLS_ENABLED` is not `true`; works on a staging DB that runs as `NODE_ENV=production`. Never part of `db:seed` or any deploy step |
| flags | `--scenario=default\|passes-full\|empty-day` (default `default`) · `--date=YYYY-MM-DD` (fixture "today", default IST today) · `--now=<ISO>` (anchor instant) · `--reset` (dev/test only: **truncate all application tables** (not `_prisma_migrations`, not `pgboss`) and re-run the baseline before seeding; a row-level delete of fixtures is impossible because `AuditLog`/`VisitEvent` reject DELETE in every environment, AUDIT-Q15) |

Exit code 0 on success, 1 on validation/guard failure. Output: one line per step with created/skipped counts.

### 4.2 Baseline seed
| Step | Behaviour (idempotent) |
|---|---|
| Settings | `INSERT … (id=1, …defaults…, "updatedAt") ON CONFLICT (id) DO NOTHING` — **never updates** an existing row (Admin edits survive). Raw SQL sets `"updatedAt"` explicitly and quotes camelCase columns (R6); the values satisfy the strict `PUT /admin/settings` limits (R14) |
| Defaults | `passNumbers=[1..15]`, `graceMinutes=15`, `retentionMonths=6`, `officeDays=[1,2,3,4,5,6]`, `officeOpenTime="09:00"`, `officeCloseTime="19:00"`, `endOfDayTime="19:30"`, `passesFullAlertMinutes=15`, `version=1` |
| Text defaults (placeholders, editable) | `officeName="Our Office"`, `officeAddress="Update in Admin → Settings"`, `reportingInstructions="Please report to the security desk at the main gate and show the QR code in this email."`, `privacyNotice="We collect your name, email and phone number only to manage your interview visit. We keep it for a limited period and then anonymise it."` (wording pending Legal, O7/O17); `inviteSubject="Your interview on {{date}} at {{time}} — {{officeName}}"`; `inviteBody` uses only the shared L5 set `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}` and **must contain `{{privacyNotice}}`** (R8, L5); `cancellationSubject/Body` use the same set except `{{qrImage}}` (L5; replaces the R8 `{{visitDate}}`/`{{slotStart}}` names). All template defaults pass the template Zod schema and placeholder whitelist in `common/` (R4) |
| Passes | For each number in `Settings.passNumbers` (not the literal 1..15, so a customised pool stays consistent): `INSERT INTO "Pass"(number, active, state, "stateChangedAt", version) VALUES (n, true, 'free', $at, 1) ON CONFLICT (number) DO NOTHING` (plus `"updatedAt"` if the model has it), where `$at` is the seed `Clock` instant bound as a parameter, never SQL `now()` (R6). `Pass.number` is a manual int PK, so no id default is involved. Existing rows (any state) are untouched; passes are never deactivated by seeding |
| Admin | If **no `User` with role `admin` and `active=true`** exists: create from `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` (argon2id + pepper via auth's hashing utility), `displayName="Administrator"`, `mustChangeCredential=true`. If an active Admin exists the variables are ignored. If none exists and the variables are missing/invalid ⇒ exit 1 |
| Test harness | `runBaselineSeed` followed by `TEST_SETTINGS_OVERRIDES` (config spec): `graceMinutes=0` and `officeDays=[1,2,3,4,5,6,7]` (R15); e2e tests do not depend on the weekday. Production `db:seed` never applies the overrides |
| Audit | When a row is actually created: `AuditLog` (`actorKind=system`, `meta:{seed:true}`): `settings.updated`, `pass.pool_synced` (`after:{created:[…]}`), `user.created` |
| Concurrency | Relies on unique constraints + `ON CONFLICT`; two seeds racing converge to one result |

### 4.3 `SEED_ADMIN_*` validation (`seed-env.schema.ts`)
`SEED_ADMIN_USERNAME` `^[a-z0-9._-]{3,32}$`; `SEED_ADMIN_PASSWORD` ≥ 10 chars (D28). Never logged. In production the password is supplied by the secret store and the Admin must change it at first login.

### 4.4 Dev fixtures (all tagged for safe reset)
Tagging: candidates `@example.test` emails, phones `+9190000NNNNN` (a valid India mobile under PD-R9, unique per candidate; fixtures also set the denormalised `Visit.phoneE164`, so `uq_visit_date_phone` holds), requirement codes `DEMO-*`, usernames from the table below. `--reset` is a full application-table truncate followed by the baseline seed (dev/test only), so passes return to `free`; it is not selective.

**Users** (credentials documented here on purpose — dev only; hashed with the environment's pepper, so they work only with the same `CREDENTIAL_PEPPER`):
| username | role | credential | notes |
|---|---|---|---|
| `admin.demo` | admin | `Demo#Pass2026` | `mustChangeCredential=false` |
| `ta.asha`, `ta.rohan`, `ta.meera` | ta | `Demo#Pass2026` | `mustChangeCredential=false` |
| `guard.ravi`, `guard.sunil`, `guard.kiran` | security | PIN `135790` | `mustChangeCredential=false` (Security accounts never have it set; they cannot change their own PIN, Admin resets it; R12) |
| `ta.former` | ta | `Demo#Pass2026` | `active=false`, `deactivatedAt` set |
| `guard.locked` | security | PIN `135790` | `mustChangeCredential=false`, `failedAttempts=5`, `lockedUntil=now+15 min` (the failed-login counters do not bump `User.version`, R12) |

**Requirements (6 + 1):** `DEMO-JAVA-01` Senior Java Engineer · `DEMO-FE-02` Frontend Engineer · `DEMO-QA-03` QA Automation Engineer · `DEMO-DEVOPS-04` DevOps Engineer · `DEMO-DS-05` Data Scientist · `DEMO-PM-06` Product Manager (each with `hiringManager`, default `panelText`) · `DEMO-OLD-99` archived.

**Visits: 100** in total, built from `distribution.ts`:
| Day | Rows | Status / flag mix |
|---|---|---|
| Today (80) | exited 22 (3 `leftBeforeAdmit`, 1 with `Visit.passOutcome=not_returned` from exit `passOutcome=not_returned`, also recorded in the release event `data.passOutcome`, R2, L1; the other exited visits carry `returned`) · inside 8 · stepped_out 3 (ready cleared) · arrived_waiting 8 (4 `ready`, 2 `late`, 1 `source=unscheduled`) · scheduled 28 (5 `late`, 3 `ready`) · no_show 4 · cancelled 4 · rescheduled 3 (old rows) | 20 rows `source=import` (one committed `ImportBatch`, `rows=null`); 2 candidates share a name with different phones (E4) |
| Yesterday (12) | exited 9 · no_show 2 · cancelled 1 | feeds reports/metrics |
| Tomorrow (8) | scheduled 8 (3 are the reschedule targets via `rescheduledFromId`) | |

**Side data:** `Pass` rows 1–8 `in_use` for the `inside` visits, pass 9 `blocked(not_returned)` from the exited-not-returned visit, others `free` (6 free) · `VisitEvent` chain per visit consistent with its timestamps/status (`created`, `invite_sent`, `arrived`, `admitted`, …; `actorKind=system` for `late_flagged`, otherwise a demo user; `deviceId` for guard actions; no PII in `data`) · `EmailMessage` per non-unscheduled visit (`invite`, mostly `delivered`, 2 `failed`, 2 `bounced` mirrored in `Visit.inviteStatus`) · `Alert` ≈ 12 with deterministic `dedupeKey`s (3 unacked `visit_late`, 3 acked, 1 `pass_not_returned`, 2 `unscheduled_arrival`, `visit_arrived` infos with `requiresAck=false`) · `UnscheduledArrival`: 2 `pending_ta`, 1 `added` (linked to the unscheduled-origin visit), 1 `turned_away` · `ContactNote` ×6 · `totalWaitSec/totalInsideSec/firstArrivedAt/…` filled consistently.

**Scenarios:** `default` as above · `passes-full` (15 `inside`, 0 free; `stateChangedAt` ≥ 20 min ago so `passes_full` fires) · `empty-day` (only requirements + users + tomorrow's 8 visits).

**Time anchor:** `--now`, else current instant if inside office hours, else `14:00 IST` of the fixture date. Slots are 30-minute grid points 10:00–17:30 IST relative to the anchor; `late=true` only where `slotStart + grace ≤ anchor`; `arrived`/`admitted` times follow slot order.

**Invariants** (`invariants.ts`, run after seeding and in tests): I1–I6 of root §5.1; `count(in_use) ≤ N`; every `in_use` pass has a unique `currentVisitId` whose visit is `inside` with that `passNumber`; `Σ events` consistent with status; all root §3.3 CHECKs satisfied (inherent) and `uq_visit_candidate_date` respected.

### 4.4a QA past-visits seed (`qa:seed -- past-visits`, PD-R11b)
Purpose: give manual QA on staging the old data that the real day-by-day flow cannot produce quickly (reports on past days, carry-over, EOD close, retention, corrections, `VISIT_NOT_TODAY`). Flags: `--date=` (anchor "today", default IST today via `Clock`, so `qa:set-clock` is honoured) and `--now=`.
* **Tagging:** requirement codes `QA-*`, candidates `@example.test`, phones in `+9190001NNNNN` (distinct from the dev range; valid R9 mobiles). Written through Prisma/SQL directly like dev fixtures (no events, no emails, no sockets), `AuditLog` rows `actorKind=system`, `meta:{seed:true,qa:true}`.
* **Contents (all relative to the anchor date):** past-dated visits at −1, −2, −7, −30 days across `exited`, `no_show`, `cancelled`, `rescheduled`; a past `scheduled` never-arrived visit that **is** late and one that is **not** late (for the "never arrived" clean-up, REPORTING-Q12); **stale non-terminal states from yesterday**: `inside` (with its `in_use` pass), `stepped_out`, `arrived_waiting` with `ready` (for close-open `VISIT_NOT_TODAY` and Admin correction); a pass `blocked` since yesterday and unresolved alerts older than today (carry-over, `eod_open_items`); visits older than `Settings.retentionMonths` (terminal ones eligible for the retention run, plus one `inside` and one holding a pass that the job must **skip and list**, JOBS-Q10); one already-anonymised candidate (never re-identified, ADMIN-Q14); one expired `ImportBatch`.
* **Idempotent:** natural keys of §4.5; running again for the same anchor date changes nothing; a later anchor adds that date's set. No `--reset` (audit rows cannot be deleted); to start clean, re-create the staging DB.
* **Invariants:** the dev `invariants.ts` checks pass (pool ≤ N, `uq_visit_candidate_date`, `uq_visit_date_phone`, every CHECK); the seed refuses if live `in_use` passes would exceed N.
* Never runs in production: `qa-guard.ts` checks `AppConfig.qa.enabled` and `deployEnv`, and `db:seed`/`db:seed:dev` never call it.

### 4.5 Idempotency keys
| Entity | Natural key |
|---|---|
| Settings | `id=1` |
| Pass | `number` |
| User | `username` |
| Requirement | `code` |
| Candidate | `email` |
| Visit (fixture) | `(candidateId, visitDate)` — skip if an active visit exists |
| VisitEvent / EmailMessage / ContactNote / Alert | created only together with a newly-created fixture visit; Alert by `dedupeKey` (`ON CONFLICT DO NOTHING`) |
| UnscheduledArrival | `(visitDate, phone)` |
Running twice for the same IST date is a no-op (zero rows changed); running on a later date adds that date's set while earlier fixtures remain.

## 5. Rules
1. `db:seed` (baseline) is safe in every environment and on every deploy; it never updates existing `Settings`, never changes an existing `Pass`, never creates a second active Admin.
2. Baseline defaults equal D34 exactly and equal `SETTINGS_DEFAULTS` (config spec); a test asserts it.
3. Dev fixtures refuse to run when `NODE_ENV=production`; `--reset` only when `NODE_ENV ∈ {development, test}`. The QA past-visits seed runs only when `QA_TOOLS_ENABLED=true` and `DEPLOY_ENV≠production`, never in production, never from `db:seed`/deploy.
4. All seed writes are inside one transaction per step; a failure leaves no partial entity (e.g. no visit without its events).
5. Seeds write through Prisma/SQL directly (no `EventBus`, no email enqueueing, no realtime fan-out); fixtures set `inviteStatus` directly.
6. Fixture rows satisfy every invariant of root §3.3/§5.1 and never exceed N passes in use.
7. Fixtures contain no real PII: only `@example.test` emails, reserved fake phone numbers, invented names.
8. Seed credentials are printed nowhere; `SEED_ADMIN_PASSWORD` is never logged; hashing uses the same argon2id + pepper path as login.
9. Output is deterministic for a given `(--date, --now, --scenario)` (seeded PRNG, no `Math.random`, no wall-clock except the default anchor).
10. Seeds only run through the CLI/harness entrypoints; no runtime module imports `seeds/`.
11. Audit rows from seeds use `actorKind=system` and `meta.seed=true`, never a fake user.

## 6. Dependencies
`config` (`AppConfig`, `SETTINGS_DEFAULTS`, Zod), `database` (`PrismaService`), `common` (`Clock`, IST helpers), `auth` credential-hashing utility (pure function; exact name defined by the auth spec), `argon2`. Test harness imports `runBaselineSeed`.

## 7. Edge cases
| # | Case | Handling |
|---|---|---|
| 1 | Settings row exists with `passNumbers` ≠ 1..15 | Passes created for the *existing* list; D34 defaults not re-applied |
| 2 | Admin deactivated, no active admin remains | Baseline creates another Admin from `SEED_ADMIN_*` (username collision ⇒ exit 1 with message) |
| 3 | `SEED_ADMIN_*` missing, Admin exists | Ignored, exit 0 |
| 4 | Seed run on a non-migrated DB | Fails fast: "run migrate deploy first" |
| 5 | Dev seed at 03:00 IST (outside office hours) | Anchor falls back to 14:00 IST of the fixture date; `late-check` may later flag rows since real now differs — acceptable for demo |
| 6 | Fixture date is a Sunday (non-office day) | Allowed for fixtures with a console warning (`VISIT_DATE_INVALID` applies to the API, not seeds) |
| 7 | `--scenario=passes-full` on a DB with live `in_use` passes | Refused unless `--reset` (would violate pool invariants) |
| 8 | Seed interrupted halfway | Re-run completes the remainder; per-step transactions prevent partial entities |
| 9 | Pepper changed since fixtures were seeded | Fixture logins fail; `--reset` + reseed |
| 10 | Two developers seed the same shared DB | Unique constraints + `ON CONFLICT` make the second a no-op |

## 8. Acceptance criteria
| # | Given / When / Then |
|---|---|
| A1 | Given a freshly migrated DB and valid `SEED_ADMIN_*`, when `db:seed` runs, then `Settings` has N=15 (`passNumbers=[1..15]`), grace 15, retention 6, Mon–Sat 09:00–19:00, EOD 19:30, passes-full 15; 15 `Pass` rows `free` with `stateChangedAt` equal to the seed clock instant; one active Admin with `mustChangeCredential=true`; three `AuditLog` rows; `inviteBody` contains `{{privacyNotice}}` and the cancellation templates use only placeholders from the L5 set (without `{{qrImage}}`) and contain no `{{visitDate}}`/`{{slotStart}}`. |
| A2 | Given A1 is done, when `db:seed` runs again, then no row is created or changed (counts and `version` equal). |
| A3 | Given Admin changed `graceMinutes` to 20 (version 2), when `db:seed` runs, then it stays 20 / version 2. |
| A4 | Given `NODE_ENV=production`, when `db:seed:dev` runs, then exit 1 and no fixture rows. |
| A5 | Given `db:seed:dev` on a baseline DB, then ≈100 visits exist matching §4.4 counts, 8 passes `in_use`, 1 `blocked`, and `invariants.ts` reports zero violations. |
| A6 | Given `db:seed:dev` ran, when it runs again the same IST date, then zero rows change. |
| A7 | Given the seeded users, then `guard.ravi` logs in with PIN `135790` (all `security` users have `mustChangeCredential=false`, R12), `admin.demo` with its password, `guard.locked` gets 423, `ta.former` gets 403. |
| A11 | Given the test harness (`runBaselineSeed` + `TEST_SETTINGS_OVERRIDES`), then `graceMinutes=0` and `officeDays=[1..7]` (R15); a plain production `db:seed` leaves grace 15 and Mon–Sat. |
| A8 | Given `--scenario=passes-full`, then 15 visits are `inside`, `passesFree=0`, and after the `passes-full-check` job `passes_full` is raised. |
| A9 | Given `--reset` in development, then all application tables are truncated and the baseline re-seeded (15 passes `free`), `_prisma_migrations` and `pgboss` untouched; given `NODE_ENV=production`, then it refuses. |
| A12 | Given `qa:seed -- past-visits` on a staging DB (`QA_TOOLS_ENABLED=true`, `DEPLOY_ENV=staging`), then past-dated, stale `inside`/`stepped_out`/`arrived_waiting`, blocked-pass, beyond-retention and anonymised-candidate rows exist, invariants pass, and a second run changes nothing; given `DEPLOY_ENV=production` or the flag off, then exit 1 and no rows (PD-R11b). |
| A10 | Given the same `--date --now --scenario`, then two runs on fresh DBs produce identical fixture data (names, slots, statuses). |

## 9. Out of scope
Production data import/migration · real candidate data · load-test data generation (k6 builds its own via API) · test-specific factories (`test/factories/`) · template rendering · user self-service onboarding.

## 10. Contract gaps
1. Root names `SEED_ADMIN_*` but not behaviour when an Admin already exists / is deactivated: decided "create only if no active Admin".
2. Default office name/address/template text and privacy notice are placeholders (root defines placeholders only); `Settings` has no defaults for them in the Prisma schema.
3. Seeds audit entries use existing taxonomy actions (`settings.updated`, `pass.pool_synced`, `user.created`) with `meta.seed=true` rather than a new `seed.*` action.
4. Fixture distribution, demo credentials and scenarios are my choices (root says only "~100 visits across statuses, users per role").
5. Seeds depend on an `auth` pure hashing function whose name/location the auth spec must expose.
6. Resolved: PD-R11b (QA past-visits seed, §4.4a; staging only, never production). The `qa:run-job`, `qa:reset-job`, `qa:set-clock`, fault-injection and signed-SNS tools are defined in `backend/test/SPEC.md` §4.9.
7. Resolved: AUDIT-Q15 (audit tables reject UPDATE/DELETE in every environment): dev `--reset` is now a full truncate + baseline, not a selective delete.
8. Resolved: SCHED-Q6 (fixtures set `Visit.phoneE164`, which `uq_visit_date_phone` requires; needs root §3.2).
