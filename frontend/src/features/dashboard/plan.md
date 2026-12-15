# dashboard (frontend): feature plan

**Contract:** [SPEC.md](SPEC.md) · **Design:** [design.html](design.html) (also `layout.html#s-dashboard`) · **Work items:** [tasks.md](tasks.md)
**QA suite:** [backend reporting test-cases](../../../../backend/src/modules/reporting/test-cases.md) (dashboard sections) and [realtime test-cases](../../../../backend/src/modules/realtime/test-cases.md)
**Backend:** [reporting](../../../../backend/src/modules/reporting/plan.md), [realtime](../../../../backend/src/modules/realtime/plan.md) · **Global plan:** [plan.md](../../../../plan.md) task F7
**Status:** Basic version built (F7, 2026-12-13). Coordination actions are inlined instead of passed as slots. The details drawer and the polling fallback chip are not built.

## 1. Scope

The read-mostly live view for TA and Admin. It owns the snapshot, counters, table, filters, timers and date switching. It owns no TA decisions: those belong to the `coordination` feature and are composed in by the app layer (SPEC §3.2).

## 2. Spec versus build

| Spec | Built today (`DashboardPage.tsx`, 253 lines) | Gap |
|---|---|---|
| Counters, passes pill, table sorted by slot, live timers | Built; sorted by real slot time (PR #3) | — |
| Filters `req`, `status`, `q` and `date` in the URL | `date` in the URL with a prev/next/today stepper. Status and search are local state, so a reload loses them. No requirement filter | Missing (AC 7, 18) |
| `panel=alerts` opens the alerts panel | Panel open by default; `panel=off` closes it | Invert to match SPEC §3 and the bell link |
| Past day read-only with banner, no subscription | Read-only label; actions hidden | Check that no subscription opens (AC 10, 15) |
| `DashboardSlots` composition, no coordination import | Ready, no-show, undo, pull-forward, unscheduled resolution and alerts are written **inside** `DashboardPage` | Deviation: extract into `features/coordination` and wire via `app/routes/DashboardRoute.tsx` |
| `VisitDetailsDrawer` with timeline and `renderDrawerExtras` (contact notes) | Not built | Missing |
| `LiveStatusChip` "Live / Reconnecting… / Updating every 3 s / Offline" with 3 s polling fallback | 60 s refetch interval plus socket | Missing polling fallback and exact copy (AC 9, 23) |
| Invalid `?date=` falls back to today and rewrites the URL | Regex check only (garbage → today, URL not rewritten) | Small gap (AC 20) |

## 3. Approach for the remaining work

1. Introduce `features/dashboard/types.ts` (`DashboardSlots`) and an `index.ts`.
2. Move every coordination control out (tracked as FCO-1 in coordination tasks). The dashboard only renders slots.
3. Build `VisitDetailsDrawer` (`/visits/:id/events` timeline) with the drawer-extras slot.
4. Add `LiveStatusChip` with the polling fallback. Patch caches only through `services/liveCache.ts`.
5. Add Vitest tests for the filter, URL-param and timer hooks.

## 4. Rules that must not regress

- Counter identity: arrived = waiting + inside + stepped out + left.
- Updates in place within 3 s; no older `version` overwrites a newer one.
- Past or future day: passes pill shows `—`, no alerts panel, no actions.

## 5. Verify

`cd frontend && npm run typecheck && npm run lint && npm test && npm run test:e2e -- flow-b axe-staff`. Then run the `ui-reviewer` and `ux-reviewer` agents.
