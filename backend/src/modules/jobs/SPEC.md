# jobs — Module Specification

**Parent contract:** `backend/SPEC.md` (v1.0), sections 8 (jobs catalogue), 1.4 (loss protection), 10.4 (env), and the binding resolutions R4, R5, R6, R14, R15 (`reconciliation.md`, which win over any conflicting text here). In this file `Rn` inside the rule tables are this module's own rule numbers; binding resolutions are written `res. Rn`, "resolution Rn" or `Resolved: Rn`. Names of jobs, tables, env variables and events are the root's. The accepted product decisions in `product-decisions.md` (global rules R1-R12 there, written `PD-R<n>`, and rows `JOBS-Q1`..`JOBS-Q15` plus the cited rows of other modules) are final and are applied below; where they differ from older wording, they win.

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
| PD-R11, JOBS-Q1 | QA tooling `qa:run-job`, `qa:reset-job`, `qa:set-clock` (R70-R72) |
| PD-R12, JOBS-Q2, JOBS-Q15, SCHED-Q16 | 2-minute visibility target for job-driven effects (R73) |
| JOBS-Q3, JOBS-Q6, JOBS-Q9, COORD-Q12, COORD-Q17 | per-minute handler rules (R60-R66) |
| JOBS-Q4, JOBS-Q13 | settings freshness (R20, R42, R74) |
| JOBS-Q5 | health fields `jobs.queueLagSeconds`, `jobs.deadLetterCount` (R6, R52) |
| JOBS-Q7, JOBS-Q8, COORD-Q8, REPORTING-Q16 | EOD / carry-over alert wording and counting (R25, R26, 4.3) |
| JOBS-Q10, JOBS-Q11, JOBS-Q12, AUDIT-Q1 | retention skip rule, actor, one audit row per run (R34-R36) |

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
| `Settings` | read via `SettingsService` (`officeDays`, `officeOpenTime`, `endOfDayTime`, plus `graceMinutes` and `passesFullAlertMinutes` for the handlers of 4.3); `passesFullAlertMinutes` is an integer 1-240 (default 15), edited in Admin -> Settings -> "Alerts & operations" |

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

`short` = at most one queued run at a time (extra sends are dropped), so a stopped worker does not accumulate a backlog of per-minute runs. Where the pinned pg-boss version lacks queue policies, the same effect is obtained with `singletonSeconds` on the schedule. Not scheduled by cron: `email-send` (event-driven), `eod-report` and `morning-carryover` (dispatched by `daily-tick`). **In `NODE_ENV=test` no cron schedule is registered** (res. R15); tests trigger a job with `JobsService.runJob(name, data?)`. On QA/staging (cron registered, `NODE_ENV` not `test`) QA triggers a job with `npm run qa:run-job -- <name>` (R70).

### 4.3 Job -> handler owner -> services called

| Job | Handler lives in | Calls (all downward) | Emits / effect |
|---|---|---|---|
| `email-send` | `invites` | `InvitesService`, `EmailProvider`, `VisitsService.setInviteStatus` | `invite.status_changed` |
| `invites-reconcile` | `invites` | `InvitesService.reconcile()` | queues missing invites |
| `late-check` | `coordination` | `VisitsService.transition` op `late_flag` (batch form `flagLateBatch`), then `EventBus`; office days and today's IST visits only (R60) | `visit.late_flagged` per visit |
| `passes-full-check` | `coordination` | `PassQueryService`, `AlertsService.raise/resolve`; office days between `officeOpenTime` and `endOfDayTime` only (R61) | `alert.created/updated` |
| `alerts-reconcile` | `coordination` | `UnscheduledService` queries, `PassQueryService`, `AlertsService` | alerts |
| `daily-tick` | `jobs` | `SettingsService`, `Clock`, `JobExecutionService`, `JobsService.enqueue` | enqueues `eod-report`, `morning-carryover` |
| `eod-report` | `reporting` | `EodReportService`, `AlertsService.raise`, `JobExecutionService.runOnce` | `eod_open_items` alert with `payload.kind='eod'`, title "End of day: N open items"; never mutates visit status |
| `morning-carryover` | `reporting` | same | `eod_open_items` alert with `payload.kind='carryover'`, title "Carried over: N open items from earlier days" (same alert type as the EOD alert, different `kind` and title; COORD-Q8, L8) |
| `retention-purge` | `admin` | admin's `AnonymisationService`, which calls each owner's `anonymise*` (`scheduling.anonymiseCandidate`, `gate.anonymiseUnscheduled`, `coordination.anonymiseContactNotes`, `invites.anonymiseEmailMessages`) (res. R4), then `AuditService.record`; skips non-terminal and pass-holding visits (R34) | exactly one `AuditLog retention.run` per executed run (R35, R36), event `retention.completed` |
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
| R6 | `isHealthy()` is true only if boss is started and the pgboss schema is reachable. The `pgboss` `HEALTH_CONTRIBUTORS` entry makes `GET /api/health/ready` (outside `/api/v1`, res. R5) return 503 when false and otherwise report, as non-failing details, `jobs.queueLagSeconds` (age in seconds of the oldest `created` job over all queues, 0 when none) and `jobs.deadLetterCount` (rows in the `dead-letter` queue) (JOBS-Q5). These two fields and the logs of 5.6 are the only job-failure surface in the MVP; there is no job UI. |
| R7 | **Test mode (resolution R15).** When `NODE_ENV=test`, `boss.start()` still runs and queues/workers exist, but **no cron schedule is registered** (R3's schedule upsert is skipped); `JobsService.runJob(name, data?)` executes the registered handler once, in-process, through the handler wrapper (system context, `JobExecution` and singleton semantics intact) and resolves when it finishes. `runJob` throws outside `NODE_ENV=test`. QA on staging does not use `runJob`; it uses the `qa:` scripts of R70-R72. Test settings are grace 0 and all 7 days office days, so tests of non-office-day behaviour override `officeDays` explicitly. |

### 5.2 Handler contract

| # | Rule |
|---|---|
| R10 | Handlers are **idempotent**: workers may run a job twice (expiry, retry, crash). Idempotency comes from one of: `singletonKey`, a `JobExecution` marker, a conditional UPDATE predicate, or an `Alert.dedupeKey` (root 8 column). |
| R11 | Payloads contain ids and flags only (`{emailMessageId}`, `{trigger, requestedById}`, `{date}`), never PII. pg-boss keeps them 7 days. |
| R12 | The wrapper establishes `RequestContext` with `actorKind=system`, `requestId=job:{name}:{jobId}` so `VisitEvent`/`AuditLog` rows written by handlers carry the system actor (N7). One exception (JOBS-Q11): for a `retention-purge` job whose payload has `trigger:'manual'`, the `retention.run` `AuditLog` row carries the Admin `requestedById` as actor (`actorKind=user`); the `requestId` stays `job:{name}:{jobId}`, and a cron run is System (R35). |
| R13 | Time comes from the injected `Clock`; "today" is the IST date. Handlers never use `Date.now()` directly. |
| R14 | Handlers never import Socket.IO and never throw for business no-ops (nothing to do = success). |

### 5.3 `daily-tick`

| # | Rule |
|---|---|
| R20 | Runs every minute. Reads `Settings` through `SettingsService` at each run (cache TTL at most 60 s, invalidated at once by `settings.updated` on the same instance; R74), so Admin edits to `endOfDayTime` and `officeOpenTime` apply on the next tick, and in any case within a minute, without rescheduling. |
| R21 | Decision table (today = IST date, `isOfficeDay` = ISO weekday in `officeDays`): if `isOfficeDay` and `now >= endOfDayTime(today)` and no `JobExecution` key `eod:{today}` -> enqueue `eod-report` `{date: today}` with `singletonKey=eod:{today}`. If `isOfficeDay` and `now >= officeOpenTime(today)` and no key `carryover:{today}` -> enqueue `morning-carryover` `{date: today}` with `singletonKey=carryover:{today}`. Otherwise do nothing. |
| R22 | The pre-check of `JobExecution` keeps the dispatcher from re-enqueuing every minute after the work is done. A downtime that spans `endOfDayTime` is caught up at restart if still the same IST day; a miss across midnight is not replayed (the next morning's carry-over covers older items, W8.2). |
| R23 | `eod-report` and `morning-carryover` handlers (owned by `reporting`) wrap their body in `JobExecutionService.runOnce(key, jobName, fn)`. |
| R24 | `runOnce(key, jobName, fn)`: in one transaction, `INSERT INTO "JobExecution"(key, jobName) ON CONFLICT DO NOTHING`; if no row inserted, return `skipped`; otherwise run `fn(tx)` and commit. If `fn` throws, the transaction rolls back, so the marker disappears and a retry runs again. A concurrent second executor blocks on the unique key until the first commits, then skips. |
| R25 | Keys: `eod:{YYYY-MM-DD}` and `carryover:{YYYY-MM-DD}`; the marker is written even when the report finds no items (JOBS-Q7). With zero open items no alert is raised. Items that become open after the EOD time the same day are not alerted that day; the next office morning's carry-over picks them up (intended), and Security can still close them until midnight. |
| R26 | **Alert wording and counting** (COORD-Q8, REPORTING-Q16). Both alerts have type `eod_open_items`. EOD: `payload.kind='eod'`, title "End of day: N open items". Carry-over: `payload.kind='carryover'`, title "Carried over: N open items from earlier days". A blocked pass is counted in the EOD alert of the day it was blocked and in the carry-over alert on each later office morning until it is unblocked, never twice within the same alert. |

### 5.4 Other job schedules and triggers

| # | Rule |
|---|---|
| R30 | `retention-purge`: cron 02:00 IST; also enqueued by `POST /admin/retention/run` with `{trigger:'manual', requestedById}`. Both use `singletonKey='retention-purge'` (same key as admin's spec), so an overlapping cron and manual run collapse into one; the endpoint still answers 202 `{data:{queued:true, jobId}}` (res. R14), where `enqueue` returns the id of the new job or, when the singleton dropped the send, the id of the already queued or active job. The endpoint is rate-limited to 2 per minute per user (429 `RATE_LIMITED`, not audited; PD-R6); `POST /admin/retention/run` accepts no body keys (an extra key is 422, a missing body is `{}`; PD-R2). The handler loops batches of 500, one transaction per batch, until nothing matches (predicate in root 8, narrowed by R34). |
| R31 | Cron jobs are never configurable at runtime except through `Settings` read inside `daily-tick`; `retention-purge` (02:00) and `housekeeping` (03:00) are fixed. |
| R32 | **Housekeeping** is a runner: `HOUSEKEEPING_TASKS` (**defined in `common`**, L0, res. R4, L6) is a multi-provider token; each table-owning module contributes a task that purges only its own tables, and `jobs` only consumes the token and runs them. Contributions: `auth` -> `Session` expired or revoked > 7 days; `common` -> `IdempotencyRecord` > 24 h (registered by `common` itself, L6); `scheduling` -> `ImportBatch.rows` nulled for batches > 24 h (status `expired` if still `previewed`) and batches > 30 days deleted; `jobs` -> `JobExecution` > 60 days. The runner executes tasks sequentially, isolates their failures (one failing task does not skip the rest, but the job then fails so it retries once), and logs per-task counts. |
| R33 | pg-boss's own job archival/deletion (7-day retention) is left to its maintenance; no custom purge of `pgboss.*`. |
| R34 | **Retention skips live visits** (JOBS-Q10). In addition to the root 8 predicate, `retention-purge` skips every visit that is not in a terminal state (`inside`, `stepped_out`, or any waiting status such as `scheduled`, `arrived`, `ready`) and every visit that holds a pass. Skipped visits are not anonymised and are reported in the run summary (counts per reason plus the visit ids, ids only, no PII), which goes into the `retention.run` audit `meta` and the job log. They are picked up by a later run once terminal and released. |
| R35 | **Retention actor** (JOBS-Q11). Manual run: the actor of the `retention.run` row is the Admin who clicked (`requestedById` from the session, never from the request body). Cron run: System (R12). |
| R36 | **One audit row per run** (JOBS-Q12, AUDIT-Q1). Every executed run writes exactly one `AuditLog retention.run` row, with zero counts when nothing was eligible. The write is idempotent on a run marker `JobExecution` key `retention:{jobId}` (same `runOnce` pattern as R24): a retry of the same pg-boss job after a crash does not write a second row, while a new run (new job id) writes its own row. The `meta` is the allow-listed, non-personal set defined by `audit` (counts, trigger, skipped summary of R34). |

### 5.5 Multiple instances (O23, O24)

| # | Rule |
|---|---|
| R40 | All scheduling state is in Postgres. pg-boss elects one scheduler by its cron monitor and fires each cron slot once (singleton per slot), regardless of how many app instances run; workers fetch with `FOR UPDATE SKIP LOCKED`. Result: with a second instance, `late-check`, `daily-tick`, `eod-report` and the others still run **once** per slot, unlike an in-process scheduler (the O23 concern). |
| R41 | A job picked up twice (expiry, crash) is safe by R10; `eod-report`/`morning-carryover` additionally by `JobExecution`. |
| R42 | Per-instance state that does **not** scale transparently, and is therefore a deployment rule rather than a job rule: the `email-send` token bucket (set `SES_MAX_SEND_RATE` to the per-instance share), `localConcurrency` (per process), the `SettingsService` cache (TTL at most 60 s and invalidated by the in-process `settings.updated` event, so a second instance could run `daily-tick` on stale settings for up to that 60 s; the MVP is single-instance, JOBS-Q13), and Socket.IO (needs the Redis adapter, outside this module). |
| R43 | No leader flags, no advisory locks and no `JOBS_ENABLED` switch are added; every instance registers every handler. |
| R44 | pg-boss's schedule table is the source of truth; a deploy with changed cron expressions converges at boot through R3. |

### 5.6 Failure alerting

| # | Rule |
|---|---|
| R50 | D17 forbids e-mail alerts and `AlertType` has no job type, so failures are surfaced as **structured error logs** that infra alarms on (CloudWatch, root 10.5, O26). The wrapper logs `job.failed` (level `warn`, fields `jobName, jobId, attempt, retryLimit, willRetry, durationMs, error` with stack) on every thrown error, and `job.failed_final` (level `error`) when `willRetry=false`. |
| R51 | The `dead-letter` worker logs each dead-lettered job once as `job.dead_lettered` (level `error`) with name, id and error; it never re-enqueues. |
| R52 | `queue-monitor` is a timer (not a pg-boss job; the catalogue is unchanged) that every 60 s logs `job.queue_lag` at `warn` when the oldest `created` job of `email-send` is older than 5 minutes, and for any queue whose oldest job exceeds 5 minutes, and `job.dead_letter_growth` when dead-letter count increased. The same two measurements are exposed in `GET /api/health/ready` as `jobs.queueLagSeconds` and `jobs.deadLetterCount` (R6). With several instances it duplicates log lines, which is harmless. |
| R53 | Repeated failure detection (for example 3 `job.failed_final` of `late-check` in 5 minutes) is an alarm rule on these log lines, not application state. |
| R54 | Log fields obey the redaction rules of root 10.5; error messages from handlers must already be PII-free. |
| R55 | A failed `eod-report` loses no data: the same content is available on demand at `GET /reports/eod`; only the proactive `eod_open_items` alert is missed until the next morning's carry-over. |

### 5.7 Per-minute handler rules (handlers owned by `coordination`, decided here for the catalogue)

| # | Rule |
|---|---|
| R60 | **`late-check` scope** (JOBS-Q9, COORD-Q17). Evaluated only on office days and only for visits dated today (IST). A threshold (`slotStart` + grace) that falls after midnight never flags; a visit still unresolved at midnight is handled by end-of-day and carry-over. |
| R61 | **`passes-full-check` window** (JOBS-Q3). Runs only on office days, between `officeOpenTime` and `endOfDayTime` (IST). Outside that window no `passes_full` alert is raised. |
| R62 | **Passes-full clock** (JOBS-Q3, COORD-Q12). "Full" means 0 free passes (a blocked pass is not free). The `passesFullAlertMinutes` (1-240, default 15) clock runs from `max(stateChangedAt)` over **any** pass change (exit, block, unblock, pool change, admit). |
| R63 | **Passes-full dedupe** (JOBS-Q3). An unresolved `passes_full` alert blocks a new one, whether or not it was acknowledged: acknowledging neither resolves it nor allows a second alert. A new alert is possible only after the alert resolved (a pass became free) and the pool is full again for the full threshold. |
| R64 | **Late recompute** (JOBS-Q6). Moving a slot later (edit, pull-forward, reschedule) recomputes Late, so the flag clears when the visit is no longer late at the new slot. Raising `graceMinutes` does not clear flags already set (COORD C-7); lowering it flags on the next tick. |
| R65 | **Late after no-show undo** (COORD-Q9). Undoing a no-show keeps the Late chip and raises no new Late alert and no second `late_flagged` event. |
| R66 | Per-minute handlers read settings as in R74 (JOBS-Q4). |

### 5.8 QA tooling and timing (PD-R11, PD-R12)

| # | Rule |
|---|---|
| R70 | **Run a job now.** On QA/staging only, never production, `npm run qa:run-job -- <name>` runs any job of the catalogue immediately through the handler wrapper (system context, `JobExecution` and singleton semantics intact, cron stays registered). It refuses to run when `NODE_ENV=production`. This is separate from `runJob` (R7), which stays test-mode only. |
| R71 | **Reset a run marker.** `npm run qa:reset-job -- <name> <date>` deletes the `JobExecution` marker of that job and IST date (`eod:{date}`, `carryover:{date}`, and for retention the run marker of R36) so QA can repeat a once-a-day job. Same environment guard as R70. |
| R72 | **Related QA scripts used by the job recipes.** `npm run qa:seed -- past-visits` creates old and past-dated visits and stale states (for carry-over, retention and housekeeping data); `qa:set-clock` moves IST time forward on staging; env presets give a short idle lock and short session TTL; mail fault-injection recipient domains `fail-temp.example.test` (retryable) and `fail-perm.example.test` (permanent) drive the `email-send` retry and failure paths. All are QA/staging only. |
| R73 | **Visibility target** (PD-R12, JOBS-Q2, JOBS-Q15, SCHED-Q16). Anything driven by a job appears on screen within 2 minutes of its threshold (cron tick at most 60 s, plus processing, plus socket delivery at most 3 s): Late within 2 minutes of `slotStart` + grace (or of creating an already-late visit), `passes_full` within 2 minutes of the threshold, and the end-of-day alert by 19:32 for the default `endOfDayTime` 19:30. The first invite email is sent within 2 minutes of saving the visit, and a 100-row import is fully sent within 10 minutes. |
| R74 | **Settings freshness** (JOBS-Q4, JOBS-Q13). Every job reads settings through `SettingsService` at each run; the cache TTL is at most 60 s and is invalidated at once by `settings.updated` on the same instance. A change to grace, `passesFullAlertMinutes`, `officeOpenTime`, `endOfDayTime` or `officeDays` therefore takes effect at the next run, and always within a minute. |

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
| EOD with zero open items | No alert; marker `eod:{date}` still written; items that open later the same day are picked up by the next morning's carry-over (R25). |
| Visit slot 23:50, grace 15 | Threshold falls after midnight: never flagged by `late-check` (R60). |
| Non-office day, visit dated today with a passed slot | `late-check` does not flag; `passes-full-check` does not alert (R60, R61). |
| Slot moved later on an already-Late visit | Late is recomputed and clears if no longer late (R64); raising grace does not clear existing flags. |
| Old visit still `inside`, `stepped_out`, waiting, or holding a pass when retention runs | Skipped, not anonymised, listed in the run summary (R34). |
| Retention job retried after a crash | One `retention.run` row only (R36). Run with nothing eligible: one row with zero counts. |
| Third manual retention run within a minute by the same Admin | 429 `RATE_LIMITED`, no job, no audit row (R30). |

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
| AC19 | Given 1 200 eligible visits, when `retention-purge` is run with `runJob('retention-purge')`, then it processes batches of 500 in separate transactions through the owners' `anonymise*` methods, writes one `AuditLog retention.run` with counts, and a rerun changes nothing and writes its own `retention.run` row with zero counts (R30, R34, R36, R10, R7). |
| AC20 | Given tasks contributed through `HOUSEKEEPING_TASKS` for sessions, idempotency records, import batches and `JobExecution`, when `housekeeping` runs (via `runJob`), then rows older than the thresholds in R32 are gone, newer rows remain, and one failing task does not stop the others (R32). |
| AC21 | Given a handler that always throws, then each attempt logs `job.failed` with `willRetry`, the last logs `job.failed_final`, and the job lands in `dead-letter` where `job.dead_lettered` is logged once (R50, R51). |
| AC22 | Given `email-send` queued for > 5 minutes, then `job.queue_lag` is logged within 60 s and `/api/health/ready` shows `jobs.queueLagSeconds` (and `jobs.deadLetterCount`) without failing readiness (R52, R6). |
| AC23 | Given any job payload and any `job.*` log line in an integration run, then no e-mail, name, phone or token appears (R11, R54). |
| AC24 | Given `email-send` options, then `retryLimit=3`, `retryDelay=30`, `retryBackoff=true`, `localConcurrency=1` unless overridden by env (R4). |
| AC25 | Given a fake clock, when tests advance it and call `runJob(name)`, then handlers use the injected `Clock`, never the wall clock (R13, R7). |
| AC26 | Given `NODE_ENV=test`, then the pg-boss schedule table is empty, `runJob('late-check')` runs the handler once, and `runJob` throws when `NODE_ENV=production` (R7; resolution R15). |
| AC27 | Given QA/staging, when `npm run qa:run-job -- <name>` runs, then the job executes once through the wrapper; `npm run qa:reset-job -- <name> <date>` removes that day's marker so the job can run again; both scripts refuse in production (R70, R71). |
| AC28 | Given a visit dated today on an office day, when `slotStart` + grace passes, then Late and the `visit_late` alert show within 2 minutes; a visit whose threshold is after midnight, or any visit on a non-office day, is never flagged (R60, R73). |
| AC29 | Given the pool is full for `passesFullAlertMinutes` on an office day between open and EOD time, then one `passes_full` alert shows within 2 minutes of the threshold; acknowledging it creates no second alert; outside the window or on a non-office day none is raised (R61-R63, R73). |
| AC30 | Given an already-Late visit whose slot is moved so it is no longer late, then Late clears; raising grace leaves existing flags (R64). |
| AC31 | Given EOD with open items, then the alert title is "End of day: N open items" with `kind='eod'`; given carry-over, then "Carried over: N open items from earlier days" with `kind='carryover'`; a blocked pass is counted once per alert (R26). |
| AC32 | Given a retention run with an old `inside`, `stepped_out`, waiting or pass-holding visit, then that visit is not anonymised and appears in the run summary; the `retention.run` row exists even with zero counts, names the Admin as actor for a manual run and System for cron, and a crash retry writes no second row (R34-R36). |
| AC33 | Given `GET /api/health/ready`, then the pg-boss details contain `jobs.queueLagSeconds` and `jobs.deadLetterCount` (R6). |

## 10. Out of scope

- Business logic of every job (owned by `invites`, `coordination`, `reporting`, `admin`).
- Socket.IO delivery, in-app alerts for job failure (no `AlertType`; D17).
- A job-management UI or REST API (list, cancel, replay) and manual re-run of `eod-report` through the product (the QA scripts of R70-R72 are staging tooling, not product). Job failures have no UI in the MVP (JOBS-Q5).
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
| G10 | Resolved: JOBS-Q1 (PD-R11). QA triggers any job on staging with `qa:run-job`, resets markers with `qa:reset-job` (R70-R72); `runJob` stays test-only. Closes the "no QA way to run a job" gap. |
| G11 | Resolved: JOBS-Q2, JOBS-Q15 (PD-R12). Job-driven effects visible within 2 minutes; EOD alert by 19:32; first invite email within 2 minutes; 100-row import within 10 minutes (R73). |
| G12 | Resolved: JOBS-Q3, COORD-Q12. `passes-full-check` window, dedupe of acknowledged alerts, clock over any pass change, setting location (R61-R63, 4.1). |
| G13 | Resolved: JOBS-Q4, JOBS-Q13. All jobs read settings at each run, cache TTL at most 60 s; MVP single-instance (R20, R42, R74). Supersedes the "fresh only for `daily-tick`" reading of R20. |
| G14 | Resolved: JOBS-Q5. Failures visible in logs and in `/api/health/ready` as `jobs.queueLagSeconds` and `jobs.deadLetterCount`; no job UI (R6, R52). |
| G15 | Resolved: JOBS-Q6, JOBS-Q9, COORD-Q17, COORD-Q9. Late recompute on slot move, office-day and today-only scope, no flag across midnight (R60, R64, R65). |
| G16 | Resolved: JOBS-Q7, JOBS-Q8, COORD-Q8, REPORTING-Q16. Zero-item EOD writes the marker only; wording and counting of EOD vs carry-over alerts (R25, R26, 4.3). |
| G17 | Resolved: JOBS-Q10, JOBS-Q11, JOBS-Q12, AUDIT-Q1. Retention skips live and pass-holding visits, manual run actor is the Admin, one audit row per executed run even with zero counts, idempotent on the run marker (R12, R34-R36). Overrides the root 8 predicate where it lacked the terminal-state guard. |
| G18 | Resolved: JOBS-Q14. `passesFullAlertMinutes` is edited in Admin -> Settings -> "Alerts & operations" (frontend admin spec; named in 4.1). |
| G19 | Resolved: PD-R2, PD-R6. `POST /admin/retention/run` takes no body keys (422 on extras), 2 per minute per user (429, not audited) (R30). |
