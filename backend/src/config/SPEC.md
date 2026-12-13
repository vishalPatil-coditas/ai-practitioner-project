# `backend/src/config/` — Typed env config & Settings access (SPEC)

**Status:** v1.1 · Conforms to `backend/SPEC.md` §1.2, §3.2 (`Settings`), §10.4 · Layer **L0**. Product decisions of 2026-12-13 (`product-decisions.md`) applied.

## 1. Purpose
Two distinct things, kept apart on purpose:
1. **`AppConfig`** — immutable, typed, Zod-validated **environment configuration** loaded once at boot (deployment, infra and security-policy values; secrets). Invalid ⇒ the process exits before listening.
2. **`SettingsService`** — read/cache access to the **`Settings` DB singleton** (business policy that Admin edits at runtime). Writes belong to `admin` (`PUT /admin/settings`).

## 2. Requirements traced
| ID | Requirement | Satisfied by |
|---|---|---|
| N6 | HTTPS-only cookies, hashed credentials, lockout, sessions | `COOKIE_SECURE`, `CREDENTIAL_PEPPER`, `ARGON2_*`, `LOGIN_*`, `SESSION_*`, `GATE_IDLE_LOCK_MINUTES`; prod hard rules (§5) |
| N10 | IST | `TZ` must be `Asia/Kolkata` |
| N8 | Privacy / no secrets in logs | `Secret<T>` wrapper, masked boot log |
| D12, D15, D28 | PIN/password, lockout 5/15, TA 8 h, gate idle 10 min | defaults in §4.2 |
| D16 | Retention default 6 months, configurable | `Settings.retentionMonths` (DB, not env) |
| D26 | Editable privacy notice block | `Settings.privacyNotice` |
| D29 | pg-boss in same Postgres | `PGBOSS_SCHEMA`, `DATABASE_URL` |
| D31 | SES first, Mailpit locally; 3 retries; SNS verified | `EMAIL_*`, `SMTP_*`, `AWS_REGION`, `SES_*`, `SNS_*`, `EMAIL_QUEUE_*` |
| D34 | Placeholder defaults editable by Admin | `SETTINGS_DEFAULTS` (§4.4) |
| O9 | Sender address / branding | `EMAIL_FROM`, `EMAIL_FROM_NAME` (falls back to `Settings.officeName`) |
| Root §10.4 | env var list validated by Zod, fail-fast; `.env.example` lists all | §4.2, §5 |
| Root §1.2 | `SettingsService.get()`, cache invalidated on `settings.updated` | §4.3 |

## 3. Planned files (`backend/src/config/`)
| File | Role |
|---|---|
| `config.module.ts` | `@Global()` module providing `AppConfig`, `SettingsService` |
| `env.schema.ts` | Zod schema of all env vars + cross-field/per-environment refinements |
| `app-config.ts` | `AppConfig` type, `loadConfig(env): AppConfig` (pure, no globals), `ConfigError`, `Secret<T>`; **no imports from other backend folders** |
| `load-env.ts` | dotenv bootstrap (non-production only); sets `TZ` default before any `Date` use |
| `settings.service.ts` | Reads/caches `Settings`; `get()`, `getPublic()`, `invalidate()`. Imports only `database` (R4); the `settings.updated` → `invalidate()` listener lives **here** (L6), subscribing through `@nestjs/event-emitter` (`@OnEvent('settings.updated')`, third-party) so no `common` import is needed |
| `settings.types.ts` | `SettingsValue`, `PublicSettings` |
| `settings.defaults.ts` | `SETTINGS_DEFAULTS` (D34 constants) shared by seeds and test factories; `TEST_SETTINGS_OVERRIDES` (`graceMinutes=0`, `officeDays=[1..7]`, R15) for the e2e harness |
| `env.schema.spec.ts`, `settings.service.spec.ts`, `settings.defaults.spec.ts` | Unit tests |

## 4. Contracts

### 4.1 Loading rules
* `loadConfig(env: Record<string,string|undefined>)` validates the **whole** env, collects **all** issues, and throws one `ConfigError` listing variable name + reason (never the value). `main.ts` calls it before `NestFactory.create`; failure ⇒ exit code 1.
* Empty string = unset. Booleans accept only `true|false`. Integers are strict (`"10abc"` invalid) and range-checked. Unknown variables are ignored.
* `.env` is loaded by dotenv only when `NODE_ENV !== 'production'`, never overriding real env vars; tests load `.env.test`. `process.env` may not be read outside `config/` (lint `no-restricted-properties`), except `main.ts`'s first line (TZ bootstrap) and Prisma CLI.
* `NODE_ENV ∈ {development, test, production}`. "local" in this spec = `development`; staging runs as `production`.

### 4.2 Environment variables
Req legend: **R** = required (no default; boot fails), **D** = default applies, **O** = optional, **—** = not used. Columns are per `NODE_ENV`.

| Variable | Type / validation | Default | local (development) | test | prod |
|---|---|---|---|---|---|
| `NODE_ENV` | enum above | `development` | D | `test` (Jest sets) | R `production` |
| `PORT` | int 1–65535 | `3000` | D | D | D |
| `TZ` | literal `Asia/Kolkata` | `Asia/Kolkata` | D | D | D (any other value ⇒ fail) |
| `LOG_LEVEL` | `fatal\|error\|warn\|info\|debug\|trace\|silent` | `info` | D | `silent` (`.env.test`) | D |
| `APP_BASE_URL` | URL | `http://localhost:5173` | D | D | **R**, `https://` only |
| `CORS_ORIGINS` | comma list of origins (no `*`, no trailing `/`) | `APP_BASE_URL` origin | D | D | **R**, all `https://` |
| `TRUST_PROXY` | int ≥ 0 (hop count) | `1` | D | `0` | D |
| `DATABASE_URL` | `postgresql://…` (must include `schema=public`) | none | R | R (injected by Testcontainers harness) | R (secret) |
| `PGBOSS_SCHEMA` | `^[a-z_][a-z0-9_]{0,62}$` | `pgboss` | D | D | D |
| `COOKIE_NAME` | `^[A-Za-z0-9_]+$` | `ivm_sid` | D | D | D |
| `COOKIE_SECURE` | bool | `true` | `false` via `.env.example` | `false` via `.env.test` | D `true`; `false` ⇒ fail |
| `CREDENTIAL_PEPPER` | string ≥ 32 chars | none | R | R (fixed dummy) | **R** (secret); the `.env.example` placeholder (`change-me…`) ⇒ fail |
| `ARGON2_MEMORY_KIB` | int 8–1048576 | `19456` | D | `1024` | D; value < 19456 ⇒ fail |
| `ARGON2_TIME_COST` | int 1–10 | `2` | D | `1` | D; < 2 ⇒ fail |
| `LOGIN_MAX_FAILURES` | int 1–20 | `5` | D | D | D |
| `LOGIN_LOCK_MINUTES` | int 1–1440 | `15` | D | D | D |
| `SESSION_TTL_STAFF_HOURS` | int 1–24 | `8` | D | D | D |
| `SESSION_TTL_GATE_HOURS` | int 1–24 | `12` | D | D | D |
| `GATE_IDLE_LOCK_MINUTES` | int 1–120 | `10` | D | D | D (env-only; **not** Admin-editable, ADMIN-Q11; QA staging preset sets `1`) |
| `DEPLOY_ENV` | `local\|staging\|production` | `local` | D | D | **R** (staging runs as `NODE_ENV=production`; this tells staging from production) |
| `QA_TOOLS_ENABLED` | bool | `false` | O | O | O; `true` ⇒ fail when `DEPLOY_ENV=production` (PD-R11: QA tooling never in production) |
| `QA_CLOCK_FILE` | path | `.qa-clock.json` | O | — | O; only read when `QA_TOOLS_ENABLED=true` (`qa:set-clock` offset, see common §4.9) |
| `SESSION_TTL_STAFF_MINUTES` / `SESSION_TTL_GATE_MINUTES` | int 1–1440 | unset | O | — | O; **only honoured when `QA_TOOLS_ENABLED=true`** (short TTL for QA, PD-R11c); set without it ⇒ fail; when set they override the `*_HOURS` values |
| `EMAIL_PROVIDER` | `ses\|smtp` | `smtp` (dev/test) | D | D (`smtp`; fake provider overrides in tests) | **R** |
| `EMAIL_FROM` | email | `noreply@ivm.local` (dev/test) | D | D | **R** |
| `EMAIL_FROM_NAME` | string ≤ 100 | unset → `Settings.officeName` | O | O | O |
| `EMAIL_REPLY_TO` | email | unset | O | O | O |
| `SMTP_HOST` / `SMTP_PORT` | host / int | `localhost` / `1025` (Mailpit) | D | D | required iff `EMAIL_PROVIDER=smtp` |
| `AWS_REGION` | string | `ap-south-1` | D | D | D |
| `SES_CONFIGURATION_SET` | string | unset | — | — | **R** iff `ses` (bounce/complaint events flow through it) |
| `SES_MAX_SEND_RATE` | int 1–1000 (msgs/s) | `10` | D | D | D |
| `SNS_TOPIC_ARN` | ARN | unset | — | — | **R** iff `ses` |
| `SNS_VERIFY_SIGNATURE` | bool | `true` | D | D (verification stays on; tests override the SNS certificate fetcher provider, R15) | D; **`false` ⇒ boot fails** (INVITES-Q3). Where it is `false` (development only) it skips **only** the RSA signature check; topic ARN, cert-URL host/scheme and SubscribeURL checks always run |
| `EMAIL_QUEUE_RETRY_LIMIT` | int 0–10 | `3` | D | D | D |
| `EMAIL_QUEUE_RETRY_DELAY_SEC` | int 1–3600 | `30` | D | `1` | D |
| `IMPORT_MAX_ROWS` | int 1–5000 | `500` | D | D | D |
| `IMPORT_MAX_BYTES` | int 1024–20971520 | `2097152` | D | D | D |
| `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` | `^[a-z0-9._-]{3,32}$` / ≥ 10 chars | none | **not in `AppConfig`**; validated by the seed script's own schema (see seeds spec). Required only when no Admin exists |

**QA staging preset (PD-R11c):** a documented `.env.staging-qa.example` (subset of the keys above, listed in `.env.example` test) sets `DEPLOY_ENV=staging`, `QA_TOOLS_ENABLED=true`, `GATE_IDLE_LOCK_MINUTES=1`, `SESSION_TTL_STAFF_MINUTES` and `SESSION_TTL_GATE_MINUTES` to a few minutes. All other production hard rules (§5) still apply to staging, so staging cannot weaken cookies, SNS verification or pepper rules.

Under `NODE_ENV=test` the pg-boss cron is not registered (R15); tests trigger jobs through the `runJob(name)` helper. Test `Settings` use `TEST_SETTINGS_OVERRIDES` (grace 0, all 7 days office days).

AWS credentials are **not** env vars of this schema: the SDK default credential chain (IAM role) is used; `AWS_ACCESS_KEY_ID`-style variables are never read by `AppConfig`.

### 4.3 `AppConfig` shape and `SettingsService`
```
AppConfig (deep-frozen): {
  env: 'development'|'test'|'production'; isProd: boolean; port; tz; logLevel;
  http: { baseUrl, corsOrigins: string[], trustProxy: number };
  db:   { url: Secret<string>, pgbossSchema };
  cookie: { name, secure, sameSite: 'strict' /* fixed */ };
  auth: { pepper: Secret<string>, argon2: {memoryKiB, timeCost, parallelism: 1 /* fixed */},
          maxFailures, lockMinutes, staffTtlHours, gateTtlHours, gateIdleLockMinutes,
          staffTtlMinutesOverride?, gateTtlMinutesOverride? /* QA only; auth uses them when present */ };
  qa: { enabled: boolean, clockFile?: string };   // enabled ⇒ DEPLOY_ENV ≠ production
  deployEnv: 'local'|'staging'|'production';
  email: { provider, from, fromName?, replyTo?, smtp?: {host,port},
           ses?: {region, configurationSet, maxSendRate}, sns?: {topicArn, verifySignature},
           queue: {retryLimit, retryDelaySec} };
  imports: { maxRows, maxBytes };
}
Secret<T>: toString()/toJSON() → "[REDACTED]"; .reveal(): T
SettingsService: get(): Promise<SettingsValue>   // cached immutable snapshot incl. version
                 getPublic(): Promise<PublicSettings>   // {graceMinutes, passTotal, officeName, officeOpenTime, officeCloseTime, endOfDayTime, officeDays}; NO idleLockMinutes (REALTIME-Q2: it is served only by GET /auth/me from AppConfig)
                 invalidate(): void              // called by the settings.updated listener
SettingsValue: Settings row + derived passTotal (= passNumbers.length, N)
```
Cache: loaded in `onModuleInit` (missing row or row failing the Zod row-parse ⇒ boot fails with "Settings row missing: run `db seed`"); the row-parse mirrors the strict limits of `PUT /admin/settings` (R14): pass numbers 1–9999 with ≤ 200 entries, `retentionMonths` ≤ 120, `officeCloseTime ≤ endOfDayTime`, `passesFullAlertMinutes` integer **1–240** (default 15, COORD-Q12), `privacyNotice` **required** 1–2000 chars and `reportingInstructions` optional 0–2000 (ADMIN-Q3, D26); `invalidate()` on `settings.updated`; additionally refreshed when older than **60 s** as a safety net (events are at-most-once), so the cache TTL is **≤ 60 s** (JOBS-Q4, Q13). Every job calls `SettingsService.get()` fresh at each run and keeps no settings of its own, so an end-of-day-time change takes effect within a minute. Reads are served from memory (jobs call it every minute). The MVP is single-instance. Returned objects are frozen; callers never mutate.

### 4.4 Settings vs env
| Aspect | Env config (`AppConfig`) | `Settings` (DB singleton id = 1) |
|---|---|---|
| Nature | Deployment, infra, secrets, security policy | Business policy + office/template content |
| Edited by | Ops via deploy (restart) | Admin at runtime, `PUT /admin/settings` + `If-Match`, audited (`settings.updated`) |
| Validation | Zod at boot, fail-fast | Zod at PUT (admin; strict full body, R14: pass numbers 1–9999 and ≤ 200 entries, retention ≤ 120 months, `officeCloseTime ≤ endOfDayTime`, `passesFullAlertMinutes` 1–240, `privacyNotice` required 1–2000) + DB `chk_settings` + row-parse on load |
| Change propagation | Restart | `settings.updated` event → cache invalidation, realtime `settings.updated` |
| Holds | lockout, session TTL, idle lock, pepper, SES rate, import limits | `passNumbers`, `graceMinutes`, `retentionMonths`, `officeDays/OpenTime/CloseTime`, `endOfDayTime`, `passesFullAlertMinutes`, office name/address, reporting instructions, privacy notice, invite/cancellation templates |
| Exposed to clients | only `idleLockMinutes`, and only via `GET /auth/me` (REALTIME-Q2; **not** in `GET /settings/public`, **not** Admin-editable in the MVP, ADMIN-Q11) | `PublicSettings` subset (`passTotal`, `graceMinutes`, `officeName`, open/close/EOD times, `officeDays`) + full for Admin |

A value lives in **exactly one** place. There are no env overrides of Settings fields (no `GRACE_MINUTES` etc.).

`SETTINGS_DEFAULTS` (D34): `passNumbers=[1..15]` (N=15), `graceMinutes=15`, `retentionMonths=6`, `officeDays=[1,2,3,4,5,6]`, `officeOpenTime="09:00"`, `officeCloseTime="19:00"`, `endOfDayTime="19:30"`, `passesFullAlertMinutes=15`, plus placeholder office/template text (seeds spec). A unit test asserts these equal the Prisma schema defaults where both exist.

## 5. Rules
1. The app never starts with an invalid env: any failed rule prints all offending variable names (no values) and exits 1.
2. Production hard rules (these apply whenever `NODE_ENV=production`, including staging): `COOKIE_SECURE=true`; `SNS_VERIFY_SIGNATURE=true` (never `false`; INVITES-Q3); `QA_TOOLS_ENABLED=true` only if `DEPLOY_ENV≠production`; `APP_BASE_URL`/`CORS_ORIGINS` are `https://`; `CREDENTIAL_PEPPER` ≥ 32 chars and not the example placeholder; Argon2 ≥ `m=19456,t=2`; `EMAIL_PROVIDER`, `EMAIL_FROM` set; `ses` ⇒ `SES_CONFIGURATION_SET` + `SNS_TOPIC_ARN`; `smtp` ⇒ `SMTP_HOST`.
3. `TZ` other than `Asia/Kolkata` ⇒ fail; `main.ts` sets `process.env.TZ ||= 'Asia/Kolkata'` before the first `Date` is created.
4. `CORS_ORIGINS` never contains `*` (credentialed cookies).
5. Secrets (`DATABASE_URL`, `CREDENTIAL_PEPPER`) are `Secret<T>`; they never appear in logs, errors, `GET /health*`, or the boot summary. The boot summary logs only non-secret values.
6. Secrets in production come from the platform secret store (AWS Secrets Manager/SSM → env at container start); `.env*` (except `.env.example`) is git-ignored and `.dockerignore`d; no secret has a default.
7. `.env.example` lists every variable in §4.2 with a comment and a safe placeholder; a unit test asserts `.env.example` keys ⊇ schema keys.
8. `AppConfig` is deep-frozen; nothing mutates it at runtime.
9. `SettingsService.get()` never hits the DB more than once per 60 s absent invalidation; after `settings.updated` the next `get()` reflects the new `version`; the cache TTL never exceeds 60 s and jobs read settings fresh at each run (JOBS-Q4, Q13).
10. `SettingsService` is read-only; only `admin` writes `Settings`.
11. Changing `CREDENTIAL_PEPPER` invalidates every stored credential (all users need an Admin reset); documented, rotation unsupported in MVP.

## 6. Dependencies
`zod`, `dotenv`. **L0 import order (R4):** `config/app-config.ts` has no imports; `config/settings.service.ts` → `database` (`PrismaService`); `common` → `config` + `database`; `database` never imports `common` (so `database` may import `app-config.ts` only). The `settings.updated` → `invalidate()` listener lives in `config/settings.service.ts` (L6) and uses `@nestjs/event-emitter` directly (not `common`'s `@OnDomainEvent`), keeping `config` free of `common` imports. Consumed by `common`, `database`, `auth`, `invites`, `jobs`, seeds, `main.ts`.

## 7. Edge cases
| # | Case | Handling |
|---|---|---|
| 1 | `PORT=abc`, `LOGIN_MAX_FAILURES=0` | strict int/range ⇒ fail listing the names |
| 2 | `COOKIE_SECURE=false` with `NODE_ENV=production` | fail |
| 3 | `EMAIL_PROVIDER=ses` in dev | allowed; requires AWS creds from the SDK chain at send time (not validated here) |
| 4 | `CORS_ORIGINS` with duplicates / trailing slash / whitespace | trimmed, de-duplicated; trailing slash ⇒ fail |
| 5 | Settings row absent (fresh DB, seed not run) | boot fails fast with actionable message |
| 6 | Admin lowers `passNumbers` / changes grace while jobs run | next `get()` after event sees it; a job mid-run finishes with its snapshot |
| 7 | Settings event lost (crash) | 60 s TTL refresh self-heals |
| 8 | `SEED_ADMIN_*` present in prod env after bootstrap | ignored by the app (not in `AppConfig`) |
| 9 | Unknown env var typo (`LOGIN_MAX_FAILURE`) | ignored silently; mitigated by `.env.example` test and defaults being sane |
| 10 | Tests need different values | call `loadConfig({...})` with an explicit object; no global mutation |

## 8. Acceptance criteria
| # | Given / When / Then |
|---|---|
| A1 | Given an env missing `DATABASE_URL` and `CREDENTIAL_PEPPER`, when `loadConfig` runs, then `ConfigError` lists both names, no values. |
| A2 | Given `NODE_ENV=production` and `COOKIE_SECURE=false`, then boot fails. |
| A3 | Given a dev env with only `DATABASE_URL` + `CREDENTIAL_PEPPER`, then every other variable resolves to its §4.2 default (port 3000, TZ Asia/Kolkata, lock 5/15, TTL 8/12 h, idle 10 min, SES rate 10, retries 3/30 s, import 500 rows/2 MiB). |
| A4 | Given `TZ=UTC`, then boot fails; given `TZ` unset, then `Asia/Kolkata` is applied. |
| A5 | Given `ses` in production without `SNS_TOPIC_ARN`, then boot fails; with `SNS_VERIFY_SIGNATURE=false`, then boot fails. |
| A6 | Given `console.log(JSON.stringify(config))`, then pepper and DB URL print as `[REDACTED]`. |
| A7 | Given Settings is updated (version 3→4) and `settings.updated` fires, then `SettingsService.get()` returns version 4 without waiting for TTL. |
| A8 | Given no event but 61 s elapsed, then `get()` re-reads the DB. |
| A9 | Given an empty `Settings` table, then application boot fails with the seed hint; given a seeded DB, `get().passTotal` = 15 and `graceMinutes` = 15 (D34). |
| A10 | Given `.env.example`, then it contains every key of `env.schema.ts` (test). |
| A11 | Given the import graph, then `config/app-config.ts` has no imports from other backend folders, `config/settings.service.ts` imports only `database`, and no file under `config/` or `database/` imports `common` (lint, R4). |
| A13 | Given `QA_TOOLS_ENABLED=true` with `DEPLOY_ENV=production`, or `SESSION_TTL_STAFF_MINUTES` set without it, then boot fails; given the staging preset, then `gateIdleLockMinutes=1` and the TTL overrides are present; `getPublic()` has no `idleLockMinutes` key. |
| A14 | Given a Settings row with `passesFullAlertMinutes` 0 or 241, or an empty `privacyNotice`, then the row-parse fails at boot; given an EOD-time change and 61 s of fake time, then the next job run reads the new value (ADMIN-Q3, COORD-Q12, JOBS-Q4). |
| A12 | Given a Settings row with a pass number 10000, 201 pass numbers, `retentionMonths=121` or `officeCloseTime > endOfDayTime`, then the row-parse fails at boot (R14); `TEST_SETTINGS_OVERRIDES` yields grace 0 and 7 office days and passes the row-parse (R15). |

## 9. Out of scope
Validating/writing Settings (`admin`) · template rendering (`invites`) · secret provisioning/rotation infra · feature flags · AWS credential handling · per-request tenant config (single office).

## 10. Contract gaps
1. `NODE_ENV` vocabulary: root says "local dev"; decided `development|test|production` (standard tooling), "local" = `development`.
2. `SettingsService` TTL safety refresh (60 s) is added beyond "invalidate on event" because events are at-most-once.
3. Extra prod rules not stated in root: `SES_CONFIGURATION_SET` required with `ses` (otherwise bounces never reach the SNS webhook); `ARGON2_*` minimums; `COOKIE_SECURE`/`SNS_VERIFY_SIGNATURE` cannot be disabled in prod; `TZ` must be IST.
4. `SETTINGS_DEFAULTS` lives in `config/` (shared by seeds, factories) — root only says seeds apply D34.
5. `TRUST_PROXY` modelled as a hop-count integer (root gives default `1` only).
6. Resolved: L6 (the `settings.updated` → cache-invalidate listener lives in `config/settings.service.ts`; `common`'s earlier spec text placing it in `common` is superseded).
7. Resolved: JOBS-Q4 / JOBS-Q13 (settings cache ≤ 60 s; jobs read fresh each run; single instance).
8. Resolved: ADMIN-Q11 / REALTIME-Q2 (`idleLockMinutes` stays env-only, 10 min per D28; served only by `GET /auth/me`; removed from `PublicSettings`).
9. Resolved: PD-R11c (QA presets: `DEPLOY_ENV`, `QA_TOOLS_ENABLED`, `QA_CLOCK_FILE`, minute-granular TTL overrides honoured only with QA tools; staging runs as `NODE_ENV=production` and keeps every hard rule). The `auth` spec must read `staffTtlMinutesOverride`/`gateTtlMinutesOverride` when present.
10. Resolved: INVITES-Q3 (`SNS_VERIFY_SIGNATURE=false` skips only the RSA check, refuses to boot in production).
11. Resolved: COORD-Q12 (`passesFullAlertMinutes` 1–240, default 15) and ADMIN-Q3 (`privacyNotice` required 1–2000; `reportingInstructions` optional 0–2000). `chk_settings` mirrors the range (database spec; root §3.3 change needed).
