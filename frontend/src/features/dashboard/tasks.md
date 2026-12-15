# dashboard (frontend): tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd frontend && npm run typecheck && npm run lint && npm test` (plus `npm run test:e2e` with the app running)

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| FDASH-1 | Snapshot, counter strip, passes pill, visit table with live timers | F7 | [x] | `DashboardPage.tsx`; axe test |
| FDASH-2 | Date stepper (prev/today/next), past day read-only | F7 | [x] | `DashboardPage.tsx` |
| FDASH-3 | Status and search filters (local state) | F7 | [x] | `DashboardPage.tsx`; URL sync is FDASH-9 |
| FDASH-4 | Sort by real slot time | PR #3 | [x] | commit 6c046a1 |
| FDASH-5 | Live cache patching via socket (`services/liveCache.ts`) | F2/F7 | [x] | `liveCache.test.ts` |

## Open

| ID | Task | Spec AC | Depends on | Status | Notes |
|---|---|---|---|---|---|
| FDASH-6 | `DashboardSlots` type, `index.ts`; `DashboardPage` imports nothing from coordination | 12, 14 | FCO-1 | [ ] | Composition contract SPEC §3.2 |
| FDASH-7 | `VisitDetailsDrawer` with event timeline and `renderDrawerExtras` slot | SPEC §5 | FDASH-6 | [ ] | |
| FDASH-8 | `LiveStatusChip` with exact copy and 3 s polling fallback when the socket drops | 9, 23 | — | [ ] | |
| FDASH-9 | `req`, `status`, `q` in the URL (survive reload); requirement filter; "Showing x of y" (walk-ins excluded, cancelled hidden under `all`) | 7, 18, 19 | — | [ ] | |
| FDASH-13 | `panel=alerts` opens the panel (today only); closing removes the param | 14, 17 | FDASH-6 | [ ] | Today the default is open and `panel=off` closes |
| FDASH-10 | Invalid `?date=` rewrites the URL to today; no subscription on past/future dates | 10, 15, 20 | — | [ ] | |
| FDASH-11 | `focus=<visitId>` scroll and 2 s pulse, then removed from the URL | SPEC §3 | FDASH-7 | [ ] | Used by alerts "Open visit" |
| FDASH-12 | Vitest for `useDashboardParams`, `useVisitFilters`, `useVisitTimers` | 8, 11, 21 | FDASH-6 | [ ] | |
| FDASH-14 | Design review follow-ups (PR #7): masked phone under names; one offline copy set (design.md wins) with disabled actions shown; selected tile, no-match, future day, rollover, chips; past-day banner text; consistent sample data; skeleton/empty classes in ui.css | review | — | [ ] | UX/UI review of design.html, 2026-12-15 |

## Adding a task

Next free ID is `FDASH-15`.
