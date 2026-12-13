# `backend/test/` — Test strategy, harness and CI (SPEC)

**Status:** v1.1 · Conforms to root `backend/SPEC.md` §10.9 (testing strategy), §5.2 (admit), §7 (realtime), §8 (jobs). Unit tests are **colocated** (`src/**/*.spec.ts`); this folder holds the **integration**, **e2e**, contract and load suites plus the shared harness, factories and fixtures. Product decisions of 2026-12-13 (`product-decisions.md`) are applied: the strategy now has a **manual QA layer** on staging (§4.9–§4.10) next to the automated suites.

## 1. Purpose
Make the contracts of the root spec executable: correctness of the state machine and atomic admit (N3), IST/time rules (N10), RBAC and audit completeness (N6/N7), real-time latency (N1), and API/OpenAPI drift — against a real Postgres 16, deterministic time and a fake email provider, with a CI pipeline that gates merges.

## 2. Requirements traced
| ID | Requirement | Suite |
|---|---|---|
| N1 | Event visible ≤ 3 s (budget: commit→emit ≤ 1 s) | `e2e/realtime.e2e-spec.ts` |
| N2 | scan→arrived ≤ 5 s | load smoke p95; `e2e/full-day` timing assertion on API side |
| N3 | Atomic pass allocation | `integration/gate/admit-concurrency.int-spec.ts`, e2e variant |
| N4 | 300 visits/day, 30 users | `load/smoke.k6.js` (p95 REST < 300 ms, admit < 500 ms) |
| N5 | Back-entry flag, health, graceful shutdown | `e2e/health-shutdown`, `integration/gate/back-entry` |
| N6 | Server-side RBAC, lockout, CSRF, throttling | `e2e/rbac-matrix`, `e2e/auth`, `e2e/csrf-device` |
| N7 | Audit on every mutation | `integration/audit-completeness.int-spec.ts` |
| N8 | No PII in audit/logs; retention anonymisation | `integration/retention`, `integration/log-redaction` |
| N10 | IST everywhere | time-freezing suites §4.4 |
| D21 | One visit/candidate/day | `integration/scheduling/unique-visit` |
| D22–D27 | Ready/step-out, pass states, cancel rule, unscheduled, export audit, alert ack | module integration suites |
| D29 | pg-boss jobs (late-check, EOD, retention, email) | `integration/jobs/*` |
| D31 | Email retries/backoff, SNS signature | `integration/invites/email-send-retry`, `e2e/sns-webhook` |
| D32/S12 | Back-entered events flagged | `integration/gate/back-entry` |
| D35 | Per-folder spec | this file |
| S6–S14, E1–E15 | Spec decisions and edge cases | mapped in §7 matrix |
| Root §10.9 | Levels, tooling, CI order, coverage gates | §4–§6 |

## 3. Planned files (`backend/test/`)
| Path | Role |
|---|---|
| `jest.integration.config.ts`, `jest.e2e.config.ts` | Project configs (`testMatch` `**/*.int-spec.ts` / `**/*.e2e-spec.ts`, `globalSetup`, `maxWorkers`, timeouts 30 s / 60 s). Unit config lives at `backend/jest.config.ts` |
| `support/global-setup.ts`, `global-teardown.ts` | Start Postgres 16 Testcontainer (+ optional Mailpit), run `prisma migrate deploy` once into a **template database**, export `DATABASE_URL_TEMPLATE`; teardown stops containers |
| `support/db.ts` | Per-worker DB: `CREATE DATABASE test_w<N> TEMPLATE ivm_template`; `resetDb()` = `TRUNCATE` all app tables (`RESTART IDENTITY CASCADE`, not `_prisma_migrations`, not `pgboss`) + `runBaselineSeed()` (Settings D34 + passes 1–15) + `TEST_SETTINGS_OVERRIDES` (grace 0, all 7 days office days; R15). Suites that need grace 15 or a non-office day set them explicitly via `settingsFactory` |
| `support/app.ts` | `createTestApp({ clock?, overrides? })`: full `AppModule` via `Test.createTestingModule`, providers overridden (`Clock`→`FakeClock`, `EmailProvider`→`FakeEmailProvider`, the SNS certificate fetcher, an overridable provider (R15), → local key), listens on ephemeral port |
| `support/fake-clock.ts` | `FakeClock` (`set(isoIst)`, `advance(ms)`, `freeze()`), IST-aware helpers (`at('2026-12-12 10:30')`) |
| `support/fake-email-provider.ts` | In-memory `EmailProvider` capturing messages, scriptable failures (`failNext(n, kind)`), returns provider ids |
| `support/sns-signing.ts` | Generates RSA key + self-signed cert, signs SNS `Notification`/`SubscriptionConfirmation` fixtures |
| `support/http.ts` | supertest `agent` wrapper: sends `Origin`, `X-Requested-With: ivm`, `X-Device-Id`; `loginAs(role)`; `expectEnvelope()`, `expectError(code)` |
| `support/socket.ts` | `connectLive(cookie)`, `waitForEvent(name, predicate, timeoutMs)`, event recorder |
| `support/run-job.ts` | `runJob(name, payload?)` invokes a registered handler directly under `RequestContext.runAsSystem`; in `NODE_ENV=test` pg-boss cron is not registered, so this is the only way jobs run (R15) |
| `support/qr-token.ts` | `qrTokenOf(visitId)`: reads `Visit.qrToken` with a SQL query (R15); there are no test-only endpoints. Tests scan with the full `IVM1.<token>` string (R3) |
| `support/assert-db.ts` | Invariant checkers (I1–I6, pool ≤ N, unique holder), `auditCount()`, `eventsOf(visitId)` |
| `factories/*.factory.ts` | `userFactory`, `requirementFactory`, `candidateFactory`, `visitFactory`, `passFactory`, `alertFactory`, `unscheduledFactory`, `settingsFactory`, `emailMessageFactory` |
| `factories/visit-in-state.ts` | `visitInState(status, flags, {clock})` builds **constraint-valid** rows (+ events, pass holder) for each state/flag combination |
| `fixtures/route-matrix.ts` | Expected role-access per route, hand-transcribed from root §6 (drift guard) |
| `fixtures/mutation-cases.ts` | One request builder per mutating route (setup + call) for the audit-completeness test |
| `fixtures/enums.ts` | Root §4 enum values (compared with `schema.prisma` and `ErrorCode`) |
| `integration/**/*.int-spec.ts` | Service/SQL-level suites (per module folder) |
| `e2e/**/*.e2e-spec.ts` | HTTP + Socket.IO suites on the full app |
| `contract/openapi.contract-spec.ts`, `contract/__snapshots__/openapi.json` | Catalogue vs generated OpenAPI drift |
| `load/smoke.k6.js` | k6 script (30 VUs, 300-visit day replay) — nightly, not per PR |
| `../scripts/qa/{run-job,reset-job,set-clock,send-signed-sns}.ts` | **QA tooling entrypoints** (PD-R11, §4.9); standalone Nest contexts like `main.ts`/seeds, guarded by `QA_TOOLS_ENABLED=true` and `DEPLOY_ENV≠production`; `qa:seed` lives in `src/database/seeds/qa/` |
| `integration/audit/audit-immutability.int-spec.ts`, `integration/audit/audit-masking.int-spec.ts`, `integration/scheduling/unique-phone.int-spec.ts`, `e2e/request-checks.e2e-spec.ts`, `e2e/rate-limits.e2e-spec.ts` | Suites added by the product decisions (§4.8a) |
| `../src/modules/<module>/test-cases.md` (11 files) + `../../product-decisions.md` | **Manual QA test cases** and the accepted answers they depend on (§4.10); documents, not executed by Jest |

## 4. Contracts

### 4.1 Levels (root §10.9)
| Level | Tooling | Scope | DB | Time budget (CI) |
|---|---|---|---|---|
| Unit | Jest, colocated `*.spec.ts` | pure logic: state-machine table (every from×to cell), IST math, QR validity, DTO mapping, error mapping, ETag/If-Match parsing, lockout, template rendering, env schema | none | < 2 min |
| Integration | Jest + `@testcontainers/postgresql` (PG 16), real SQL | services/repos, concurrency, constraints, idempotency, optimistic locking, jobs (handlers called directly; pg-boss real for retry/backoff), retention, audit completeness | template-cloned DB per worker | < 8 min |
| e2e | Jest + supertest + `socket.io-client` | full Nest app; login/lock; full-day scenario; RBAC matrix; realtime; SNS webhook; CSRF/device; health | same | < 10 min |
| Contract | OpenAPI snapshot | root §6 route list vs generated spec | none | < 1 min |
| Load smoke (N4) | k6 | p95 REST < 300 ms; admit p95 < 500 ms | staging-like | nightly |
| Manual QA (PD-R11) | `backend/src/modules/<module>/test-cases.md` + `product-decisions.md`, `qa:*` tooling (§4.9–§4.10) | exploratory and acceptance cases that need real timing, real mail or a human | staging (`DEPLOY_ENV=staging`, QA tools on) | per release candidate |

### 4.2 Isolation and determinism
* One Postgres container per CI job; **one database per Jest worker** cloned from a migrated template (fast, parallel-safe). `resetDb()` before each test file's tests (`beforeEach` for mutating suites) — baseline Settings/passes restored through the **same** `runBaselineSeed()` used in production.
* No `sleep`/arbitrary timeouts: use `waitFor(predicate)` (polling ≤ 5 s), `EventBus.idle()`, `waitForEvent`.
* Jest runs with `retryTimes(0)`; a flaky test is fixed or quarantined with an issue link, never retried.
* Randomness is seeded; UUIDs may be random but assertions never depend on them.
* e2e/int use `NODE_ENV=test` + `.env.test` (`COOKIE_SECURE=false`, low Argon2 cost, `EMAIL_QUEUE_RETRY_DELAY_SEC=1`, `LOG_LEVEL=silent`). In `NODE_ENV=test` pg-boss cron schedules are **not** registered (R15); tests call `runJob(name)`. Test `Settings`: grace 0 and all 7 days office days (R15). The SNS certificate fetcher is an overridable provider (R15). E2E reads `qrToken` through the SQL helper `qrTokenOf`, never through a test-only endpoint.
* Test PG pool: `connection_limit=40` (concurrency tests).
* **Audit immutability holds in the test database too** (AUDIT-Q15): the triggers come from `migrate deploy`, so factories and tests can never `UPDATE`/`DELETE` an `AuditLog` row or delete a `VisitEvent`; `resetDb()` keeps working because it `TRUNCATE`s (no TRUNCATE trigger). Tests that need "old" audit rows insert them with the explicit `at`/`recordedAt` values instead of editing existing rows. Factories set `Visit.phoneE164` so `uq_visit_date_phone` holds; two visits on one date need distinct phones.
* Test timing (PD-R12) is asserted with `FakeClock` + `runJob`, not wall time: "within 2 minutes" becomes "the job for that minute has run and the event was emitted ≤ 1 s later" (N1 budget); the 2-minute figure is a manual-QA expectation on staging (§4.9).

### 4.3 Factories
Factories take overrides, produce **valid** rows (all CHECKs of root §3.3 hold) and use the injected `FakeClock` for business timestamps. `visitInState` maps each `VisitStatus` + flag combination to the exact field set (e.g. `inside` ⇒ `admittedAt`, `passNumber`, a `Pass` `in_use` held by the visit, matching `VisitEvent`s). Factories write via Prisma directly (bypassing services/events) except where a test explicitly drives the API.

### 4.4 Time-freezing approach (IST / late / EOD)
1. **Primary: inject `Clock`.** All business time (`now`, `todayIst`, slot/late/EOD maths, `occurredAt` bounds) flows from `Clock`; tests use `FakeClock.set('2026-12-12T10:30:00+05:30')`. No global patching of `Date`.
2. **Jobs are driven manually**: `FakeClock.set(...)` then `runJob('late-check')`, `runJob('daily-tick')`, `runJob('passes-full-check')`, `runJob('eod-report')`. Cron timing itself is covered by a registration test (cron strings + `tz: 'Asia/Kolkata'`).
3. **Jest fake timers only for in-process timers** (debounce of `counters.updated`, `server.tick`, socket gateway sweep) in unit/e2e tests; never combined with Testcontainers/pg-boss I/O.
4. **DB `now()` and frozen `at`**: columns defaulted by the DB (`createdAt`, `recordedAt`, `updatedAt`) are never asserted exactly. `PassService` methods take an explicit `at` (R6) and write no SQL `now()`, so `Pass.stateChangedAt` equals the frozen `FakeClock` instant the call was given: tests assert it exactly and freeze time instead of backdating via direct `UPDATE` (passes-full needs only `FakeClock.advance`).
5. **TZ independence**: the unit project runs twice in CI (`TZ=Asia/Kolkata` and `TZ=UTC`); IST helpers must pass in both.
6. **Mandatory time cases:** 18:29:59Z vs 18:30:00Z day rollover; slot at 00:30 IST has `visitDate` = IST date; offset-less input = IST, `+00:00` input converted; Sunday not an office day (`officeDays`); `late` flips at exactly `slotStart + grace` (`>=`); `late` recomputed after slot edit/pull-forward; EOD job at 19:30 not before, idempotent per date (`JobExecution`); `passes-full` fires at exactly 15 min of `freeCount=0`; back-entry bounds (`occurredAt` ≤ now, ≥ start of visit date, ≥ previous event); `server.day_changed` at IST midnight; retention cut-off `today − retentionMonths`.

### 4.5 Concurrency suite for atomic admit (N3, E8) — `integration/gate/admit-concurrency.int-spec.ts`
Each scenario runs 50 iterations with shuffled start order via `Promise.all` over independent connections, then calls `assertPoolInvariants()` (`count(in_use) ≤ N`; every `in_use` pass has a unique `currentVisitId` whose visit is `inside` with that `passNumber`; no visit holds two passes).
| # | Scenario | Expected |
|---|---|---|
| C1 | N=15, 30 ready `arrived_waiting` visits, 30 parallel admits each with a distinct pass number 1–30 (only 1–15 exist) | exactly 15 succeed; failures are `PASS_INVALID` or `POOL_FULL` |
| C2 | 20 visits, all admitted with the **same** pass number | exactly 1 succeeds; others `PASS_IN_USE` |
| C3 | One visit admitted twice in parallel | one success, other `INVALID_TRANSITION`; one `admitted` event |
| C4 | N lowered to 3 (E8) while 5 inside; admit attempted | `POOL_FULL`; after two exits (count 3) still `POOL_FULL`; after a third exit admit succeeds |
| C5 | Admit racing exit of the same pass | no double-assignment; invariants hold; outcome is one of two serial orders |
| C6 | `syncPassNumbers` (Admin settings change) racing admits | serialised by pool lock; no admit on a deactivated pass |
| C7 | HTTP variant: two guard sessions (different `X-Device-Id`) admit different visits to the same pass | one 200, one `PASS_IN_USE` (409) |
| C8 | Blocked pass admit | `PASS_BLOCKED` |
Related concurrency suites: parallel `POST /visits` same candidate/date → one 201 + one `DUPLICATE_VISIT`; parallel `POST /visits` with **different emails but the same phone and date** → one 201 + one `DUPLICATE_VISIT` (`uq_visit_date_phone`, SCHED-Q6); parallel PATCH with same `If-Match` → one 200 + one 412; parallel same `Idempotency-Key` → one execution (`IDEMPOTENCY_IN_PROGRESS` or replay); parallel alert raise same `dedupeKey` → one row; parallel `ack` → both 200, first ack wins.

### 4.6 e2e suites
| Suite | Content |
|---|---|
| `auth.e2e-spec` | login `{username, secret}` (no mode toggle, no login-mode endpoint), unlock `{secret}` and change-credential `{currentSecret, newSecret}` (no body uses `credential`, L4), `INVALID_CREDENTIALS` with `details.attemptsRemaining` (an unknown username returns the same shape and a decrementing counter, L10), lockout after 5 failures for 15 min (FakeClock) with `ACCOUNT_LOCKED` `details.retryAfterSeconds` + `Retry-After`, unlock by Admin, idle lock 10 min and `POST /auth/lock` → `423 SESSION_LOCKED`, `/auth/me` while locked returns `idleLockMinutes`, supersede on same device (S10), Security session must match `X-Device-Id` on every request (a mismatch is **401 `UNAUTHENTICATED`**, the real session survives, and an `auth.device_mismatch` audit row is written, throttled to 1/min/session, AUTH-Q10; a CSRF rejection is 403 `details.reason:"csrf"` and is not audited), a TA/Admin request with a malformed `X-Device-Id` is served (ignored, PD-R8), changing a credential revokes all **other** sessions of that user and keeps the current one (AUTH-Q2), a TA ↔ Admin role change revokes that user's sessions (AUTH-Q14, reason `role_changed`), unknown vs known username median response times within 20 % over 30 attempts (AUTH-Q6), attempts while locked (423) and 429s are neither counted nor audited (AUTH-Q13, PD-R7), `POST /auth/lock` on an already locked session is an idempotent 200 (AUTH-Q9), TTL 8 h staff / 12 h absolute Security, mustChangeCredential gating for TA/Admin only (Security users have it `false` and cannot `change-credential`), Security↔staff role switch ⇒ 422, failed logins do not bump `User.version`, credential reset ⇒ `user.credential_reset` ⇒ sessions revoked with `auth.session_revoked` audit (R1, R12) |
| `full-day.e2e-spec` | TA creates requirement + visit → invite queued/sent (fake provider; `qrToken` read via SQL helper) → scan with the full `IVM1.<token>` string → arrive → TA ready → admit (pass) → step-out `{passOutcome:"returned"}` (ready cleared) → re-entry → ready → admit → exit `{passOutcome}` → EOD report; asserts `VisitEvent` chain, counters, passes |
| `rbac-matrix.e2e-spec` | For every route in `fixtures/route-matrix.ts` × {no session, admin, ta, security} asserts 401/403/allowed; also asserts every registered route is in the matrix and has `@Roles`/`@Public`; `admin ⊇ ta`, `security` separate |
| `csrf-device.e2e-spec` | missing `X-Requested-With`/bad `Origin` ⇒ 403 `details.reason:"csrf"`; security without or with malformed `X-Device-Id` ⇒ 400 `DEVICE_ID_REQUIRED`; security with a mismatching device id ⇒ 401 `UNAUTHENTICATED`; TA/Admin with malformed or missing device id ⇒ served |
| `request-checks.e2e-spec` | The PD-R1 ladder on one route per family (401 → 400 → 403 → 404 → 428 → 422 → 412 → 409); malformed path id ⇒ 404; `If-Match` `"n"`/`W/"n"` ok, `*`/`n`/empty/`abc` ⇒ 422; unknown body key ⇒ 422, unknown query param ignored, empty body on `{}` routes ok (PD-R2); list defaults 25/100 and feed 50/200, `page=0`/non-numeric ⇒ 422, past-last page ⇒ 200 `[]`, NULLs last in both sort directions, `INVALID_CURSOR` (PD-R4); no-change PATCH/PUT/unlock ⇒ 200, no version bump, no audit row, no event (PD-R5); users self-reset/deactivate/role-change ⇒ 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (USERS-Q5) |
| `rate-limits.e2e-spec` | PD-R6 buckets with `FakeClock`-independent counters: 300 default, login 20/min/IP, gate scan+search 120 **shared**, sensitive writes 10, exports 6 **shared across the three routes**, admin 60, manual retention run 2; each 429 carries `Retry-After`, is not a failed login and writes no audit row |
| `realtime.e2e-spec` | handshake auth; rooms isolation (security never gets staff events/other dates); `visit.upsert`/`counters.updated`/`passes.updated`/`alert.*` fan-out; **latency**: HTTP commit → socket event < 1 s (assert) ; reconnect → `server.hello` → snapshot version guards; `session.locked` (the socket **stays connected**, leaves the staff/gate rooms and keeps only `user:{id}`; a reconnect while locked gets `server.hello{locked:true}`, joins only `user:{id}` and stays connected, REALTIME-Q1; Security sessions only, REALTIME-Q11), `session.revoked`; max 5 sockets per session; today's room is automatic and not counted, up to 3 **extra** distinct dates, duplicate subscribe is a no-op `ok:true`, date outside today ± 366 days ⇒ `ok:false, code:"INVALID_DATE"`, 4th extra date ⇒ `SUBSCRIPTION_LIMIT`, over 20 messages / 10 s ⇒ ack `RATE_LIMITED` (REALTIME-Q3, Q12); a slot is freed ≤ 15 s after a tab closes (Q9); `visit.upsert` with status `cancelled`/`rescheduled` is delivered so clients can drop the row (Q6); a walk-in visit shows name and phone as entered to Security, scheduled candidates never show the full phone (Q5); `visit.contact_noted` ⇒ `visit.upsert`; DTOs with live durations carry `asOf`; `server.day_changed` (R1, R11, R12) |
| `sns-webhook.e2e-spec` | signed Bounce/Complaint/Delivery fixtures update `EmailMessage` + `Visit.inviteStatus`; invalid signature ⇒ 403 `WEBHOOK_SIGNATURE_INVALID`; wrong topic ignored |
| `invites-smtp.e2e-spec` (optional, tagged) | Mailpit container: real SMTP send, inline QR CID attachment present |
| `health-shutdown.e2e-spec` | `/api/health` 200; `/api/health/ready` 503 after SIGTERM/DB down; `/api/v1/health` is 404 (health lives outside `/api/v1`, R5); the pg-boss contributor appears in `HEALTH_CONTRIBUTORS` checks |
| `envelope.e2e-spec` | success/error envelope shape, `X-Request-Id`, `ETag`/`If-None-Match` 304, `Idempotent-Replay`, `428`/`412` |

### 4.7 Integration suites (selected)
`audit-completeness` (for every entry of `fixtures/mutation-cases.ts`: exactly one `AuditLog` **row per mutating request** (a reschedule writes one `visit.rescheduled` row naming both visits plus a `VisitEvent` on each, a pull-forward one `visit.pulled_forward` row plus its event, AUDIT-Q8) or `VisitEvent` with non-null actor, `deviceId` when sent, before/after without PII; denied 403/409/412/422/429 and locked-session requests write nothing, PD-R7; a retention run writes one `retention.run` row even with zero counts and a crash retry no second one, JOBS-Q12; attempts 1–4 write `auth.login_failed`, the 5th only `auth.locked_out`, AUDIT-Q10) · `audit/audit-immutability` (AUDIT-Q15: `UPDATE`/`DELETE` on `AuditLog` and `DELETE` on `VisitEvent` raise `audit_immutable` in the test DB; scrub-only `UPDATE` of `VisitEvent.reason`/`data` passes; `TRUNCATE` still works; audit write routes return 404, not 405) · `audit/audit-masking` (AUDIT-Q13: email- and phone-like text in any `reason` is masked before the row is written) · `scheduling/unique-phone` (`uq_visit_date_phone`, anonymised or cancelled rows excluded; an anonymised candidate is never re-identified, ADMIN-Q14; requirement/candidate edits bump `Visit.version` of affected visits and change the ETag, REPORTING-Q13) · `scheduling/state-machine-db` (every transition T1–T15 incl. denied cells, version bump, event written) · `optimistic-locking` · `idempotency` · `constraints` (database spec A2–A5) · `audit-feed-view` · `jobs/*` (`late-check`, `passes-full-check`, `alerts-reconcile`, `invites-reconcile`, `eod-report`/`morning-carryover` idempotency via `JobExecution`, `retention-purge`, `housekeeping`) · `invites/email-send-retry` (3 retries, backoff 1 s in test, final `failed`) · `retention` (anonymise matrix of root §10.7; aggregates unchanged) · `seeds` (baseline idempotent; dev fixtures valid + idempotent) · `migrations` (catalogue C6–C8) · `log-redaction`.

### 4.8 Binding-resolution coverage (R1–R15, L1–L12)
| R | Suite / assertion |
|---|---|
| R1 | `auth`: `user.credential_reset` revokes sessions, audit `auth.session_revoked` (not `auth.logout`); `coordination/contact-notes`: `visit.contact_noted{visitId,visitDate,version}` bumps `Visit.version` and yields `visit.upsert`; coordination listeners for `visit.updated`, `visit.pulled_forward`, `settings.updated` |
| R2 | `gate/pass-outcome`: exit and step-out take `passOutcome` (`returned` frees, `not_returned`/`lost` block; `passReturned` rejected); close-open requires it when `inside`; `Visit.passOutcome` is written on all three (L1) |
| R3 | `gate/scan`: full `IVM1.<token>` and bare token both accepted; `QR_WRONG_DATE`/`QR_INVALIDATED`/`QR_CANCELLED` carry `details:{visitId,candidateName,visitDate,slotStart,phoneLast4}` |
| R4 | `layering` lint (import order, sanctioned APIs); `scheduling/transition-ops`: named ops, `transition()` publishes no events and never writes `Pass`; `reporting` read-only SQL; `common` template schema and the `HEALTH_CONTRIBUTORS` / `HOUSEKEEPING_TASKS` tokens (defined in `common`, L6) |
| R5 | `health-shutdown` (above) |
| R6 | `database`: UUID default `gen_random_uuid()` (raw INSERT without id), `VisitEvent(recordedAt)` index, quoted camelCase; `PassService` frozen-`at` assertions (§4.4 item 4) |
| R7 | `scheduling/import`: preview row shape/status, `IMPORT_HAS_ERRORS` 409, `DELETE /imports/visits/:batchId`, `HH:mm`/IST date/E.164 normalisation; `excludeVisitId` on duplicate-check; requirement `code` upper-cased and immutable; `GET /schedule/day` returns all statuses |
| R8 | `invites`: resend kind `invite` until `sent`/`delivered` then `updated_invite`; shared placeholder set (L5, replaces the cancellation-specific names); `{{privacyNotice}}` mandatory (422) |
| R9 | `reporting`: sort allow-list and default, EOD scope (TA/Admin any date, Security today only with `[]` sections), `passesBlocked`/`passNotReturned` overlap, CSV `Content-Disposition` filenames, audit row before streaming, rates 0–1 or `null` |
| R10 | `dashboard/snapshot` any date (past read-only incl. cancelled/rescheduled); gate tabs from `GET /gate/snapshot` equal `GET /gate/visits?tab=`; `expected_next_hour` includes late not-arrived; `unscheduledPending` is `UnscheduledArrivalDTO[]` |
| R11 | `asOf` on DTOs with live durations; `AuditFeedRow.actorName`; `audit_feed.source` `audit_log\|visit_event`, `at` = `recordedAt`, inclusive IST `from`/`to`, keyset `(at, source, id)`; `AlertDTO.payload` per type; `link_visit` to an other-date visit returns the **today** visit; `etaMinutes` 1–480 |
| R12 | `auth` and `realtime` rows above |
| R13 | `admin/correction`: `transition(op='correct', {set, reason})`; `rescheduled` not correctable; timestamps ≤ now and on the visit date; `exitedAt` required for `exited`; `corrected` event; `backEntered` untouched |
| R14 | `admin/settings-put`: strict full body (pass numbers 1–9999 and ≤ 200, retention ≤ 120, `officeCloseTime ≤ endOfDayTime`); anonymise-on-request 409 `INVALID_TRANSITION{reason:"ACTIVE_VISITS"}`; `POST /admin/retention/run` ⇒ 202 `{queued:true, jobId}` |
| R15 | §4.2 and §4.4: no cron in test, `runJob`, SNS fetcher provider, `qrTokenOf`, test settings |
| L1 | `gate/pass-outcome` + `reporting/eod`: `Visit.passOutcome` written on exit, step-out and close-open (required, no default); `passNotReturned[]` = today's visits with `passOutcome = not_returned`, read from the column (no event-data dependency) |
| L2 | `reporting/snapshot` + `gate/snapshot`: `unscheduledPending` is `UnscheduledArrivalDTO[]` (type check; no `UnscheduledDTO`) |
| L3 | `gate/scan`: `QR_CANCELLED` (cancelled), `QR_INVALIDATED{reason: rescheduled\|anonymised}`, `QR_WRONG_DATE`; all three carry the R3 details |
| L4 | `auth`: login `{username, secret}`, unlock `{secret}`, change-credential `{currentSecret, newSecret}`; a body with `credential`/`current`/`next` ⇒ 422; log redaction covers `secret`, `currentSecret`, `newSecret` |
| L5 | `common/template.schema` + `invites/template-preview`: the nine-placeholder set for every template, `{{qrImage}}` rejected in cancellation, `{{privacyNotice}}` required in the invite body; `{{visitDate}}`/`{{slotStart}}` rejected |
| L6 | `layering` lint allows admin → invites (`anonymiseEmailMessages`) and nothing else new; `HOUSEKEEPING_TASKS`/`HEALTH_CONTRIBUTORS` resolvable from `common` by any module; `common`'s `IdempotencyRecord` purge task runs via `runJob('housekeeping')`; `config` cache invalidates on `settings.updated` through the listener in `config/settings.service.ts` |
| L7 | `scheduling/transition-ops`: `appendEvent(tx, visitId, type, data, {bumpVersion})`, `flagLateBatch(tx, visitIds, at)`, `anonymiseCandidate(tx, {candidateId, visitIds, candidateToo})`; close-open runs op `exit` and records `eod_closed` |
| L8 | `coordination/alerts`: stored `Alert.payload` holds ids and non-PII values only; `AlertDTO.payload` projections (`candidateName`, `name`, `phoneLast4`) at read time; `eod_open_items` payload has `kind: 'eod'\|'carryover'`; `pass_not_returned` raised for `blocked(not_returned)`, never for `lost` |
| L9 | `gate/close-open`: past day ⇒ 409 `VISIT_NOT_TODAY` for S and A; layering lint: nothing outside gate imports `GateQueryService`; realtime reads only through `reporting.LiveReadService` |
| L10 | `auth`: unknown username gets the same 401 shape, with `attemptsRemaining` from the per-username throttle counter and comparable timing |
| L11 | `jobs/retention-purge`: a manual run and the cron run share `singletonKey='retention-purge'` |
| L12 | `scheduling/import`: 409 `IMPORT_HAS_ERRORS` with `details:{invalidRows, validRows}` |

### 4.8a Product-decision coverage (`product-decisions.md`; PD-R1…PD-R12 are its global rules, not the R1–R15 above)
| PD rule / decision | Automated suite | Manual (staging) |
|---|---|---|
| PD-R1 order of checks, PD-R2 validation, PD-R3 `If-Match`, PD-R4 lists, PD-R5 no-change saves | `e2e/request-checks`, `envelope` | spot checks from each module's `test-cases.md` |
| PD-R6 rate limits (429 not audited, not a failed login) | `e2e/rate-limits`, `auth` | burst scripts |
| PD-R7 what is audited, AUDIT-Q8/Q10/Q12/Q15 | `integration/audit-completeness`, `audit/audit-immutability` | audit viewer checks |
| PD-R8 `X-Device-Id`, GATE-Q10 / AUTH-Q10 mismatch 401 + `auth.device_mismatch` | `e2e/csrf-device`, `auth` | two-tablet shared-cookie check |
| PD-R9 India-only phone | unit (`Phone` primitive), `scheduling/import` | UI forms |
| PD-R10 duration display | frontend `utils` tests (not backend) | dashboard/report timers |
| PD-R11 QA tooling | `integration/qa-tools` (guards: refuses in production, honours `QA_TOOLS_ENABLED`) | §4.9 |
| PD-R12 timing (2 min / 10 min) | `jobs/*` with `FakeClock` | §4.9 timing table |
| SCHED-Q6 unique phone+date, REPORTING-Q13 version bump, ADMIN-Q14 anonymise | `scheduling/unique-phone`, `retention` | — |
| USERS-Q5 / AUTH-Q14 self-action block, session revoke on role change (`user.role_changed`, revoke reason `role_changed`) | `e2e/request-checks`, `auth` | Users page |
| AUDIT-Q13 reason masking | `audit/audit-masking` | UI hint + stored text |
| INVITES-Q6 placeholders, INVITES-Q3 SNS flag, INVITES-Q1/Q7/Q12 | unit (`template.schema`, `env.schema`), `sns-webhook`, `invites/*` | signed-SNS tool, fault domains |

### 4.9 Manual QA tooling (staging only, PD-R11)
Manual QA runs on **staging**: the environment is `NODE_ENV=production` with `DEPLOY_ENV=staging` and `QA_TOOLS_ENABLED=true` (config spec), so every production hard rule still holds. **None of this exists or is reachable in production**: every entrypoint calls `qa-guard` and exits 1 when `DEPLOY_ENV=production` or the flag is off; the `QaOffsetClock` and the fault-injecting email provider are wired only when `AppConfig.qa.enabled`. There are still **no test-only HTTP endpoints**; the tools are CLI scripts on the server (standalone Nest contexts).
| Tool (npm script, `backend/package.json`) | Behaviour |
|---|---|
| `qa:run-job -- <name>` | Runs any registered job now through the same handler as `runJob(name)`, under `RequestContext.runAsSystem`; prints the result summary; honours the run marker (a job that already ran for the date is skipped unless the marker is reset) |
| `qa:reset-job -- <name> <date>` | Deletes the `JobExecution` marker `<name>:<date>` so end-of-day, carry-over or retention can be re-run for that date |
| `qa:seed -- past-visits` | Past-dated visits and stale states (seeds spec §4.4a) |
| `qa:set-clock -- <ISO-IST \| +<n>m \| +<n>h \| reset>` | Moves IST time **forward only** for the server (`QaOffsetClock`, file-based offset read ≤ 1 s); the next `daily-tick` (every minute) fires the jobs due at the new time; `reset` clears it. Documented side effect: sessions and lockouts age with the clock |
| Env presets (`.env.staging-qa.example`) | Idle lock 1 min (`GATE_IDLE_LOCK_MINUTES=1`) and short session TTL (`SESSION_TTL_*_MINUTES`) so lock/expiry cases take minutes, not hours |
| Mail fault injection | Recipients whose domain is `fail-temp.example.test` make the provider return a **retryable** error (retry/backoff path, final `failed`); `fail-perm.example.test` returns a **permanent** error (`failed` at attempt 1). Active only with QA tools on; every other address goes to the real provider (or Mailpit) |
| `qa:send-sns -- <delivery\|bounce\|complaint\|subscription> <messageId>` | Sends a **validly signed** SNS notification to the running `/webhooks/ses`, using the QA signing certificate that the QA build's overridable certificate-fetcher provider trusts (R15). Topic ARN, cert-URL and SubscribeURL checks stay on; `SNS_VERIFY_SIGNATURE` stays `true` |

**Timing expectations (PD-R12)** for manual runs: anything driven by a job shows on screen within **2 minutes** of its threshold (cron tick ≤ 60 s + processing + socket ≤ 3 s), e.g. Late within 2 min of slot + grace (or of creating an already-late visit), passes-full alert within 2 min of 15 min at 0 free, end-of-day result visible by 19:32; the first invite email arrives within 2 min of save; a 100-row import is fully sent within 10 min.

### 4.10 Manual QA test-case files
Each module has `backend/src/modules/<module>/test-cases.md` (admin, audit, auth, coordination, gate, invites, jobs, realtime, reporting, scheduling, users), written by QA from the module spec; the accepted answers to their open questions are in the project-root `product-decisions.md` (162 questions, IDs `<MODULE>-Q<n>`). They are part of the strategy:
1. They are the **manual and exploratory layer**, run on staging with the §4.9 tooling after each release candidate; expected results come from the spec plus `product-decisions.md`, never from the implementation.
2. Every case row that has an answered question either maps to an automated test (listed in §4.8a/§4.7 or named in the row) or is marked manual-only; a decision tagged **[spec]** or **[build]** must have at least one of the two before the module's task is closed.
3. They do not replace the CI gates: automated suites remain the merge gate (§6); manual results are recorded in the release checklist (task H1), and a failed manual case is either fixed or reopened as a spec question.
4. Changing a spec contract updates its `test-cases.md` expected result in the same PR; the files are not executed by Jest and are excluded from coverage.

## 5. Rules
1. Unit tests are colocated and DB-free; anything touching SQL is an integration test.
2. Integration/e2e use a real Postgres 16 (Testcontainers); no SQLite/mocks for Prisma.
3. Business time always comes from the injected `Clock`; `new Date()`/`Date.now()` in tests is only allowed to build fixtures from `FakeClock`.
4. Every state-machine cell (from×to×actor) has a parameterised unit test; coverage of `visit-state-machine.ts` = 100 %.
5. Every mutating route has an entry in `mutation-cases.ts` and in `route-matrix.ts`; adding a route without both fails CI.
6. The admit concurrency suite (C1–C8) is mandatory in the PR pipeline (not nightly) and must run ≥ 50 iterations per scenario.
7. Email never leaves the process in tests (fake provider) except the tagged Mailpit smoke test.
8. No test depends on execution order or leftover data; DB reset per test/file.
9. Assertions on timestamps use IST `+05:30` strings; tests exist for both TZ settings.
10. Coverage gates (merged unit+integration, Istanbul): `visit-state-machine.ts` 100 %; `gate/` and `PassService` ≥ 90 %; `common/` ≥ 90 %; overall ≥ 80 % lines/branches; gates enforced via `coverageThreshold`.
11. The OpenAPI snapshot is updated only deliberately (`--updateSnapshot` in a reviewed commit) and must agree with root §6.
12. Secrets/PII in fixtures are fake (`@example.test`, reserved phone range); log-redaction test fails if any fixture value appears in captured logs.
13. QA tooling (§4.9) never runs in production and never in CI as a shortcut: automated suites use `runJob`, `FakeClock` and the fake providers; the `qa:*` scripts are exercised only by their guard test and by manual QA on staging.
14. Audit tables are append-only in every environment including test (AUDIT-Q15); no test or factory updates or deletes `AuditLog`/`VisitEvent` rows, and no bypass (`session_replication_role`, dropping the trigger) exists.
15. Manual `test-cases.md` rows trace to an automated test or are marked manual-only (§4.10); `product-decisions.md` is the source for their expected results.

## 6. Dependencies
`jest`, `ts-jest`, `supertest`, `socket.io-client`, `@testcontainers/postgresql` (+ `testcontainers` generic for Mailpit), `k6` (load), `dependency-cruiser` (CI lint), `nock`-free (no outbound HTTP; SNS cert fetch is overridden). Requires Docker on dev machines/CI. Reuses `src/database/seeds/baseline`, `src/common/events` (`EventBus.idle`), `Clock`. Environment: `.env.test`.

### CI pipeline (order and gates)
| # | Stage | Command / content | Gate |
|---|---|---|---|
| 1 | Install | `npm ci` (cache) | — |
| 2 | Lint | ESLint + `dependency-cruiser` layering (root §1.3) + banned `Date.now()`/raw-concat rules | zero errors |
| 3 | Typecheck | `tsc --noEmit` (src + test) | zero errors |
| 4 | Database checks | `prisma validate/format`, migrate deploy, drift, immutability, header lint (migrations spec C1–C5) | pass |
| 5 | Unit | `jest` matrix `TZ=Asia/Kolkata`, `TZ=UTC` | pass + coverage |
| 6 | Integration | Testcontainers PG 16; `--maxWorkers=4` | pass |
| 7 | e2e | full app + sockets (+ Mailpit tagged job) | pass |
| 8 | Contract | OpenAPI snapshot + catalogue diff | pass |
| 9 | Coverage gate | merge unit+int coverage; thresholds §5.10 | pass |
| 10 | Build | `nest build` + Docker image build | pass |
| 11 | Security | `npm audit --omit=dev` (fail on high/critical) | pass |
| Nightly | Load smoke | k6 against staging-like stack | p95 REST < 300 ms, admit < 500 ms, error rate < 1 % |
Artifacts: JUnit XML, coverage report, OpenAPI diff, container logs on failure. Stages 5–7 run in parallel jobs after 2–4.

## 7. Edge cases (and where tested)
| # | Case (root) | Test |
|---|---|---|
| E1 | Early arrival allowed | `full-day`, state-machine T1 |
| E2 | QR wrong date/cancelled/rescheduled/unknown | `gate/scan` integration, error codes `QR_WRONG_DATE`/`QR_CANCELLED`/`QR_INVALIDATED{reason}`/`QR_UNKNOWN` (L3) |
| E4 | Same name, different phone | `gate/search` |
| E5 | Passes full → ready queue order, alert after 15 min | `jobs/passes-full-check` |
| E6/D23 | Open items at EOD, same-day close-open (S and A, today only), earlier days via Admin correction (close-open on a past day ⇒ 409 `VISIT_NOT_TODAY`, L9) | `full-day`, `gate/close-open` |
| E7 | Pass lost/not returned, blocked until Admin | `gate/pass-blocking` |
| E8 | N lowered | C4 |
| E9 | No-show undo | `coordination/no-show` |
| E11/S12 | Back-entry bounds + flag | `gate/back-entry` |
| E12 | Left before admit | state-machine T6, counters |
| E14 | Bounce → invite problem flag | `sns-webhook` |
| E15 | Shift change supersedes session | `auth` (S10) |
| S6 | `no_show` requires `late=true` | state-machine |
| S9 | `visit_arrived` not counted in unacked badge | `coordination/alerts` |
| S13 | Resync via snapshot | `realtime` |
| S14 | Passes-full "since" = max(`stateChangedAt`) | `jobs/passes-full-check` |
| — | Test container fails to start / Docker absent | global-setup aborts with actionable message; unit tests still runnable locally |
| — | Worker DB clone collision | worker index in DB name; teardown drops clones |

## 8. Acceptance criteria
| # | Given / When / Then |
|---|---|
| A1 | Given N=15 and 30 parallel admits (C1), when run 50× , then every iteration ends with exactly 15 `in_use` passes, distinct holders, no pass reused. |
| A2 | Given `FakeClock` at `2026-12-12T10:14:59+05:30` and a visit slot 10:00 with grace set to 15 (test default is 0), when `runJob('late-check')` runs, then not late; at `10:15:00` it is flagged exactly once (re-run does nothing). |
| A3 | Given clock 19:29 IST on an office day, when `daily-tick` runs, then no EOD job; at 19:30 `eod-report` runs once; running again (same date) is skipped via `JobExecution`. |
| A4 | Given a Sunday and `officeDays=[1..6]` set explicitly (test default is all 7 days), when `runJob('daily-tick')`/`runJob('late-check')` run, then nothing is raised/enqueued. |
| A5 | Given every mutating route, when invoked once, then exactly one audit row (AuditLog or VisitEvent) exists with actor/device and no PII. |
| A6 | Given the route-matrix, when any route is called by a forbidden role, then 403 (or 401 without a session); a route missing from the matrix fails the suite. |
| A7 | Given an HTTP mutation, when committed, then a staff socket receives the matching `visit.upsert` < 1 s later (measured via server `ts` vs client receive). |
| A8 | Given a dropped socket, when reconnecting, then client snapshot fetch + version guards yield state equal to DB truth (no stale overwrite). |
| A9 | Given the fake email provider failing 3 times, then the `EmailMessage` ends `failed` after 3 retries with backoff and `Visit.inviteStatus=failed`; succeeding on retry 2 ends `sent`. |
| A10 | Given the CI pipeline, when any of stages 2–9 fails, then the PR cannot merge; coverage below thresholds fails stage 9. |
| A11 | Given a branch that edits `schema.prisma` without a migration, then stage 4 fails. |
| A12 | Given the whole suite run twice in a row on the same container, then results are identical (no order/data leakage). |
| A13 | Given dev fixtures seeded twice, then second run changes no rows and `invariants.ts` reports none. |
| A14 | Given `NODE_ENV=test`, then no pg-boss cron schedule is registered and `runJob(name)` runs each handler; the SNS certificate fetcher is replaced by the overridable provider; `qrTokenOf(visitId)` returns the visit's token and no test-only endpoint exists (R15). |
| A15 | Given a frozen `FakeClock` at T, when any `PassService` method runs, then `Pass.stateChangedAt` equals T exactly (R6). |
| A16 | Given exit/step-out requests, when `passOutcome` is `returned`, `not_returned` or `lost`, then the pass is `free`, `blocked(not_returned)` or `blocked(lost)`; a body with `passReturned` is rejected (R2); `Visit.passOutcome` holds the value on exit, step-out and close-open (L1). |
| A17 | Given an unknown username and a known user with wrong secrets, then the 401 bodies have identical shape and `attemptsRemaining` decrements from the per-username throttle counter for both; a body using `credential`, `current` or `next` is rejected (L4, L10). |
| A18 | Given close-open on a visit of yesterday, then 409 `VISIT_NOT_TODAY` for both Security and Admin; given a stale `inside` visit from yesterday, Admin uses `POST /admin/visits/:id/correct` (L9). |
| A20 | Given any of the 429 buckets of PD-R6 exhausted, then 429 with `Retry-After`, no failed-login count and no audit row; given the PD-R1 ladder, then the statuses come in the order 401, 400, 403, 404, 428, 422, 412, 409. |
| A21 | Given the test database, then `UPDATE`/`DELETE` on `AuditLog` fail with `audit_immutable`, and `resetDb()` still empties the tables via `TRUNCATE`. |
| A22 | Given two parallel `POST /visits` with the same phone and date but different emails, then one 201 and one 409 `DUPLICATE_VISIT`. |
| A23 | Given `DEPLOY_ENV=production` or `QA_TOOLS_ENABLED` unset, then every `qa:*` script exits 1 without side effects; given staging settings, `qa:run-job eod-report`, `qa:reset-job eod-report <date>` and `qa:set-clock` behave per §4.9; mail to `fail-temp.example.test` retries and ends `failed`, to `fail-perm.example.test` fails at attempt 1. |
| A24 | Given each of the eleven `backend/src/modules/<module>/test-cases.md` files, then it exists and every answered-question row carries an expected result consistent with `product-decisions.md` (review checklist item of H1; not a Jest test). |
| A19 | Given a `lost` exit, then no `pass_not_returned` alert; given `not_returned`, then one alert; given the EOD and carry-over jobs, then alert payloads carry `kind:'eod'` and `kind:'carryover'` (L8). |

## 9. Out of scope
Executing the manual QA cases (`test-cases.md`, §4.10; the tooling for them is specified in §4.9) · frontend tests (`frontend/tests/`) · browser/camera QR-scanning tests · penetration testing and DAST · SES/AWS integration against real services · chaos/failover testing · production smoke monitoring (CloudWatch) · performance tuning beyond the N4 smoke · visual/regression testing.

## 10. Contract gaps
1. Root says "truncate-between-tests"; decided per-worker DB cloned from a migrated template plus truncate + baseline re-seed (faster, parallel-safe).
2. Resolved: R15 (in `NODE_ENV=test` pg-boss cron is not registered; handlers are invoked via `runJob(name)`).
3. Coverage gates beyond root's three (added `common/` ≥ 90 %); merged-coverage mechanism (Istanbul merge) not specified in root.
4. Resolved: R6 (`PassService` methods take an explicit `at`; tests freeze time and assert `stateChangedAt` exactly).
5. Resolved: R15 (the SNS certificate fetcher is an overridable provider). Still open: the provider's exact name is to be defined by the invites spec.
6. `npm audit` gate and nightly k6 thresholds (error rate < 1 %) are my additions to root §10.9.
7. Resolved: PD-R11 (QA tooling §4.9: `qa:run-job`, `qa:reset-job`, `qa:seed`, `qa:set-clock`, staging presets with idle lock 1 min and short session TTL, mail fault domains `fail-temp.example.test` / `fail-perm.example.test`, signed-SNS tool). The scripts' implementations belong to `jobs` (run/reset), `invites` (fault-injecting provider, QA certificate fetcher) and `common` (`QaOffsetClock`); this spec only fixes the contract.
8. Resolved: PD-R12 (timing expectations §4.9; automated tests keep using `FakeClock` + `runJob`).
9. Resolved: AUDIT-Q15 (triggers active in the test DB; `resetDb()` unaffected), SCHED-Q6 (factories set `Visit.phoneE164`), REALTIME-Q1/Q3/Q12 and GATE-Q10/AUTH-Q10 (e2e rows updated: locked sockets stay connected, device mismatch is 401).
10. Resolved: manual QA suites `backend/src/modules/<module>/test-cases.md` and `product-decisions.md` are part of the test strategy (§4.10).
