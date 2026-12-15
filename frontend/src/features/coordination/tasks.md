# coordination (frontend): tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd frontend && npm run typecheck && npm run lint && npm test` (plus `npm run test:e2e -- flow-b` with the app running)

## Done (built inline in the dashboard)

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| FCO-D1 | Mark/unmark Ready | F7 | [x] | Playwright Flow A |
| FCO-D2 | Confirm no-show (Late only) and undo with reason (Sheet) | F7/F11 | [x] | Playwright Flow B |
| FCO-D3 | Pull-forward suggestions sheet with slot-time picker | F11 | [x] | Playwright Flow B |
| FCO-D4 | Alerts panel with acknowledge and acknowledge all | F7 | [x] | Playwright Flow B |
| FCO-D5 | Unscheduled arrival resolve sheet (matches, resolve) | F7 | [x] | `DashboardPage.tsx` |

## Open

| ID | Task | Spec AC | Depends on | Status | Notes |
|---|---|---|---|---|---|
| FCO-1 | Move the inline controls into `features/coordination` with `index.ts` exports exactly per SPEC §3.2; wire in `app/routes/DashboardRoute.tsx` | 16 | — | [ ] | No behaviour change; Flow B stays green |
| FCO-2 | `VisitContactNotes` and `ContactNoteDialog` (outcome, ETA 1–480, `[removed]` when anonymised) | 7, 19, 24 | FCO-1, FDASH-7 | [ ] | API ready (CO-5) |
| FCO-3 | Alerts panel: type filter, "Acknowledge all" with the server count, "Acknowledged by …" live | 11, 12 | FCO-1 | [ ] | |
| FCO-4 | `AlertsListener` in `StaffLayout`: one toast and one sound per alert id; none on resync | 10, 13, 14 | FCO-1 | [ ] | Not built today; licensed `alert.mp3` is a release blocker |
| FCO-5 | Resolution dialog: other-date link warning, `add_to_today` body shape, 404 message | 8, 18, 25 | FCO-1 | [ ] | |
| FCO-6 | Pull-forward: disabled reason for not-earlier slots, `INVALID_TRANSITION` toast and refetch | 20, 21 | FCO-1 | [ ] | |
| FCO-7 | `useVisitPermissions` and Zod schemas with Vitest | 2, 15, 22 | FCO-1 | [ ] | |
| FCO-8 | Alert titles for `pass_not_returned` and `eod_open_items` (eod vs carry-over) | 17, 23 | FCO-3 | [ ] | |
| FCO-9 | Design review follow-ups (PR #7): all three resolve-walk-in tabs, named Turn away confirm; six spec contact outcomes; pull-forward invite checkbox, errors, success toast, outline row buttons; alerts filter, Open/History, sound toggle, empty state, aria-live | review | — | [ ] | UX/UI review of design.html, 2026-12-15 |

## Adding a task

Next free ID is `FCO-10`.
