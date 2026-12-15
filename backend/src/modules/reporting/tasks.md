# reporting: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- reporting`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| REP-1 | Dashboard counters and snapshot (weak ETag/304, date range rules) | B16 | [x] | `dashboard.int-spec.ts` |
| REP-2 | `LiveReadService.visitsByIds` for realtime | B16 | [x] | `dashboard.int-spec.ts` |
| REP-3 | Snapshot carries alerts from `AlertsService` | B15 | [x] | `alerts.int-spec.ts` |
| REP-4 | History with filters, literal `q`, sort allow-list, paging | B17 | [x] | `reports.int-spec.ts` |
| REP-5 | Metrics (aggregates, rates, peak concurrency) | B17 | [x] | `reports.int-spec.ts` |
| REP-6 | CSV exports (BOM, CRLF, injection guard, audit first, 6/min, 2 concurrent) | B17 | [x] | `reports.int-spec.ts` |
| REP-7 | EOD report by role; `eod-report` and `morning-carryover` jobs | B17 | [x] | `reports.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| REP-8 | Past-day metrics LRU cache (P-12) | — | [ ] | Deferred in B17 |
| REP-9 | Invalidate the cache on Admin correction or anonymisation (PD5, P-34) | REP-8, ADM-8 | [ ] | Decide the signal: service call or domain event (SPEC §11 item 12) |
| REP-10 | `EXPLAIN` / performance budgets on production-sized data (P-26, P-27) | staging data | [ ] | With H1 |

## Adding a task

Next free ID is `REP-11`.
