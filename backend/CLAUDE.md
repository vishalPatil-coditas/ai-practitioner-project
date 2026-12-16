# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Backend (`backend/`): NestJS 10 modular monolith, Prisma 6, PostgreSQL 16, pg-boss, Socket.IO, Zod, pino. Canonical contract: [SPEC.md](SPEC.md) (§1.3 layering, §3 data model, §5 state machine, §6 REST, §7 sockets, §8 jobs, §9 events). Project-wide rules are in the [root CLAUDE.md](../CLAUDE.md).

## Commands (run from `backend/`)

```bash
npm run start:dev                 # nest start --watch
npm run build                     # nest build -> dist/ (start-local.ps1 runs dist/main.js)
npm run typecheck                 # tsc --noEmit
npm run lint                      # eslint src + test
npm run lint:deps                 # dependency-cruiser: module layering (see below)
npm run lint:migrations           # migration rules (CI)
npm run test:unit                 # *.spec.ts colocated in src/, no DB needed
npm run test:int                  # test/**/*.int-spec.ts, real Postgres
npm run test:e2e                  # test/**/*.e2e-spec.ts, full AppModule over HTTP/Socket.IO
npm run db:migrate:dev            # create + apply a migration
npm run db:migrate:deploy         # apply existing migrations
npm run db:check-drift            # schema vs migrations (needs SHADOW_DATABASE_URL)
npm run db:seed | db:seed:dev | db:reset
npx prisma generate               # after any schema.prisma change
```

Single test:

```bash
npx jest --config jest.config.ts src/modules/scheduling/visit-state-machine.spec.ts
npx jest --config jest.config.ts -t "name fragment"
npx jest --config test/jest.integration.config.ts test/integration/gate
```

Integration/e2e need `TEST_DATABASE_ADMIN_URL` (a Postgres where the harness may create databases; one DB per Jest run, `maxWorkers: 1`, no Testcontainers). `docker-compose.yml` provides Postgres 16 + Mailpit (SMTP `:1025`, UI `:8025`) if Docker is available. Prisma schema path is set in `package.json` (`src/database/schema.prisma`). Env is Zod-validated at boot (`src/config/env.schema.ts`, all keys in `.env.example`); the app fails fast on bad config. `CREDENTIAL_PEPPER` must be >= 32 chars.

## Architecture

Layers, enforced by `.dependency-cruiser.cjs` (`lint:deps` fails CI). Imports go **downward only**, via a module's `index.ts`; no cycles; no sibling imports within L2-L6:

```
L0 common · config · database
L1 audit · users · auth · jobs
L2 scheduling · invites
L3 gate            (never imports coordination)
L4 coordination
L5 reporting · admin
L6 realtime        (imports only reporting, auth, common)
```

Each module's SPEC §7 lists exactly what it may import. Upward communication is by domain events; downward is a direct service call. Inside L0: `config/app-config.ts` imports nothing, `database` never imports `common`, `config` never imports `common`.

**Single writers** (a direct `prisma.<table>.update` from elsewhere is a bug even if lint passes):
- `scheduling.VisitsService.transition(tx, visitId, op, ctx)` is the only thing that changes `Visit.status` (table in `scheduling/visit-state-machine.ts`). It publishes no events and never writes `Pass`; callers run `PassService` and queue events in the same transaction.
- Only `gate.PassService` writes `Pass`; `coordination.AlertsService` writes `Alert`; `audit.AuditService` writes `AuditLog`; `scheduling` writes `VisitEvent` (others via `appendEvent`); `admin` writes `Settings`.
- Cross-module reads go through the owner's `*QueryService`. Anonymisation is orchestrated by `admin.AnonymisationService` calling each owner's `anonymise*` method.

**Transactions and events.** State change, `VisitEvent`, `AuditLog`, pass allocation and the idempotency record happen in one DB transaction. Realtime fan-out, alerts, invite queueing and counters are **after-commit** via `EventBus.publishAfterCommit(tx, event)` (never inside the transaction; listeners must be idempotent, errors are logged not propagated). Because listeners can be lost on a crash, jobs reconcile derived state (`alerts-reconcile`, `invites-reconcile`, `late-check`, `passes-full-check`).

**Pass allocation** takes `pg_advisory_xact_lock(7301)` first; lock order is pool lock -> Visit row -> Pass row. Every `PassService` method and coordination write takes an explicit `at` timestamp, never SQL `now()`.

**Cross-cutting plumbing in `common/`:** `AppError` + error filter (codes in `common/errors/error-codes.ts`), `RequestContext` (AsyncLocalStorage: actor/device/ip/requestId), `Clock` (inject it; ESLint bans `new Date()`/`Date.now()`/moment/dayjs outside `common/time`), `RolesGuard` + `@Roles`/`@Public`, idempotency interceptor, `@IfMatch` decorators, zod pipe (own `zodPipe`, not nestjs-zod). Nest has no multi-providers, so `HOUSEKEEPING_TASKS` / `HEALTH_CONTRIBUTORS` are registry services (`HousekeepingTasks`, `HealthContributors`): any module contributes, `jobs` consumes. `SessionGuard` lives in `auth`. Config is read through `AppConfig` (token is the string `APP_CONFIG`); ESLint bans `process.env` outside `src/config`, `main.ts` and seeds.

**Auth.** Server-side sessions in an httpOnly cookie (`ivm_sid`); Security sessions are bound to `X-Device-Id` on every request (mismatch = 401 `UNAUTHENTICATED`) and idle-lock after 10 min; one active Security session per device. CSRF via `X-Requested-With: ivm`.

**Realtime.** Socket.IO namespace `/live`; reads come only through `reporting.LiveReadService`. No replay buffer: clients resync with a REST snapshot on every (re)connect, guarded by entity `version`.

**Database.** `src/database/schema.prisma` plus migrations that include hand-written SQL (CHECKs, partial indexes, the `audit_feed` view). Applied migrations are immutable (CI C4): fix forward with a new migration. Seeds must stay idempotent (CI runs them twice). `audit_feed` unions `AuditLog` and `VisitEvent`; neither stores candidate PII.

**Per-module layout:** `<module>.module.ts`, `controllers/`, `services/`, `dto/` (Zod), `events/`, `listeners/`, `jobs/`, colocated `*.spec.ts`; plus `SPEC.md`, `plan.md`, `tasks.md`, `test-cases.md` (manual QA suite, not run by Jest).

## When changing things

- Changing routes: update `test/contract/routes.snapshot.json` deliberately.
- Changing a state transition, pass rule or API shape: update that module's `SPEC.md`/`plan.md`/`tasks.md` and the matching `frontend/src/types` mirror.
- Tests use `FakeClock` and helpers in `test/support/` (`resetDb`, `http`, `fake-email-provider`, `qr-token`, factories); no sleeps, no real network. Bug fixes need a test that fails without the fix.
- `strict` TS with `noUncheckedIndexedAccess`: avoid `any`/`as` casts that hide type errors.
