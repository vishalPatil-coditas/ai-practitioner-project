# jobs: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- jobs`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| JOB-1 | pg-boss provider, registry, `enqueue`, `runJob` | B8 | [x] | `jobs.int-spec.ts` |
| JOB-2 | Cron table checked against handlers at boot | B8/B20 | [x] | App boot in B20 |
| JOB-3 | Handler wrapper (system context, failure logs) and dead-letter worker | B8 | [x] | `jobs.int-spec.ts` |
| JOB-4 | `JobExecutionService.runOnce` idempotency markers | B8 | [x] | `jobs.int-spec.ts` |
| JOB-5 | `daily-tick` and `housekeeping` runner (`HOUSEKEEPING_TASKS`) | B8 | [x] | `jobs.int-spec.ts` |
| JOB-6 | `pgboss` health contributor in `/api/health/ready` | B8 | [x] | `jobs.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| JOB-7 | Real `queueLagSeconds` (age of the oldest `created` job) in `stats()` | — | [ ] | Stub returns 0 (`jobs.service.ts`); R6, JOBS-Q5 |
| JOB-8 | 60 s queue-monitor timer with `job.queue_lag` / `job.failed_final` logs | JOB-7 | [ ] | R50–R53, gap G3 |
| JOB-9 | QA tooling: `qa:run-job`, `qa:reset-job` scripts, staging only (PD1) | — | [ ] | R70–R72; refuse to run in production |

## Adding a task

Next free ID is `JOB-10`.
