# coordination (frontend): feature plan

**Contract:** [SPEC.md](SPEC.md) · **Design:** [design.html](design.html) · **Work items:** [tasks.md](tasks.md)
**QA suite:** [backend coordination test-cases](../../../../backend/src/modules/coordination/test-cases.md) (covers the dashboard and the alerts panel, UI and API)
**Backend:** [coordination module](../../../../backend/src/modules/coordination/plan.md) · **Global plan:** [plan.md](../../../../plan.md) task F7
**Status:** Partly built, but in the wrong place. The working controls live inside `features/dashboard/DashboardPage.tsx`, and this folder has no code yet.

## 1. Scope

Everything TA and Admin **do** about the live day:
- Mark and unmark Ready.
- Confirm no-show (only when Late) and undo it with a reason.
- Pull-forward suggestions and apply.
- Contact notes.
- Resolving unscheduled arrivals.
- The alerts panel, plus the headless `AlertsListener` (toast and sound once).

The feature has no route. It exports panels and dialogs that the app layer composes into `/dashboard` (SPEC §3.2).

## 2. Spec versus build

| Spec export / component | Built today | Gap |
|---|---|---|
| `VisitRowActions` (Ready toggle, No-show dialog, Undo, Pull-forward drawer) | Inline in `DashboardPage` using `hooks/useData.ts` (`useSetReady`, `useNoShow`, `useUndoNoShow`, `usePullSuggestions`, `usePullForward`) | Move here as components |
| `AlertsPanel` (list, ack single/all, filters, `passes_full` pinned) | Inline panel in `DashboardPage` (`useAckAlert`, `useAckAll`) | Move here; add filter and "ack all by filter" count dialog (AC 12) |
| `AlertsListener` (toast + sound once per alert, mounted in `StaffLayout`) | Bell with the unacknowledged count in `StaffLayout`; **no toast and no sound** anywhere in the app | Missing (AC 10, 13, 14); needs the licensed `alert.mp3` |
| `PendingUnscheduledStrip` + `UnscheduledResolutionDialog` (add / link / turn away) | Inline "Resolve" sheet in `DashboardPage` | Move; check the other-date link warning (AC 8) |
| `VisitContactNotes` + `ContactNoteDialog` | **Not built** | Missing (AC 7, 19, 24) |
| `useVisitPermissions` (which actions per status/date) | Inline conditions | Extract |

## 3. Approach for the remaining work

1. **Refactor first, with no behaviour change (FCO-1).** Create `features/coordination/{index.ts,api.ts,schemas.ts,components/,hooks/}` and move the inline controls. Wire them through `app/routes/DashboardRoute.tsx`. Playwright Flow B must stay green.
2. Build contact notes: the dialog with outcome and ETA (1–480 min), the list in the dashboard drawer, and `[removed]` for anonymised candidates.
3. Complete the alerts panel (type filter, ack-all-by-filter with the server count, "Acknowledged by …" live) and the resolution dialog warnings.
4. Add Vitest tests for `useVisitPermissions` and the Zod schemas.

## 4. Rules that must not regress

- "Confirm no-show" only for Late visits today. Undo needs a reason of at least 5 characters.
- Pull-forward defaults to now rounded up to 5 minutes, never the vacated slot.
- Sound and toast play once per alert id, never for alerts found on snapshot or reconnect.
- Security never sees any of these controls.

## 5. Verify

`cd frontend && npm run typecheck && npm run lint && npm test && npm run test:e2e -- flow-b`. Then run the `ui-reviewer`, `ux-reviewer` and `code-reviewer` agents.
