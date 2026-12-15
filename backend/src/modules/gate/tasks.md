# gate: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- gate && npm run lint:deps`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| GATE-1 | `PassService` with pool lock, allocate, release, block, unblock, sync | B12 | [x] | `pass-admit.int-spec.ts` |
| GATE-2 | Atomic admit, exit, step-out with lock order and rollback | B12 | [x] | `pass-admit.int-spec.ts` (RF1) |
| GATE-3 | Scan (full or bare token, QR error details), search, match | B13 | [x] | `gate-api.int-spec.ts` |
| GATE-4 | Snapshot with weak ETag, tabs, Security-safe `GateVisitDTO` | B13 | [x] | `gate-api.int-spec.ts` |
| GATE-5 | Arrive, left-before-admit, close-open (T14 rules) | B13 | [x] | `gate-api.int-spec.ts` |
| GATE-6 | Passes list and block | B13 | [x] | `gate-api.int-spec.ts` |
| GATE-7 | Unscheduled arrivals: record, dedupe, `ALREADY_SCHEDULED_TODAY`, list scope, `markResolved` | B13 | [x] | `gate-api.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| GATE-8 | k6 admit-storm smoke (N3) | staging | [ ] | Deferred in B20; RELEASE_CHECKLIST §2 |
| GATE-9 | Measure scan → arrived on a mid-range tablet (N2 ≤ 5 s) | device | [ ] | Desktop Playwright is well under 1.5 s |
| GATE-10 | Root spec: name `toGateVisitDto` in gate's export list; drop `QR_INVALIDATED{anonymised}` | — | [ ] | Spec text only (SPEC §11 items 1, 9) |

## Adding a task

Next free ID is `GATE-11`.
