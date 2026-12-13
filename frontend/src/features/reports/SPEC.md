# Frontend feature: `reports`

**Status:** v1.0 · **Date:** 2026-12-12 · **Conforms to:** `backend/SPEC.md` and the frontend root spec. Binding decisions: D11, D16, D18, D24, D26, W8, N8, N10. Roles: TA and Admin. Security has no access to `/reports*` (its own end-of-day view belongs to the `gate` feature).

## 1. Purpose

Look-back and close-out views for TA and Admin:

- visit **history** over a date range with filters (F-R1),
- **metrics** for the same range (F-R2),
- **CSV export** of the filtered list and of the metrics (F-R3, D26),
- the **end-of-day reconciliation** report: who is still inside or stepped out, passes not returned or blocked, scheduled candidates who never arrived, and items **carried over** from earlier days (F-R4, W8).

Reports are read-mostly. The only writes are two narrow close-out actions on the EOD page (UX rules 21-23). Charts and trend analytics are a later phase.

## 2. Requirements traced

| ID | Requirement | Covered by |
|---|---|---|
| F-R1 | Date-range history with filters (date, requirement, status) | `HistoryTable`, `ReportFilters` |
| F-R2 | Metrics: scheduled, arrived, no-show rate, late rate, avg/max wait, avg time inside, peak passes in use | `MetricsPanel` |
| F-R3 / D18 | CSV export of the filtered list and metrics | `ExportButtons` |
| D26 | All TA/Admin may export; every export is audited | Export confirmation text; no extra permission UI |
| F-R4 / W8 | End-of-day report of open items | `EodPage` and its sections |
| W8.2 | Unresolved items carry over to the next morning | `CarryOverSection` |
| W8.3 | Scheduled with no arrival at day end are listed for TA to close | `NoArrivalSection` with Mark no-show |
| D11 | Pass number recorded at entry, returned at exit | History pass column; EOD pass sections |
| D23 | Pass `blocked` (`not_returned` / `lost`); only Admin corrects earlier days or unblocks | EOD pass section links |
| D24 | "Left" = Exited incl. left-before-admit (sub-count); Stepped out separate | Metrics and status labels |
| N8 | PII minimised; anonymised rows stay readable | Phone masking; "Anonymised" rendering |
| N10 | IST everywhere | `utils` IST formatting |

## 3. Pages & routes

| Route | Roles | Page component | Notes |
|---|---|---|---|
| `/reports` | TA, Admin | `pages/ReportsPage.tsx` | Metrics panel above the history table; shared filters. URL: `?dateFrom&dateTo&requirementId&status&late&q&sort&page&pageSize` |
| `/reports/eod` | TA, Admin | `pages/EodPage.tsx` | URL: `?date=YYYY-MM-DD` (default today IST; TA and Admin may open any date, R9) |

## 4. Planned files

```
features/reports/
  index.ts
  pages/ReportsPage.tsx
  pages/EodPage.tsx
  components/ReportFilters.tsx
  components/DateRangePicker.tsx          presets + custom
  components/MetricsPanel.tsx
  components/MetricCard.tsx
  components/MetricsByDayTable.tsx
  components/HistoryTable.tsx
  components/VisitDetailSheet.tsx
  components/ExportButtons.tsx
  components/ExportConfirmDialog.tsx
  components/eod/EodSummaryBar.tsx
  components/eod/EodSection.tsx
  components/eod/InsideSection.tsx
  components/eod/SteppedOutSection.tsx
  components/eod/PassIssuesSection.tsx
  components/eod/NoArrivalSection.tsx
  components/eod/CarryOverSection.tsx
  components/eod/CloseOpenItemDialog.tsx
  api.ts                                  reportKeys + hooks
  schemas.ts                              reportFiltersSchema, closeOpenSchema, noShowSchema
  hooks/useReportFilters.ts               URL-synced, validated filter state
  hooks/useEodLiveInvalidation.ts         debounced invalidation, subscribed with `liveSocket.on` (services/socket); the `useLiveEvents` `handlers` option accepts only `session.*` (FL2)
  constants.ts                            date presets, status labels, column definitions
```

Shared pieces used (not owned here): `DataTable`, `StatusBadge`, `FlagChips`, `EmptyState`, `ConfirmDialog`, `utils` (IST formatting, durations, phone masking, CSV download).

## 5. Components

| Component | Props summary | Behaviour |
|---|---|---|
| `ReportFilters` | `value, onChange` | Date range, requirement select (all requirements including archived), status multi-select, Late (Any / Yes / No), search box (min 2 chars, 400 ms debounce), Reset. Writes to the URL. |
| `DateRangePicker` | `from, to, onChange` | Presets: Today, Yesterday, Last 7 days, Last 30 days, This month, Custom. Max range 366 days. |
| `MetricsPanel` | `filters` | KPI cards plus a collapsible "By day" table. Own loading and error state. |
| `MetricCard` | `label, value, hint?, tone?` | Large value, small label; value uses the shared duration/percent format; `—` when null or no data. |
| `HistoryTable` | `filters, sort, onSortChange` | `DataTable` with paging and server-side sorting on the R9 allow-list. Columns: Date, Slot, Candidate (masked phone), Requirement, Status (`StatusBadge`), Flags (`FlagChips`: late, back-entered, left before admit, source), Arrived, Admitted, Exited, Waited, Inside, Pass. Sortable headers (R9): Date (`visitDate`), Slot (`slotStart`), Candidate (`candidateName`), Status (`status`), Arrived (`arrivedAt`), Waited (`waitSeconds`), Inside (`insideSeconds`); the other columns are not sortable. Row click opens `VisitDetailSheet`. |
| `VisitDetailSheet` | `visit` | Read-only summary with all timings, full phone with copy, notes, panel text. For Admin: links "Audit trail" and "Correct this visit" (plain URLs to `/admin/audit`, no import of the admin feature). |
| `ExportButtons` | `filters, disabled` | "Export visits (CSV)" and "Export metrics (CSV)". Each opens `ExportConfirmDialog`, then downloads. |
| `ExportConfirmDialog` | `kind, filters, onConfirm` | States the file contains personal data (names, phone, email), is generated for the current filters, and that the export is logged. |
| `EodSummaryBar` | `report` | Count chips per section; "All clear" state when every list is empty; export button. |
| `EodSection` | `title, count, children, emptyText` | Collapsible card with a count badge. |
| `InsideSection` / `SteppedOutSection` | `items, date, asOf` | Table: name, requirement, slot, arrived, admitted, pass #, time since admit (live from the report `asOf` plus `useNow` when viewing today, F6). Today only: "Close item" for Admin. |
| `PassIssuesSection` | `passes, visits` | Blocked passes (`passesBlocked[]`: number, reason `not_returned`/`lost`, since) and visits whose pass was not returned (`passNotReturned[]`, outcome `not_returned`). The two lists may overlap, so rows are de-duplicated by `passNumber` (R9). Admin sees "Unblock in Settings" link to `/admin/settings?tab=passes`. |
| `NoArrivalSection` | `items` | Scheduled visits with no arrival and no no-show. Row action "Mark no-show" (today only, only if `late=true`). |
| `CarryOverSection` | `items` | Items from earlier days (`{kind:"visit", visit}` or `{kind:"pass", pass}`), each with an "From 11 Dec" badge and the original status. Admin gets "Correct" link to `/admin/audit?tab=tools&visitId=`; TA sees "Ask an Admin to correct". |
| `CloseOpenItemDialog` | `visit` | Admin-only form to close today's open visit (actual exit time, reason, pass outcome). |

## 6. Data / API usage

Query keys: `reportKeys = { visits: (f) => ['reports','visits', f], metrics: (f) => ['reports','metrics', f], eod: (date) => ['reports','eod', date], requirements: ['requirements','all'] }`. `f` is the normalised filter object.

| Hook | Endpoint | Key / invalidation |
|---|---|---|
| `useReportVisits(f)` | `GET /reports/visits?dateFrom&dateTo&requirementId&status&late&q&sort&page&pageSize` (`sort` is a comma list of allow-listed fields, `-` prefix for descending; default `-visitDate,slotStart`, R9) | `visits(f)` (`f` includes `sort`); `placeholderData: keepPreviousData`; `meta.{page,pageSize,total}` |
| `useReportMetrics(f)` | `GET /reports/metrics?dateFrom&dateTo&requirementId` | `metrics(f)` (only these three filters are sent) |
| `useRequirementOptions` | `GET /requirements?page=1&pageSize=200` (no `active` filter) | `requirements`; `staleTime` 10 min |
| `useExportVisitsCsv` | `GET /reports/export/visits.csv` with the same filters as the list (no `page`) | none; uses the CSV download util |
| `useExportMetricsCsv` | `GET /reports/export/metrics.csv` with the metrics filters | none |
| `useEodReport(date)` | `GET /reports/eod?date` -> `{asOf, date, inside[], steppedOut[], passesBlocked[], passNotReturned[], scheduledNoArrival[], carriedOver[]}` (TA/Admin: any date; Security gets today only and `[]` for `scheduledNoArrival` and `carriedOver`, R9) | `eod(date)` (local, non-live); `staleTime` 15 s |
| `useExportEodCsv` | `GET /reports/eod/export.csv?date` | none |
| `useMarkNoShow` | `POST /visits/:id/no-show` `{note?}` | invalidate `eod(date)`; patch the visit in the cache |
| `useCloseOpenVisit` | `POST /gate/visits/:id/close-open` `{exitedAt, reason, passOutcome}` (Admin); `passOutcome` is **required for `inside` visits and omitted for `stepped_out`**, no default (L1/R2, backend T14); today only (a past day returns `409 VISIT_NOT_TODAY`; use Admin correction, L9); `idempotencyKey: true` (gate action, F2) | `patchVisitCaches(visit)` from the response; invalidate `eod(date)` |

The CSV download util requests with credentials, checks the response is `text/csv` (otherwise parses the JSON error into `ApiError`), takes the filename from `Content-Disposition` (the server always sets `attachment; filename="visits_<from>_<to>.csv"`, likewise `metrics_<from>_<to>.csv` and `eod_<date>.csv`, R9; the same names are a defensive fallback), and saves a blob. The server writes the audit row before streaming, so a failed audit returns an error with no file.

**Live events consumed** (`useLiveEvents`). History and metrics are historical and not live. Only the EOD page reacts, and only when `date` is today:

| Event | Handling |
|---|---|
| `visit.upsert` (room `staff:{today}`) | `useEodLiveInvalidation` invalidates `eod(today)`, debounced 1 s (EOD buckets are derived server-side, so patching in place is not safe). |
| `passes.updated` (`staff:all`) | Same invalidation. |
| `server.day_changed` | Reset a "today" date and refetch. |

## 7. Forms & validation (Zod, mirrors backend)

**`reportFiltersSchema`** (validates URL params; invalid values are dropped and defaults applied)
- `dateFrom`, `dateTo`: `YYYY-MM-DD`; `dateFrom <= dateTo`; span <= 366 days (backend 422). Default: the last 7 days ending today IST.
- `requirementId`: uuid, optional.
- `status`: comma list of `VisitStatus` values; optional.
- `late`: `true | false`, optional.
- `q`: trimmed, min 2 chars when present (shorter values are not sent).
- `sort`: comma list of `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds`, each optionally prefixed `-`; unknown values are dropped; default `-visitDate,slotStart` (R9).
- `page` >= 1; `pageSize` 1-200, default 50.

**`noShowSchema`**: `note` optional <= 500 (matches event reason size).

**`closeOpenSchema`** (Admin, today's visits only)
- `exitedAt`: ISO with `+05:30`; not in the future; not earlier than `admittedAt`/`arrivedAt` of the visit (hint, server decides).
- `reason`: trim, required, 5-500 chars.
- `passOutcome`: `returned | not_returned | lost`, required (no default, L1).

## 8. UX rules

1. `/reports` renders filters, metrics and history together. Each block has its own skeleton, empty state and error-with-Retry, so a failing metrics call does not hide the history.
2. Filters live in the URL, so a reload or a shared link reproduces the view. A change resets `page` to 1.
3. A range over 366 days is blocked in the picker with the message "Choose 366 days or fewer". The server's `422` is shown the same way as a fallback.
4. History empty state: "No visits for these filters" with Reset filters. It shows the active range in IST.
5. The default order is `visitDate desc, slotStart asc` (R9). Sortable headers (Date, Slot, Candidate, Status, Arrived, Waited, Inside) toggle asc/desc and write `sort` to the URL (`-field` for descending); other columns have no sort control; a sort change resets `page` to 1. A `422` for an unknown sort falls back to the default.
6. Durations (wait, inside) use the shared format `1h 05m` / `12m` / `—`. Timestamps show `HH:mm` IST, with the date in the Date column. Anything unset shows `—`.
7. Phone numbers in the table are masked (last 4). The detail sheet shows the full number with a copy button.
8. Anonymised visits (name `Anonymised`, no phone/email) render with muted text and an "Anonymised" tag; they still count in metrics.
9. The status column uses the shared `StatusBadge`. A visit with `leftBeforeAdmit=true` shows "Left before admit" instead of plain Exited (D24). `late=true` shows a Late chip even when the status is Exited or Inside.
10. **Metrics.** Cards: Scheduled, Arrived, No-show (count and rate), Late (count and rate), Avg wait, Max wait, Avg time inside, Peak passes in use, Left before admit. Rates arrive as fractions 0-1 (or `null` when the denominator is 0, R9) and display as percentages with one decimal (fraction x 100); `null` shows `—`, not `0%`.
11. Metrics ignore `status`, `late` and `q`. When any of those is set, a note under the cards says "Metrics cover the date range and requirement only."
12. The "By day" table lists `byDay` rows with the same columns as the totals; it is collapsed by default and scrolls horizontally on narrow screens. No charts.
13. **Export.** Export buttons are disabled while filters are invalid or while a download is pending, and show a spinner. Every export first shows `ExportConfirmDialog`: "This file contains personal data. Exports are logged with your name." (D26). TA and Admin both see the buttons (no extra permission).
14. The visits CSV uses the current filters but not `page`; the metrics CSV uses the metrics filters. If the visible list is empty, the visits export button is disabled.
15. A failed export shows the server's message in a toast and never navigates the page. A `403` is shown as "You can't export."; `429 RATE_LIMITED` as "Too many exports. Wait a minute."
16. **EOD.** The page defaults to today. A date picker lets TA open an earlier day (read-only). The summary bar shows counts per section; when all are zero it shows "All clear. Nothing to reconcile" (`EmptyState`).
17. Sections, in order: Carried over from earlier days (shown first, with a warning banner "N items from earlier days still open"), Still inside, Stepped out, Passes (blocked or not returned), Scheduled but never arrived. Empty sections are collapsed with their `emptyText`.
18. Each row shows the data TA needs to phone or chase: name, masked phone with reveal, requirement, slot, relevant timestamps, pass number. Carry-over rows show their original `visitDate`.
19. The EOD page auto-refreshes through live invalidation while viewing today; a "Last updated hh:mm:ss" label (from the response `asOf`) and a Refresh button are always present. TA/Admin can open any past date (R9).
20. EOD CSV export follows rules 13 and 15.
21. **Mark no-show** (TA/Admin): only for rows of today whose `late=true`. Uses a `ConfirmDialog` with an optional note. `409 INVALID_TRANSITION` shows "This visit is no longer scheduled" and refetches. For past-date rows the action is hidden and the text says "Ask an Admin to correct".
22. **Close item** (Admin only, today only): dialog validated by `closeOpenSchema`. TA does not see the button. Past days are never closable here; Admin follows the "Correct" link instead.
23. No EOD action changes anything by itself at day end: the report is a view; nothing is closed automatically (backend 8: `eod-report` never mutates status).
24. Role gating: `/reports*` is wrapped in `RequireRole(['ta','admin'])`; Admin-only controls are hidden for TA, not disabled.

## 9. Edge cases

- Range includes days with no visits: `byDay` may omit them; the table shows only returned rows.
- Range returns 0 scheduled: rates `—`, averages `—`.
- Very large result (366 days x ~300 visits): history pages server-side (50 rows); export streams and is saved as a blob (UI shows "Preparing file…").
- A filter combination that is stale after retention anonymised old rows: rows still list with "Anonymised" and keep their timings.
- The date changes to the next day while the EOD page is open: `server.day_changed` resets "today" and refetches.
- A candidate marked no-show by another TA while the EOD page is open: the live invalidation removes the row; a pending dialog's submit returns 409 (rule 21).
- EOD for a day before the retention window: names show as "Anonymised".
- `carriedOver` item has been fixed by an Admin: it disappears on refetch; the morning alert's link opens the same page.
- Opening `/reports/eod?date=<future date>`: the server returns empty lists; show "No data for a future date".
- `403` from any endpoint (session role changed): shown as a Forbidden message, then `useAuth` refreshes.

## 10. Acceptance criteria

1. Given TA opens `/reports`, when it loads, then `GET /reports/visits` and `GET /reports/metrics` are called with `dateFrom` 6 days ago, `dateTo` today (IST) and `pageSize=50`.
2. Given the status filter is set to `no_show,exited`, when applied, then the URL and request carry `status=no_show,exited` and the page resets to 1.
3. Given a 400-day range is chosen, when applied, then no request is sent and the 366-day message shows.
4. Given a filtered history, when a row is clicked, then the detail sheet shows the full phone and all timings in IST.
5. Given an anonymised visit, when rendered, then it shows "Anonymised" in muted text and a `—` phone.
6. Given metrics totals with `scheduled = 0`, when rendered, then rate cards show `—`.
7. Given a `status` filter is active, when metrics render, then only `dateFrom`, `dateTo` and `requirementId` are sent and the note about metrics coverage shows.
8. Given the history is non-empty, when TA presses "Export visits (CSV)" and confirms, then `GET /reports/export/visits.csv` is called with the current filters and no `page`, and a file named from `Content-Disposition` is saved.
9. Given the export confirmation, when TA cancels, then no request is made.
10. Given the server returns a JSON error for an export, when handled, then a toast shows its message and the page does not navigate.
11. Given `/reports/eod`, when it loads, then `GET /reports/eod?date=<today>` is called and sections render counts from the response.
12. Given all EOD lists are empty, when rendered, then "All clear" shows.
13. Given a non-empty `carriedOver`, when rendered, then it appears first with the warning banner and each row shows its original date.
14. Given a late `scheduled` visit in `scheduledNoArrival`, when TA confirms Mark no-show, then `POST /visits/:id/no-show` is sent and the row leaves the section after refetch.
15. Given a TA user, when viewing the EOD page, then "Close item" is not rendered; for an Admin on an `inside` or `stepped_out` visit of today it is, and submit sends `{exitedAt, reason, passOutcome}`.
16. Given a `visit.upsert` for today while viewing today's EOD, when received, then the EOD query is invalidated once, debounced.
17. Given a Security user, when they open `/reports`, then access is denied and no report request is made.
18. Given a reload on `/reports?status=late...`, when the page loads, then the filters are restored from the URL; invalid values fall back to defaults.
19. Given no `sort` in the URL, when history loads, then the request has no sort (server default `visitDate desc, slotStart asc`) and the headers show that order; given the user clicks "Waited" twice, then requests carry `sort=waitSeconds` then `sort=-waitSeconds`.
20. Given metrics with `noShowRate: 0.0625` and `lateRate: null`, when rendered, then the cards show "6.3%" (one decimal) and `—`.
21. Given an EOD response where a blocked pass also appears in `passNotReturned[]`, when rendered, then the pass shows once (de-duplicated by `passNumber`).
22. Given an export response with `Content-Disposition: attachment; filename="eod_2026-12-12.csv"`, when saved, then the file is named exactly that.
23. Given an Admin closes an `inside` visit without choosing a `passOutcome`, when submitting, then the form is blocked; for a `stepped_out` visit the picker is hidden and no `passOutcome` is sent (L1).

## 11. Out of scope

Charts and trend analytics, scheduled/emailed reports, saved report presets, Excel export, in-place editing of visits, the Security end-of-day screen (feature `gate`), alert acknowledgement (feature `dashboard`), audit-log export, column sorting, comparison between periods, print layouts.

## 12. Contract gaps

1. Resolved: R9. EOD section shapes are canonical in the reporting spec: `passesBlocked[]` lists blocked passes, `passNotReturned[]` lists today's visits with `Visit.passOutcome = not_returned` (read from the column, L1); they may overlap and the UI de-duplicates by `passNumber`; `carriedOver[]` items are `{kind:"visit", visit}` or `{kind:"pass", pass}`.
2. Resolved: R9. Rates are fractions 0-1, or `null` when the denominator is 0.
3. Resolved: R9. `byDay` has one entry per date with at least one visit, ascending, with the same fields as `totals`.
4. Resolved: R9. `sort` allow-list `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds`; default `visitDate desc, slotStart asc`.
5. Resolved: R9. `GET /reports/eod?date=` is any date for TA/Admin (computed from current data); Security today only. A future date is still assumed to return empty lists (not stated).
6. Resolved: R9. CSV responses set `Content-Disposition: attachment; filename="visits_<from>_<to>.csv"` (likewise `metrics_…`, `eod_<date>.csv`); the audit row is written before streaming.
7. `GET /requirements` allowed page size (assumed up to 200) for the filter dropdown; no endpoint lists "requirements with visits in range".
8. Mark no-show (W8.3) is a `coordination` endpoint (`POST /visits/:id/no-show`) reused here through this feature's own hook; it requires `late=true`. Visits of earlier days cannot be marked no-show (T7 needs `visitDate = today`), so the carry-over route is Admin correction.
9. W8.3 says TA "closes" scheduled-no-arrival items; the contract offers only no-show for TA (cancel would be wrong semantically after the day). This spec uses no-show.
