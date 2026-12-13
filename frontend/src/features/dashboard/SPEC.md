# Feature spec: `dashboard` (TA live dashboard)

**Status:** v1.0 · **Date:** 2026-12-12 · **Sources:** `requirement.md` §2, §14 (D21–D35 binding), §4, §5 W6, §7.1, §8 N1, §9; `backend/SPEC.md` (canonical API, DTOs, Socket.IO).
Conventions (fixed, shared with the frontend root spec): feature layout `pages/ components/ api.ts schemas.ts hooks/`; **features never import other features**; shared code only from `services/`, `hooks/`, `components/`, `types/`, `utils/`.

## 1. Purpose

The read-mostly, real-time operations view for TA and Admin: one screen that shows today's whole interview day (scheduled, arrived, waiting outside, inside, left, stepped out, no-show/late), the pass usage, and every candidate with live timers, so TA stops phoning Security for status (goal 1.2.1, 1.2.5). A date switcher shows other days; past days are read-only. The dashboard **owns the snapshot, counters, table, filters, timers and date switching**. It does **not** own any TA decision (ready, no-show, pull-forward, contact notes, unscheduled resolution, alerts): those live in the `coordination` feature and are composed into this page by the app layer (section 3.2).

## 2. Requirements traced

| ID | Requirement (short) | Where satisfied |
|---|---|---|
| §7.1 / F-T7 | Header: date, passes in use X/N (today only; other dates show "—", REPORTING-Q10); alert bell (shared `AlertBell` in the staff top bar, opens `?panel=alerts`) | `DashboardHeader`, `alertsPanel` slot |
| §7.1 / D24 | Counters: Scheduled, Arrived, Waiting out (n ready), Inside, Left (+ left-before-admit), Stepped out, No-show/Late | `CounterStrip` |
| §7.1 | Live table, filters (requirement, status, search), timings per candidate (slot, arrived, admitted, exited, wait outside, time inside) | `VisitTable`, `DashboardFilters`, `VisitDetailsDrawer` |
| N1 | Real-time <= 3 s, no manual refresh | `useDashboardLive` (socket + 3 s poll) |
| F-T2 | Late flag visible per row | `FlagChips` in status column |
| F-T1/T3/T4/T5/T6 | Row actions | coordination `renderRowActions` slot |
| F-S5 (view only) | Day view of any date (`GET /dashboard/snapshot?date=` works for any date, R10) | date switcher |
| E1, E5, E9, E12, E14 | Visible via flags/rows (see section 8) | table + counters |
| D24 | Left = Exited + left-before-admit sub-count; Stepped out separate | `CounterStrip` |
| D27 / D34 | Passes-full state prominent | passes pill turns red at free = 0 |
| §3 roles | TA and Admin only | route guard |

## 3. Pages & routes

| Route | Page | Roles | Query params |
|---|---|---|---|
| `/dashboard` | `pages/DashboardPage.tsx` | `ta`, `admin` (Security is redirected to `/gate`) | `date=YYYY-MM-DD` (default: server "today"; a real calendar date up to today + 366 days is valid, R10; an invalid or out-of-range `date` silently falls back to today and the URL is rewritten, REPORTING-Q4), `req=<requirementId>`, `status=<filter>`, `q=<text>`, `focus=<visitId>`, `panel=alerts` (opens the alerts panel slot; honoured for today only, REPORTING-Q10) |

Filters, date and `focus` live in the URL (shareable, survives reload). `focus` scrolls to a row and pulses it for 2 s, then is removed from the URL.

### 3.2 Composition contract with `coordination` (decided; identical text in `features/coordination/SPEC.md`)

1. `DashboardPage` lives in `features/dashboard/pages` and imports **nothing** from coordination.
2. `features/coordination/index.ts` is coordination's **only public API**: it exports `AlertsPanel`, `AlertsListener`, `PendingUnscheduledStrip`, `VisitRowActions`, `VisitContactNotes`, and their prop types. There is **no** `AlertsBell` export: the bell is the shared presentational `components/AlertBell` (count from `hooks/useAlertSummary`), rendered by the app's `StaffLayout`, and a click goes to `/dashboard?panel=alerts` (F3).
3. `DashboardPage` accepts a typed `slots` prop, declared in `features/dashboard/types.ts` (`DashboardSlots`):
   - `alertsPanel: ReactNode` (rendered in a side panel when the URL has `panel=alerts`; closing the panel removes the param)
   - `belowCounters?: ReactNode` (rendered between counters and filters)
   - `renderRowActions: (visit: VisitDTO, ctx: { readOnly: boolean; isToday: boolean }) => ReactNode` (actions cell)
   - `renderDrawerExtras?: (visit: VisitDTO, ctx: { readOnly: boolean }) => ReactNode` (contact notes inside the details drawer)
4. The **app layer** wires them in `app/routes/DashboardRoute.tsx` (the only file importing both features). Shape (illustrative, not final code):
   ```
   <DashboardPage slots={{
     alertsPanel: <AlertsPanel onOpenVisit={(id) => navigate({ search: { focus: id } })} />,
     belowCounters: <PendingUnscheduledStrip />,
     renderRowActions: (v, c) => <VisitRowActions visit={v} readOnly={c.readOnly} />,
     renderDrawerExtras: (v, c) => <VisitContactNotes visit={v} readOnly={c.readOnly} />,
   }} />
   ```
5. `VisitDTO` and other shared types come from `types/api.ts`, so no cross-feature type import is needed. `AlertsListener` (toast + sound once per alert, headless) is mounted by the app's `StaffLayout`, not by the dashboard, so alerts fire on every TA/Admin page (F3).
6. Dashboard never reads alert or unscheduled caches; coordination never reads dashboard caches. Version-guarded cache patching of visits uses `patchVisitCaches` from `services/liveCache.ts`, and the snapshot key is `liveKeys.dashboardSnapshot(date)` from `services/queryKeys.ts` (F1).

## 4. Planned files

```
features/dashboard/
  SPEC.md
  index.ts                       // exports DashboardPage + DashboardSlots type
  types.ts                       // DashboardSlots, StatusFilter, SortKey
  api.ts                         // useDashboardSnapshot (liveKeys.dashboardSnapshot), useVisitEvents (local key)
  schemas.ts                     // Zod: dashboardSearchParams (date, req, status, q, focus)
  pages/DashboardPage.tsx
  components/
    DashboardHeader.tsx  PassesPill.tsx  DateSwitcher.tsx  CounterStrip.tsx  CounterTile.tsx
    DashboardFilters.tsx  VisitTable.tsx  VisitRow.tsx  TimerCell.tsx  VisitDetailsDrawer.tsx
    LiveStatusChip.tsx  PastDayBanner.tsx
  hooks/
    useDashboardParams.ts  useVisitFilters.ts  useDashboardLive.ts  useVisitTimers.ts
```
Shared components used: `StatusBadge`, `FlagChips`, `PassCounter`, `DataTable`, `OfflineBanner`, `EmptyState`, `components/ui/*`.

## 5. Components

### 5.1 Layout (desktop, >= 1280 px)

```
+----------------------------------------------------------------------------------------------+
| Today . Sat 12 Dec   [<] [date v] [>] [Today]     Passes in use 11/15 (1 blocked)  (o Live)          |
+----------+---------+---------------+--------+-----------------+-------------+----------------+
| Scheduled| Arrived | Waiting out   | Inside | Left            | Stepped out | No-show / Late |
|   112    |   64    | 7 (3 ready)   |   11   | 46  (2 left     |      2      |    5 / 4       |
|          |         |               |        |  before admit)  |             |                |
+----------+---------+---------------+--------+-----------------+-------------+----------------+
| [coordination slot: 2 unscheduled arrivals pending  [Resolve A. Khan] [Resolve +91...4410]]   |
+----------------------------------------------------------------------------------------------+
| [Requirement v] [Status v] [ Search name / phone... ]                  Showing 41 of 112  [x] |
+----------------------------------------------------------------------------------------------+
| Name          Req       Slot  Arrived Status                 Wait    Inside  Pass  Actions    |
| A. Sharma     Java Sr   10:00 09:48   Inside                 12m     41m     #4    [..] [...] |
|   ..4821                                                                                      |
| R. Iyer       QA        10:30 10:21   Waiting (Ready)        12:04   -       -     [..] [...] |
| K. Das        Java Sr   10:30 -       Scheduled (LATE)       -       -       -     [..] [...] |
| P. Rao        QA        11:00 -       Scheduled  (! invite bounced)                [..] [...] |
+----------------------------------------------------------------------------------------------+
```
Past day: header shows "Wed 9 Dec (read-only)" banner, Live chip hidden, Actions column hidden, the passes pill is replaced by "—" and the alerts panel is not rendered (any date other than today, REPORTING-Q10). Walk-in (unscheduled) arrivals are never rows of this table; they appear only in the coordination Unscheduled strip (REPORTING-Q11). The alert bell sits in the app's top bar above this page (shared `AlertBell`, F3), not in the dashboard header.

### 5.2 Component table

| Component | Props (summary) | Behaviour |
|---|---|---|
| `DashboardPage` | `slots: DashboardSlots` | Reads params, loads snapshot, mounts `useDashboardLive`, lays out header, counters, `slots.belowCounters`, filters, table, drawer, and `slots.alertsPanel` when `panel=alerts` **and the date is today** (for any other date the panel is not rendered and `panel` is removed from the URL, REPORTING-Q10). Computes `readOnly = date < today` or date > today. Falls back to today for an invalid `date` param (REPORTING-Q4) |
| `DashboardHeader` | `date`, `isToday`, `passes`, `liveState` | Title "Today . Sat 12 Dec" (IST, via `utils` formatters; "Today" only when date equals server today), `DateSwitcher`, `PassesPill`, `LiveStatusChip`. No bell and no alerts slot here (F3) |
| `DateSwitcher` | `value`, `today`, `onChange` | Prev/next day, date picker, "Today" button (disabled on today). Future dates allowed up to today + 366 days (read-only; the live subscription limit, REALTIME-Q3). Min date: none (retention may have anonymised old data) |
| `PassesPill` | `summary: PassSummary`, `isToday` | Today only: "Passes in use X/N" using `inUse`/`total`; suffix "(n blocked)" when `blocked > 0`; red + "FULL" when `free === 0`; uses shared `PassCounter`. For any other date it renders "—" (no pass state, no red/FULL), because pass data is current-state, not history (REPORTING-Q10) |
| `CounterStrip` / `CounterTile` | `counters: Counters`, `activeFilter`, `onSelect` | 7 tiles (5.3). Each tile is a button that sets the status filter. Counts update from `counters.updated` events |
| `DashboardFilters` | params + options | Requirement select (options derived from visits in the snapshot, distinct `requirement.id/title`), status select, search input (>= 2 chars, partial, matches name, phone, email, requirement code, client-side), "Clear" and "Showing x of y". **y** = the visits of that date that are table rows (walk-ins excluded; under the `all` status filter, cancelled and rescheduled visits are excluded too); **x** = the rows left after the requirement, status and search filters (REPORTING-Q11) |
| `VisitTable` | `visits`, `sort`, `slots`, `readOnly`, `onOpen` | Shared `DataTable`; rows exclude every visit with `source = unscheduled` (walk-ins have their own Unscheduled strip), so the Scheduled tile and the list agree (REPORTING-Q11); sortable headers: Name, Slot, Arrived, Wait, Inside; default sort `slotStart` asc then name. Row click opens `VisitDetailsDrawer`; actions cell renders `slots.renderRowActions` and stops propagation |
| `VisitRow` | `visit`, `readOnly` | Cells below; row tint amber for `late && status=scheduled`, green dot for `ready`, grey for terminal statuses. Memoised by `id+version` |
| `TimerCell` | `since: ISO \| null`, `asOf: ISO`, `frozenSeconds`, `running` | Only rows with a running timer subscribe to the 1 s `useNow()` tick; elapsed = DTO `asOf` + `useNow` (F6, R11); a **running** timer keeps its ticking clock display `mm:ss` (under 1 h) or `h:mm:ss`; the R10 rounding (`36m`, `1h 12m`, `<1m`, no seconds) applies only to finished or averaged durations, so a **stopped** timer (frozen total) uses the shared `utils/durations` R10 format (PM ruling on R10) |
| `VisitDetailsDrawer` | `visitId`, `readOnly`, `extras` | Full timings (slot, first arrived, admitted, exited, wait outside, time inside), pass number, **full phone with `tel:` link and email** (TA/Admin only), invite status with failure hint, panel text, notes, event timeline from `GET /visits/:id/events`, plus `slots.renderDrawerExtras` (contact notes) |
| `LiveStatusChip` | `state: live\|reconnecting\|polling\|offline` | The single copy set (REALTIME-Q8): "Live", "Reconnecting…", "Updating every 3 s" (socket down, REST polling works), "Offline". Same strings everywhere the chip appears |
| `PastDayBanner` | `date`, `kind: past\|future` | "Read-only: past day" / "Read-only: future day"; button "Back to today" |

### 5.3 Counters (D24; source: `Counters`)

| Tile | Value | Click filter |
|---|---|---|
| Scheduled | `scheduled` | all active |
| Arrived | `arrived` | arrived at least once (`firstArrivedAt != null`) |
| Waiting out | `waiting` and "(`waitingReady` ready)" | `waiting` |
| Inside | `inside` | `inside` |
| Left | `left`, sub-line "`leftBeforeAdmit` left before admit" (hidden when 0) | `left` |
| Stepped out | `steppedOut` (separate tile, not in Left) | `stepped_out` |
| No-show / Late | "`noShow` / `late`" (late = outstanding: status `scheduled` and late) | halves are two buttons: `no_show`, `late` |

### 5.4 Table columns

| Column | Source (`VisitDTO`) | Notes |
|---|---|---|
| Name | `candidate.name`, phone masked `..last4` (shared util) | Walk-in (`source=unscheduled`) visits are not rows of this table (REPORTING-Q11), so no Walk-in chip here; full phone only in drawer / coordination contact dialog (privacy on a shared screen) |
| Req | `requirement.title` (code in tooltip) | |
| Slot | `slotStart` (`HH:mm` IST) | |
| Arrived | `arrivedAt` (latest), `-` if null | tooltip shows `firstArrivedAt` |
| Status + flags | `StatusBadge(status)` + `FlagChips`: Late, Ready, Left before admit, Back-entered, Invite failed/bounced (E14) | `no_show`, `cancelled`, `rescheduled` shown with their badge (hidden under the `all` filter) |
| Wait | `arrived_waiting`: running clock from `asOf` + `useNow` (`waitSeconds` as of `asOf`), shown as `mm:ss` / `h:mm:ss`; otherwise the static `waitSeconds` total in the R10 format (`36m`, `1h 12m`, `<1m`) | |
| Time inside | `inside`: running clock from `asOf` + `useNow` (`insideSeconds` as of `asOf`), shown as `mm:ss` / `h:mm:ss`; otherwise the static `insideSeconds` total in the R10 format | |
| Pass | `currentPassNumber` (`#4`); for exited rows `passNumber` dimmed; "not returned" / "lost" chip when `Visit.passOutcome` is `not_returned` / `lost` (L1/R2) | |
| Actions | `slots.renderRowActions(visit, ctx)` | empty when `readOnly` |

Status filter options and predicates: `all` (excludes `cancelled`, `rescheduled`), `scheduled` (status scheduled, not late), `late` (scheduled and late), `arrived` (`firstArrivedAt` set), `waiting`, `ready` (`ready` flag), `inside`, `stepped_out`, `left` (`exited`), `left_before_admit`, `no_show`, `cancelled`, `rescheduled`.

## 6. Data / API usage

| Hook | Endpoint | Query key | Notes |
|---|---|---|---|
| `useDashboardSnapshot(date)` | `GET /dashboard/snapshot?date=` | `liveKeys.dashboardSnapshot(date)` | Works for any date; default today (R10). Past days are read-only and include `cancelled` and `rescheduled` visits. Returns `{serverTime, date, counters, passes, passList, visits, alerts, unscheduledPending, settings}`. Dashboard uses `counters, passes, visits, settings`; ignores `alerts`/`unscheduledPending` (`UnscheduledArrivalDTO[]`, R10; coordination owns them). `staleTime` Infinity for today/future (live), `Infinity` for past (fetched once) |
| `useVisitEvents(visitId)` | `GET /visits/:id/events` (cursor) | `['dashboard','visitEvents',visitId]` | drawer only; `useInfiniteQuery`; refetched when the drawer's visit `version` changes |
| (live) `useDashboardLive(date)` | Socket.IO `/live` | `liveKeys.dashboardSnapshot(date)` (patched by `services/liveCache`) | Subscribes the viewed future date through the `useLiveEvents` `dates` option (max 3 extra dates, F1/FL2/R12); holds no patch logic |
| `useRequirementOptions` | none | derived | options computed from snapshot visits (no extra endpoint) |

No mutations in this feature: every write belongs to coordination or scheduling, so there are **no optimistic updates** here. Writes made elsewhere reach this page through `visit.upsert`.

**Live events consumed (via shared `useLiveEvents`; room `staff:{date}` and `staff:all`):**
- `server.hello` -> fetch snapshot, buffer events during the fetch, replace cache (S13).
- `visit.upsert {visit, cause}` -> replace the visit in `visits` iff `incoming.version >= cached.version`; insert when unknown (rescheduled-in, linked) unless its `source` is `unscheduled` (walk-ins are never table rows, REPORTING-Q11); a visit whose `visitDate` is not the viewed date is removed. An upsert whose status becomes `cancelled` or `rescheduled` stays in the cache and the status filter decides whether the row shows (`all` hides it, `cancelled` / `rescheduled` show it; REALTIME-Q6).
- `counters.updated {counters, passes}` -> replace iff `counters.computedAt` is newer. Counters are never recomputed client-side from rows.
- `passes.updated {passes, changed}` -> update `passes` and `passList`.
- `settings.updated` -> refetch snapshot (grace minutes in tooltips).
- `server.tick` -> liveness and clock skew; `server.day_changed` -> if the URL has no `date` param, refetch for the new today and resubscribe; if pinned, show `PastDayBanner`.
- For a **future** date the page subscribes via `useLiveEvents({dates:[date]})` (`subscribe {date}`, at most 3 extra dates); for a **past** date it neither subscribes nor polls. On unmount: `unsubscribe`.
- While disconnected: poll `GET /dashboard/snapshot` every 3 s with `If-None-Match`; immediate refetch on `visibilitychange` visible and `online`. Missing `server.tick` for 25 s forces a reconnect (all handled in the shared hook).

## 7. UX rules (numbered, testable)

1. First load shows skeleton counters (7 tiles) and 8 skeleton rows; if the snapshot fails, an inline error card with "Retry" appears; if cached data exists it stays visible and the Live chip shows its state ("Updating every 3 s" or "Offline"; no other banner copy, REALTIME-Q8).
2. The header always shows the viewed date in IST; "Today" prefix only when it equals the server's today (`server.hello.today`), never the browser date.
3. Passes pill (today only) shows `inUse/total`; at `free === 0` it turns red with "FULL"; `blocked > 0` appends "(n blocked)". It updates from `passes.updated` / `counters.updated` without reload. For any other date the pill is hidden and shows "—" (REPORTING-Q10).
4. Counter tiles show exactly the `Counters` fields in 5.3; the Left tile shows the left-before-admit sub-count only when > 0; Stepped out is a separate tile; the "Waiting out" tile shows "(n ready)" from `waitingReady`.
5. Clicking a tile applies its status filter and highlights the tile; clicking it again clears the filter. Tile numbers always reflect the whole day, not the filtered table; the table shows "Showing x of y", where y = all table rows of that date (walk-ins are never rows; under the `all` filter cancelled and rescheduled are excluded on every date) and x = rows after the filters (REPORTING-Q11). The Scheduled tile and its list therefore agree.
6. Filters (requirement, status, search) combine with AND, apply instantly client-side, and persist in the URL; search needs >= 2 chars and matches case-insensitively on name, phone, email, requirement code.
7. Table sorts by slot ascending by default; clicking a sortable header toggles asc/desc; sort state is kept in the URL (`sort=-wait`).
8. Late rows (status `scheduled` and `late`) are amber-tinted with a "LATE" chip; Ready rows show a "READY" chip with a green dot; text, not colour alone.
9. Waiting rows show a live timer from `arrivedAt`; Inside rows show time-inside from `admittedAt`; non-running rows show frozen totals. Running clocks display `mm:ss` / `h:mm:ss` (they tick); frozen totals use the R10 format (nearest minute, never seconds: `36m`, `1h 12m`, `<1m`). Timers tick once per second from the shared IST `useNow` and only rows with a running timer re-render.
10. A status change made on another screen appears in the row, counters and pass pill within 3 s (N1) without any user action, and the row briefly highlights (1.5 s) when `cause` is arrival, admit, exit or step-out.
11. The Live chip uses the single copy set (REALTIME-Q8): "Live"; "Reconnecting…" after 3 s socket loss; "Updating every 3 s" while the poll runs; when REST also fails "Offline", and `OfflineBanner` reads "You are offline. Data may be out of date." (staff copy); row actions are disabled while offline.
12. Row actions come only from the coordination slot, wired by `app/routes/DashboardRoute.tsx`; the Actions column is hidden for past and future dates (`readOnly`). The drawer is still available read-only.
13. Past days: banner "Read-only: past day" + "Back to today"; no live subscription; no action column; the passes pill shows "—" and the alerts panel is not rendered (REPORTING-Q10); counters and rows come from one snapshot fetch. Future days: same read-only rule, with live updates.
14. Empty table with filters: EmptyState "No candidates match these filters" + "Clear filters"; empty day: "Nothing scheduled for this date".
15. Phone numbers in the table are masked to the last 4 digits; full phone and email appear only in the details drawer and coordination's contact dialog, only for `ta`/`admin`. Unknown roles never reach this page (route guard + 403 handled by `apiClient`).
16. Invite problems (`inviteStatus` in `failed`, `bounced`, `complaint`) show an "Invite failed" chip with tooltip "Phone the candidate" (E14).
17. `VERSION_CONFLICT` and admit-race errors do not occur on this page (read-only); the page only needs to drop stale events using the version rules; any `401` redirects to login, `403` shows "Not allowed".
18. `?focus=<visitId>` for a visit hidden by a filter clears the filters first; for an unknown id shows a toast "Visit not on this date".
19. Date switcher changes the `date` param, re-keys the query, and shows the skeleton only when there is no cache for that date (keep previous data while loading otherwise).
20. Keyboard: `/` focuses search; table rows are focusable; the drawer closes on Escape. Minimum contrast AA; row height 44 px.

## 8. Edge cases

| # | Handling |
|---|---|
| E1 early arrival | Row shows Waiting with a long wait timer; slot column makes it clear |
| E4 same name | Masked phone last 4 + requirement + slot in the row |
| E5 all passes in use, several Ready | Passes pill red "FULL"; "Waiting out (n ready)" tile; coordination raises the alert |
| E9 no-show turns up | `no_show` row offers Undo through the coordination slot; after undo the row returns to Scheduled |
| E12 left before admit | Counted under Left, sub-count shown; row status Exited with "Left before admit" chip |
| E14 bounced invite | "Invite failed" chip (UX 16) |
| E15 guard shift change | No effect; the actor appears in the drawer timeline |
| Rescheduled-in / linked rows | Inserted by `visit.upsert`; walk-in (`source=unscheduled`) visits are never inserted as rows (REPORTING-Q11) |
| Day rollover while open | `server.day_changed` handling (section 6) |
| Socket drop | 3 s poll + resync (UX 11) |
| E2, E3, E6, E7, E8, E10, E11, E13 | Not dashboard concerns (gate, coordination, D21 or admin) |

## 9. Acceptance criteria

1. Given today has 112 scheduled and 64 arrived, when TA opens `/dashboard`, then the counters show 112 and 64 and the table lists the day's visits sorted by slot.
2. Given Security marks a candidate arrived, when TA is on the dashboard, then within 3 s the row shows Waiting, the Arrived and Waiting out counters increase, and no refresh happened.
3. Given 3 of 7 waiting candidates are Ready, when the dashboard renders, then the tile reads "7 (3 ready)".
4. Given 46 exited of which 2 left before admit, when the dashboard renders, then the Left tile reads 46 with "2 left before admit" and Stepped out is a separate tile.
5. Given 11 of 15 passes in use, when a pass is admitted, then the pill changes from 11/15 to 12/15 within 3 s; at 15/15 it turns red with "FULL".
6. Given a scheduled candidate whose grace period has passed, when the `late` flag arrives via `visit.upsert`, then the row shows the LATE chip and the No-show/Late tile's late count increases.
7. Given the filter requirement=QA and status=waiting, when applied, then only matching rows show, the URL contains `req` and `status`, and a reload keeps them.
8. Given the user types "sha" in search, when two candidates match by name or phone, then both rows remain and others hide; typing "s" alone filters nothing.
9. Given the socket drops, when 3 s pass, then the chip reads "Reconnecting…" and then "Updating every 3 s"; the poll keeps data fresh; on reconnect the snapshot replaces the cache and no event older than the cached `version` overwrites newer data.
10. Given the user selects a past date, when the page loads, then a read-only banner shows, the Actions column is absent, and no live subscription is opened.
11. Given a Waiting candidate, when 90 s pass with no event, then the Wait timer advanced by about 90 s without a network call.
12. Given the app wiring passes `renderRowActions`, when a row renders on today, then the slot output appears in the Actions cell; given `readOnly`, it does not render.
13. Given a Security user opens `/dashboard`, when the route guard runs, then they are redirected to `/gate`.
14. Given `/dashboard?panel=alerts`, when the page renders, then `slots.alertsPanel` is shown; given the shared `AlertBell` in the top bar is clicked, then the URL becomes `/dashboard?panel=alerts`. The dashboard renders no bell of its own and imports nothing from coordination.
15. Given `?date=` a past day, when the page loads, then `GET /dashboard/snapshot?date=<that day>` returns that day's visits including `cancelled` and `rescheduled` ones, the page is read-only and no subscription is opened.
16. Given the live cache for the viewed date, when `visit.upsert` arrives, then the update is applied via `liveCache.patchVisitCaches` on `liveKeys.dashboardSnapshot(date)`; no dashboard-local live key exists.
17. Given a past or future date, when the page renders, then the passes pill shows "—" and `slots.alertsPanel` is not rendered even with `?panel=alerts` (REPORTING-Q10).
18. Given a day with 12 scheduled visits and 2 walk-ins, when the table renders under the `all` filter, then it lists 12 rows, none with `source=unscheduled`, and shows "Showing 12 of 12" (REPORTING-Q11).
19. Given status `all` and a cancelled visit, when the page renders on any date, then the cancelled visit is hidden and not counted in y; selecting the `cancelled` filter shows it (REPORTING-Q11).
20. Given `/dashboard?date=garbage`, when the page loads, then the snapshot for today is requested and the URL shows today (REPORTING-Q4).
21. Given a waiting candidate for 36 min 15 s, when the row ticks, then the running clock shows `36:15`; given the same visit exited with `waitSeconds` 2175, then the frozen value shows `36m` (R10 applies to finished durations only).
22. Given a `visit.upsert` with status `cancelled`, when handled under the `all` filter, then the row disappears; under the `cancelled` filter it appears (REALTIME-Q6).
23. Given the socket state changes, when the chip renders, then its text is exactly "Live", "Reconnecting…", "Updating every 3 s" or "Offline" (REALTIME-Q8).

## 10. Out of scope

Row actions and dialogs (coordination); scheduling, rescheduling, cancelling, imports, resend invite (scheduling feature); history, metrics, CSV and EOD reports (reports feature); admin corrections and settings (admin); charts; client-side recomputation of counters; email/phone editing; printing.

## 11. Contract gaps

1. Resolved: R10. `GET /dashboard/snapshot?date=YYYY-MM-DD` works for any date (default today); past days are read-only and include cancelled and rescheduled visits.
2. Past-day snapshots may return `alerts`/`unscheduledPending` for that date; they are ignored here. (Still open: not stated by R10.)
3. Resolved: F1. `patchVisitCaches` lives in `services/liveCache.ts`, keyed through `services/queryKeys.ts` `liveKeys`.
4. Resolved: F6/R11. Timers use the DTO `asOf` plus `useNow` (server-offset adjusted).
5. Resolved: FL5. The coordination slot is `slots.alertsPanel` (opened by `?panel=alerts`); the shared `AlertBell` is in `StaffLayout`; there is no `headerAlerts` slot.
6. Resolved: REPORTING-Q10. Pass pill and alerts panel are hidden ("—") for any date other than today.
7. Resolved: REPORTING-Q11. "Showing x of y" is defined (y = table rows of the date, `all` hides cancelled/rescheduled on every date); walk-ins are never table rows.
8. Resolved: REPORTING-Q4. A bad `?date=` falls back to today.
9. Resolved: REPORTING-Q14 and R10 with the PM ruling: finished/frozen durations use `36m` / `1h 12m` / `<1m`; running timers keep `mm:ss` / `h:mm:ss`.
10. Resolved: REALTIME-Q3/Q6/Q8. Date picker maximum today + 366 days; cancelled/rescheduled upserts follow the status filter; single chip copy set and offline banner copy.
11. Needs coordination spec: the Unscheduled strip (`PendingUnscheduledStrip`) is the only place walk-ins appear on this page; coordination must show resolved walk-ins there too if TA needs them (not owned here).
