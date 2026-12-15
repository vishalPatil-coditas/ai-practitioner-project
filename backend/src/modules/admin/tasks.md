# admin: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- admin`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| ADM-1 | Settings public and admin GET/PUT (strict body, bounds, If-Match order, no-op) | B18 | [x] | `admin.int-spec.ts` |
| ADM-2 | Pass-number sync under the pool lock on settings save | B18 | [x] | `admin.int-spec.ts` |
| ADM-3 | Audit viewer endpoint over `AuditQueryService` | B18 | [x] | `admin.int-spec.ts` |
| ADM-4 | Visit corrections (invariant-based subset) | B18 | [x] | `admin.int-spec.ts` |
| ADM-5 | Pass unblock | B18 | [x] | `admin.int-spec.ts` |
| ADM-6 | On-request anonymisation across owners | B18 | [x] | `admin.int-spec.ts` |
| ADM-7 | Retention purge (cron and manual 202), one `retention.run` row, idempotent | B18 | [x] | `admin.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| ADM-8 | Signal `reporting` to invalidate past-day metrics on correction/anonymise (PD5) | REP-8 | [ ] | SPEC §11 gap |
| ADM-9 | Specify and build correction matrix cells T-A…T-E | product owner | [!] | Needs a decision; rule 24 marks them TBD |
| ADM-10 | Retention dry run on production-shaped data | staging copy | [!] | RELEASE_CHECKLIST §5 |
| ADM-11 | Root `backend/SPEC.md` §6.6: correcting a `rescheduled` visit is 422 `CORRECTION_INVALID` | — | [ ] | Spec text only (ADMIN-Q1) |

## Adding a task

Next free ID is `ADM-12`.
