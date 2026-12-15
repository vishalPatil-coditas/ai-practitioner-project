# gate (frontend): tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd frontend && npm run typecheck && npm run lint && npm test` (plus `npm run test:e2e` with the app running)

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| FGATE-1 | Gate shell: big pass counter, live indicator, lock, switch user | F8 | [x] | Playwright Flow A |
| FGATE-2 | Scan (camera BarcodeDetector + typed fallback), unknown-QR card | F11 | [x] | `camera.spec.ts`, Flow A |
| FGATE-3 | Search and four tabs; search refreshes after actions | F8, PR #2 | [x] | Flow A; commit 60fab7d |
| FGATE-4 | Arrive, admit with pass picker, exit/step-out with pass outcome, left before admit | F8 | [x] | Flow A, Flow B (gate side) |
| FGATE-5 | Record walk-in (cannot admit) | F8 | [x] | `GatePage.tsx` |
| FGATE-6 | Offline banner and all actions disabled | F11 | [x] | Playwright offline test |
| FGATE-7 | Sort by real slot time | PR #3 | [x] | commit 6c046a1 |

## Open

| ID | Task | Spec AC | Depends on | Status | Notes |
|---|---|---|---|---|---|
| FGATE-8 | Split into SPEC §4 components and hooks (no behaviour change) | — | FAUTH-5 | [ ] | Keep e2e green |
| FGATE-9 | `ScanProblemCard` variants: wrong date, cancelled, replaced; prefilled walk-in form | 2, 3, 17, 21 | FGATE-8 | [ ] | Verify which exist today |
| FGATE-10 | `MatchSuggestions` in the walk-in form (pick ⇒ normal arrive card) | 12 | FGATE-8 | [ ] | |
| FGATE-11 | `PendingUnscheduledSheet` | 28 | FGATE-8 | [ ] | |
| FGATE-12 | `PassesSheet` + `BlockPassDialog` (hook already exists) | 9 | FGATE-8 | [ ] | |
| FGATE-13 | `EndOfDaySheet` + `CloseOpenDialog` (today only, outcome rules) | 16, 18, 19 | FGATE-8 | [ ] | |
| FGATE-14 | `BackEntryTimeField` on all five actions (E11) | SPEC §5 | FGATE-8 | [ ] | Backend rule exists (SCH-5) |
| FGATE-15 | Cancelled/rescheduled `visit.upsert` removes the row; open card shows the state | 24 | FGATE-8 | [ ] | |
| FGATE-16 | Chip "Updating every 3 s" when the socket drops but REST works | 25 | — | [ ] | |
| FGATE-17 | 429 on scan/search keeps typed text and open card | 27 | — | [ ] | |
| FGATE-18 | Real QR on a tablet; scan → arrived timing (N2) | 1 | device | [ ] | RELEASE_CHECKLIST §4 |
| FGATE-19 | Design review follow-ups (PR #7 UX/UI): success, stepped-out, no-show, cancelled and race card states; step-out outcome sheet; back-entry entry point; walk-ins header button; move "Record unscheduled arrival" out of the card; Block dialog without default + note hint; camera, search, empty, chip states; sample data counts | review | — | [ ] | UX/UI review of design.html, 2026-12-15 |

## Adding a task

Next free ID is `FGATE-20`.
