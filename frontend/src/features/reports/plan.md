# reports (frontend): feature plan

**Contract:** [SPEC.md](SPEC.md) · **Design:** [design.html](design.html) (also `layout.html#s-reports`) · **Work items:** [tasks.md](tasks.md)
**QA suite:** [backend reporting test-cases](../../../../backend/src/modules/reporting/test-cases.md) (`/reports`, `/reports/eod`, UI and API)
**Backend:** [reporting module](../../../../backend/src/modules/reporting/plan.md) · **Global plan:** [plan.md](../../../../plan.md) task F9
**Status:** Basic version built (F9, 2026-12-13): history table, metrics, three CSV links. The end-of-day page, URL-synced filters, sorting, the detail sheet and the export confirmation are not built yet.

## 1. Scope

Look-back and close-out views for TA and Admin:
- Visit history over a date range, with filters.
- Metrics for the same range.
- Audited CSV export.
- The end-of-day reconciliation page with three narrow actions: Mark no-show, Cancel visit, and Close item (Admin).

## 2. Spec versus build

| Spec | Built today (`ReportsPage.tsx`, 83 lines) | Gap |
|---|---|---|
| `ReportFilters` URL-synced (`dateFrom`, `dateTo`, `requirementId`, `status`, `late`, `q`, `sort`, `page`), 366-day limit | Date range, status, search, pager in local state | Not in the URL (AC 18); no requirement filter (AC 34) or range check (AC 3, 32) |
| `MetricsPanel` (rates one decimal, `—` for null) | Metrics tiles | Check formatting (AC 6, 20, 31) |
| `HistoryTable` with sortable headers, durations per R10, "Anonymised" rows | Table and pager | No sort (AC 19); check durations (AC 24) |
| `VisitDetailSheet` (full phone, all timings) | Not built | Missing (AC 4) |
| `ExportButtons` + `ExportConfirmDialog`, filename from `Content-Disposition`, JSON error toast | Plain links to the three CSV URLs | No confirmation, no error handling (AC 8–10, 22, 26) |
| `/reports/eod` page with sections, carry-over first, close-out actions | Not built (only the EOD CSV link) | Missing (AC 11–16, 21, 23, 27–30) |

## 3. Approach for the remaining work

1. Add `hooks/useReportFilters.ts` (URL-synced, Zod-validated, fall back to defaults) and the requirement filter. The 366-day check runs before any request.
2. Add sortable headers, `VisitDetailSheet`, and the export flow: confirmation dialog, then fetch through `apiClient` as a blob, saved with the header filename, with an error toast on JSON errors.
3. Build `EodPage` at `/reports/eod`: the summary bar, the sections (carry-over first), the de-duplicated pass issues, the Mark no-show / Cancel visit / Close item dialogs, and debounced live invalidation.
4. Add Vitest tests for filters and formatting, and a Playwright flow for the EOD close-out.

## 4. Rules that must not regress

- Every export is audited server-side. The client never builds CSV itself.
- Rates show `—` when the denominator is 0, never `0 %`.
- Security is denied; no report request is sent for Security.

## 5. Verify

`cd frontend && npm run typecheck && npm run lint && npm test`. Then run the `ui-reviewer` and `ux-reviewer` agents.
