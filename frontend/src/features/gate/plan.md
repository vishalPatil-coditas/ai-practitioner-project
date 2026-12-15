# gate (frontend): feature plan

**Contract:** [SPEC.md](SPEC.md) · **Design:** [design.html](design.html) (also `layout.html#s-gate`, `#s-lock`) · **Work items:** [tasks.md](tasks.md)
**QA suite:** [backend gate test-cases](../../../../backend/src/modules/gate/test-cases.md) (Security tablet `/gate`, UI and API)
**Backend:** [gate module](../../../../backend/src/modules/gate/plan.md) · **Global plan:** [plan.md](../../../../plan.md) tasks F8, F11
**Status:** Core flow built and tested end to end (F8, F11): scan, search, arrive, admit with pass, exit or step out with pass outcome, left before admit, walk-in, lock, offline. End of day, the passes sheet, back-entry and walk-in match suggestions are not built yet.

## 1. Scope

The Security guard's single screen on the shared gate tablet (PWA). The guard scans or searches, then in at most 2 taps records arrive, admit (pass number), exit (pass outcome), step out, or left before admit. The guard also records walk-ins, watches the Ready queue and pass counter, and closes today's open items at end of day. Security never schedules, marks Ready, or admits a walk-in.

## 2. Spec versus build

| Spec | Built today (`GatePage.tsx`, 279 lines) | Gap |
|---|---|---|
| Header with big `PassCounter`, connection chip, End of day, Lock | Pass counter, live indicator, Lock, Switch | No End of day button |
| `QrScannerSheet` (camera + hardware scanner + typed) | Camera (BarcodeDetector) with typed fallback | — (real-QR tablet test open) |
| Search, four tabs, `GateVisitRow`, `VisitResultCard` with server `actions[]` and `admitBlockedReason` | Built | — |
| `ScanProblemCard` variants (wrong date, cancelled, replaced, unknown) with prefilled walk-in | Unknown-QR card tested in Playwright | Check the other variants (AC 2, 3, 17, 20, 21) |
| `PassPickerSheet`, `ExitOutcomeSheet` | Built | — |
| `UnscheduledArrivalSheet` with `MatchSuggestions` (pick a match → normal arrive card) | Walk-in form (name, phone, note) | No match suggestions (AC 12) |
| `PendingUnscheduledSheet` (walk-ins waiting for TA) | Not built | Missing (AC 28) |
| `PassesSheet` + `BlockPassDialog` | `useBlockPass` hook exists; no UI | Missing (AC 9: blocked pass visible) |
| `EndOfDaySheet` + `CloseOpenDialog` (today, `passOutcome` rules) | Not built | Missing (AC 16, 18, 19) |
| `BackEntryTimeField` (paper-log time, > 60 s ⇒ back-entered) | Not built | Missing (E11, RELEASE_CHECKLIST) |
| Lock screen | In `GatePage` | Moves to `features/auth` (FAUTH-5) |
| Offline: banner "Offline: use paper log", everything disabled | Built and tested | — |

## 3. Approach for the remaining work

1. Split `GatePage` into the SPEC §4 components and hooks (`useScanFlow`, `useGateTabs`, `useGateActionsEnabled`) with no behaviour change. Flow A, camera and offline Playwright tests stay green.
2. Add `PassesSheet` with block, `PendingUnscheduledSheet`, and match suggestions in the walk-in form.
3. Add `EndOfDaySheet` with `CloseOpenDialog` (pass outcome required for Inside, hidden for Stepped out).
4. Add `BackEntryTimeField` to arrive, admit, exit, step-out and left-before-admit (all five actions).
5. Extend Playwright: end of day, block pass, walk-in match.

## 4. Rules that must not regress

- ≥ 48 px targets, ≥ 64 px primary, 72 px rows, 96 px scan button (`.gate-ui`).
- No optimistic status: buttons show "Admitting…" and the card refreshes from the server.
- Security sees only `..last4` of scheduled candidates' phones; walk-ins show the name and phone as entered.
- Offline means a hard block with no queueing.

## 5. Verify

`cd frontend && npm run typecheck && npm run lint && npm test && npm run test:e2e -- flow-a camera pwa` (the app must be running). Then run the `ui-reviewer` and `ux-reviewer` agents.
