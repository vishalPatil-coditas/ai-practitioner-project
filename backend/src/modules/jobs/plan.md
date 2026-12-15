# jobs: module plan

**Layer:** L1 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) task B8 · **Screens:** none (no UI and no REST endpoint of its own)
**Status:** Built (B8, 2026-12-13; wired into `AppModule` in B20). Open items are in `tasks.md`.

## 1. Scope

pg-boss lifecycle, the job registry owners use (`register`, `enqueue`, `schedule`), the central cron table, `JobExecution` idempotency (`runOnce`), failure observability (logs, dead-letter queue), the housekeeping runner, and the two catalogue jobs it owns: `daily-tick` and `housekeeping`.

## 2. Boundaries

| | |
|---|---|
| Owns | `JobExecution`; pg-boss schema `pgboss` |
| Imports | `common`, `config`, `database`, `pg-boss` |
| Imported by | `invites`, `coordination`, `reporting`, `admin` (register handlers) |
| Never | imports any feature module or `audit`. Handlers live in their owners and are registered into `jobs` |

## 3. How it is built

| File | Responsibility |
|---|---|
| `services/boss.provider.ts` | pg-boss 10.4 with its own pool, schema `pgboss`, graceful stop |
| `services/jobs.service.ts` | `register`, `enqueue`, `runJob` (test helper), `stats()` for health |
| `services/handler-wrapper.ts` | System `RequestContext` (`job:<name>:<id>`), failure logs |
| `services/job-execution.service.ts` | `runOnce(key, fn)`: per-run markers |
| `schedules.ts` | Cron table; the app checks it against registered handlers at boot |
| `jobs/daily-tick.job.ts`, `jobs/housekeeping.job.ts` | Catalogue jobs owned here |
| `jobs.constants.ts` | Queue names, retry defaults |

## 4. Rulings made during the build

- `findOpenJob` returns the live job id for coalesced singleton sends.
- No cron runs in `NODE_ENV=test`; tests call `runJob(name)`.
- Boot fails if a scheduled job has no registered handler, so wiring had to wait for B20.

## 5. Tests

- Integration: `backend/test/integration/jobs/jobs.int-spec.ts` (10 tests, including real processing and dead-letter).

## 6. Risks and open points

- `stats().queueLagSeconds` always returns 0 (a stub). `/api/health/ready` therefore cannot show a stuck queue (JOBS-Q5).
- The 60 s queue-monitor timer and the `job.queue_lag` log (R50–R53) are not built.
- QA tooling `qa:run-job` / `qa:reset-job` (PD1) is not built, so QA cannot trigger a job on staging.

## 7. Changing this module

A new scheduled job takes four steps:
1. The owner module writes the handler and registers it.
2. Add the cron line to `schedules.ts` and the root catalogue in `backend/SPEC.md` §8.
3. Wrap side effects in `runOnce`.
4. Add an integration test using `runJob`.

Run `npm run test:int -- jobs` plus the owner's suite.
