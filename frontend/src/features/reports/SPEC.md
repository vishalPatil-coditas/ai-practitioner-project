# Frontend feature: `reports`

**Status:** v1.0 · **Date:** 2026-12-12 · **Conforms to:** `backend/SPEC.md` and the frontend root spec. Binding decisions: D11, D16, D18, D24, D26, W8, N8, N10. Roles: TA and Admin. Security has no access to `/reports*` (its own end-of-day view belongs to the `gate` feature).

## 1. Purpose

Look-back and close-out views for TA and Admin:

- visit **history** over a date range with filters (F-R1),
- **metrics** for the same range (F-R2),
- **CSV export** of the filtered list and of the metrics (F-R3, D26),
- the **end-of-day reconciliation** report: who is still inside or stepped out, passes not returned or blocked, scheduled candidates who never arrived, and items **carried over** from earlier days (F-R4, W8).

Reports are read-mostly. The only writes are three narrow close-out actions on the EOD page: Mark no-show, Cancel visit and Close item (UX rules 21-23 and 25). Charts and trend analytics are a later phase.

## 2. Requirements traced

| ID | Requirement | Covered by |
|---|---|---|
| F-R1 | Date-range history with filters (date, requirement, status) | `HistoryTable`, `ReportFilters` |
| F-R2 | Metrics: scheduled, arrived, no-show rate, late rate, avg/max wait, avg time inside, peak passes in use | `MetricsPanel` |
| F-R3 / D18 | CSV export of the filtered list and metrics | `ExportButtons` |
| D26 | All TA/Admin may export; every export is audited | Export confirmation text; no extra permission UI |
| F-R4 / W8 | End-of-day report of open items | `EodPage` and its sections |
| W8.2 | Unresolved items carry over to the next morning | `CarryOverSection` |
| W8.3 | Scheduled with no arrival at day end are listed for TA to close; clean-up of old unresolved `scheduled` visits is done here (SCHED-Q3) | `NoArrivalSection` with Mark no-show (late) or Cancel visit (not late); `CarryOverSection` Cancel visit |
| D11 | Pass number recorded at entry, returned at exit | History pass column; EOD pass sections |
| D23 | Pass `blocked` (`not_returned` / `lost`); only Admin corrects earlier days or unblocks | EOD pass section links |
| D24 | "Left" = Exited incl. left-before-admit (sub-count); Stepped out separate | Metrics and status labels |
| N8 | PII minimised; anonymised rows stay readable | Phone masking; "Anonymised" rendering |
| N10 | IST everywhere | `utils` IST formatting |

## 3. Pages & routes

| Route | Roles | Page component | Notes |
|---|---|---|---|
| `/reports` | TA, Admin | `pages/ReportsPage.tsx` | Metrics panel above the history table; shared filters. URL: `?dateFrom&dateTo&requirementId&status&late&q&sort&page&pageSize` |
| `/reports/eod` | TA, Admin | `pages/EodPage.tsx` | URL: `?date=YYYY-MM-DD` (default today IST; TA and Admin may open any date from 2000-01-01 to today + 366 days, R9, REPORTING-Q2). An invalid or out-of-range `?date=` falls back to today (REPORTING-Q4) |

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
  components/eod/CancelVisitDialog.tsx
  api.ts                                  reportKeys + hooks
  schemas.ts                              reportFiltersSchema, closeOpenSchema, noShowSchema, cancelVisitSchema
  hooks/useReportFilters.ts               URL-synced, validated filter state
  hooks/useEodLiveInvalidation.ts         debounced invalidation, subscribed with `liveSocket.on` (services/socket); the `useLiveEvents` `handlers` option accepts only `session.*` (FL2)
  constants.ts                            date presets, status labels, column definitions
```

Shared pieces used (not owned here): `DataTable`, `StatusBadge`, `FlagChips`, `EmptyState`, `ConfirmDialog`, `utils` (IST formatting, durations, phone masking, CSV download).

## 5. Components

| Component | Props summary | Behaviour |
|---|---|---|
| `ReportFilters` | `value, onChange` | Date range, requirement select (all requirements including archived), status multi-select, Late (Any / Yes / No), search box (2-64 chars after trim, 400 ms debounce; `%` and `_` are literal characters; a 1-char value is not sent, REPORTING-Q3), Reset. Writes to the URL. |
| `DateRangePicker` | `from, to, onChange` | Presets: Today, Yesterday, Last 7 days, Last 30 days, This month, Custom. Max range 366 days counted inclusively (`dateTo - dateFrom <= 365`); dates from 2000-01-01 to today + 366 days (REPORTING-Q2/Q4). |
| `MetricsPanel` | `filters` | KPI cards plus a collapsible "By day" table. Own loading and error state. |
| `MetricCard` | `label, value, hint?, tone?` | Large value, small label; value uses the shared duration/percent format; `—` when null or no data. |
| `HistoryTable` | `filters, sort, onSortChange` | `DataTable` with paging and server-side sorting on the R9 allow-list. Columns: Date, Slot, Candidate (masked phone), Requirement, Status (`StatusBadge`), Flags (`FlagChips`: late, back-entered, left before admit, source), Arrived, Admitted, Exited, Waited, Inside, Pass. Sortable headers (R9): Date (`visitDate`), Slot (`slotStart`), Candidate (`candidateName`), Status (`status`), Arrived (`arrivedAt`), Waited (`waitSeconds`), Inside (`insideSeconds`); the other columns are not sortable. Row click opens `VisitDetailSheet`. |
| `VisitDetailSheet` | `visit` | Read-only summary with all timings, full phone with copy, notes, panel text. For Admin: links "Audit trail" and "Correct this visit" (plain URLs to `/admin/audit`, no import of the admin feature). |
| `ExportButtons` | `filters, disabled` | "Export visits (CSV)" and "Export metrics (CSV)". Each opens `ExportConfirmDialog`, then downloads. |
| `ExportConfirmDialog` | `kind, filters, onConfirm` | States the file contains personal data (names, phone, email), is generated for the current filters, and that the export is logged. |
| `EodSummaryBar` | `report` | Count chips per section; "All clear" state when every list is empty; export button. |
| `EodSection` | `title, count, children, emptyText` | Collapsible card with a count badge. |
| `InsideSection` / `SteppedOutSection` | `items, date, asOf` | Table: name, requirement, slot, arrived, admitted, pass #, time since admit (a running clock shown as `mm:ss` / `h:mm:ss`, live from the report `asOf` plus `useNow` when viewing today, F6; for another date a static value in the R10 format). Today only: "Close item" for Admin. |
| `PassIssuesSection` | `passes, visits` | Blocked passes (`passesBlocked[]`: number, reason `not_returned`/`lost`, since) and visits whose pass was not returned (`passNotReturned[]`, outcome `not_returned`). The two lists may overlap, so rows are de-duplicated by `passNumber` (R9). Admin sees "Unblock in Settings" link to `/admin/settings?tab=passes`. A pass that is in both lists is one row listing all its reasons together (for example "Blocked, not returned"), matching the EOD CSV where reasons are joined once per pass number (REPORTING-Q8). Blocked passes are current-state data: the list is empty for any date other than today and the section says "Pass status is only shown for today" (REPORTING-Q2). |
| `NoArrivalSection` | `items, date` | Scheduled visits with no arrival and no no-show. Row action by state (REPORTING-Q12): a Late visit (`late=true`, today only) offers "Mark no-show"; a visit that is not late offers "Cancel visit" (clean-up). For a past date no no-show is possible (the backend needs `visitDate = today`), so rows offer "Cancel visit" only. |
| `CarryOverSection` | `items` | Items from earlier days (`{kind:"visit", visit}` or `{kind:"pass", pass}`), each with an "From 11 Dec" badge and the original status. A visit still `scheduled` offers "Cancel visit" to TA and Admin (W8.3 clean-up, SCHED-Q3). Other visit statuses: Admin gets "Correct" link to `/admin/audit?tab=tools&visitId=`; TA sees "Ask an Admin to correct". |
| `CancelVisitDialog` | `visit` | `ReasonDialog` for "Cancel visit": reason optional <= 300 with the hint "Don't enter phone numbers or emails" (AUDIT-Q13). Text: "Cancel this visit? It will be removed from the open items." |
| `CloseOpenItemDialog` | `visit` | Admin-only form to close today's open visit (actual exit time, reason, pass outcome). |

## 6. Data / API usage

Query keys: `reportKeys = { visits: (f) => ['reports','visits', f], metrics: (f) => ['reports','metrics', f], eod: (date) => ['reports','eod', date], requirements: ['requirements','all'] }`. `f` is the normalised filter object.

| Hook | Endpoint | Key / invalidation |
|---|---|---|
| `useReportVisits(f)` | `GET /reports/visits?dateFrom&dateTo&requirementId&status&late&q&sort&page&pageSize` (`sort` is a comma list of allow-listed fields, `-` prefix for descending; default `-visitDate,slotStart`, R9) | `visits(f)` (`f` includes `sort`); `placeholderData: keepPreviousData`; `meta.{page,pageSize,total}` |
| `useReportMetrics(f)` | `GET /reports/metrics?dateFrom&dateTo&requirementId` | `metrics(f)` (only these three filters are sent) |
| `useRequirementOptions` | `GET /requirements?active=all&page=1&pageSize=100` (active and archived; the list maximum is 100, R4, so further pages are fetched until `meta.total` is reached) | `requirements`; `staleTime` 10 min |
| `useExportVisitsCsv` | `GET /reports/export/visits.csv` with the same filters as the list (no `page`) | none; uses the CSV download util |
| `useExportMetricsCsv` | `GET /reports/export/metrics.csv` with the metrics filters | none |
| `useEodReport(date)` | `GET /reports/eod?date` -> `{asOf, date, inside[], steppedOut[], passesBlocked[], passNotReturned[], scheduledNoArrival[], carriedOver[]}` (TA/Admin: any date from 2000-01-01 to today + 366 days, else 422; Security gets today only and `[]` for `scheduledNoArrival` and `carriedOver`, R9. For a future date `carriedOver` and `passesBlocked` are `[]`; for a past date `passesBlocked` is `[]` because blocked passes are current-state data, while the visit-based sections come from stored data, REPORTING-Q2) | `eod(date)` (local, non-live); `staleTime` 15 s |
| `useExportEodCsv` | `GET /reports/eod/export.csv?date` | none |
| `useMarkNoShow` | `POST /visits/:id/no-show` `{note?}` | invalidate `eod(date)`; patch the visit in the cache |
| `useCancelVisit` | `POST /visits/:id/cancel` `{reason?}` + `If-Match` (`version` from the row's visit); used for never-arrived rows that are not late and for `scheduled` carry-over rows (REPORTING-Q12, SCHED-Q3). The body holds only `reason` (strict bodies, R2) | `patchVisitCaches(visit)` from the response; invalidate `eod(date)` |
| `useCloseOpenVisit` | `POST /gate/visits/:id/close-open` `{exitedAt, reason, passOutcome}` (Admin); `passOutcome` is **required for `inside` visits and omitted for `stepped_out`**, no default (L1/R2, backend T14); today only (a past day returns `409 VISIT_NOT_TODAY`; use Admin correction, L9); `idempotencyKey: true` (gate action, F2) | `patchVisitCaches(visit)` from the response; invalidate `eod(date)` |

The CSV download util requests with credentials, checks the response is `text/csv` (otherwise parses the JSON error into `ApiError`), takes the filename from `Content-Disposition` (the server always sets `attachment; filename="visits_<from>_<to>.csv"`, likewise `metrics_<from>_<to>.csv` and `eod_<date>.csv`, R9; the same names are a defensive fallback), and saves a blob. `<date>` is always the actual IST date of the report (for example `eod_2026-12-14.csv`), also when the page was opened without `?date=`; the fallback resolves "today" to the real IST date and never produces `eod_today.csv` (REPORTING-Q9). The EOD CSV has `reason` and `since` columns for pass rows; a pass appears once per number with its reasons joined (`blocked;not_returned`), and carried-over pass rows fill `passNumber`, `reason` and `since` while their visit columns stay empty (REPORTING-Q8; server-built, the client only saves the file). Running intervals in the visits CSV are measured to the request time and each row carries its status, so a still-open visit is recognisable (REPORTING-Q6). Exports share a limit of 6 per minute across the three export routes; a `429` or `422` produces no file and no audit row (R6, REPORTING-Q7). The server writes the audit row before streaming, so a failed audit returns an error with no file.

**Live events consumed** (`useLiveEvents`). History and metrics are historical and not live. Only the EOD page reacts, and only when `date` is today:

| Event | Handling |
|---|---|
| `visit.upsert` (room `staff:{today}`) | `useEodLiveInvalidation` invalidates `eod(today)`, debounced 1 s (EOD buckets are derived server-side, so patching in place is not safe). |
| `passes.updated` (`staff:all`) | Same invalidation. |
| `server.day_changed` | Reset a "today" date and refetch. |

## 7. Forms & validation (Zod, mirrors backend)

**`reportFiltersSchema`** (validates URL params; invalid values are dropped and defaults applied)
- `dateFrom`, `dateTo`: `YYYY-MM-DD`; `dateFrom <= dateTo`; both within 2000-01-01 to today + 366 days; span <= 366 days counted inclusively, i.e. `dateTo - dateFrom <= 365` (backend 422, REPORTING-Q2/Q4). Default: the last 7 days ending today IST.
- EOD page `date` (separate from the range): same bounds; an invalid or out-of-range value falls back to today.
- `requirementId`: uuid, optional.
- `status`: comma list of `VisitStatus` values; optional.
- `late`: `true | false`, optional.
- `q`: trimmed, 2-64 chars when present (shorter values are not sent, longer ones are cut at 64; `%` and `_` are literal, REPORTING-Q3).
- `sort`: comma list of `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds`, each optionally prefixed `-`; unknown values are dropped; default `-visitDate,slotStart` (R9).
- `page` >= 1 (a `page` or `pageSize` that is not a positive integer is dropped); `pageSize` 1-200, default 50. A page past the last returns an empty list with 200: when the table is empty and `page > 1`, the page resets to 1 (R4).

**`noShowSchema`**: `note` optional <= 500 (matches event reason size), with the hint "Don't enter phone numbers or emails" (AUDIT-Q13).

**`cancelVisitSchema`**: `reason` optional <= 300, trimmed, with the same hint.

**`closeOpenSchema`** (Admin, today's visits only)
- `exitedAt`: ISO with `+05:30`; not in the future; not earlier than `admittedAt`/`arrivedAt` of the visit (hint, server decides).
- `reason`: trim, required, 5-500 chars (whitespace-only is empty), with the hint "Don't enter phone numbers or emails" (AUDIT-Q13).
- `passOutcome`: `returned | not_returned | lost`, required (no default, L1).

## 8. UX rules

1. `/reports` renders filters, metrics and history together. Each block has its own skeleton, empty state and error-with-Retry, so a failing metrics call does not hide the history.
2. Filters live in the URL, so a reload or a shared link reproduces the view. A change resets `page` to 1.
3. A range over 366 days is blocked in the picker with the message "Choose 366 days or fewer". The server's `422` is shown the same way as a fallback.
4. History empty state: "No visits for these filters" with Reset filters. It shows the active range in IST.
5. The default order is `visitDate desc, slotStart asc` (R9). Sortable headers (Date, Slot, Candidate, Status, Arrived, Waited, Inside) toggle asc/desc and write `sort` to the URL (`-field` for descending); other columns have no sort control; a sort change resets `page` to 1. A `422` for an unknown sort falls back to the default. Rows with an empty value in the sorted column (for example no `arrivedAt`) are listed last in both directions (R4); the client does not re-sort them.
6. Finished and averaged durations (wait, inside, metrics tiles, history table, CSV) use the shared format from `utils/durations` (R10); live running timers (such as the "time since admit" clock in the EOD Still inside table) keep a ticking `mm:ss` / `h:mm:ss` display (PM ruling on R10). The R10 format is rounded to the nearest minute, never seconds: 2175 s shows `36m`, 4320 s shows `1h 12m`, under 60 s shows `<1m`, and unset shows `—`. Intervals of a visit that is still open (waiting or inside) are measured to the time of the request, so they are a snapshot that changes on refetch; the history table does not tick them, and the Status column tells the reader the visit was still open (REPORTING-Q6). Timestamps show `HH:mm` IST, with the date in the Date column. Anything unset shows `—`.
7. Phone numbers in the table are masked (last 4). The detail sheet shows the full number with a copy button.
8. Anonymised visits (name `Anonymised`, no phone/email) render with muted text and an "Anonymised" tag; they still count in metrics.
9. The status column uses the shared `StatusBadge`. A visit with `leftBeforeAdmit=true` shows "Left before admit" instead of plain Exited (D24). `late=true` shows a Late chip even when the status is Exited or Inside.
10. **Metrics.** Cards: Scheduled, Arrived, No-show (count and rate), Late (count and rate), Avg wait, Max wait, Avg time inside, Peak passes in use, Left before admit. Rates arrive as fractions 0-1 (or `null` when the denominator is 0, R9) and display as percentages with one decimal (fraction x 100); `null` shows `—`, not `0%`. Peak passes in use is `0` (not `—`) when the range had no admits (REPORTING-Q1). Average and maximum durations use the R10 format (`36m`, `1h 12m`, `<1m`).
11. Metrics ignore `status`, `late` and `q`. When any of those is set, a note under the cards says "Metrics cover the date range and requirement only."
12. The "By day" table lists `byDay` rows with the same columns as the totals; it is collapsed by default and scrolls horizontally on narrow screens. No charts.
13. **Export.** Export buttons are disabled while filters are invalid or while a download is pending, and show a spinner. Every export first shows `ExportConfirmDialog`: "This file contains personal data. Exports are logged with your name." (D26). TA and Admin both see the buttons (no extra permission).
14. The visits CSV uses the current filters but not `page`; the metrics CSV uses the metrics filters. If the visible list is empty, the visits export button is disabled.
15. A failed export shows the server's message in a toast and never navigates the page. A `403` is shown as "You can't export."; `429 RATE_LIMITED` as "Too many exports. Wait a minute." (the limit is 6 per minute shared by the three export buttons, R6; the buttons stay disabled for the `Retry-After` time)
16. **EOD.** The page defaults to today. A date picker lets TA open an earlier day (read-only; the picker allows 2000-01-01 to today + 366 days). For a date other than today the Passes section is empty with the note "Pass status is only shown for today", and for a future date `carriedOver` is empty too and the page lists the real scheduled visits of that date from the server (REPORTING-Q2). The summary bar shows counts per section; when all are zero it shows "All clear. Nothing to reconcile" (`EmptyState`).
17. Sections, in order: Carried over from earlier days (shown first, with a warning banner "N items from earlier days still open"), Still inside, Stepped out, Passes (blocked or not returned), Scheduled but never arrived. Empty sections are collapsed with their `emptyText`.
18. Each row shows the data TA needs to phone or chase: name, masked phone with reveal, requirement, slot, relevant timestamps, pass number. Carry-over rows show their original `visitDate`.
19. The EOD page auto-refreshes through live invalidation while viewing today; a "Last updated hh:mm:ss" label (from the response `asOf`) and a Refresh button are always present. TA/Admin can open any past date (R9).
20. EOD CSV export follows rules 13 and 15.
21. **Never-arrived rows** offer exactly one action by state (REPORTING-Q12): a Late visit of today offers **Mark no-show**; a visit that is not late (and any row of a past date) offers **Cancel visit** (rule 25). **Mark no-show** (TA/Admin): only for rows of today whose `late=true`. Uses a `ConfirmDialog` with an optional note. `409 INVALID_TRANSITION` shows "This visit is no longer scheduled" and refetches. For past-date rows the action is hidden and the text says "Ask an Admin to correct".
22. **Close item** (Admin only, today only): dialog validated by `closeOpenSchema`. TA does not see the button. Past days are never closable here; Admin follows the "Correct" link instead.
23. No EOD action changes anything by itself at day end: the report is a view; nothing is closed automatically (backend 8: `eod-report` never mutates status).
24. Role gating: `/reports*` is wrapped in `RequireRole(['ta','admin'])`; Admin-only controls are hidden for TA, not disabled.
25. **Cancel visit** (TA/Admin, SCHED-Q3 and REPORTING-Q12): offered on never-arrived rows that are not late and on carry-over rows whose visit is still `scheduled` (including past dates, the only place old unresolved `scheduled` visits are cleaned up). Opens `CancelVisitDialog`; on success the row leaves after refetch. `409 INVALID_TRANSITION` (the candidate arrived or the visit changed meanwhile) shows "This visit is no longer scheduled" and refetches. The action is hidden for every other status.
26. **Past-day history** (REPORTING-Q10): the EOD view of a day other than today is read-only history; it shows no live pass state (see rule 16) and no auto-refresh.

## 9. Edge cases

- Range includes days with no visits: `byDay` may omit them; the table shows only returned rows.
- Range returns 0 scheduled: rates `—`, averages `—`.
- Very large result (366 days x ~300 visits): history pages server-side (50 rows); export streams and is saved as a blob (UI shows "Preparing file…").
- A filter combination that is stale after retention anonymised old rows: rows still list with "Anonymised" and keep their timings.
- The date changes to the next day while the EOD page is open: `server.day_changed` resets "today" and refetches.
- A candidate marked no-show by another TA while the EOD page is open: the live invalidation removes the row; a pending dialog's submit returns 409 (rule 21).
- EOD for a day before the retention window: names show as "Anonymised".
- `carriedOver` item has been fixed by an Admin: it disappears on refetch; the morning alert's link opens the same page.
- Opening `/reports/eod?date=<future date>` (up to today + 366 days): `carriedOver` and `passesBlocked` are empty and the page shows the real scheduled visits of that date (visit-based sections as stored; no empty-state message is invented while the server returns visits). Mark no-show and Cancel visit are hidden for a future date; the banner says "Future date: nothing to reconcile yet" only when every list is empty. A date beyond that range, or an invalid one, falls back to today.
- `?page=` past the last page: the server returns an empty list; the page resets to 1.
- Search text with `%` or `_`: treated literally by the server (REPORTING-Q3).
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
24. Given a visit with `waitSeconds` 2175, `insideSeconds` 4320 and another with 40, when rendered, then they show `36m`, `1h 12m` and `<1m` (R10).
25. Given a still-open `inside` visit in the history, when the list is fetched, then its Inside value is measured to the request time, its Status reads Inside, and the CSV row carries the status (REPORTING-Q6).
26. Given the visits export is saved on 14 Dec 2026 IST for the EOD of that day and the header is missing, when the fallback name is built, then it is `eod_2026-12-14.csv`, never `eod_today.csv` (REPORTING-Q9).
27. Given a late `scheduled` row in `scheduledNoArrival` today, then the row offers Mark no-show; given a not-late row, then it offers Cancel visit and sends `POST /visits/:id/cancel` with `If-Match` (REPORTING-Q12).
28. Given a past date, when the never-arrived or carry-over `scheduled` rows render, then Cancel visit is offered and Mark no-show is not (SCHED-Q3).
29. Given `/reports/eod?date=garbage`, when the page loads, then `GET /reports/eod?date=<today>` is called (REPORTING-Q4).
30. Given a past date, when the EOD report renders, then the Passes section is empty with "Pass status is only shown for today" (REPORTING-Q2).
31. Given a range with no admits, when metrics render, then Peak passes in use shows `0` (REPORTING-Q1).
32. Given a range of exactly 366 days (`dateTo - dateFrom = 365`), when applied, then it is accepted; 367 days is blocked (REPORTING-Q4).
33. Given a search of 1 character, when typed, then `q` is not sent; given 65 characters, then only 64 are used (REPORTING-Q3).
34. Given the requirement dropdown, when it loads, then `GET /requirements?active=all&pageSize=100` is called and later pages are fetched until all rows are loaded (R4).

## 11. Out of scope

Charts and trend analytics, scheduled/emailed reports, saved report presets, Excel export, in-place editing of visits, the Security end-of-day screen (feature `gate`), alert acknowledgement (feature `dashboard`), audit-log export, column sorting, comparison between periods, print layouts.

## 12. Contract gaps

1. Resolved: R9. EOD section shapes are canonical in the reporting spec: `passesBlocked[]` lists blocked passes, `passNotReturned[]` lists today's visits with `Visit.passOutcome = not_returned` (read from the column, L1); they may overlap and the UI de-duplicates by `passNumber`; `carriedOver[]` items are `{kind:"visit", visit}` or `{kind:"pass", pass}`.
2. Resolved: R9. Rates are fractions 0-1, or `null` when the denominator is 0.
3. Resolved: R9. `byDay` has one entry per date with at least one visit, ascending, with the same fields as `totals`.
4. Resolved: R9. `sort` allow-list `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds`; default `visitDate desc, slotStart asc`.
5. Resolved: R9. `GET /reports/eod?date=` is any date for TA/Admin (computed from current data); Security today only. Future date: `carriedOver` and `passesBlocked` are `[]`; past date: `passesBlocked` is `[]` (see Resolved: REPORTING-Q2 below).
6. Resolved: R9. CSV responses set `Content-Disposition: attachment; filename="visits_<from>_<to>.csv"` (likewise `metrics_…`, `eod_<date>.csv`); the audit row is written before streaming.
7. Resolved: R4. `GET /requirements` allows at most `pageSize` 100, so the filter dropdown pages through `active=all`; no endpoint lists "requirements with visits in range".
8. Mark no-show (W8.3) is a `coordination` endpoint (`POST /visits/:id/no-show`) reused here through this feature's own hook; it requires `late=true`. Visits of earlier days cannot be marked no-show (T7 needs `visitDate = today`).
9. Resolved: REPORTING-Q12 and SCHED-Q3. W8.3 clean-up: a Late never-arrived visit of today offers Mark no-show; a not-late one, any past-date row, and any `scheduled` carry-over row offer Cancel visit (`POST /visits/:id/cancel`, TA and Admin). Other carry-over statuses stay Admin correction.
10. Resolved: REPORTING-Q1. Peak passes in use is `0` with no admits.
11. Resolved: REPORTING-Q2. Date range 2000-01-01 to today + 366 days (else 422); future day: `carriedOver` and `passesBlocked` empty; past day: `passesBlocked` empty (current-state data), visit-based sections from stored data.
12. Resolved: REPORTING-Q3. `q` 2-64 chars, `%`/`_` literal.
13. Resolved: REPORTING-Q4 and R2/R4. 366-day limit counts inclusive days; `pageSize` 1-200 default 50; a bad `?date=` falls back to today; NULLs sort last.
14. Resolved: REPORTING-Q6. Running intervals are measured to request time; CSV rows carry the status.
15. Resolved: REPORTING-Q7 and R6. Exports share 6 per minute; 429/422 write no audit row.
16. Resolved: REPORTING-Q8. A pass appears once with its reasons joined; shown as one row here.
17. Resolved: REPORTING-Q9. The filename uses the actual IST date (`eod_2026-12-14.csv`), never `eod_today.csv`.
18. Resolved: REPORTING-Q10. Past-day EOD is read-only history with no live pass state (the pass pill and alerts panel of the dashboard are handled in `dashboard`).
19. Resolved: REPORTING-Q14 and R10. Durations are rounded to the nearest minute (`36m`, `1h 12m`, `<1m`), never seconds.
20. Resolved: AUDIT-Q13. The hint "Don't enter phone numbers or emails" is shown under every free-text reason (close item, no-show note, cancel reason).
