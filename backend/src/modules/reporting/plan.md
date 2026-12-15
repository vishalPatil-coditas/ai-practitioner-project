# reporting: module plan

**Layer:** L5 (read models) · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) tasks B16, B17 · **Screens:** [dashboard design](../../../../frontend/src/features/dashboard/design.html), [reports design](../../../../frontend/src/features/reports/design.html)
**Status:** Built (B16, B17, 2026-12-13; wired in B20). Open items are in `tasks.md`.

## 1. Scope

Answers "what is the state" and "what happened". It never changes visit, pass or unscheduled data. It covers:
- The live dashboard snapshot and counters.
- History with filters, metrics, and audited CSV exports.
- The end-of-day report and the `eod-report` / `morning-carryover` jobs.
- `LiveReadService`: the DTO facade `realtime` reads through.

## 2. Boundaries

| | |
|---|---|
| Owns | No tables. Writes only export audit rows, `JobExecution` markers, and alerts via `AlertsService.raise` |
| Imports | `common`, `config`, `database`, `audit`, `jobs`, `scheduling` (mapper, query), `gate` (`PassQueryService`, `UnscheduledService` reads, `toGateVisitDto`), `coordination` (`AlertsService`), `auth`/`users` (names) |
| Imported by | `realtime` (`DashboardQueryService.counters`, `LiveReadService`) |
| Never | writes another module's table; imports `invites`, `admin`, `realtime` |

The module may run read-only SQL across tables for aggregates (resolution R4).

## 3. How it is built

| File | Responsibility |
|---|---|
| `services/dashboard-query.service.ts` | Counters in one `FILTER` statement (the identity is property-checked); snapshot with weak ETag/304; past and future days read-only |
| `services/live-read.service.ts` | `visitsByIds` (≤ 8 queries for 500 ids), DTOs for realtime |
| `services/history.service.ts` | Filters, literal `q` via `escapeLike`, sort allow-list with NULLs last, paging |
| `services/metrics.service.ts` | SQL aggregates, wait and inside samples, rates (`null` when the denominator is 0), peak concurrency |
| `services/export.service.ts`, `csv.ts` | CSV with BOM and CRLF, formula-injection guard, IST timestamps; audit row before streaming; 6/min shared bucket, 2 concurrent |
| `services/eod.service.ts` | EOD sections by role (Security: today only) |
| `repositories/` | Read-only SQL for aggregates |
| `jobs/eod.jobs.ts` | `eod-report`, `morning-carryover` (markers, counted alerts) |
| `controllers/dashboard.controller.ts`, `reports.controller.ts` | Routes per SPEC §4 |

## 4. Rulings made during the build

- A blocked pass appears once: in `carriedOver` if it was blocked before day D, otherwise in `passesBlocked` (plan decision 11).
- `eod-report` writes its `JobExecution` marker last. An EOD run with zero items writes the marker only.
- Prisma `contains` does not escape `%`/`_`, so `escapeLike` was added and applied across modules.

## 5. Tests

- Integration: `backend/test/integration/reporting/dashboard.int-spec.ts` (6 tests) and `reports.int-spec.ts` (9 tests).
- End to end: `full-day.e2e-spec.ts` (dashboard, metrics, EOD).

## 6. Risks and open points

- The past-day metrics LRU cache and its invalidation on Admin correction or anonymisation (P-12, P-34, PD5) are not built. Every past-day metrics request recomputes, which is correct but slower.
- Performance budgets (`EXPLAIN` plans, P-26/P-27) have not been checked against production-sized data.
- The frontend has not built the EOD page: today it offers only the EOD CSV (see frontend reports tasks).

## 7. Changing this module

A new metric needs two things: its formula in SPEC (canonical) and a seeded integration test with known numbers. A new export needs the audit row before streaming, the formula guard, and the shared throttle bucket. Run `npm run test:int -- reporting`.
