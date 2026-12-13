# jobs — Module Specification

**Parent contract:** `backend/SPEC.md` (v1.0), sections 8 (jobs catalogue), 1.4 (loss protection), 10.4 (env), and the binding resolutions R4, R5, R6, R14, R15 (`reconciliation.md`, which win over any conflicting text here). In this file `Rn` inside the rule tables are this module's own rule numbers; binding resolutions are written `res. Rn`, "resolution Rn" or `Resolved: Rn`. Names of jobs, tables, env variables and events are the root's.

## 1. Purpose

Layer **L1** (imports L0 only; no other feature module).

Owns:
- **pg-boss lifecycle**: start, queue creation, worker attachment, cron schedules, graceful stop, health (D29, O23).
- The **registry** through which owner modules register job handlers (`JobsService.register/enqueue/schedule`).
- The central **cron table** and retry defaults (root 8).
- **Idempotency infrastructure**: table `JobExecution` and `JobExecutionService.runOnce`.
- Two catalogue jobs it implements itself: `daily-tick` and `housekeeping`.
- **Failure observability** for all jobs (structured logs, dead-letter queue, queue-lag probe).
- The **housekeeping runner** that consumes the `HOUSEKEEPING_TASKS` multi-provider token (the token is **defined in `common`**, L0; any module contributes a purge task and `jobs` runs them) and the `pgboss` entry it fills into `common`'s `HEALTH_CONTRIBUTORS` token (res. R4, L6).
- The test helper `runJob(name)` (res. R15).

Does not own: the business logic of any other job. Each handler lives in the module named in section 4.3 and calls that module's services. Jobs never talk to Socket.IO; realtime fan-out is event-driven off what handlers emit (root 8, last line).

## 2. Requirements traced

| ID | Where it lands |
|---|---|
| D29, O23 | pg-boss in the app's Postgres, `pgboss` schema (R1-R6); multi-instance behaviour (R40-R44) |
| D29 (Late check every minute) | `late-check` cron `* * * * *` (4.2) |
| F-T2, D6 | `late-check` scheduling and idempotency |
| F-T7, D34, O8 | `passes-full-check`, `alerts-reconcile` |
| W8, F-R4, D34 (EOD 19:30) | `daily-tick` -> `eod-report`, `morning-carryover` (R20-R25) |
| W9, D16, O7/O17 | `retention-purge` schedule and trigger (R30) |
| F-I1, D31, O20 | `email-send`, `invites-reconcile` options (R10-R11) |
| N5, N11 | graceful shutdown, retries, jobs share the DB backup (R5, R50) |
| N10 | cron `tz`, IST day logic through `Clock` |
| res. R5, res. R15 (resolutions) | health at `/api/health/ready` through `HEALTH_CONTRIBUTORS`; no cron in `NODE_ENV=test`, `runJob(name)` helper |
| N7 | system actor context for job-originated writes (R12) |
| O26 | failure alerting, queue lag (R50-R54) |
| D35 | this file |

## 3. Planned files

Under `backend/src/modules/jobs/`:

| File | Role |
|---|---|
| `jobs.module.ts` | Global-style provider module; exports `JobsService`, `JobExecutionService`; imports the `HOUSEKEEPING_TASKS` and `HEALTH_CONTRIBUTORS` tokens from `common` (defined there, res. R4, L6) |
| `jobs.constants.ts` | Job names (exact root names), queue defaults, dead-letter name, pool size, lock-free constants |
| `schedules.ts` | The cron table: `{name, cron, tz, queueOptions}` for every scheduled job (4.2). Single review point |
| `services/jobs.service.ts` | `register(name, opts, handler)`, `enqueue(name, data, opts)` (returns `{jobId, coalesced}`), `schedule` (internal), `runJob(name, data?)` (test helper, res. R15), `isHealthy()`, `stats()` |
| `services/boss.provider.ts` | Creates and starts the pg-boss instance, stops it, owns its pool (separate from Prisma) |
| `services/handler-wrapper.ts` | Wraps every handler: job context (system actor, `requestId=job:{name}:{id}`), timing, error classification, logging |
| `services/job-execution.service.ts` | `runOnce(key, jobName, fn)` over `JobExecution` |
| `services/queue-monitor.service.ts` | In-process timer that logs queue lag and dead-letter growth (R52) |
| `services/health.contributor.ts` | Contributes the `pgboss` check to `GET /api/health/ready` by filling `common`'s `HEALTH_CONTRIBUTORS` token (res. R4, res. R5, gap G4) |
| `jobs/daily-tick.job.ts` | `daily-tick` dispatcher |
| `jobs/housekeeping.job.ts` | `housekeeping` runner that executes every task contributed to `common`'s `HOUSEKEEPING_TASKS` token (including `jobs`' own `JobExecution` purge) |
| `jobs/dead-letter.job.ts` | Worker on `dead-letter` that logs `job.dead_lettered` |
| `housekeeping-task.interface.ts` | Contract other modules implement to purge their own tables (R32) |
| `*.spec.ts` | Unit tests: cron table, wrapper, `runOnce`, `daily-tick` decision table; integration tests in `backend/test/` |

## 4. Data / API contracts

### 4.1 Endpoints and models

No REST endpoints are owned. `POST /admin/retention/run` belongs to `admin` and calls `JobsService.enqueue('retention-purge', ...)`, answering 202 `{data:{queued:true, jobId}}` (res. R14). `GET /api/health` and `GET /api/health/ready` (outside `/api/v1`, res. R5) are `common`'s and consume this module's `HEALTH_CONTRIBUTORS` entry.

| Resource | Access |
|---|---|
| `JobExecution` | read + write (sole writer) |
| `pgboss.*` schema | owned by pg-boss (created and migrated by `boss.start()`, outside Prisma; Prisma never references it) |
| `Settings` | read via `SettingsService` (`officeDays`, `officeOpenTime`, `endOfDayTime`) |

`JobExecution` has a string primary key (`key`), so its raw `INSERT` needs no generated id; raw SQL quotes camelCase columns (`"jobName"`) (res. R6).

### 4.2 Cron table (`schedules.ts`; all `tz: Asia/Kolkata`)

| Job | Cron | Queue policy | `expireInSeconds` | Retries |
|---|---|---|---|---|
| `late-check` | `* * * * *` | short | 50 | 0 |
| `passes-full-check` | `* * * * *` | short | 50 | 0 |
| `alerts-reconcile` | `* * * * *` | short | 50 | 0 |
| `daily-tick` | `* * * * *` | short | 50 | 0 |
| `invites-reconcile` | `*/5 * * * *` | short | 240 | 0 |
| `retention-purge` | `0 2 * * *` | singleton | 1800 | 2 |
| `housekeeping` | `0 3 * * *` | singleton | 600 | 1 |

`short` = at most one queued run at a time (extra sends are dropped), so a stopped worker does not accumulate a backlog of per-minute runs. Where the pinned pg-boss version lacks queue policies, the same effect is obtained with `singletonSeconds` on the schedule. Not scheduled by cron: `email-send` (event-driven), `eod-report` and `morning-carryover` (dispatched by `daily-tick`). **In `NODE_ENV=test` no cron schedule is registered** (res. R15); tests trigger a job with `JobsService.runJob(name, data?)`.

### 4.3 Job -> handler owner -> services called

| Job | Handler lives in | Calls (all downward) | Emits / effect |
|---|---|---|---|
| `email-send` | `invites` | `InvitesService`, `EmailProvider`, `VisitsService.setInviteStatus` | `invite.status_changed` |
| `invites-reconcile` | `invites` | `InvitesService.reconcile()` | queues missing invites |
| `late-check` | `coordination` | `VisitsService.transition` op `late_flag` (batch form `flagLateBatch`), then `EventBus` | `visit.late_flagged` per visit |
| `passes-full-check` | `coordination` | `PassQueryService`, `AlertsService.raise/resolve` | `alert.created/updated` |
| `alerts-reconcile` | `coordination` | `UnscheduledService` queries, `PassQueryService`, `AlertsService` | alerts |
| `daily-tick` | `jobs` | `SettingsService`, `Clock`, `JobExecutionService`, `JobsService.enqueue` | enqueues `eod-report`, `morning-carryover` |
| `eod-report` | `reporting` | `EodReportService`, `AlertsService.raise`, `JobExecutionService.runOnce` | `eod_open_items` alert; never mutates visit status |
| `morning-carryover` | `reporting` | same | `eod_open_items` alert with `payload.kind='carryover'` (the EOD alert uses `kind='eod'`, L8) |
| `retention-purge` | `admin` | admin's `AnonymisationService`, which calls each owner's `anonymise*` (`scheduling.anonymiseCandidate`, `gate.anonymiseUnscheduled`, `coordination.anonymiseContactNotes`, `invites.anonymiseEmailMessages`) (res. R4), then `AuditService.record` | `AuditLog retention.run`, event `retention.completed` |
| `housekeeping` | `jobs` (runner) | registered `HousekeepingTask`s (R32) | deletes expired rows |
| `dead-letter` (queue) | `jobs` | logger | `job.dead_lettered` |

## 5. Business rules

### 5.1 Lifecycle

| # | Rule |
|---|---|
| R1 | One pg-boss instance per process, connected to `DATABASE_URL` with schema `PGBOSS_SCHEMA` (default `pgboss`), its own pool of at most 5 connections (separate from Prisma). `boss.start()` creates/migrates its schema; the DB role must be allowed to create it. |
| R2 | **Registration phase.** Owner modules call `register(name, opts, handler)` in `onModuleInit`; it only records. `enqueue` before start throws. |
| R3 | **Start phase** (`onApplicationBootstrap`, after every module has registered): start boss; create (idempotently) every queue with its options, including `dead-letter`; verify that every name in `schedules.ts` has a registered handler (missing -> boot fails); upsert every schedule from `schedules.ts` and unschedule any stored schedule not in the table; attach workers. |
| R4 | Queue defaults (root 8): `retryLimit=2`, `retryDelay=30`, `retryBackoff=true`, `expireInSeconds=300`, `retentionDays=7`, `deadLetter='dead-letter'`; each job overrides per 4.2 and root 8 (`email-send`: `EMAIL_QUEUE_RETRY_LIMIT`/`EMAIL_QUEUE_RETRY_DELAY_SEC`, `localConcurrency=1`). All jobs run with `localConcurrency=1` unless the table says otherwise. |
| R5 | **Graceful stop** in `beforeApplicationShutdown` (DB still open): `boss.stop({graceful: true})` waiting up to 30 s for in-flight handlers; unfinished jobs expire and are retried by pg-boss on the next start. Order: realtime and HTTP stop first, jobs next, Prisma last. |
| R6 | `isHealthy()` is true only if boss is started and the pgboss schema is reachable. The `pgboss` `HEALTH_CONTRIBUTORS` entry makes `GET /api/health/ready` (outside `/api/v1`, res. R5) return 503 when false and otherwise report queue lag and dead-letter count as non-failing details. |
| R7 | **Test mode (resolution R15).** When `NODE_ENV=test`, `boss.start()` still runs and queues/workers exist, but **no cron schedule is registered** (R3's schedule upsert is skipped); `JobsService.runJob(name, data?)` executes the registered handler once, in-process, through the handler wrapper (system context, `JobExecution` and singleton semantics intact) and resolves when it finishes. `runJob` throws outside `NODE_ENV=test`. Test settings are grace 0 and all 7 days office days, so tests of non-office-day behaviour override `officeDays` explicitly. |

### 5.2 Handler contract

| # | Rule |
|---|---|
| R10 | Handlers are **idempotent**: workers may run a job twice (expiry, retry, crash). Idempotency comes from one of: `singletonKey`, a `JobExecution` marker, a conditional UPDATE predicate, or an `Alert.dedupeKey` (root 8 column). |
| R11 | Payloads contain ids and flags only (`{emailMessageId}`, `{trigger, requestedById}`, `{date}`), never PII. pg-boss keeps them 7 days. |
| R12 | The wrapper establishes `RequestContext` with `actorKind=system`, `requestId=job:{name}:{jobId}` so `VisitEvent`/`AuditLog` rows written by handlers carry the system actor (N7). |
| R13 | Time comes from the injected `Clock`; "today" is the IST date. Handlers never use `Date.now()` directly. |
| R14 | Handlers never import Socket.IO and never throw for business no-ops (nothing to do = success). |

### 5.3 `daily-tick`

| # | Rule |
|---|---|
| R20 | Runs every minute. Reads `Settings` fresh each run, so Admin edits to `endOfDayTime` and `officeOpenTime` apply on the next tick without rescheduling. |
| R21 | Decision table (today = IST date, `isOfficeDay` = ISO weekday in `officeDays`): if `isOfficeDay` and `now >= endOfDayTime(today)` and no `JobExecution` key `eod:{today}` -> enqueue `eod-report` `{date: today}` with `singletonKey=eod:{today}`. If `isOfficeDay` and `now >= officeOpenTime(today)` and no key `carryover:{today}` -> enqueue `morning-carryover` `{date: today}` with `singletonKey=carryover:{today}`. Otherwise do nothing. |
| R22 | The pre-check of `JobExecution` keeps the dispatcher from re-enqueuing every minute after the work is done. A downtime that spans `endOfDayTime` is caught up at restart if still the same IST day; a miss across midnight is not replayed (the next morning's carry-over covers older items, W8.2). |
| R23 | `eod-report` and `morning-carryover` handlers (owned by `reporting`) wrap their body in `JobExecutionService.runOnce(key, jobName, fn)`. |
| R24 | `runOnce(key, jobName, fn)`: in one transaction, `INSERT INTO "JobExecution"(key, jobName) ON CONFLICT DO NOTHING`; if no row inserted, return `skipped`; otherwise run `fn(tx)` and commit. If `fn` throws, the transaction rolls back, so the marker disappears and a retry runs again. A concurrent second executor blocks on the unique key until the first commits, then skips. |
| R25 | Keys: `eod:{YYYY-MM-DD}` and `carryover:{YYYY-MM-DD}`; marker is written even when the report finds no items. |

### 5.4 Other job schedules and triggers

| # | Rule |
|---|---|
| R30 | `retention-purge`: cron 02:00 IST; also enqueued by `POST /admin/retention/run` with `{trigger:'manual', requestedById}`. Both use `singletonKey='retention-purge'` (same key as admin's spec), so an overlapping cron and manual run collapse into one; the endpoint still answers 202 `{data:{queued:true, jobId}}` (res. R14), where `enqueue` returns the id of the new job or, when the singleton dropped the send, the id of the already queued or active job. The handler loops batches of 500, one transaction per batch, until nothing matches (predicate in root 8). |
| R31 | Cron jobs are never configurable at runtime except through `Settings` read inside `daily-tick`; `retention-purge` (02:00) and `housekeeping` (03:00) are fixed. |
| R32 | **Housekeeping** is a runner: `HOUSEKEEPING_TASKS` (**defined in `common`**, L0, res. R4, L6) is a multi-provider token; each table-owning module contributes a task that purges only its own tables, and `jobs` only consumes the token and runs them. Contributions: `auth` -> `Session` expired or revoked > 7 days; `common` -> `IdempotencyRecord` > 24 h (registered by `common` itself, L6); `scheduling` -> `ImportBatch.rows` nulled for batches > 24 h (status `expired` if still `previewed`) and batches > 30 days deleted; `jobs` -> `JobExecution` > 60 days. The runner executes tasks sequentially, isolates their failures (one failing task does not skip the rest, but the job then fails so it retries once), and logs per-task counts. |
| R33 | pg-boss's own job archival/deletion (7-day retention) is left to its maintenance; no custom purge of `pgboss.*`. |

### 5.5 Multiple instances (O23, O24)

| # | Rule |
|---|---|
| R40 | All scheduling state is in Postgres. pg-boss elects one scheduler by its cron monitor and fires each cron slot once (singleton per slot), regardless of how many app instances run; workers fetch with `FOR UPDATE SKIP LOCKED`. Result: with a second instance, `late-check`, `daily-tick`, `eod-report` and the others still run **once** per slot, unlike an in-process scheduler (the O23 concern). |
| R41 | A job picked up twice (expiry, crash) is safe by R10; `eod-report`/`morning-carryover` additionally by `JobExecution`. |
| R42 | Per-instance state that does **not** scale transparently, and is therefore a deployment rule rather than a job rule: the `email-send` token bucket (set `SES_MAX_SEND_RATE` to the per-instance share), `localConcurrency` (per process), the `SettingsService` cache (invalidated only by the in-process `settings.updated` event, so a second instance could run `daily-tick` on stale settings for up to its cache TTL), and Socket.IO (needs the Redis adapter, outside this module). |
| R43 | No leader flags, no advisory locks and no `JOBS_ENABLED` switch are added; every instance registers every handler. |
| R44 | pg-boss's schedule table is the source of truth; a deploy with changed cron expressions converges at boot through R3. |

### 5.6 Failure alerting

| # | Rule |
|---|---|
| R50 | D17 forbids e-mail alerts and `AlertType` has no job type, so failures are surfaced as **structured error logs** that infra alarms on (CloudWatch, root 10.5, O26). The wrapper logs `job.failed` (level `warn`, fields `jobName, jobId, attempt, retryLimit, willRetry, durationMs, error` with stack) on every thrown error, and `job.failed_final` (level `error`) when `willRetry=false`. |
| R51 | The `dead-letter` worker logs each dead-lettered job once as `job.dead_lettered` (level `error`) with name, id and error; it never re-enqueues. |
| R52 | `queue-monitor` is a timer (not a pg-boss job; the catalogue is unchanged) that every 60 s logs `job.queue_lag` at `warn` when the oldest `created` job of `email-send` is older than 5 minutes, and for any queue whose oldest job exceeds 5 minutes, and `job.dead_letter_growth` when dead-letter count increased. With several instances it duplicates log lines, which is harmless. |
| R53 | Repeated failure detection (for example 3 `job.failed_final` of `late-check` in 5 minutes) is an alarm rule on these log lines, not application state. |
| R54 | Log fields obey the redaction rules of root 10.5; error messages from handlers must already be PII-free. |
| R55 | A failed `eod-report` loses no data: the same content is available on demand at `GET /reports/eod`; only the proactive `eod_open_items` alert is missed until the next morning's carry-over. |

## 6. Events

| Direction | Detail |
|---|---|
| Emitted by this module | None. Handlers emit the events of their owner modules (`visit.late_flagged`, `alert.*`, `invite.status_changed`, `retention.completed`) via `EventBus.publishAfterCommit`. |
| Consumed | None. `settings.updated` is handled inside `config`'s `SettingsService` cache. |
| Socket events triggered | None directly. Indirect: `visit.upsert` (Late flag), `alert.created`/`alert.updated` (alerts, EOD), `passes.updated` through the owner modules' events. |

## 7. Dependencies

| Allowed | Use |
|---|---|
| `common` | `Clock`, `RequestContext`, `EventBus`, logger, `HOUSEKEEPING_TASKS` and `HEALTH_CONTRIBUTORS` tokens (defined there) |
| `config` | `AppConfig`, `SettingsService` |
| `database` | `PrismaService`/`TxClient` (for `JobExecution`) |
| third party | `pg-boss` (pinned in `package.json`) |

Forbidden: importing `scheduling`, `invites`, `gate`, `coordination`, `reporting`, `admin`, `realtime`, `auth`, `users`, `audit`. Inversion points instead: handlers are registered **into** this module by their owners; housekeeping tasks are contributed through the `HOUSEKEEPING_TASKS` token defined in `common` (R32, L6) and the pg-boss health check fills `common`'s `HEALTH_CONTRIBUTORS` token (res. R4, gap G4). `jobs` therefore stays at L1 and never depends upward.

## 8. Edge cases

| Case | Handling |
|---|---|
| App down for 10 minutes | On restart each per-minute job runs once (queue policy `short`, no backlog); `late-check` flags everything overdue by the predicate; no double events. |
| App down across 19:30 and restarted at 21:00 the same day | `daily-tick` sees no `eod:{today}` marker and dispatches `eod-report` (R22). |
| App down across midnight | EOD for the missed day is not replayed; the next office morning `morning-carryover` raises `eod_open_items` with `carryover=true`. |
| Admin changes `endOfDayTime` to 20:00 after 19:30 already ran | Marker exists for today; no second run today; effective tomorrow. |
| Admin lowers `endOfDayTime` below current time | Dispatches on the next tick if no marker (acceptable; Admin chose it). |
| Sunday (not an office day) | `daily-tick` dispatches nothing; Saturday's open items appear Monday. |
| Manual retention run while the 02:00 run is active | `singletonKey` drops the second job; endpoint still 202 with the running job's `jobId` (R30). |
| Test run (`NODE_ENV=test`) | No cron fires; `runJob(name)` drives handlers deterministically with the fake `Clock` (R7). |
| Handler exceeds `expireInSeconds` | pg-boss marks the job expired and retries per its options; handler idempotency makes this safe; a per-minute job simply runs again next minute. |
| Two instances start together | pg-boss schema migration is guarded by its own advisory lock; schedule upserts are idempotent. |
| Missing handler for a scheduled name | Boot fails with a clear error (R3). |
| Postgres briefly unavailable | pg-boss reconnects; `/api/health/ready` is 503 meanwhile; jobs resume with no loss (they are rows). |
| Handler throws a non-retryable business error | Treated as a handler bug: logged `job.failed`, retried per options, ends in dead-letter and `job.failed_final`. |
| `housekeeping` task fails | Other tasks still run; job fails once and retries (`retryLimit 1`) (R32). |

## 9. Acceptance criteria

| # | Given / When / Then |
|---|---|
| AC1 | Given app boot, then pg-boss is started, all queues (including `dead-letter`) exist, every row of 4.2 is scheduled with `tz=Asia/Kolkata`, and `GET /api/health/ready` is 200 (R1-R3, R5-R6; resolution R5); with `NODE_ENV=test` the queues exist but no schedule is registered (R7). |
| AC2 | Given a schedule in `schedules.ts` with no registered handler, then the app fails to start (R3). |
| AC3 | Given a stored schedule absent from `schedules.ts`, when the app boots, then it is unscheduled (R3, R44). |
| AC4 | Given `enqueue` before start, then it throws; after start it succeeds (R2). |
| AC5 | Given a SIGTERM with a handler in flight, then the process waits up to 30 s, then exits; the unfinished job is retried after restart (R5). |
| AC6 | Given the database goes down, then `/api/health/ready` is 503 and recovers when the DB returns without manual action (R6). |
| AC7 | Given a handler that writes `VisitEvent` rows, then they carry `actorKind=system` and `requestId` of the form `job:{name}:{id}` (R12). |
| AC8 | Given two app instances against one database and the same cron slot enqueued by both (production mode, cron registered), then `late-check` executes exactly once for that slot (R40). |
| AC9 | Given `now = 19:30` IST on an office day with no marker, when `daily-tick` runs, then exactly one `eod-report` job with `singletonKey=eod:{date}` exists; running `daily-tick` again before the report finishes enqueues none (R21). |
| AC10 | Given the `eod-report` completed, then `JobExecution(eod:{date})` exists and `daily-tick` no longer enqueues it that day (R22, R25). |
| AC11 | Given `eod-report` is delivered twice (duplicate job), then the second run returns `skipped` and only one `eod_open_items` alert exists (R24). |
| AC12 | Given `eod-report`'s function throws, then no `JobExecution` row remains and the retry executes the body again (R24). |
| AC13 | Given 20:30 on a day when the app was down at 19:30, then `daily-tick` dispatches `eod-report` once; given the next day at 08:00 only `morning-carryover` is considered for open items from before (R22). |
| AC14 | Given Sunday (not in `officeDays`), then `daily-tick` dispatches neither job (R21). |
| AC15 | Given `officeOpenTime=09:00` and `now=09:00`, then `morning-carryover` is dispatched once; at 08:59 it is not (R21). |
| AC16 | Given Admin changes `endOfDayTime` to 20:00 at 19:45 before any run, then no EOD runs at 19:45 and one at 20:00 (R20). |
| AC17 | Given a stopped worker for 10 minutes, when restarted, then at most one queued `late-check` exists, not ten (4.2 `short`). |
| AC18 | Given `POST /admin/retention/run` while a `retention-purge` is queued or active, then 202 `{data:{queued:true, jobId}}` with the existing job's id and still one job (R30). |
| AC19 | Given 1 200 eligible visits, when `retention-purge` is run with `runJob('retention-purge')`, then it processes batches of 500 in separate transactions through the owners' `anonymise*` methods, writes one `AuditLog retention.run` with counts, and a rerun changes nothing (R30, R10, R7). |
| AC20 | Given tasks contributed through `HOUSEKEEPING_TASKS` for sessions, idempotency records, import batches and `JobExecution`, when `housekeeping` runs (via `runJob`), then rows older than the thresholds in R32 are gone, newer rows remain, and one failing task does not stop the others (R32). |
| AC21 | Given a handler that always throws, then each attempt logs `job.failed` with `willRetry`, the last logs `job.failed_final`, and the job lands in `dead-letter` where `job.dead_lettered` is logged once (R50, R51). |
| AC22 | Given `email-send` queued for > 5 minutes, then `job.queue_lag` is logged within 60 s and `/api/health/ready` shows the lag without failing readiness (R52, R6). |
| AC23 | Given any job payload and any `job.*` log line in an integration run, then no e-mail, name, phone or token appears (R11, R54). |
| AC24 | Given `email-send` options, then `retryLimit=3`, `retryDelay=30`, `retryBackoff=true`, `localConcurrency=1` unless overridden by env (R4). |
| AC25 | Given a fake clock, when tests advance it and call `runJob(name)`, then handlers use the injected `Clock`, never the wall clock (R13, R7). |
| AC26 | Given `NODE_ENV=test`, then the pg-boss schedule table is empty, `runJob('late-check')` runs the handler once, and `runJob` throws when `NODE_ENV=production` (R7; resolution R15). |

## 10. Out of scope

- Business logic of every job (owned by `invites`, `coordination`, `reporting`, `admin`).
- Socket.IO delivery, in-app alerts for job failure (no `AlertType`; D17).
- A job-management UI or REST API (list, cancel, replay) and manual re-run of `eod-report`.
- Metrics endpoint, tracing, paging/on-call integration (CloudWatch alarms are infra, O26).
- Redis, BullMQ or any broker; leader election; cross-instance rate limiting (D29 single instance).
- Backups of the `pgboss` schema beyond the shared DB backup (N11).

## 11. Contract gaps

| # | Gap and decision |
|---|---|
| G1 | Resolved: R4, L6. `HOUSEKEEPING_TASKS` is a multi-provider token defined in `common`; each owner contributes a purge task and `jobs` runs them (R32). Behaviour and thresholds are exactly root 8. |
| G2 | Root `daily-tick` says "enqueues with `singletonKey`" only. Decision: additionally pre-check `JobExecution` so it does not re-enqueue every minute after the day's work is done (R21-R22), and define the same-day catch-up window. |
| G3 | Failure alerting is unspecified beyond "CloudWatch alarms on failed jobs" (root 10.5) and there is no alert type for jobs. Decision: structured `job.failed`, `job.failed_final`, `job.dead_lettered`, `job.queue_lag` logs plus a 60 s in-process monitor timer that is not a catalogue job (R50-R53). |
| G4 | Resolved: R4, R5. `HEALTH_CONTRIBUTORS` is a token in `common` that `jobs` fills with the pg-boss check; health is served at `/api/health` and `/api/health/ready`, outside `/api/v1`. |
| G5 | Queue policies (`short`, `singleton`), per-job `expireInSeconds`, the pg-boss pool size (5) and the unschedule-unknown rule at boot are not in root; decided in 4.2 and R1-R3. |
| G6 | Resolved: L11, R14. `retention-purge` manual and cron runs share `singletonKey='retention-purge'` (R30); response body `{queued:true, jobId}`. |
| G7 | Multi-instance caveats that are not job-driven (token bucket, settings cache, Socket.IO) are listed as deployment rules (R42) rather than solved here. |
| G8 | Resolved: R15. No cron in `NODE_ENV=test`; `runJob(name)` helper (R7). |
| G9 | Resolved: L6. The `HOUSEKEEPING_TASKS` token is defined in `common` (L0), so `common` registers its own `IdempotencyRecord` purge task and `jobs` only consumes the token; no app-composition-layer workaround is needed. |
