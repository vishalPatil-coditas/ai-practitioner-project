# Interview & Visitor Management System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the MVP that gives TA and Security one real-time view of interview day: schedule, invite, gate check-in, pass-limited admission, Late/No-show/pull-forward coordination, reporting, and admin.

**Architecture:** NestJS modular monolith (single instance) on PostgreSQL with Prisma. Strict layered imports (L0 common/config/database → L1 audit/users/auth/jobs → L2 scheduling/invites → L3 gate → L4 coordination → L5 reporting/admin → L6 realtime). One writer per table. React SPA/PWA (Vite) with one HTTP gateway, one Socket.IO client, and a snapshot-plus-patch live cache.

**Tech Stack:** Node + TypeScript, NestJS, Prisma, PostgreSQL 16, pg-boss, Socket.IO, nestjs-zod, argon2, SES/SMTP (Mailpit locally); Vite, React 18, TanStack Query v5, Tailwind + shadcn/ui, RHF + Zod, socket.io-client, `barcode-detector`, vite-plugin-pwa; Jest + Testcontainers + supertest (backend), Vitest + RTL + MSW + Playwright (frontend).

**Spec:** `requirement.md` (§2 D1–D20, §14 D21–D35; §14 wins over earlier [R]/[O]). Canonical contracts: `backend/SPEC.md` (v1.1, §13 R1–R15/L1–L12 binding) and `frontend/SPEC.md` (v1.1, F1–F7/FL1–FL7 binding). Each folder has its own `SPEC.md`. **Every task starts by reading its folder SPEC.md in full**; this plan names decisions and order, it does not restate the specs.

> **Provenance note:** this plan was drafted from structured digests of all 38 spec files plus a direct read of `requirement.md`. The digests were produced by subagents, not read line by line by the planner. Treat the folder SPEC.md as the authority when a task detail looks off, and report conflicts rather than guessing.

## Global Constraints

- **Layering is enforced, not advisory.** `dependency-cruiser` (backend) and ESLint `import/no-restricted-paths` (frontend) fail CI on a forbidden import. Only `scheduling.VisitsService.transition()` changes `Visit.status`; only `PassService` writes `Pass`; only `AlertsService` writes `Alert`; only `AuditService` writes `AuditLog`; only scheduling writes `VisitEvent`.
- **Time:** `TZ=Asia/Kolkata` required; DB stores UTC; wire timestamps carry `+05:30`; offset-less input is IST; `visitDate` is `YYYY-MM-DD` IST. No `new Date()`, `Date.now()`, `moment`, `dayjs` outside `common/time` (lint rule). Services take an injected `Clock`; `PassService` and coordination writes take an explicit `at`, never SQL `now()`.
- **Auth values (D28):** Security 6-digit PIN; TA/Admin password 10–128 chars; lockout after 5 failures for 15 min; TA/Admin session 8 h; Security 12 h absolute with 10-min idle auto-lock; cookie `ivm_sid` httpOnly/Secure/SameSite=Strict; argon2id m=19456 KiB, t=2, p=1 plus `CREDENTIAL_PEPPER`.
- **Defaults (D34):** passes 1–15 (N=15), grace 15 min, Mon–Sat 09:00–19:00 IST, end-of-day 19:30, "passes full" alert after 15 min.
- **Wire format:** lowercase `snake_case` enums; envelope `{data, meta?}` / `{error:{code,message,details?,requestId,current?}}`; REST under `/api/v1`, health under `/api/health`.
- **Concurrency:** every mutable aggregate has `version`; edits use `If-Match` (412 on stale, 428 when absent). Pass allocation takes `pg_advisory_xact_lock(7301)` first, then a conditional UPDATE; lock order is pool lock → Visit row → Pass row.
- **Privacy (N8):** only name/email/phone collected; no PII in logs, URLs, storage, audit `before/after`, or event `data`; retention anonymises in place (default 6 months) and keeps aggregates.
- **Design:** every frontend task follows `frontend/design.md` (rules) and `frontend/layout.html` (visual reference); its `:root` block is copied unchanged into `styles/tokens.css` in F1. Change the design there first, never per screen.
- **Frontend:** light theme only; gate screen targets ≥48 px (primary actions ≥64 px); mutations disabled offline with no queue/replay; `X-Requested-With: ivm` and `X-Device-Id` on every request; `fetch` only in `services/apiClient.ts`.
- **Git:** commit with `--no-verify`, no attribution trailers (user's global CLAUDE.md overrides the harness default). One commit per task minimum.

## Decisions to ratify (spec conflicts found during review)

The specs disagree in the places below. **Status: all 17 resolutions ratified as recommended (2026-12-13).** Implementers follow them. Rows marked ★ needed a spec edit; **those six edits are applied** (coordination, realtime, audit, auth, users, root `backend/SPEC.md`, frontend `services/SPEC.md`). Row 13 was settled on judgment (gate ≥48/64 px, staff 36 px, which meets WCAG 2.2 AA's 24 px minimum) and can be revisited if the product owner objects.

| # | Conflict | Recommended resolution |
|---|---|---|
| 1 ★ | `passes_full` alert dedupe key uses `max(stateChangedAt)`, so any pass change while full mints a new "critical" alert (contradicts "no repeat", D27) | Raise only if no unresolved `passes_full` alert exists; key by episode start. Auto-resolve when a pass frees |
| 2 ★ | Realtime R-3 reads `X-Device-Id` from handshake headers; browsers can't set them on WebSocket | Client sends `auth:{deviceId}` in the Socket.IO handshake; server reads `handshake.auth.deviceId`; missing/mismatch → `UNAUTHENTICATED` |
| 3 ★ | `audit` forbids explicit actors but `auth.login_failed` needs the account | Record failed logins with `entityId = userId`, actor = system; no actor override API |
| 4 ★ | `audit` §7 lists `jobs` as importer; `jobs` §7 forbids importing `audit` | `jobs` does not import `audit`; handlers in owning modules write audit. Fix the audit spec line |
| 5 ★ | `users` SQL uses `now()`; lockout race can extend `lockedUntil` | Pass `at` from `Clock`; add `AND (lockedUntil IS NULL OR lockedUntil <= at)` to the failure update |
| 6 ★ | `auth` AC1 uses PIN `123456` (never issued by `users` rule 7); "Admin-assigned" vs generated | PINs are system-generated and shown once. Tests read the generated value |
| 7 | `idleLockMinutes` in `/settings/public` and `/auth/me`, but source is env `GATE_IDLE_LOCK_MINUTES` | Source stays env; frontend reads it only from `/auth/me` and ignores `/settings/public`. **Superseded 2026-12-13 (REALTIME-Q2, ADMIN-Q11):** removed from `/settings/public`; env-only and not Admin-editable |
| 8 | `EMAIL_QUEUE_RETRY_LIMIT=3` vs "fails 3 times" | 3 retries = 4 attempts (invites R20); tests assert attempt counts, delays ≈30/60/120 s |
| 9 | Gate EOD close: AC16 says `passOutcome` always, AC18/§6 say omit for `stepped_out` | Required for `inside`, forbidden for `stepped_out` (backend G-18) |
| 10 | `QR_INVALIDATED{anonymised}` unreachable because anonymise nulls `qrToken` | Drop that case; anonymised tokens return `QR_UNKNOWN` |
| 11 | EOD `passesBlocked` and carry-over both count blocked passes, inflating alert counts | A blocked pass appears once: in `carriedOver` if blocked before D, else in `passesBlocked` |
| 12 | Frontend: `AlertsListener` vs `useLiveEvents` both toast/sound on `alert.created`; `AlertBell` mounted twice | `AlertsListener` owns toast+sound; `useLiveEvents` only patches caches. One `AlertBell` in `StaffLayout` |
| 13 | Staff touch target 36 px vs N12 "≥48 px" | N12 applies to the gate screen; staff stays 36 px. Confirm with product owner |
| 14 | `ImportBatch.rows` nulled by both admin retention and scheduling housekeeping | Single owner: scheduling's anonymise/housekeeping methods; admin only calls them |
| 15 | Realtime locked-session event reaches all sessions of a user via `user:{id}` | Filter by `sessionId` in the payload |
| 16 | Unscheduled link emits `visit.arrived` from both gate and coordination | Coordination emits it for T11/T12 (it runs the transition); gate only for T1/T2 |
| 17 | Spec typos: enum count 15 vs 16 in database spec; `carryover` vs `kind:'carryover'`; `credentialChange` vs `mustChangeCredential` | Use 16 enums; `payload.kind='carryover'`; frontend uses `mustChangeCredential` |

## Product decisions applied (2026-12-13)

`product-decisions.md` (accepted by the product owner) answers all 162 QA questions and fixes twelve global rules (PD-R1 to PD-R12: order of checks, strict validation, `If-Match` format, pagination, no-change saves, rate limits, audit scope, device id, India-only phones, duration display, QA tooling, response times). The affected backend specs (`common`, `config`, `database` + `migrations` + `seeds`, `test`) are updated; where this plan and a spec disagree, the spec wins. The manual QA suites `backend/src/modules/<module>/test-cases.md` are part of the test strategy (`backend/test/SPEC.md` §4.10).

**New engineering work ([build] items, section 3 of `product-decisions.md`).** Each is built inside the task named in "Fold into"; a task is not done until its PD items are. Statuses are tracked in `task.md` ("Product-decision build items").

| ID | Build item | Source | Fold into | Owner (module/folder) | Status |
|---|---|---|---|---|---|
| PD1 | QA staging tooling: `qa:run-job`, `qa:reset-job`, `qa:seed -- past-visits`, `qa:set-clock` (`QaOffsetClock`), staging env presets (idle lock 1 min, short TTL), mail fault-injection domains `fail-temp.example.test` / `fail-perm.example.test`, signed-SNS tool; never in production | PD-R11, GATE-Q11, JOBS-Q1, ADMIN-Q9, REPORTING-Q15, REALTIME-Q10, INVITES-Q2 | B2 (env vars), B3 (clock), B1 (seed), B8 (run/reset job), B11 (fault provider, SNS tool), B4 (docs/guard test) | config, common, database/seeds, jobs, invites, test | [ ] |
| PD2 | Unique index on (visit date, normalised phone) for non-cancelled visits: `Visit.phoneE164` + `uq_visit_date_phone`, maps to `DUPLICATE_VISIT` | SCHED-Q6 | B1, B9 | database, scheduling | [ ] |
| PD3 | Server-side self-action block (reset, deactivate, role change on yourself ⇒ 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`); revoke the user's sessions on role change (`user.role_changed`, revoke reason `role_changed`) | USERS-Q5, AUTH-Q14 | B6, B7 | users, auth | [ ] |
| PD4 | `auth.device_mismatch` audit row (throttled 1/min/session, request still 401); mask email/phone-like text in audit `reason` (`maskContactText`) | AUTH-Q10, AUDIT-Q13 | B3 (mask util), B5 (apply), B7 (device mismatch) | common, audit, auth | [ ] |
| PD5 | Bump `Visit.version` on requirement/candidate edits; invalidate past-day metric cache on Admin correction or anonymisation | REPORTING-Q13 | B9 (bump), B17 (cache), B18 (invalidate on correction/anonymise) | scheduling, reporting, admin | [ ] |
| PD6 | Audit immutability trigger (`AuditLog` UPDATE/DELETE, `VisitEvent` DELETE and non-scrub UPDATE rejected) in **every** environment including test | AUDIT-Q15 | B1 | database/migrations | [ ] |

**Note, strict body validation (PD-R2):** unknown body keys now return 422. Before it is switched on, engineering must check that no existing client code (frontend `api.ts` request builders, MSW handlers, scripts) sends extra keys; fix the clients first, then enable. Frontend F2/F6/F10 carry this check.

**Needs a person outside product:** Legal (staff names in audit rows after a staff user is anonymised, free-text reason masking; links to O17) and the TA lead (India-only phone numbers in the MVP, PD-R9).

**Release blockers outside engineering (tracked, not coded):** O9 invite sender/branding + SPF/DKIM; O7/O17 Legal sign-off on retention and deletion requests; O10 gate device/Wi-Fi; O26 RPO/RTO sign-off; O27 build-vs-buy check; licensed `alert.mp3` and logo assets (CI release build rejects the placeholder); PWA `theme_color` hex.

## Review Focus

Inputs and conditions the specs imply but no single task's headline tests cover. Each has a pinning test in the owning task (tagged `RF1`–`RF5`).

1. **RF1 — Last pass contested.** Two guards admit onto the last free pass at once; N lowered while more than N are inside (E8); a pass removed from the pool while held. Expect exactly one winner, no double-held number, and no negative free count. *(B12)*
2. **RF2 — IST boundaries.** Instants at 18:29:59Z vs 18:30:00Z, a 00:30 IST visit date, Sunday with `officeDays=[1..6]`, late exactly at `slotStart + grace`, device in another time zone. Expect IST everywhere. *(B3, B9, B14, F1)*
3. **RF3 — Double actions and stale writes.** Double scan/tap, two TAs editing one visit, arrive racing no-show, two TAs acknowledging one alert. Expect one effect, a clear 409/412, no duplicate events or alerts. *(B9, B13, B14, B15, F8)*
4. **RF4 — Live-state gaps.** Socket drops mid-action, events arrive out of order, reconnect races a snapshot fetch, day rolls over while open. Expect the UI to converge to server truth within 3 s and never regress to an older version. *(B19, F2, F3, F7, F8)*
5. **RF5 — Hostile or odd data.** CSV/XLSX with formula cells (`=SUM`), BOM, `;` delimiter, 501 rows, bad dates; anonymised candidates appearing in search/reports/CSV; email bounce after a corrected address. Expect safe literals, 422 with row errors, and anonymised rows excluded from matching but kept in aggregates. *(B10, B11, B17, B18)*

## Per-task loop

Every task below follows this loop; the task list names only what is task-specific.

1. Read the folder `SPEC.md` (and root contract sections it cites), plus the "Product decisions applied" table: any PD item folded into your task is part of it.
2. Write the failing tests named in the task (spec acceptance IDs in brackets); run them; confirm they fail for the right reason.
3. Implement the listed files/interfaces minimally.
4. Run the task's verification command; all green, plus layering lint.
5. Commit: `git add <task files> && git commit --no-verify -m "<message>"`.

Backend commands (from `backend/`): `npm run test:unit`, `npm run test:int`, `npm run test:e2e`, `npm run lint:deps`. Frontend (from `frontend/`): `npm run test`, `npm run test:e2e`, `npm run lint`, `npm run typecheck`.

## File structure (already scaffolded as empty folders with SPEC.md)

- `backend/src/{common,config,database/{migrations,seeds},modules/{auth,users,audit,jobs,scheduling,invites,gate,coordination,reporting,admin,realtime}}`, `backend/test/`
- `frontend/src/{app,services,hooks,types,utils,styles,assets,components,features/{auth,dashboard,scheduling,gate,coordination,reports,admin}}`, `frontend/public`, `frontend/tests`
- To add: `backend/{package.json,tsconfig*.json,nest-cli.json,jest*.ts,docker-compose.yml,.env.example,.env.test,.dependency-cruiser.cjs}`, `frontend/{package.json,vite.config.ts,tailwind.config.ts,index.html,playwright.config.ts}`, `.github/workflows/ci.yml`.

## Milestones

| M | Outcome | Tasks |
|---|---|---|
| M1 | Foundation boots; login works; CI green | P0, B1–B8 |
| M2 | TA can schedule, import, and email invites with QR | B9–B11, F1–F6 |
| M3 | **Vertical slice demo:** scan → arrive → Ready → admit → exit, live on dashboard | B12, B13, B16, B19, F7, F8 |
| M4 | Late → No-show → pull forward; alerts; unscheduled arrivals | B14, B15, F7 (coordination) |
| M5 | Reports, EOD, CSV, admin, retention | B17, B18, F9, F10 |
| M6 | Hardening: PWA, e2e, load, a11y, ops | B20, F11, H1 |

Frontend tasks F1–F4 can start once B1 (schema) and the `backend/SPEC.md` DTOs are frozen, working against MSW handlers; they must not wait for B9+.

---

## Phase 0 — Project scaffold

### Task P0: Repo, tooling, CI

**Files:** Create `backend/package.json`, `backend/tsconfig.json`, `backend/nest-cli.json`, `backend/docker-compose.yml` (Postgres 16, Mailpit), `backend/.env.example`, `backend/.env.test`, `backend/.dependency-cruiser.cjs`, `frontend/package.json`, `frontend/vite.config.ts`, `frontend/tsconfig.json` (strict, `noUncheckedIndexedAccess`, `@/` alias), ESLint configs, `.github/workflows/ci.yml`, root `.gitignore`.

**Interfaces:** Produces the npm scripts named in the SPECs (`db:migrate:*`, `db:seed`, `db:seed:dev`, `db:reset`, `test:unit|int|e2e`, `lint:deps`, frontend `test`, `test:e2e`, `icons`).

- [ ] Initial commit of `requirement.md` and all SPEC.md files (repo has no commits yet).
- [ ] Scaffold both apps with the pinned stack versions; add dependency-cruiser rules mirroring `backend/SPEC.md` §1.3 and the frontend import ladder (`types < utils < services < hooks < components < features < app`, no feature→feature).
- [ ] Add lint bans: `new Date()`/`Date.now()` outside `common/time`; raw hex/palette classes outside `styles/`; `fetch` outside `apiClient`.
- [ ] CI stages per `backend/test/SPEC.md` (lint → unit → migrations C1–C10 → integration → e2e → contract → coverage gate) and frontend (typecheck → unit/component → e2e).
- [ ] Verify: `docker compose up -d` healthy; `npm run build` in both apps; CI dry run green. Commit.

---

## Phase 1 — Backend foundation (M1)

### Task B1: Database schema, migrations, seeds

**Spec:** `database/SPEC.md`, `database/migrations/SPEC.md`, `database/seeds/SPEC.md`, `backend/SPEC.md` §3.

**Files:** `database/schema.prisma` (16 models, 16 enums), `prisma.service.ts`, `tx.ts` (`TxClient`, `onCommit`), `advisory-locks.ts` (`PASS_POOL = 7301`), `versioning.ts`, `prisma-errors.ts`, `raw.ts`, `database.module.ts`; migrations `*_init`, `*_extensions_and_indexes` (pg_trgm, pgcrypto, `uq_visit_candidate_date`, partial/trigram indexes), `*_check_constraints` (`chk_visit_*`, `chk_pass_state`, `chk_settings`), `*_audit_feed_view` (13 columns, in order); `drift-allowlist.txt`, `.migration-rules.json`; `seeds/{seed.ts,baseline/*,dev/*}`.

**Interfaces — produces:** `PrismaService.transaction(fn,{isolation,maxWaitMs,timeoutMs})`, `onCommit(tx,cb)`, `withPoolLock(tx,fn)`, `versionedWhere(id, expected?)`, `classifyPrismaError(e)`, `runBaselineSeed(db,cfg,clock)`, scripts `db:seed` (prod-safe baseline) and `db:seed:dev` (refuses production).

Tests first:
- [ ] Fresh `migrate deploy` yields 16 tables, 16 enums, all indexes, `gen_random_uuid()` defaults [DB A1, A13].
- [ ] CHECK constraints reject `inside` without pass, `in_use` without holder, `chk_settings` violations [A2, A4, A5].
- [ ] Duplicate active visit fails `uq_visit_candidate_date`; cancelled-first allows a second [A3].
- [ ] `onCommit` runs in order on commit, never on rollback [A6]. Stale `version` update affects 0 rows [A8].
- [ ] Baseline seed twice changes nothing; admin edits survive re-seed; `db:seed:dev` exits 1 in production [Seeds A2, A3, A4].
- [ ] Migration CI gates C1–C10 wired (drift, immutability, lint headers, `audit_feed` contract).

Implement schema and hand-written SQL exactly per root §3.2/§3.3; use the 16-enum list (decision 17). Dev seed uses mulberry32 seed `20261212`, ~100 visits, fixture users from the seeds spec.

**Also (PD2, PD6, PD1 seed):** add `Visit.phoneE164` and `uq_visit_date_phone` (parallel same-phone creates → one wins) [DB A15]; add the audit immutability triggers as the fifth initial migration, active in test too, with `resetDb()` still working via `TRUNCATE` [DB A16]; chk_settings `passesFullAlertMinutes` 1–240; `qa:seed -- past-visits` and the `--reset` = truncate + baseline change [Seeds A9, A12]. Root `backend/SPEC.md` §3.2/§3.3 must list the column, index and triggers first.

Verify: `npm run db:migrate:deploy && npm run db:seed && npm run test:int -- database`. Commit.

### Task B2: Config

**Spec:** `config/SPEC.md`. **Files:** `config/{config.module,env.schema,app-config,load-env,settings.service,settings.types,settings.defaults}.ts`, `.env.example`.

**Interfaces — produces:** `loadConfig(env): AppConfig` (deep-frozen, `Secret<T>` redaction), `SettingsService.get()/getPublic()/invalidate()`, `SETTINGS_DEFAULTS`, `TEST_SETTINGS_OVERRIDES` (grace 0, days 1–7).

Tests first: missing vars named without values [A1]; production with `COOKIE_SECURE=false` fails [A2]; `TZ=UTC` fails [A4]; `JSON.stringify(config)` redacts secrets [A6]; cache refresh on `settings.updated` and after 60 s [A7, A8]; empty Settings table fails boot with seed hint [A9]; `.env.example` ⊇ schema keys [A10]. Local `.env.example` sets `COOKIE_SECURE=false`.

**Also (PD1):** `DEPLOY_ENV`, `QA_TOOLS_ENABLED`, `QA_CLOCK_FILE`, minute-granular TTL overrides honoured only with QA tools, `.env.staging-qa.example`; `QA_TOOLS_ENABLED=true` with `DEPLOY_ENV=production` fails boot; `getPublic()` has no `idleLockMinutes`; row-parse enforces `passesFullAlertMinutes` 1–240 and required `privacyNotice` [config A13, A14].

Verify: `npm run test:unit -- config`. Commit.

### Task B3: Common (L0 plumbing)

**Spec:** `common/SPEC.md`. **Files:** per the spec list (errors, envelope, ETag/If-Match, request context, roles/CSRF/device guards, idempotency, Zod primitives, `Clock`/IST helpers, `EventBus`, pagination, logging redaction, health, housekeeping and health tokens, template placeholder schema).

**Interfaces — produces:** `AppError(code)`, `ErrorCode` (must equal root §6.8), `@Roles/@Public/@SkipCsrf/@RawResponse/@WeakEtag/@IfMatchVersion/@Idempotent/@OnDomainEvent`, `RequestContext` + `runAsSystem(name, fn)`, `EventBus.publishAfterCommit(tx,e)/publish/idle`, `Clock.now()`, IST helpers (`todayIst`, `combineIst`, `isoToDbDate`, …), Zod primitives (`Uuid, IsoDate, Email, Phone, TrimmedString, OffsetQuery, CursorQuery`), `HOUSEKEEPING_TASKS`, `HEALTH_CONTRIBUTORS`, `generateQrToken()` and the `IVM1.` prefix constant.

Tests first: error envelope + `X-Request-Id` [A1]; route without `@Roles/@Public` aborts boot [A2]; CSRF header/origin rejection [A4]; 412 with `error.current` and 428 [A6]; idempotency replay / 422 on hash mismatch [A7]; `todayIst` flips at 18:30Z [A9, RF2]; rolled-back tx fires no listeners [A10]; health 200 vs ready 503 [A13]; log redaction [A14]; template schema rejects unknown placeholder, `{{qrImage}}` in cancellation, missing `{{privacyNotice}}` [A16].

**Also (PD-R1 to PD-R9, PD1, PD4):** order-of-checks interceptor and 404 path-id pipes, `If-Match` `"n"`/`W/"n"` only (422 otherwise), strict body / lenient query / empty body = `{}`, pagination presets 25/100 and 50/200 with NULLs last and `INVALID_CURSOR`, rate-limit buckets of PD-R6, `X-Device-Id` `^[A-Za-z0-9-]{8,64}$` ignored for TA/Admin, India-only `Phone`, `maskContactText`, `QaOffsetClock`, template placeholder tolerance (`{{ date }}`), socket ack codes in the catalogue [common A17–A23].

Verify: `npm run test:unit -- common`. Commit.

### Task B4: Test harness

**Spec:** `backend/test/SPEC.md`. **Files:** `jest.integration.config.ts`, `jest.e2e.config.ts`, `test/support/{global-setup,db,app,fake-clock,fake-email-provider,sns-signing,http,socket,run-job,qr-token,assert-db}.ts`, `test/factories/*`, `test/fixtures/{route-matrix,mutation-cases,enums}.ts`.

**Interfaces — produces:** `createTestApp({clock?,overrides?})`, `FakeClock`, `FakeEmailProvider.failNext(n,kind)`, `runJob(name,payload?)`, `qrTokenOf(visitId)`, `connectLive(cookie)`, `loginAs(role)`, `expectEnvelope/expectError`, `visitInState(status, flags)`, `resetDb()` (truncate then `runBaselineSeed` + `TEST_SETTINGS_OVERRIDES`).

Tests first: two runs on one container give identical results [A12]; a route missing from the route matrix fails the suite [A6]; coverage gate fails below thresholds (state machine 100%, gate/pass ≥90%, common ≥90%, overall ≥80%) [A10]. `.env.test` includes `SEED_ADMIN_*`.

**Also (PD1, PD6):** `qa:*` guard test (refuses in production), audit-immutability and unique-phone suites, `request-checks` and `rate-limits` e2e suites, manual QA layer (`test-cases.md`, `backend/test/SPEC.md` §4.9–§4.10).

Verify: `npm run test:int -- smoke`. Commit.

### Task B5: Audit

**Spec:** `modules/audit/SPEC.md`. **Files:** `audit.module.ts`, `services/{audit.service,audit-query.service,audit-diff}.ts`, `audit-actions.ts`, `audit-field-allowlist.ts`, DTOs.

**Interfaces — produces:** `AuditService.record(tx, {action,entityType,entityId?,before?,after?,reason?,meta?,actor?})`, `AuditQueryService.query(filters, cursor?, limit)` over `audit_feed` (keyset on `at DESC, source ASC, id DESC`), `sanitizeExportFilters`.

Tests first: rollback leaves no row, failed insert aborts the mutation [A1]; actor/device/IP/requestId come from context [A2]; `visit.*` actions rejected [A4]; PII key throws in test, stripped in prod [A5]; 120 rows page 50/50/20 with no gaps under concurrent inserts [A10]; IST inclusive day filter [A11]; bad cursor/limit/range → 422 [A12]; only audit writes `AuditLog` (dependency-cruiser) [A15]. Apply decisions 3 and 4.

**Also (PD4, PD6):** call `maskContactText` on every free-text `reason` before the row is written; `auth.device_mismatch` is an allowed action; `AuditLog` is never updated or deleted (trigger) [test A21].

Verify: `npm run test:int -- audit`. Commit.

### Task B6: Users

**Spec:** `modules/users/SPEC.md`. **Files:** `users.module.ts`, controller, `services/{users,credential-hasher,credential-generator,credential-policy}.service.ts`, DTOs, events.

**Interfaces — produces:** `UsersService` (`findByUsername`, `registerFailedLogin(tx,id,at)`, `registerSuccessfulLogin`, `setCredential`, `ensureSeedAdmin`, CRUD/deactivate/activate/reset/unlock), `CredentialHasher` (`hash/verify/needsRehash/dummyVerify`), `CredentialPolicy.validate(role, cred)`; endpoints `GET|POST /users`, `GET|PATCH /users/:id`, `reset-credential`, `unlock`, `deactivate`, `activate` (admin only); events `user.deactivated`, `user.credential_reset`.

Tests first: Security create gives non-trivial 6-digit PIN, `mustChangeCredential=false`, credential absent from GET [A1]; TA gets 16-char credential [A2]; PATCH 428/412/200 [A5]; concurrent mutual demotions leave one admin (`LAST_ADMIN`) [A7]; repeat deactivate is a no-op [A8]; reset revokes and emits once [A11]; 5 concurrent failures → `failedAttempts=5`, version unchanged [A12]; seed twice gives one admin [A13]. Apply decisions 5 and 6.

**Also (PD3):** reset, deactivate and role change on yourself ⇒ 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (last-active-Admin protection stays); a TA ↔ Admin role change emits `user.role_changed` and revokes that user's sessions.

Verify: `npm run test:int -- users`. Commit.

### Task B7: Auth

**Spec:** `modules/auth/SPEC.md`. **Files:** `auth.module.ts`, `controllers/auth.controller.ts`, `services/{auth,session,session-sweeper}.service.ts`, `session-token.ts`, `session-cookie.ts`, `guards/session.guard.ts`, DTOs, listeners.

**Interfaces — produces:** `SessionService` (`create/validate/touch/lock/unlock/revoke/revokeAllForUser/revokeOnDevice`), `AuthContext {userId, role, sessionId, deviceId, locked}`, global `SessionGuard` (order: cookie → device → idle → lock → must-change → context → activity), endpoints `POST /auth/login|logout|lock|unlock|activity|change-credential`, `GET /auth/me`, events `session.locked`, `session.revoked`, plus a `HousekeepingTask` that purges sessions older than 7 days (fills the gap in the auth spec).

Tests first: cookie flags and sha256-only storage [A1]; five failures → 423 with `Retry-After`, attempts 4…0 [A3]; unknown-user and wrong-password shapes identical [A5]; second Security login on a device supersedes the first [A8]; idle 10 min locks [A9]; GET-only traffic still locks, POST every 9 min does not [A11]; must-change blocks other routes [A12]; deactivation revokes sessions with no `auth.logout` rows [A16]; expiry swept within 30 s [A17]; Security cannot change own PIN; stolen cookie with other device id rejected.

**Also (PD3, PD4):** a device-id mismatch on a Security session is 401 `UNAUTHENTICATED`, the real session survives, and an `auth.device_mismatch` audit row is written (throttled 1/min/session); changing a credential revokes the user's **other** sessions; session revoke on role change (reason `role_changed`); honour `staffTtlMinutesOverride`/`gateTtlMinutesOverride` when present (QA only).

Verify: `npm run test:int -- auth`. Commit.

### Task B8: Jobs

**Spec:** `modules/jobs/SPEC.md`. **Files:** `jobs.module.ts`, `schedules.ts`, `services/{jobs,boss.provider,handler-wrapper,job-execution,queue-monitor,health.contributor}.service.ts`, `jobs/{daily-tick,housekeeping,dead-letter}.job.ts`.

**Interfaces — produces:** `JobsService.register(name,opts,handler)`, `enqueue(name,data,opts) → {jobId,coalesced}`, `runJob(name,data?)` (test only), `JobExecutionService.runOnce(key, jobName, fn)`, cron table (`late-check`, `passes-full-check`, `alerts-reconcile`, `daily-tick` every minute; `invites-reconcile` */5; `retention-purge` 02:00; `housekeeping` 03:00; all `Asia/Kolkata`).

Tests first: boot creates queues and schedules, `/health/ready` 200, no schedules in test [A1]; scheduled name without handler fails boot [A2]; two instances → one `late-check` per slot [A8]; `daily-tick` at 19:30 enqueues one `eod-report`, none on Sunday [A9]; `runOnce` throw leaves no marker [A12]; carry-over dispatched at 09:00 not 08:59 [A15]; always-throwing handler logs final failure and dead-letters once [A21]; `runJob` throws in production [A26].

**Also (PD1):** `qa:run-job -- <name>` and `qa:reset-job -- <name> <date>` (guarded, staging only); every job reads settings fresh at each run.

Verify: `npm run test:int -- jobs`. Commit. **M1 reached: boot, login, health, CI green.**

---

## Phase 2 — Scheduling and invites (M2)

### Task B9: Scheduling core (state machine, requirements, visits)

**Spec:** `modules/scheduling/SPEC.md` §1–§9 (excluding import). **Files:** `scheduling.module.ts`, `visit-state-machine.ts` (T1–T15 as pure data), `controllers/{requirements,visits}.controller.ts`, `services/{visits,visits-query,requirements,candidates,duplicate-check,scheduling-anonymiser}.service.ts`, DTOs, `events/Visit{Created,Updated,Rescheduled,Cancelled}Event`.

**Interfaces — produces:** `VisitsService.transition(tx, visitId, op, ctx) → {visit, previous}` (ops: `arrive, admit, exit, step_out, left_before_admit, no_show, no_show_undo, cancel, unscheduled_add, unscheduled_link, correct, pull_forward, ready_mark, ready_clear, late_flag`; publishes nothing, never writes `Pass`), `createVisitTx`, `setInviteStatus`, `appendEvent(tx, visitId, type, data, {bumpVersion?})`, `flagLateBatch(tx, ids, at)`, `anonymiseCandidate`, `VisitsQueryService` (`resolveQr`, `searchByNameOrPhone`, `matchForUnscheduled`, `dayView`, `findDuplicates`, `getEvents`), `toVisitDto`; REST `/requirements*`, `/visits*`, `/visits/duplicate-check`, `/schedule/day`.

Tests first:
- [ ] State machine table: 100% coverage, every legal and illegal transition [A23].
- [ ] Create → 201, `scheduled`, `inviteStatus=pending`, `version=1`, one `created` event, one `visit.created` [A1].
- [ ] Duplicate rule: same email/phone same date blocks across `scheduled|no_show|exited`; allowed after `cancelled|rescheduled`; parallel creates → exactly one wins [A2, A4].
- [ ] Sunday/yesterday → 422 `VISIT_DATE_INVALID`; slot outside office hours → 422 [A5, RF2].
- [ ] Reschedule creates a new visit with new QR; old QR resolves `invalidated/rescheduled` [A12]; reschedule from `arrived_waiting` → 409.
- [ ] `resolveQr` precedence: unknown → cancelled/invalidated → wrong_date → valid [A31].
- [ ] Two parallel `admit` ops: one row updated [A24]; stale `If-Match` → 412, none → 428; two TAs editing one visit [RF3].
- [ ] Late recomputed when a slot moves later; `late` not settable via PATCH; anonymised rows reject PII writes; anonymisation keeps aggregates [A33].

Candidate match is by lower-cased email only (R8). QR token: 32 random bytes base64url, 3 retries on collision, never returned in DTOs.

**Also (PD2, PD5):** write `Visit.phoneE164` with every create and candidate-phone edit (NULL on anonymise); `uq_visit_date_phone` violation → `DUPLICATE_VISIT`; a real requirement or candidate edit bumps `Visit.version` of the affected visits in the same transaction (the ETag changes); an unchanged save does nothing.

Verify: `npm run test:int -- scheduling`. Commit.

### Task B10: Bulk import (CSV/XLSX)

**Spec:** `modules/scheduling/SPEC.md` import sections (R40–R50). **Files:** `controllers/imports.controller.ts`, `services/{import,import-template}.service.ts`, import DTOs.

**Interfaces — produces:** `GET /imports/visits/template`, `POST /imports/visits/preview` (201, `ImportBatch` 24 h), `GET|DELETE /imports/visits/:batchId`, `POST …/commit {skipInvalid}`.

Tests first: valid 120-row CSV previews with zero `Visit` rows [A16]; bad header, 501 rows, 3 MiB → 422 `IMPORT_INVALID`, no batch [A17]; commit with error rows and `skipInvalid=false` → 409 `IMPORT_HAS_ERRORS`, zero visits [A19]; expired → 410; duplicate rows count as invalid; **RF5:** `=SUM(…)` cells stored as literal text, BOM and `;` delimiter, ISO datetime in `slotStart` invalid, `+919876543210` and `9876543210` both normalise; commit re-validates after a concurrent add; commit is idempotent.

Verify: `npm run test:int -- imports`. Commit.

### Task B11: Invites and email

**Spec:** `modules/invites/SPEC.md`. **Files:** `invites.module.ts`, controllers (`invites`, `ses-webhook`), services (`invites`, `email-composer`, `qr`, `send-throttle`, `sns-signature-verifier`, `delivery-status`), providers (`email-provider.port`, `ses`, `smtp`, `sns-cert-fetcher.port`), `listeners/visit-events.listener.ts`, `jobs/{email-send,invites-reconcile}.job.ts`, `events/invite-status-changed.event.ts`.

**Interfaces — produces:** `InvitesService.queue/resend/list/reconcile/anonymiseEmailMessages`, `EmailProvider.send → {providerMessageId}` (errors carry `retryable`), `qr.encodePayload/parsePayload/renderPng` (`IVM1.<token>`, PNG 360×360), `POST /visits/:id/invites/resend`, `GET /visits/:id/invites`, `POST /invites/template/preview`, `POST /webhooks/ses`.

Tests first: `visit.created` queues one invite with `singletonKey=email:{id}` [A1]; third-attempt success gives 4 attempts and ≈30/60/120 s delays [A8, decision 8]; permanent `MessageRejected` fails at attempt 1 [A10]; exhausted retries set `Visit.inviteStatus=failed` [A9]; ≤10 sends/s with 500 queued [A13]; SNS Delivery/Bounce/duplicate/late handling and status rank [A18–A21]; tampered body, foreign cert host, `http` cert, wrong `TopicArn` → 403, no writes [A23]; unknown message id → 200, or 503 if within 2 min [A25]; reconcile queues exactly one invite on the first run [A31]; QR PNG decodes to `IVM1.T`, HTML never shows the token [A27]; template without `{{privacyNotice}}` → 422 [A28]; **RF5:** cancel while invite queued skips the invite and sends cancellation; email corrected after hard bounce re-sends and returns to `pending`; double-click resend coalesces then 429; bounce for a non-latest message leaves visit status alone. Implement the `visit.pulled_forward` payload (`notifyCandidate`) as defined by coordination.

**Also (PD1):** fault-injecting `EmailProvider` for `fail-temp.example.test` (retryable) and `fail-perm.example.test` (permanent), the QA certificate fetcher and `qa:send-sns`, all active only when `QA_TOOLS_ENABLED=true`; `SNS_VERIFY_SIGNATURE=false` skips only the RSA check.

Verify: `npm run test:int -- invites` (Mailpit tag optional). Commit. **Backend half of M2 reached.**

---

## Phase 3 — Gate, dashboard read model, realtime (M3)

### Task B12: Pass service and atomic admit

**Spec:** `modules/gate/SPEC.md` (G-12 to G-21), `backend/SPEC.md` §5.2. **Files:** `gate.module.ts`, `services/{pass,pass-query,gate}.service.ts`, `pass-pool-lock.ts`, `back-entry.ts`, events (`PassStateChanged`, `PassPoolChanged`).

**Interfaces — produces:** `PassService.allocate(tx,{visitId,number,at})`, `release(tx,{visitId,outcome,at})`, `block(tx,{number,reason,note,actor,at})`, `unblock`, `syncPassNumbers(tx,numbers,at)`; `PassQueryService.summary/list/get/holderOf/lastStateChangeAt`; `GateService.admit/exit/stepOut`. Admit order: advisory lock → conditional Visit UPDATE → conditional Pass UPDATE (`state='free' AND active AND in_use_count < cardinality(passNumbers)`); failures classified into `PASS_INVALID | PASS_BLOCKED | PASS_IN_USE | POOL_FULL{free,total}`; lock timeout 3 s → 503.

Tests first (**RF1 lives here**):
- [ ] Admit on free pass 4 → `inside`, pass `in_use`, `ready=false`, one `admitted` event, one `pass.assigned` audit [G AC7].
- [ ] 30 parallel admits on N=15, 50 iterations: exactly 15 `in_use`, distinct holders; 200-iteration race on one pass [A1, G AC9/11].
- [ ] Failure at the pass step leaves visit `arrived_waiting`, version unchanged, no event or audit row [G AC12].
- [ ] N lowered 5→3 with 5 inside: all admits get `POOL_FULL` until `in_use < 3` [E8, G AC8]; `syncPassNumbers` removing a held number deactivates it without violating `chk_pass_state`; concurrent `syncPassNumbers` vs admit never assigns a deactivated pass.
- [ ] Exit `returned` frees; `not_returned`/`lost` block; missing `passOutcome` → 422; legacy `passReturned` → 422 [G AC15].
- [ ] Frozen clock: every PassService timestamp equals `at` [G AC28].
- [ ] Back-entry: `occurredAt` ≤ now, on visit date, ≥ latest event; `backEntered=true` beyond 60 s.

Verify: `npm run test:int -- gate/pass`. Commit.

### Task B13: Gate operations (scan, search, arrive, unscheduled, close-open)

**Spec:** `modules/gate/SPEC.md` (rest). **Files:** `controllers/{gate,unscheduled}.controller.ts`, `services/{qr-scan,unscheduled,gate-query}.service.ts`, `dto/*`, `toGateVisitDto`.

**Interfaces — produces:** `POST /gate/scan` (full `IVM1.` or bare token), `GET /gate/search`, `GET /gate/match`, `GET /gate/snapshot` (ETag), `GET /gate/visits`, `POST /gate/visits/:id/{arrive,exit,step-out,left-before-admit,close-open}`, `GET /gate/passes`, `POST /gate/passes/:number/block`, `POST|GET /unscheduled-arrivals`; `UnscheduledService.record/markResolved/get/listPending`; events `visit.arrived|stepped_out|exited|left_before_admit`, `unscheduled.recorded`. Security responses use `GateVisitDTO` (masked phone, no email/notes).

Tests first: scan with full and bare token returns `actions=["arrive"]`, no event [G AC1]; QR error classification and `details` for unscheduled prefill [G-2, decision 10]; two parallel arrives → one 200 and one 409 [G AC5, RF3]; no-show then arrive → 409; step-out clears Ready [D22]; close-open today only, `passOutcome` required for `inside` and forbidden for `stepped_out` [decision 9]; unknown phone → 201 `pending_ta` with no Visit, same phone again → 200 same id [G AC21]; known today-scheduled match → `ALREADY_SCHEDULED_TODAY`; Security without `X-Device-Id` → 400; gate never imports coordination (lint) [G AC26]; search ranks name prefix and returns last-4 + requirement + slot to disambiguate same names (E4).

Verify: `npm run test:int -- gate`. Commit.

### Task B16: Reporting — dashboard read model

*(numbered out of order because M3 needs it before coordination)*

**Spec:** `modules/reporting/SPEC.md` (P-1 to P-5, snapshot). **Files:** `reporting.module.ts`, `controllers/dashboard.controller.ts`, `services/{dashboard-query,live-read}.service.ts`, `repositories/reporting.repository.ts`, `dto/*`.

**Interfaces — produces:** `DashboardQueryService.counters(date)/snapshot(date, actor)`, `LiveReadService.visitsByIds(ids)` (batched DTO assembly, ≤4 queries for 500 ids), `GET /dashboard/snapshot` (ETag, any date). Counters per P-2; identity `arrived = waiting + inside + steppedOut + left`.

Tests first: seeded day counters exact and identity holds [P AC1]; `Left` includes left-before-admit shown as sub-count, stepped-out separate (D24); snapshot 304 on `If-None-Match`; past dates include cancelled/rescheduled; counters p95 <30 ms on seeded 300-visit day; query-count budget [P AC21].

Verify: `npm run test:int -- reporting/dashboard`. Commit.

### Task B19: Realtime gateway

**Spec:** `modules/realtime/SPEC.md`. **Files:** `realtime.module.ts`, `gateway/{live.gateway,socket-auth.middleware,room-names}.ts`, `services/{session-cache,emitter,counters-debouncer,clock-ticker}.service.ts`, `listeners/*`, `dto/live-events.ts`.

**Interfaces — produces:** namespace `/live`; rooms `staff:{d}`, `gate:{d}`, `staff:all`, `gate:all`, `user:{id}`; events `server.hello|tick|day_changed`, `visit.upsert`, `counters.updated`, `passes.updated`, `alert.created|updated`, `unscheduled.upsert`, `settings.updated`, `session.locked|revoked`; client messages `subscribe`/`unsubscribe` (T/A only). Apply decisions 2, 12-adjacent (payload filtering), 15.

Tests first: missing/expired cookie → `UNAUTHENTICATED`, foreign origin rejected [R-1]; `server.hello` first with correct rooms per role [R-2]; 6th socket per session rejected; 4th extra date rejected, Security `subscribe` → `FORBIDDEN` [R-4]; Security payload contains no email/notes/full phone/alerts [R-6]; 10 changes in 100 ms → ≤2 `counters.updated` [R-7]; idle lock disconnects, reconnect before unlock gets `locked=true` and no data [R-12]; day rollover moves auto-joined rooms ≤10 s [R-14]; reschedule emits to both dates [R-16]; **RF4:** HTTP commit → socket emit <1 s p99, a throwing listener never fails the REST request, out-of-order upserts carry `version` so clients can discard.

Verify: `npm run test:int -- realtime`. Commit. **Backend half of M3 reached.**

---

## Phase 4 — Coordination (M4)

### Task B14: Ready, late, no-show, pull-forward, contact notes

**Spec:** `modules/coordination/SPEC.md` (C-1 to C-19, C-5 job). **Files:** `coordination.module.ts`, controllers (`ready`, `no-show`, `pull-forward`, `contact-notes`), services (`ready`, `no-show`, `pull-forward`, `contact-notes`), `jobs/late-check.job.ts`, events.

**Interfaces — produces:** `POST|DELETE /visits/:id/ready`, `POST /visits/:id/no-show`, `…/no-show/undo`, `GET …/pull-forward-suggestions`, `POST …/pull-forward` (`If-Match` required), `GET|POST …/contact-notes`; `findPullForwardCandidates()` (same requirement, today, `scheduled`, later slot, not ready, not anonymised, order slot then id); events `visit.ready_changed|late_flagged|no_show_confirmed|no_show_undone|pulled_forward|contact_noted`.

Tests first: ready marks once, repeat is a no-op, unmark keeps `readyAt`, re-mark goes to back of queue [C AC1]; grace 15, slot 10:00 → flagged at 10:15:00 exactly once, not at 10:14:59, double run no duplicates [C AC4, RF2]; no-show requires `late` else `not_late`; arrive-vs-no-show race 100 iterations gives one winner [C AC7/8, RF3]; undo needs ≥5-char reason and keeps `late=true` [C AC9]; suggestions exactly as seeded [C AC10]; pull-forward earlier slot only (`SLOT_NOT_EARLIER`), 428 without `If-Match` [C AC11]; contact notes ETA only with `running_late`, note required for `other`, text never copied into event data [C AC13]; slot edit clears `late` when no longer past grace; ready on `stepped_out` → 409.

Verify: `npm run test:int -- coordination/core`. Commit.

### Task B15: Unscheduled resolution, alerts, alert jobs

**Spec:** `modules/coordination/SPEC.md` (C-20 onward, §4.3), `modules/gate` `UnscheduledService`. **Files:** `services/{unscheduled-resolution,unscheduled-match,alerts,alert-dedupe}.service.ts`, `controllers/{unscheduled-resolution,alerts}.controller.ts`, `listeners/alert.listeners.ts`, `jobs/{passes-full-check,alerts-reconcile}.job.ts`.

**Interfaces — produces:** `AlertsService.raise/resolve/acknowledge/acknowledgeMany/list/summary/listForSnapshot` (`INSERT … ON CONFLICT (dedupeKey) DO NOTHING RETURNING`), `GET /unscheduled-arrivals/:id/matches`, `POST …/resolve {add_to_today|link_visit|turn_away}` (`If-Match` required), `GET /alerts`, `GET /alerts/summary`, `POST /alerts/:id/ack`, `POST /alerts/ack` (≤100); events `alert.created|updated`, `unscheduled.resolved`. Dedupe keys per coordination §4.3; apply decisions 1 and 16.

Tests first: 20 parallel `raise` with one key → one row and one `alert.created` [C AC20]; add-vs-turn-away race: one winner, loser leaves no Visit or Candidate [C AC18, RF3]; `link_visit` three branches (today scheduled, today no-show via undo, other-date via reschedule) [C-24]; `add_to_today` creates non-Ready `arrived_waiting` visit, 409 `DUPLICATE_VISIT`/`REQUIREMENT_ARCHIVED`; passes-full at 15 min raises exactly one critical alert and none on repeat runs, resolves but stays unacked when a pass frees [C AC23, decision 1]; `not_returned` exit raises `pass_not_returned`, `lost` does not [C AC24]; reconcile recreates missing alerts without duplicates [C AC25]; ack is idempotent, first ack wins, two TAs [C-35, RF3]; `visit_arrived` never increments the badge (`requiresAck=false`).

Verify: `npm run test:int -- coordination`. Commit. **Backend half of M4 reached.**

---

## Phase 5 — Reporting and admin (M5)

### Task B17: History, metrics, CSV export, end-of-day

**Spec:** `modules/reporting/SPEC.md` (P-6 onward). **Files:** `controllers/{reports,exports}.controller.ts`, `services/{history-query,metrics,eod-report,csv-writer,export}.service.ts`, `jobs/{eod-report,morning-carryover}.job.ts`.

**Interfaces — produces:** `GET /reports/visits` (sort allow-list `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds`; ≤366-day range; page ≤200), `GET /reports/metrics` (`totals`, `byDay`; rates are 4-decimal fractions or null), `GET /reports/export/{visits,metrics}.csv`, `GET /reports/eod`, `GET /reports/eod/export.csv`; jobs `eod-report`, `morning-carryover`.

Tests first: metric formulas on the spec's worked examples (`noShowRate=0.2222`, avg wait 700 / max 1200, peak passes 2 via the sweep) [P AC7–AC10]; CSV: BOM, CRLF, formula prefix `'` except E.164, exactly one `export.*` audit row **before** the first byte, forced audit failure → 500 and zero bytes, Security 403, 7th export/min → 429 [P AC12–AC14]; EOD sections per role, blocked pass counted once (decision 11) [P AC16]; `eod-report` three runs plus forced retry → one alert, marker last, no Visit/Pass version change [P AC18]; carry-over fires after open [P AC19]; **RF5:** anonymised rows keep timestamps and counts but show "Anonymised" and are excluded from `q` search; export with `q` stores only `hasQuery`; 367-day or inverted range → 422; client abort leaves the audit row.

**Also (PD5):** past-day metric caches (1 h) are invalidated by an Admin correction or anonymisation.

Verify: `npm run test:int -- reporting`. Commit.

### Task B18: Admin

**Spec:** `modules/admin/SPEC.md`. **Files:** `admin.module.ts`, controllers (`settings`, `audit`, `corrections`, `passes-admin`, `privacy`), services (`settings-admin`, `visit-correction`, `anonymisation`, `retention`), `jobs/retention-purge.job.ts`, DTOs, events.

**Interfaces — produces:** `GET /settings/public` (all roles), `GET|PUT /admin/settings` (strict full body, `If-Match`), `GET /admin/audit`, `POST /admin/visits/:id/correct` (`transition(op='correct')`), `POST /admin/passes/:number/unblock`, `POST /admin/candidates/:id/anonymise`, `POST /admin/retention/run` (202); `AnonymisationService` orchestrating each owner's `anonymise*` (decision 14); events `settings.updated`, `visit.corrected`, `retention.completed`.

Tests first: TA/Security 403 on `/admin/*`, `/settings/public` leaks no template/retention fields [A1]; settings 412/428/200 [A2]; pool shrink keeps in-use passes and audits `pass.pool_synced` [A4]; lowering N below in-use allowed, then `POOL_FULL` [A5]; correction of an earlier-day visit writes a `corrected` event [A8]; correction to `inside` with held pass → `PASS_IN_USE` [A10]; retention changes PII only and reports are identical before/after [A13]; second run changes nothing [A15]; on-request anonymise with a future `scheduled` visit → 409 `ACTIVE_VISITS` [A17]; `inviteBody` without `{{privacyNotice}}`, `officeCloseTime > endOfDayTime` rejected; **RF5:** anonymisation covers Candidate, Visit, VisitEvent notes, ContactNote, EmailMessage, UnscheduledArrival, ImportBatch.rows and audit/email logs per O17.

**Also (PD5):** correction and anonymisation invalidate the past-day metric caches; `idleLockMinutes` is not Admin-editable; `privacyNotice` required (1–2000) and `passesFullAlertMinutes` 1–240.

Verify: `npm run test:int -- admin`. Commit.

### Task B20: Backend end-to-end and non-functional proof

**Spec:** `backend/test/SPEC.md`. **Files:** `test/e2e/*.e2e-spec.ts`, `test/contract/openapi.contract-spec.ts` + snapshot, `test/load/smoke.k6.js`.

- [ ] E2E flows: schedule → invite → scan → arrive → ready → admit → exit; late → no-show → pull-forward; unscheduled add/turn-away; EOD close; retention.
- [ ] Mutating-route audit matrix: every mutation writes exactly one audit/event row with actor + device and no PII [A5].
- [ ] OpenAPI contract snapshot (N6/N7 drift gate); k6 nightly: 30 VUs, REST p95 <300 ms, admit p95 <500 ms, errors <1 %.
- [ ] Coverage gates enforced.

Verify: `npm run test:e2e && npm run test:contract`. Commit.

---

## Phase 6 — Frontend

### Task F1: Foundations — styles, assets, public, types, utils

**Spec:** `src/styles`, `src/assets`, `public`, `src/types`, `src/utils` SPECs, plus `frontend/design.md` and `frontend/layout.html` (tokens are lifted from its `:root` block). **Files:** `styles/{globals,tokens,gate}.css`, `tailwind.config.ts`, `assets/{sounds/alert.mp3,logo*.svg}`, `public/{manifest,icons,robots.txt}`, `types/{enums,api,events,index}.ts`, `utils/{time,durations,phone,csv,errorMessages,labels,cn}.ts`.

**Interfaces — produces:** hand-mirrored wire types with a drift test against the 16 Prisma enums; `LiveEventMap` (include `visit.contact_noted`; add `requiresAck` to `AlertDTO`); IST formatters; `describeApiError(err)` mapping **every** `ErrorCode` including `UNAUTHENTICATED`, `SESSION_LOCKED`, `CREDENTIAL_CHANGE_REQUIRED`, `ACCOUNT_DEACTIVATED`, `ABORTED`, `UNKNOWN`; a `last4` helper for gate (it only has `phoneLast4`).

Tests first: enum drift test [types A1]; `{passOutcome:'lost'}` compiles, `{passReturned:true}` does not [A3]; IST formatting identical under `TZ=UTC` and `America/Los_Angeles`, rollover case `2026-12-11T18:31:00Z → 2026-12-12` [utils A1, A6, RF2]; `formatDuration` cases; invalid dates show "—"; contrast ≥4.5:1 for each status token pair; no raw colours (lint); built CSS has no external URLs. Placeholder `alert.mp3` allowed in dev only (release blocker).

Verify: `npm run typecheck && npm run test`. Commit.

### Task F2: Services

**Spec:** `src/services/SPEC.md`. **Files:** `services/{apiClient,socket,deviceId,session,queryKeys,liveCache}.ts`.

**Interfaces — produces:** `request/get/post/put/patch/del` with `version` (`If-Match`) and `idempotencyKey` options, `ApiError{status,code,details,requestId,current,retryAfterSec}`; `liveSocket` (`connect`, `subscribeDate`, `on`, `state`, `clockOffsetMs`) sending `auth:{deviceId}` (decision 2); `session` state machine; `liveKeys`; pure reducers `applyVisitUpsert/applyCounters/applyPasses/applyUnscheduledUpsert/applyAlert/mergeSnapshot` and patchers `patchVisitCaches/patchPasses/patchAlert/patchUnscheduled`. Drop the `localStorage` session-event fallback in favour of `BroadcastChannel` only (AU1).

Tests first: headers + idempotency key [A1]; `version:7` → `If-Match: "7"`, 412 sets `ApiError.current` [A2]; three concurrent 401s fire the handler once [A4]; 25 s of tick silence forces reconnect [A5]; older upsert returns the same reference [A6, RF4]; mutations `retry:0`, `networkMode:'always'` [A8].

Verify: `npm run test`. Commit.

### Task F3: Hooks

**Spec:** `src/hooks/SPEC.md`. **Files:** `useLiveEvents`, `useLiveStatus`, `useAuth`, `useIdleLock`, `useOnlineStatus`, `useNow`, `useAlertSound`, `useAlertSummary`.

**Interfaces — produces:** hooks as listed in the SPEC; `useLiveEvents` only patches caches via `liveCache` and handles `session.*` (decision 12).

Tests first: version guards (v5 cached ignores 4, applies 6) [A1, RF4]; disconnect → 3 s polling, reconnect → one refetch, polling stops ≤1 s [A2]; sound once per alert id, needs-gesture fallback [A3]; idle lock sends one `POST /auth/lock` at `idleLockMinutes` (from `/auth/me`) and not during a mutation [A4]; `navigator.onLine=false` → `offline`, `canMutate=false` within 1 s [A5]; no reconnect while locked [A7]; events arriving during snapshot fetch are buffered and applied.

Verify: `npm run test`. Commit.

### Task F4: Shared components

**Spec:** `src/components/SPEC.md`. **Files:** `components/ui/*` (shadcn), `StatusBadge`, `FlagChips`, `PassCounter`, `DataTable`, `ConfirmDialog`, `ReasonDialog`, `AlertBell`, `OfflineBanner`, `EmptyState`, `ErrorState`, `LiveIndicator`, `PageHeader`.

Tests first: badge shows icon + text for all 8 statuses, "Unknown" otherwise, axe clean [A1]; `PassCounter` "4 of 15 free" and the over-capacity case "0 of 15 free · 16 in use" [A2, E8]; `ReasonDialog` submit at `minLength` [A3]; gate offline banner `role="alert"` "Offline: use paper log" [A4]; one row re-renders when one of 300 changes [A5]. Add the missing `as` prop to `EmptyState` and drop `complaint` handling mismatch by matching `InviteStatus`.

Verify: `npm run test`. Commit.

### Task F5: App shell and auth feature

**Spec:** `src/app/SPEC.md`, `features/auth/SPEC.md`. **Files:** `main.tsx`, `app/{bootstrap,App,providers,queryClient,router,routes}.ts(x)`, layouts (`AuthLayout`, `StaffLayout`, `GateLayout`), `routes/DashboardRoute.tsx`, guards, `ErrorBoundary`, `pwa.ts`; `features/auth/{pages,components,hooks,api,schemas,messages}`.

**Interfaces — produces:** `ROUTES`, `ROLE_HOME`, `canAccess(role, path)`; `RequireAuth/RequireRole/ForceChangeCredential/LockScreen/IdleLockProvider/ChangeCredentialDialog/UserMenu`; single "Password or PIN" login field sending `secret`.

Tests first: no cookie at `/dashboard` → `/login?returnTo=` [app A1]; Security login lands `/gate` with `.gate-ui` [A2]; TA on `/admin/audit` sees `ForbiddenPage`, URL unchanged, no admin request [A3, auth A4]; gate lock shows `LockScreen`, content `inert`, socket disconnected [A4]; `ACCOUNT_LOCKED` disables submit with IST time + countdown [auth A3]; wrong PIN clears the pad, fifth failure shows lockout [auth A7]; `mustChangeCredential` forces the change screen [auth A5]; unlock restores route and search text [auth A6]; a pending SW update never reloads mid-mutation [app A8]; `returnTo` only honoured when role can open it.

Verify: `npm run test && npm run dev` manual login for each role against the backend. Commit.

### Task F6: Scheduling feature

**Spec:** `features/scheduling/SPEC.md`. **Files:** pages (`SchedulePage`, `ImportPage`, `RequirementsPage`), components (`VisitFormDialog`, `DuplicateNotice`, `RescheduleDialog`, `InviteStatusCell`, `ConflictBanner`, import preview components…), `api.ts`, `schemas.ts`, `hooks/{useDuplicateCheck,useConflictMerge}`.

Tests first: day view grouped by requirement and slot [A1]; create sends ISO `+05:30` slot and E.164 phone [A2]; duplicate shown on blur and Save disabled [A3]; cancel sends `If-Match`, hides row [A4]; 412 banner with "Load latest"/"Reapply my changes" keeping only user-edited fields [A5, RF3]; lower-version `visit.upsert` ignored [A6]; `.pdf` rejected before any request [A7]; preview with 3 error rows requires "Skip 3 problem rows" then sends `skipInvalid:true` [A8]; requirement code uppercased [A9]; every create/commit/resend carries an `Idempotency-Key` [A10]; `409 IMPORT_HAS_ERRORS` / `410 IMPORT_EXPIRED` copy; office hours read from public settings, not hard-coded.

Verify: `npm run test`. Commit. **M2 reached: schedule, import and invite flow demonstrable.**

### Task F7: Dashboard and coordination features

**Spec:** `features/dashboard/SPEC.md`, `features/coordination/SPEC.md`. **Files:** dashboard pages/components/hooks (`DashboardPage`, `CounterStrip`, `PassesPill`, `VisitTable`, `TimerCell`, `VisitDetailsDrawer`, filters, `useDashboardLive`, `useVisitTimers`); coordination components (`VisitRowActions`, `ReadyToggleButton`, `NoShowDialog`, `UndoNoShowDialog`, `PullForwardDrawer`, `ContactNoteDialog`, `UnscheduledResolutionDialog`, `PendingUnscheduledStrip`, `AlertsPanel`, `AlertsListener`), wired only in `app/routes/DashboardRoute.tsx` via `DashboardSlots`.

Tests first (dashboard): counters match seeded day, "7 (3 ready)" tile, Left sub-count and separate Stepped-out tile [A1, A3, A4]; arrival appears ≤3 s without refresh [A2]; passes pill 11/15 → 12/15, red FULL at 15/15 [A5]; filters live in the URL and survive reload [A6]; socket drop → "Reconnecting…" after 3 s, snapshot on reconnect, no older version overwrites newer [A7, RF4]; past dates read-only with no subscription [A8]; timer advances ~90 s with no network call [A9]; Security redirected to `/gate` [A10]; day rollover while open.
Tests first (coordination): optimistic Ready with revert + toast on rejection [A1]; "Confirm no-show" only when Late and today [A2]; undo blocked under 5 chars [A4]; pull-forward with email unchecked sends none [A5]; stale pull-forward shows conflict and leaves slot [A6]; unscheduled link to a 14 Dec visit shows the other-date warning [A7]; acknowledge-all of 7 alerts sends chunked acks and clears the badge [A8]; reconnect replays no toast or sound; double-click ack is idempotent [RF3]; coordination never imports dashboard (lint).

Verify: `npm run test`. Commit.

### Task F8: Gate feature

**Spec:** `features/gate/SPEC.md`. **Files:** `GatePage`, `GateHeader`, `ScanButton`, `QrScannerSheet`, `GateSearchBox`, `GateTabs`, `VisitResultCard`, `ScanProblemCard`, `PassPickerSheet`, `ExitOutcomeSheet`, `UnscheduledArrivalSheet`, `EndOfDaySheet`, `CloseOpenDialog`, hooks (`useGateSnapshot`, `useScanFlow`, `useCameraPermission`, `useGateActivity`, `useGateLive`).

Tests first: scan regex `^IVM1\.[A-Za-z0-9_-]+$` checked before any request; repeat decode within 3 s ignored; scan-to-card ≤1.5 s [A1]; other-date QR shows "Scheduled for Mon 14 Dec", no arrive call, offers unscheduled prefill [A2]; admit with pass 5 → Inside #5, counter "3 of 15" [A3]; Admit disabled with the spec's two exact messages, picker cannot open at 0 free [A4]; exit "Pass NOT returned" sends `passOutcome:"not_returned"` [A5]; offline banner disables all actions, snapshot refetched before re-enable [A6]; typed name matching a today-scheduled visit opens the Arrive card with no unscheduled record [A7]; 10-min idle lock stops camera, closes sheets, no action replays after unlock [A8]; same-name results disambiguated by last-4/requirement/slot [A9]; any gate action ≤2 taps after scan/search (F-G7); `POOL_FULL`/`PASS_IN_USE` two-guards race shows a clear message and refreshed card [RF1, RF3]; `VERSION_CONFLICT` replaces the card without retry; EOD close dialog follows decision 9.

Verify: `npm run test`; manual tablet-size walkthrough (1280×800, touch) against the seeded backend. Commit. **M3 reached: end-to-end gate slice on a live dashboard.**

### Task F9: Reports feature

**Spec:** `features/reports/SPEC.md`. **Files:** `ReportsPage`, `EodPage`, filters, `MetricsPanel`, `HistoryTable`, `VisitDetailSheet`, `ExportButtons`, `ExportConfirmDialog`, EOD sections, `CloseOpenItemDialog`, `useReportFilters`, `useEodLiveInvalidation`.

Tests first: default range last 7 days IST, page size 50 [A1]; 400-day range sends nothing and shows the 366-day message [A2]; zero scheduled shows `—` on rate cards [A3]; export confirm sends filters without `page` and saves the `Content-Disposition` filename [A4]; cancelled export sends nothing [A5]; blocked+not-returned pass shown once [A6]; TA sees no "Close item" [A7]; Security denied `/reports` [A8]; `0.0625` → "6.3%" (half-up) [A9]; 403/429 export copy; anonymised rows tagged; unknown sort param falls back. Resolve doc gaps: default sort is applied server-side, not sent.

Verify: `npm run test`. Commit.

### Task F10: Admin feature

**Spec:** `features/admin/SPEC.md`. **Files:** `UsersPage`, `SettingsPage`, `AuditPage`, user/settings/audit/tools components, `useSettingsConflict`, `settingsDefaults.ts`.

Tests first: created credential appears only in `CredentialRevealDialog`, never cached/URL/toast/log [A1]; `LAST_ADMIN` message, row unchanged [A2]; 412 offers "Load latest"/"Reapply" [A3]; settings PUT sends the full body with `If-Match` and invalidates public settings [A4]; invite body without `{{privacyNotice}}` blocked [A5]; correction sends only changed fields with a 10+ char reason [A6]; anonymise needs typed `ANONYMISE` + reason [A7]; TA opening `/admin/settings` makes no admin request [A8]; lowering the pool asks for confirmation (E8); retention run disabled while the form is dirty.

Verify: `npm run test`. Commit. **M4 and M5 frontend reached.**

### Task F11: PWA, e2e, accessibility, performance

**Spec:** `public/SPEC.md`, `tests/SPEC.md`, root §11/§13. **Files:** `vite-plugin-pwa` config, `pwa-assets.config.ts`, `tests/mocks/**` (MSW handlers for every `features/*/api.ts` endpoint, `FakeLiveServer`, camera mock), `tests/e2e/{helpers,flows}/*`, `playwright.config.ts`.

- [ ] Handler-coverage test fails when an endpoint in any `api.ts` lacks an MSW handler [tests A1].
- [ ] Integration: `dropConnection()` → 3 s polling, `restore()` → exactly one refetch [A2].
- [ ] E2E Flow A (scan, arrive, ready, admit #4, exit; variant `not_returned`) with scan→card ≤1.5 s and tap→confirmed ≤1.0 s [A3]; Flow B (late → alert → ack → no-show → pull-forward visible on dashboard and gate) [A4]; lock/unlock with wrong PIN; other-date QR prefill; offline; conflict; camera smoke → `QR_UNKNOWN` [A6]; `@slow` late-check nightly only.
- [ ] axe: 0 serious/critical on every route; gate target sizes ≥48/64 px.
- [ ] Bundle budgets: login ≤200 kB gzip, gate ≤250 kB gzip with scanner/WASM split.
- [ ] Lighthouse "Installable"; offline open shows the banner ≤2 s and no API data; precache has no `/api` URLs; `no-cache` on `manifest` and `sw.js`.

Verify: `npm run test:e2e` against `docker compose` backend. Commit.

---

## Phase 7 — Hardening and release (M6)

### Task H1: Release readiness

- [ ] Walk every §9 edge case E1–E15 and every N1–N12 NFR against a seeded environment; record evidence in a checklist file.
- [ ] N1 (≤3 s propagation) with two browsers + gate tablet; N2 (scan→arrived ≤5 s) on a mid-range tablet; N3 under k6 admit storm; N5 paper-fallback drill (offline banner, back-entry flagged).
- [ ] Ops: HTTPS-only deployment, cookie flags, CSP, daily DB backups kept 30 days with a restore test (N11, RPO 24 h / RTO 4 h), app health monitoring.
- [ ] Close or explicitly defer the release blockers listed above (O9, O7/O17, O10, O26, O27, assets, theme colour).
- [ ] Retention dry-run on a copy of production-shaped data; DPDP deletion-request procedure documented.

---

## Self-review

- **Spec coverage:** W1–W9 → B9–B18/F5–F10; F-S/F-I/F-G/F-T/F-A/F-R and N1–N12 map to B9–B20, F6–F11, H1; D21–D35 honoured (one visit/day B9; step-out clears Ready B13; pass states B12; cancel only while Scheduled B9; unscheduled auto-suggest B15; export audited B17; alert ack B15; auth values B7; pg-boss B8; Prisma conditional UPDATE B12; EmailProvider adapter B11; paper-only offline F2/F8; Vite stack F1; SPEC.md per folder already present).
- **Known soft spots:** the digests were secondhand; 17 spec conflicts are listed above for ratification; B16 is numbered out of sequence deliberately (M3 needs it before coordination).
- **Proportion:** the plan states decisions, interfaces, and the tests that pin each; it deliberately omits code bodies and defers detail to the folder specs.

## Verification (end to end)

1. `cd backend && docker compose up -d && npm run db:migrate:deploy && npm run db:seed:dev`
2. `npm run lint:deps && npm run test:unit && npm run test:int && npm run test:e2e && npm run test:contract` — coverage gates met.
3. `cd frontend && npm run typecheck && npm run lint && npm run test && npm run test:e2e` — Flow A and Flow B green, axe clean.
4. Manual: open TA dashboard (desktop), Admin settings, and the gate screen (tablet viewport). Schedule a candidate, read the invite in Mailpit, scan its QR (or search), mark arrived, mark Ready on the dashboard, admit with a pass, exit; confirm each change appears on the other screen within 3 s and the counter/pass pill update. Then let a candidate go Late, confirm No-show, pull someone forward, record an unscheduled arrival and resolve it.
5. `k6 run backend/test/load/smoke.k6.js` (nightly thresholds) and Lighthouse PWA audit on the production build.
