# reports (frontend): tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd frontend && npm run typecheck && npm run lint && npm test`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| FREP-1 | History table with date range, status, search and pager | F9 | [x] | `ReportsPage.tsx`; axe test |
| FREP-2 | Metrics tiles | F9 | [x] | `ReportsPage.tsx` |
| FREP-3 | CSV links: visits, metrics, EOD | F9 | [x] | `ReportsPage.tsx` |

## Open

| ID | Task | Spec AC | Depends on | Status | Notes |
|---|---|---|---|---|---|
| FREP-4 | `useReportFilters` URL-synced and validated; requirement filter; 366-day check before request | 1–3, 18, 32–34 | — | [ ] | |
| FREP-5 | Sortable history headers (`aria-sort`), R10 durations, anonymised rows | 5, 19, 24, 25 | FREP-4 | [ ] | |
| FREP-6 | Metrics formatting: one decimal, `—` for null, metrics-coverage note with status filter | 6, 7, 20, 31 | — | [ ] | |
| FREP-7 | `VisitDetailSheet` (full phone, IST timings) | 4 | — | [ ] | |
| FREP-8 | Export confirmation dialog; blob download through `apiClient` with header filename; JSON error toast | 8–10, 22, 26 | — | [ ] | |
| FREP-9 | `/reports/eod` page: sections, carry-over first, "All clear", pass issues de-duplicated | 11–13, 21, 29, 30 | — | [ ] | New route in `app/` |
| FREP-10 | EOD actions: Mark no-show (late), Cancel visit (not late or past), Close item (Admin, outcome rules) | 14, 15, 23, 27, 28 | FREP-9 | [ ] | |
| FREP-11 | Debounced EOD invalidation on `visit.upsert` | 16 | FREP-9 | [ ] | |
| FREP-12 | Vitest for filters and formatting; Playwright EOD close-out | — | FREP-10 | [ ] | |
| FREP-13 | Design review follow-ups (PR #7): all nine metric cards with R10 durations and note; EOD columns (phone, slot, pass), summary bar; no-show/cancel/close dialogs; hide Close item for TA; fixed export copy; remaining states | review | — | [ ] | UX/UI review of design.html, 2026-12-15 |

## Adding a task

Next free ID is `FREP-14`.
