# coordination: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- coordination && npm run lint:deps`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| CO-1 | Ready flag mark and clear | B14 | [x] | `coordination.int-spec.ts` |
| CO-2 | `late-check` job (office days, today only, one transaction) | B14 | [x] | `coordination.int-spec.ts` |
| CO-3 | No-show confirm and undo with precedence rules | B14 | [x] | `coordination.int-spec.ts` |
| CO-4 | Pull-forward suggestions and apply | B14 | [x] | `coordination.int-spec.ts`; Playwright Flow B |
| CO-5 | Contact notes (version bump, anonymised shown as `[removed]`) | B14 | [x] | `coordination.int-spec.ts` |
| CO-6 | `AlertsService`: dedupe, resolve, ack single/bulk/filter, list, summary | B15 | [x] | `alerts.int-spec.ts` |
| CO-7 | Alert listeners per C-34; `passes-full-check`; `alerts-reconcile` | B15 | [x] | `alerts.int-spec.ts` |
| CO-8 | Unscheduled matches and resolve (add, link ×3, turn away) | B15 | [x] | `alerts.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| CO-9 | Update SPEC §11 item 3: reconcile already back-fills `visit_late`/`visit_arrived` | — | [ ] | Spec text only; code does it (`alert-jobs.ts`) |

Frontend work for this module (contact notes UI, full resolution dialog) is tracked in [frontend coordination tasks](../../../../frontend/src/features/coordination/tasks.md).

## Adding a task

Next free ID is `CO-10`.
