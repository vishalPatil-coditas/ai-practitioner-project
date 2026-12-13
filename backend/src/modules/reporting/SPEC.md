# reporting — Module Specification

Conforms to `backend/SPEC.md` (root). Rule IDs `P-n`, acceptance IDs `AC-P-n`.

## 1. Purpose

**Layer L5, read models only.** `reporting` answers "what is the state / what happened" and never changes visit, pass or unscheduled data:

* Live **dashboard snapshot** and **counters** for a date (`DashboardQueryService.counters(date)` is also used by `realtime`).
* **History** of visits with filters (F-R1), **metrics** (F-R2), **CSV exports** (F-R3, audited, D26).
* **End-of-day report** (W8, F-R4) and the two jobs that raise EOD / carry-over alerts.
* `LiveReadService`: the sanctioned DTO read facade (R4) that assembles `VisitDTO`/`GateVisitDTO`/`AlertDTO`/`UnscheduledArrivalDTO`/`PassDTO` for `realtime`.

Its only writes: one `AuditLog` row per export (via `AuditService`), `JobExecution` markers, and alert creation by calling `coordination.AlertsService.raise`.

## 2. Requirements traced

| ID | Covered by |
|---|---|
| F-R1, F-R2, F-R3, F-R4, W8 | P-6..P-25 |
| §7.1 dashboard (counters, timings, passes, alerts) | P-1..P-5 |
| D24 (Left = exited + left-before-admit sub-count; stepped out separate) | P-2, P-3 |
| D26 (all T/A export, audited), S4 | P-14..P-20 |
| D23 (Security resolves today's items; carry-over) | P-21..P-24 |
| N1 (counters source for realtime), N4 (300 visits/day, 30 users), N7 | P-4, P-26..P-28 |
| N8/S3 (no PII in audit meta), O17 (anonymised rows keep metrics) | P-8, P-13, P-16 |
| E6, E7, E9, E12 | §8 |
| Root §3.3 indexes, §6.6 endpoints, §8 jobs `eod-report`, `morning-carryover` | §4, §5 |
| `product-decisions.md` R1, R2, R4, R6, R8, R10, R12 and REPORTING-Q1..Q16 | P-29..P-36, AC-P-23..AC-P-29 |

## 3. Planned files

| File | Role |
|---|---|
| `reporting.module.ts` | Wiring; exports `DashboardQueryService`, `LiveReadService` |
| `controllers/dashboard.controller.ts` | `GET /dashboard/snapshot` |
| `controllers/reports.controller.ts` | `GET /reports/visits`, `/reports/metrics`, `/reports/eod` |
| `controllers/exports.controller.ts` | `GET /reports/export/visits.csv`, `/metrics.csv`, `/reports/eod/export.csv` |
| `services/dashboard-query.service.ts` | `counters(date)`, `snapshot(date, actor)`, ETag |
| `services/live-read.service.ts` | DTO assembly for realtime (batch by ids) |
| `services/history-query.service.ts` | Filtered, paged visit history |
| `services/metrics.service.ts` | Metric SQL + per-day cache for past days |
| `services/eod-report.service.ts` | W8 sections (today and earlier) |
| `services/csv-writer.ts` | RFC 4180 writer: BOM, CRLF, formula-injection guard, IST formatting |
| `services/export.service.ts` | Pre-count, audit, keyset-streamed CSV |
| `repositories/reporting.repository.ts` | **Read-only** parameterised SQL (`$queryRaw`) over Visit/VisitEvent/Pass/UnscheduledArrival (the bounded cross-table aggregate exception, R4); camelCase columns are double-quoted (R6) |
| `jobs/eod-report.job.ts`, `jobs/morning-carryover.job.ts` | Registered via `JobsService.register` |
| `dto/*.dto.ts` | Zod query schemas (`date`, `dateFrom`, `dateTo`, filters, `sort`, pagination) |
| `*.spec.ts` | Unit (formulas, CSV, date math); integration in `backend/test/reporting/` |

## 4. Data / API contracts

### 4.1 Models

Read-only: `Visit`, `VisitEvent`, `Candidate`, `JobRequirement`, `Pass`, `UnscheduledArrival`, `Alert` (via `AlertsService`), `Settings` (via `SettingsService`), `ContactNote` (latest outcome). Writes: `AuditLog export.*` (via `AuditService`), `JobExecution`.

### 4.2 Endpoints (root §6.6; detail added). Dates are IST `YYYY-MM-DD`.

| Endpoint | Roles | Request | Response | Errors |
|---|---|---|---|---|
| `GET /dashboard/snapshot` | T,A | `date` (`YYYY-MM-DD`, default today; any date from 2000-01-01 to today + 366 days, P-29; past and future days are read-only day views, R10) | `{serverTime, asOf, date, counters, passes, passList, visits:VisitDTO[], alerts:AlertDTO[], unscheduledPending: UnscheduledArrivalDTO[], settings{graceMinutes}}` (`asOf` = server time, same instant as `serverTime`, R11), `ETag`, `If-None-Match` → 304. Past and future days include cancelled and rescheduled visits (R10); `passes`/`passList` are current-state data and are returned only when `date` = today (`passList: []`, `passes: null` otherwise, P-29) | 422 malformed, empty or out-of-range `date`; 429 |
| `GET /reports/visits` | T,A | `dateFrom,dateTo` (default today; one given ⇒ other = it), `requirementId`, `status` (comma list), `late`, `q` (2–64 chars after trim, P-6), `sort`, `page` (≥1), `pageSize` (1–200, default 50) | `data: VisitDTO[]`, `meta{page,pageSize,total}`; a page past the last returns 200 with `data: []` | 422 (`dateFrom>dateTo`, range > 366 inclusive days, out-of-range date, `q` of 1 char or > 64, `page`/`pageSize` < 1 or non-numeric, `pageSize` > 200, unknown `sort`, bad `status`/`late`/`requirementId`); 429 |
| `GET /reports/metrics` | T,A | `dateFrom,dateTo,requirementId` (other params such as `status`, `late`, `q` are ignored, P-30) | `{totals:{…}, byDay:[{date,…}]}` | 422; 429 |
| `GET /reports/export/visits.csv` | T,A | same filters as history (ignores `sort`,`page`) | streamed `text/csv; charset=utf-8` | 422, 429 (6/min shared by the three export routes, P-32) |
| `GET /reports/export/metrics.csv` | T,A | metrics filters | CSV | 422, 429 |
| `GET /reports/eod` | S (today only), T,A (any date in the P-29 range) | `date` (`YYYY-MM-DD` or the literal `today`; default today) | `{asOf, date, inside[], steppedOut[], passesBlocked[], passNotReturned[], scheduledNoArrival[], carriedOver[]}` (date-dependent content, P-21, P-29) | 403 (S, other date), 422 (bad or out-of-range date); 400 `DEVICE_ID_REQUIRED` (S without a valid `X-Device-Id`) |
| `GET /reports/eod/export.csv` | T,A | `date` | CSV | 422, 429 |

Check order on every route in this module follows R1 (401 session → 400 `DEVICE_ID_REQUIRED` for Security → 403 role → 422 validation → 429 rate limit handling as in P-35). Default rate limit 300/min/user, 429 `RATE_LIMITED` (R6).

`sort` allow-list (R9): `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds`, each with `-` prefix allowed for descending; default `visitDate desc, slotStart asc` (i.e. `-visitDate,slotStart`); deterministic final tie-break `id`; NULLs sort last in both directions (R4, P-30). Unknown sort ⇒ 422. Export routes add `Content-Disposition: attachment; filename="visits_<from>_<to>.csv"` (`metrics_<from>_<to>.csv` for metrics, `eod_<date>.csv` for EOD with the actual IST date, never `eod_today.csv`; R9, P-33) and `Cache-Control: no-store`. Export throttle: 6/min/user **shared across the three export routes** (R6), max 2 concurrent exports per process (else 429 `RATE_LIMITED`).

## 5. Business rules

**Counters and snapshot (§7.1, D24)**

* **P-1 (base set).** All counters are computed over `Visit WHERE visitDate = :date` by one `SELECT … count(*) FILTER (…)` statement plus one count on `UnscheduledArrival`; served from `idx (visitDate,status)`.
* **P-2 (definitions, root §6.2).**

| Counter | Definition |
|---|---|
| `scheduled` | `status NOT IN (cancelled, rescheduled) AND source <> 'unscheduled'` |
| `arrived` | `firstArrivedAt IS NOT NULL` (any source, any current status) |
| `waiting` | `status = arrived_waiting`; `waitingReady` = of those `ready=true` |
| `inside` | `status = inside` |
| `steppedOut` | `status = stepped_out` (**separate** from `left`) |
| `left` | `status = exited` (includes left-before-admit) |
| `leftBeforeAdmit` | `leftBeforeAdmit = true` (sub-count of `left`). A re-entry candidate who leaves again before re-admit counts as `exited` (in `left`), not in this sub-count (GATE-Q8) |
| `noShow` | `status = no_show` |
| `late` | `status = scheduled AND late` (outstanding) ; `lateTotal` = `late = true` any status |
| `cancelled` | `status = cancelled` |
| `unscheduledPending` | `UnscheduledArrival.status = pending_ta` for the date |
| `computedAt` | server clock at computation |

* **P-3 (identity).** For any date: `arrived = waiting + inside + steppedOut + left` (holds whenever the root invariants I1–I6 hold); `left ≥ leftBeforeAdmit`. Property-tested.
* **P-4.** `counters(date)` is a pure read of committed state, safe to call at 2 Hz by `realtime`; p95 < 30 ms for 300 rows.
* **P-5 (snapshot).** `visits` = all of the date's visits (all statuses), ordered `slotStart, id`, mapped to `VisitDTO` with `waitSeconds`/`insideSeconds` computed against the response `asOf` (R11), `currentPassNumber`, `lastContactOutcome` (lateral join on newest `ContactNote`), `rescheduledToId`, `unscheduledArrivalId`. `passes`/`passList` from `PassQueryService` (current-state data): returned only when `date` = today; for any other date `passList = []` and `passes = null`, and the UI hides the pass pill and the alerts panel ("—", REPORTING-Q10; P-29). `alerts` = `AlertsService.listForSnapshot()` (unacked ∪ today's). `unscheduledPending` = `UnscheduledArrivalDTO[]` for the `pending_ta` rows of the date (R10). The same shape serves any date; for a past date the snapshot is read-only and includes cancelled and rescheduled visits (R10). The visit table of the UI does not list `source = 'unscheduled'` rows (walk-ins have their own Unscheduled section), so the Scheduled tile and its list agree (REPORTING-Q11, frontend rule); the API still returns those rows in `visits`. ETag = weak hash of `(count(visits), sum(Visit.version))` of the date, `max(Pass.stateChangedAt)` (today only), `sum(Alert.version)` of the returned alerts, `sum(UnscheduledArrival.version)` of the date, `Settings.version`; unchanged ⇒ 304 before serialising.

**History (F-R1)**

* **P-6.** Filters combine with AND: `visitDate` range; `requirementId`; `status IN (…)`; `late=true|false` (means `late` flag); `q` (trimmed, 2–64 chars; empty or whitespace-only = no filter; 1 char or > 64 ⇒ 422) = `lower(candidate.name) ILIKE %q%` OR (only when `q` contains ≥ 2 digits) phone contains the digits of `q` OR `lower(email) ILIKE %q%` (trigram indexes); `%` and `_` in `q` are literal characters (escaped), never wildcards (REPORTING-Q3). Includes `source=unscheduled` visits and all statuses unless filtered.
* **P-7.** Range validation: `dateFrom ≤ dateTo`, span ≤ 366 **inclusive** days (`dateTo − dateFrom + 1`), dates inside the P-29 range, else 422 `VALIDATION_ERROR` with `details[0].path`. `total` via `count(*)` on the same predicate.
* **P-8.** Rows are `VisitDTO` (anonymised candidates show name `"Anonymised"`, null email/phone; all timings kept, O17).
* **P-9.** Read access by T/A only; Security gets 403.

**Metrics (F-R2): precise definitions.** Let *base set B* = visits in `[dateFrom, dateTo]` (and `requirementId` if given) with `status NOT IN (cancelled, rescheduled)` and `source <> 'unscheduled'` (identical to the `scheduled` counter).

| Field | Formula |
|---|---|
| `scheduled` | `|B|` |
| `arrived` | count of visits in the date range (same requirement filter, **any source/status**) with `firstArrivedAt IS NOT NULL` |
| `noShow` | `|{v∈B: status = no_show}|` |
| `noShowRate` | `noShow / scheduled`, fraction 0..1 (not a percentage) rounded to 4 decimals; `null` if `scheduled = 0` (R9) |
| `late` | `|{v∈B: late = true}|` (flag stays after arrival, S6) |
| `lateRate` | `late / scheduled` (same rounding/null rule) |
| `avgWaitSec`, `maxWaitSec` | Over *wait sample W* = visits with `firstArrivedAt IS NOT NULL` and a **closed** waiting interval: `firstAdmittedAt IS NOT NULL OR leftBeforeAdmit`. Value per visit = `totalWaitSec` (sum of all its arrived→admit/leave intervals, re-entries included). `avg = round(mean)`, `max = max`; `null` if W empty. Visits still waiting are excluded. |
| `avgInsideSec` | Over *inside sample I* = visits with `firstAdmittedAt IS NOT NULL AND status <> 'inside'`; value = `totalInsideSec`; `round(mean)`; `null` if empty. |
| `leftBeforeAdmit` | `|{v: leftBeforeAdmit = true}|` in range |
| `peakPassesInUse` | Max over days of the per-day maximum concurrency of passes in use, from events (below); `0` when the range (or requirement) has no admits, never `null` (REPORTING-Q1) |

* **P-10 (peak).** For each `visitDate` in range, take the visits' `VisitEvent`s with `type='admitted'` (delta +1) and `fromStatus='inside'` with `toStatus IN ('stepped_out','exited')` (delta −1, includes `eod_closed`). Sort by `occurredAt`, **−1 before +1 at equal instants**, running sum, clamp at ≥ 0, take the per-day max; the range value is the max of the day values. Intervals never closed count until end of that day. A range with no admits yields `0` (REPORTING-Q1). With `requirementId` the peak is that requirement's own concurrency (documented in the OpenAPI description). `corrected` events are ignored (documented limitation). Back-entered events use business `occurredAt`.
* **P-11.** `byDay` = one entry per `visitDate` that has ≥1 visit, ascending, each with the same fields (`peakPassesInUse` per day, `date`).
* **P-12.** Past-day peak and per-day aggregates are cached in-process (LRU, TTL 1 h, key `(date, requirementId)`); today is never cached. A past-day cache entry is invalidated by an Admin correction or an anonymisation touching that date (P-34); otherwise a 1-hour staleness is accepted.
* **P-13.** All aggregates run in SQL; no row-level aggregation in Node. Anonymised visits are included unchanged (O17).

**Exports (F-R3, D26, S4)**

* **P-14.** All T and A can export (D26). Security cannot.
* **P-15 (audit before data).** Order: validate → `count(*)` of the filtered set → insert `AuditLog` (`export.visits_csv|metrics_csv|eod_csv`, `entityType='export'`, `meta{filters, rowCount}`) in its own committed tx → stream (the audit row is written before streaming, R9). Audit failure ⇒ 500 and **no data is sent**. `before/after` null. The audit row is written only when streaming actually starts: a 422, a 429 or a 403 writes no audit row (R7, REPORTING-Q7, P-32).
* **P-16 (no PII in audit).** `meta.filters` copies `dateFrom,dateTo,requirementId,status,late` and replaces `q` with `hasQuery:boolean` (root §10.6). `rowCount` is the pre-count.
* **P-17 (visits.csv).** Columns in order: `visitDate, slotStart, slotEnd, candidateName, candidateEmail, candidatePhone, requirementCode, requirementTitle, panelText, notes, status, source, late, leftBeforeAdmit, backEntered, firstArrivedAt, firstAdmittedAt, exitedAt, waitSeconds, insideSeconds, passNumber, passOutcome, noShowAt, cancelledAt, cancelReason, inviteStatus`. Timestamps `YYYY-MM-DD HH:mm:ss` in IST (stated in the OpenAPI description). Booleans `true/false`. Fixed order `visitDate, slotStart, id`; export ignores `sort/page`. `waitSeconds`/`insideSeconds` of a still-running interval are measured to the request time (P-31); the `status` column tells the reader the visit was still open.
* **P-18 (CSV safety).** UTF-8 BOM, CRLF, RFC 4180 quoting. Any **text** cell beginning with `=`, `+`, `-`, `@`, TAB or CR is prefixed with `'`; exception: a value matching `^\+[0-9]{8,15}$` (validated E.164 phone) is written as is. Numeric/boolean/timestamp columns are formatted by the writer, never raw user text.
* **P-19 (streaming).** Keyset pagination of 1000 rows by `(visitDate, slotStart, id)` piped to the response with back-pressure; memory stays flat; aborts when the client disconnects.
* **P-20 (metrics.csv).** `Content-Disposition: attachment; filename="metrics_<from>_<to>.csv"` (R9). Columns `date,scheduled,arrived,noShow,noShowRate,late,lateRate,avgWaitSec,maxWaitSec,avgInsideSec,peakPassesInUse,leftBeforeAdmit`; one row per `byDay` entry and a final row with `date=TOTAL`. Rates are the JSON ratios; nulls are empty cells. No PII.

**End-of-day report (W8, F-R4, D23)**

* **P-21 (sections, date = D).**

| Section | Definition |
|---|---|
| `inside` | visits with `visitDate = D`, `status = inside` |
| `steppedOut` | `visitDate = D`, `status = stepped_out` |
| `passesBlocked` | every `Pass` with `state = blocked` (`PassDTO`, reason `not_returned\|lost`, note; holder history not needed). Lists blocked passes (R9), including a free pass blocked manually. Current-state data: listed only when D = today, `[]` for any other date (P-29) |
| `passNotReturned` | visits with `visitDate = D` whose `Visit.passOutcome = not_returned` (the `Visit.passOutcome` column written by gate at exit/step-out/close-open, L1; reporting reads the column, not event data); `GateVisitDTO`/`VisitDTO` items. May overlap with `passesBlocked`; the UI de-duplicates by `passNumber` (R9) |
| `scheduledNoArrival` | `visitDate = D`, `status = scheduled` (late or not). For a past D these are the old unresolved visits; TA/Admin clean them up with cancel (scheduling W8.3, SCHED-Q3), reporting only lists them. For a future D it lists the day's scheduled visits |
| `carriedOver` | open items from **earlier** dates: `{kind:"visit", visit}` for `visitDate < D` and `status IN (inside, stepped_out)`; `{kind:"pass", pass}` for blocked passes whose `stateChangedAt` IST date `< D`. Pass items only when D = today; `[]` entirely for a future D (P-29) |

* **P-22 (role scope, R9).** `GET /reports/eod?date=`: T/A get the full report for any date in the P-29 range (visit-based sections from stored data; current-state pass data only for today, P-21). Security: today only; receives `GateVisitDTO` for `inside`, `steppedOut`, `passNotReturned`, plus `passesBlocked`; `scheduledNoArrival` and `carriedOver` are returned as `[]` (D23: Security resolves today's items only). Other date ⇒ 403 `FORBIDDEN`. Resolution itself happens through gate's `close-open` / `block` endpoints, not here.
* **P-23 (`eod-report` job).** Triggered by `daily-tick` at `endOfDayTime` (D34: 19:30 IST) on office days. In `NODE_ENV=test` the pg-boss cron is not registered; tests trigger the job through the `runJob(name)` helper (R15). The marker insert omits `id` (DB default `gen_random_uuid()`) and sets `"updatedAt"` if the table has one (R6). Steps: skip if `JobExecution eod:{date}` exists; build W8 items for today; let `blockedToday` = blocked passes whose `stateChangedAt` IST date = `date` (manual blocks included); if any of `inside, steppedOut, blockedToday, scheduledNoArrival` > 0 ⇒ `AlertsService.raise({type:eod_open_items, severity:warning, requiresAck:true, dedupeKey:"eod_open_items:{date}", title:"End of day: {count} open items", payload:{date,count,kind:'eod'}})` where `count` = `inside + steppedOut + blockedToday + scheduledNoArrival` (R11, L8, COORD-Q8). A pass blocked on an earlier day is not counted here (it was in that day's EOD alert and is counted by the carry-over alert until unblocked), so no pass is counted twice in one alert (REPORTING-Q16). With zero open items: no alert, the marker is still written; items that become open after `endOfDayTime` the same day are picked up by the next morning's carry-over (JOBS-Q7). The alert is visible on screen within 2 minutes of `endOfDayTime` (R12, JOBS-Q2: by 19:32 at the default 19:30). Finally insert `JobExecution` (`ON CONFLICT DO NOTHING`). Marker is written last so a crashed run retries; alert dedupe keeps retries safe. **Never mutates visit/pass state.**
* **P-24 (`morning-carryover` job).** From `daily-tick` once `now ≥ officeOpenTime` on office days, key `carryover:{date}`. Counts earlier-day `inside`/`stepped_out` visits and blocked passes whose `stateChangedAt` IST date is earlier than `date` (still blocked); if any > 0 raise `eod_open_items` with `title:"Carried over: {count} open items from earlier days"`, `payload{date, count, kind:'carryover'}` (`count` = earlier-day inside + stepped_out visits + those blocked passes; R11, L8, COORD-Q8) and key `eod_open_items:carryover:{date}`; then write the marker. The alert is visible within 2 minutes of `officeOpenTime` (R12). Settings (`endOfDayTime`, `officeOpenTime`) are read fresh by the tick (cache ≤ 60 s, JOBS-Q4).
* **P-25 (eod csv).** `section` column ∈ `inside, stepped_out, pass_blocked, pass_not_returned, scheduled_no_arrival, carried_over`, then `visitDate, candidateName, candidatePhone, requirementCode, slotStart, status, arrivedAt, admittedAt, steppedOutAt, passNumber, passState, blockedReason, reason, since`; pass rows follow P-33; rules P-15..P-19 apply; response header `Content-Disposition: attachment; filename="eod_<date>.csv"` with the actual IST date (P-33); audit `export.eod_csv` with `meta{date,rowCount}`. Roles T/A only, any date (R9).

**Performance (N4: 300 visits/day, 30 users)**

* **P-26 (indexes used, root §3.3).** Snapshot/counters: `(visitDate,status)` and `(visitDate,slotStart)`. History: range scan on `visitDate` leading columns + `(requirementId,visitDate)` when filtered; `q` via trigram GIN. Peak: `VisitEvent (visitId,id)` joined from the date range. EXPLAIN-based tests assert index use, no seq scan on `Visit`/`VisitEvent` for the benchmark dataset.
* **P-27 (budgets, measured on Testcontainers Postgres 16 with 366 days × 300 visits ≈ 110 k visits, ≈ 600 k events).**

| Operation | Budget |
|---|---|
| `counters(today)` | p95 < 30 ms |
| `GET /dashboard/snapshot` (300 visits) | p95 < 250 ms end to end, payload gzip < 120 KB |
| `GET /reports/visits` page (50) | p95 < 200 ms |
| `GET /reports/metrics` 31 days / 366 days | < 400 ms / < 1.5 s cold; cached past days < 100 ms |
| CSV export 110 k rows | first byte < 500 ms, constant memory (< 80 MB growth) |
| 30 concurrent snapshot readers | no pool exhaustion (Prisma pool ≥ 10) |

* **P-28.** `LiveReadService` loads entities by id lists in single queries (no N+1) and builds both DTO families from the same rows.

**Decided behaviour (`product-decisions.md`)**

* **P-29 (dates and date-dependent data).** Every date parameter (`date`, `dateFrom`, `dateTo`) is `YYYY-MM-DD` (EOD also accepts the literal `today`) within 2000-01-01 .. today + 366 days (IST); malformed, empty or out-of-range ⇒ 422 `VALIDATION_ERROR` (REPORTING-Q2). A future date is a valid day view (shows the day's scheduled visits). Current-state data is returned **only for today** and is empty otherwise: snapshot `passes = null` and `passList = []`; EOD `passesBlocked = []` and `carriedOver` pass items omitted. For a future date `carriedOver = []` and `passesBlocked = []`. Visit-based sections come from stored data for any date. The dashboard UI treats an invalid `?date=` as today (frontend).
* **P-30 (query rules, R2/R4).** Unknown query params are ignored (for example `status` sent to metrics); a known param with a bad value (including empty `date=`, non-UUID `requirementId`, unknown `status`, `late` other than `true|false`) ⇒ 422. `page` ≥ 1, `pageSize` 1–200 (default 50); `0`, negative or non-numeric ⇒ 422; a page past the last ⇒ 200 with an empty `data` and the true `total`. `sort`: `field` asc, `-field` desc; NULLs sort last in both directions (`arrivedAt`, `waitSeconds`, `insideSeconds`). Text params are trimmed.
* **P-31 (running intervals).** In history rows, the snapshot and CSV rows, a still-running waiting or inside interval is measured to the **request time** (`asOf` for the snapshot). Metrics samples still exclude running intervals (P-2 samples W and I). The API returns whole seconds; display rounding (R10: nearest minute, `36m`, `1h 12m`, `<1m`, never seconds) is a frontend rule.
* **P-32 (export limits).** The 6/min/user limit (R6) is shared by `visits.csv`, `metrics.csv` and `eod/export.csv`. A 429, 422 or 403 writes no audit row and sends no data; the audit row (P-15) is written only when streaming actually starts.
* **P-33 (EOD CSV rows).** A pass appears **once per pass number**: if it is in both `passesBlocked` and `passNotReturned` it is one row with `section = pass_blocked`, `passNumber`, `passState`, `blockedReason`, and `reason` = the lists it is in joined with `;` (`blocked;not_returned`; a `lost` pass is `blocked`; a pass that is no longer blocked but whose visit outcome is `not_returned` has `section = pass_not_returned`, `reason = not_returned`). Pass rows of `carried_over` fill `passNumber`, `passState`, `blockedReason`, `reason`, `since` (the pass's `stateChangedAt`, IST); the visit columns stay empty. `since` is the pass's `stateChangedAt` for every pass row and empty for visit rows. The filename always uses the actual IST date (`eod_2026-12-14.csv`), including when `date` is omitted or `today`.
* **P-34 (freshness).** Requirement or candidate edits bump `Visit.version` of the affected visits so the snapshot ETag changes. A past-day metrics cache entry (P-12) is invalidated by an Admin correction or an anonymisation of a visit on that date; admin triggers the invalidation (mechanism fixed in the admin spec, gap 12). Otherwise a 1-hour cache is accepted.
* **P-35 (checks and limits).** Order of checks per R1: 401 → 400 `DEVICE_ID_REQUIRED` (Security only; `X-Device-Id` format `^[A-Za-z0-9-]{8,64}$`, R8; for T/A a missing or malformed value is ignored) → 403 role (or Security + date other than today) → 422 validation → 429. Device mismatch ⇒ 401 `UNAUTHENTICATED`. A 403/422/429 is not audited (R7). Default 300 requests/min/user (R6).
* **P-36 (job timing, R12).** Alerts raised by `eod-report` and `morning-carryover` are visible on screen within 2 minutes of their threshold (tick ≤ 60 s + processing + socket ≤ 3 s). QA tooling (R11: `qa:run-job`, `qa:reset-job`, `qa:seed -- past-visits`, `qa:set-clock`) exists on QA/staging only, never production. Late evaluation is office days and today's IST date only (COORD-Q17), which bounds `late` in the counters.

## 6. Events

| Direction | Event | Notes |
|---|---|---|
| Emits (domain) | none | reporting is read-only; alerts it triggers are emitted by `AlertsService` |
| Consumes | Admin correction / anonymisation (invalidation of the past-day metrics cache, P-12, P-34) | otherwise no caches needing invalidation except TTL |
| Jobs | `eod-report`, `morning-carryover` | enqueued by `daily-tick` with `singletonKey` (root §8); idempotent via `JobExecution` + alert dedupe |
| Used by realtime | `DashboardQueryService.counters(date)`; `LiveReadService` | `counters.updated`, DTOs for `visit.upsert`, `alert.*`, `unscheduled.upsert`, `passes.updated` |
| Audit | `export.visits_csv`, `export.metrics_csv`, `export.eod_csv` | S4 |

## 7. Dependencies

Allowed: `common`, `config`, `database`, `audit`, `jobs`, `scheduling` (DTO mapper, `VisitsQueryService`), `gate` (`PassQueryService`, `UnscheduledService` reads, and the pure `toGateVisitDto` mapper; `GateQueryService` is internal to gate and not importable, L9), `coordination` (`AlertsService` only), `auth`/`users` (names, decorators). Forbidden: `invites`, `admin`, `realtime`. Reporting issues **read-only** SQL over Visit/VisitEvent/Pass/UnscheduledArrival through its own repository (aggregates cannot reasonably go through per-row query services; see gap 1); every write path stays with the owners.

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| E6 | Exit not recorded | Visit appears under EOD `inside`; Security (today) or Admin resolves via `close-open` (`eod_closed`); next morning in `carriedOver` |
| E7 | Pass lost / not returned | `passesBlocked` + `passNotReturned`; stays in carry-over until Admin unblocks |
| E9 | No-show later undone | Counters/metrics recomputed from state; `noShow` drops; `late` stays |
| E12 | Left before admit | In `left` and `leftBeforeAdmit`; excluded from `inside` stats; counted in wait sample W |
| — | Stepped-out visit | Counted in `steppedOut`, not `left`; included in I sample (closed interval) |
| — | Re-entry | `arrived` counted once (`firstArrivedAt`); waits/insides summed |
| — | Rescheduled-away / cancelled | Excluded from `scheduled`, shown only in history/snapshot rows |
| — | Unscheduled-added visit | In `arrived`/`waiting`/… but not `scheduled`; hence `arrived` may exceed `scheduled` |
| — | Date with no visits | Counters all 0; metrics rates/averages `null`, `peakPassesInUse` `0`; byDay empty |
| — | Re-entry who leaves again before re-admit | Counted `exited` (in `left`), not in `leftBeforeAdmit` (GATE-Q8) |
| — | Free pass blocked manually | Listed in `passesBlocked` (and counted in that day's EOD alert); not in `passNotReturned`; no `pass_not_returned` alert (COORD-Q7) |
| — | Future or past date | Future: scheduled visits shown, `carriedOver`/`passesBlocked` `[]`. Past: visit sections from stored data, passes empty (P-29) |
| — | Items open after `endOfDayTime` the same day | No alert that day; the next morning's carry-over picks them up; Security can still close them until midnight (JOBS-Q7) |
| — | Blocked pass over several days | Counted in the EOD alert of the day it was blocked, then in each morning's carry-over alert until unblocked; never twice in one alert (REPORTING-Q16) |
| — | Anonymised data | Names `"Anonymised"`, metrics unchanged (timestamps retained) |
| — | Range > 366 inclusive days, inverted, or outside 2000-01-01..today+366 | 422 |
| — | Export with `q` | Allowed; audit stores `hasQuery:true`, never the text |
| — | Export while data changes | Row count in audit is the pre-count; stream may differ by concurrently added rows |
| — | Client aborts download | Stream stops; audit row remains (the export was authorised) |
| — | EOD job after failure mid-run | Retried; alert dedupe prevents duplicates; marker only on completion |
| — | Scheduled visit not late at EOD (slot in last grace window) | Listed in `scheduledNoArrival`; TA cannot no-show it (S6); the EOD screen offers **Cancel visit** for it (a late one offers **Mark no-show**, REPORTING-Q12, frontend) |
| — | Admin changes `endOfDayTime` | `daily-tick` reads Settings every minute (cache ≤ 60 s); applies same day if still in the future |

## 9. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-P-1 | Given a seeded day (scheduled 12 incl. 1 cancelled + 1 rescheduled, 2 unscheduled-added, mixed statuses), When `counters(date)`, Then each counter equals the P-2 definition exactly and `arrived = waiting + inside + steppedOut + left`. |
| AC-P-2 | Given 1 stepped-out and 2 left-before-admit and 3 exited normally, Then `steppedOut=1`, `left=5`, `leftBeforeAdmit=2`. |
| AC-P-3 | Given `late` visit that later arrived, Then `lateTotal` counts it, `late` (outstanding) does not. |
| AC-P-4 | Given snapshot requested by Security, Then 403; by TA with `If-None-Match` equal to current ETag, Then 304; after one visit change the ETag differs. Given `date` = a past day with a cancelled and a rescheduled visit, Then 200 with those visits included, `asOf` present, `unscheduledPending` an `UnscheduledArrivalDTO[]`. |
| AC-P-5 | Given snapshot for today, Then `visits` contains all statuses ordered by `slotStart`, `alerts` = unacked ∪ today's, `passes.total = N`, every visit has `lastContactOutcome` when notes exist. |
| AC-P-6 | Given history `dateFrom=…&dateTo=…&status=exited,no_show&requirementId=X&late=true&q=sha&sort=-slotStart&page=2&pageSize=20`, Then only matching rows, `meta.total` correct, stable order, `pageSize=201` ⇒ 422, `page=0` ⇒ 422, page past the last ⇒ 200 with empty `data`, span 367 inclusive days ⇒ 422 (366 ⇒ 200), unknown sort (e.g. `exitedAt`, `candidate`) ⇒ 422; each of `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds` sorts; with no `sort` the order is `visitDate desc, slotStart asc`. |
| AC-P-7 | Given 10 scheduled (1 cancelled), 2 no-show, 3 late (1 of them arrived): Then `scheduled=9`, `noShow=2`, `noShowRate=0.2222`, `late=3`, `lateRate=0.3333`; with `scheduled=0` rates are `null`. |
| AC-P-8 | Given visits with `totalWaitSec` 600, 1200 (admitted) and 300 (left before admit) and one still waiting with 900 running, Then `avgWaitSec=700`, `maxWaitSec=1200` (waiting one excluded). |
| AC-P-9 | Given inside intervals 1800 s and 3600 s plus one visit still inside, Then `avgInsideSec=2700`. |
| AC-P-10 | Given events: A admit 10:00, B admit 10:05, A exit 10:30, C admit 10:30, B step-out 11:00, Then `peakPassesInUse=2` (release before admit at 10:30); with only admits and no exits that day the peak equals the number of admits. |
| AC-P-11 | Given metrics for 3 days, Then `byDay` has the days with data in ascending order and `totals.peakPassesInUse` = max of day peaks; anonymising all candidates leaves metrics identical. |
| AC-P-12 | Given `GET /reports/export/visits.csv`, Then the first bytes are the UTF-8 BOM, header columns match P-17, timestamps are IST, and **exactly one** `AuditLog export.visits_csv` row exists (committed before the first byte) with `meta.rowCount` = data rows and `meta.filters.hasQuery` (no `q` text); the response has `Content-Disposition: attachment; filename="visits_<from>_<to>.csv"`; likewise `metrics_<from>_<to>.csv` and `eod_<date>.csv` for the other exports. |
| AC-P-13 | Given a candidate named `=HYPERLINK("x")` and notes starting with `@cmd`, Then both cells start with `'`; a phone `+919876543210` is written unchanged; cells containing commas/quotes/newlines are quoted per RFC 4180. |
| AC-P-14 | Given the audit insert is forced to fail, When exporting, Then 500 and zero CSV bytes. Given Security, Then 403. Given 7 exports in a minute by one user (any mix of the three export routes), Then the 7th is 429 `RATE_LIMITED` and writes no audit row (P-32). |
| AC-P-15 | Given an export of 110 k rows, Then first byte < 500 ms, memory growth < 80 MB, and aborting the request stops the DB reads. |
| AC-P-16 | Given 2 inside, 1 stepped-out, 1 blocked pass (`not_returned`) whose visit exited today with `passOutcome=not_returned`, 3 scheduled-never-arrived today and 1 inside from yesterday, When `GET /reports/eod` as TA, Then `asOf` present and sections `inside=2`, `steppedOut=1`, `passesBlocked=1`, `passNotReturned=1` (same pass, UI de-duplicates by `passNumber`), `scheduledNoArrival=3`, `carriedOver=[{kind:"visit"…}]`; TA with a past `date` ⇒ 200. |
| AC-P-17 | Given the same data, When Security requests today, Then `GateVisitDTO` items, `scheduledNoArrival=[]`, `carriedOver=[]`; yesterday ⇒ 403. |
| AC-P-18 | Given the fake clock reaches 19:30 on an office day with open items, When `runJob('daily-tick')` is invoked three times in that minute (pg-boss cron is not registered under `NODE_ENV=test`, R15) and the job is retried after a forced crash, Then exactly one `eod_open_items` alert exists with `payload{date,count}`, `JobExecution eod:{date}` exists once, no Visit/Pass row changed (`version`s equal). With no open items: no alert, marker written. |
| AC-P-19 | Given an `inside` visit and a blocked pass from yesterday, When `morning-carryover` runs after office open, Then one `eod_open_items` alert (dedupe key `eod_open_items:carryover:{date}`, `payload{date,count,kind:'carryover'}`); a second run creates nothing; the EOD alert carries `kind:'eod'` (L8). |
| AC-P-20 | Given the benchmark dataset (110 k visits), Then budgets in P-27 hold and EXPLAIN plans for snapshot, counters and history use the indexes of P-26. |
| AC-P-21 | Given `LiveReadService.visitsByIds` of 500 ids, Then a bounded number of queries (≤ 4) is issued and Security-scope DTOs contain no email/notes. |
| AC-P-22 | Given the layering lint, Then reporting imports gate/coordination only through the services listed in §7 and issues no write statement outside `AuditLog` and `JobExecution`. |
| AC-P-23 | Given `date` = 1999-12-31, today + 367 days, `2999-12-31`, `0001-01-01` or empty, Then 422 on snapshot and EOD; `2000-01-01` and today + 366 ⇒ 200. Given a future date, Then snapshot lists its scheduled visits, `passList = []`, `passes = null`; EOD has `carriedOver = []` and `passesBlocked = []`. Given a past date, Then `passesBlocked = []`, `passList = []`, visit sections from stored data (P-29). |
| AC-P-24 | Given `q=%` / `q=__` / `q=ab` / `q=a` / 65 chars / `q=%20%20`, Then `%` and `_` match literally (no match-all), `ab` does not hit the phone clause, `a` and 65 chars ⇒ 422, whitespace-only ⇒ no filter; `q=98` ⇒ phone clause applies; unknown params (e.g. `status` on metrics) are ignored; NULLs sort last for `sort=waitSeconds` and `sort=-waitSeconds`. |
| AC-P-25 | Given a visit still inside, Then history and CSV report `insideSeconds` = request time − admit (running interval) and the CSV `status` is `inside`; metrics samples still exclude it. |
| AC-P-26 | Given pass #6 blocked `not_returned` (visit outcome `not_returned`) and carried-over blocked pass #9, When `eod/export.csv` without `date`, Then the filename is `eod_<actual IST date>.csv`, #6 appears once with `reason = blocked;not_returned`, and #9 has `passNumber`, `reason`, `since` filled and empty visit columns. |
| AC-P-27 | Given a pass blocked yesterday and one blocked today, When `eod-report` runs, Then the alert titled `End of day: N open items` counts only today's blocked pass; the next morning's `morning-carryover` alert is titled `Carried over: N open items from earlier days` and counts the still-blocked pass; no pass is counted twice within one alert. A manually blocked free pass raises no `pass_not_returned` alert and is counted in that day's EOD alert. |
| AC-P-28 | Given a past-day metrics response cached, When an Admin corrects or anonymises a visit of that date, Then the next metrics call reflects it (cache invalidated); when a requirement title or candidate name is edited, Then the snapshot ETag of the affected date changes (`Visit.version` bumped). |
| AC-P-29 | Given a range with no admits, Then `peakPassesInUse = 0`. Given a re-entry visit that left again before re-admit, Then it counts in `left`, not `leftBeforeAdmit`. Given Security without `X-Device-Id` on a report route, Then 400 `DEVICE_ID_REQUIRED` before 403. |

## 10. Out of scope

Charts/trends (later phases); BI/scheduled report emails; PDF output; editing or correcting data (admin); alert acknowledgement (coordination); retention anonymisation (admin) except that reports must tolerate anonymised rows; real-time push (realtime); XLSX export; per-interviewer or per-hiring-manager analytics.

## 11. Contract gaps

1. Resolved: R4 (reporting may run read-only SQL across tables for aggregates; bounded exception to root §1.3 rule 5).
2. Resolved: R4 (`reporting.LiveReadService` is the DTO facade realtime reads through).
3. Resolved: R9 (EOD section shapes are canonical in this spec and copied into root; `passesBlocked` lists blocked passes, `passNotReturned` lists the date's visits with outcome `not_returned`, they may overlap and the UI de-duplicates by `passNumber`; Security today only with `[]` for `scheduledNoArrival` and `carriedOver`).
4. Resolved: R9 (metric formulas are canonical in this spec and copied into root; rates are fractions 0–1, `null` when the denominator is 0).
5. Partly resolved: R9 (CSV `Content-Disposition` filenames; audit row written before streaming). Still decided here: E.164 phone exempt from formula guard, IST `YYYY-MM-DD HH:mm:ss`, 2 concurrent exports per process, `eod-report` writes its `JobExecution` marker last. The 6/min throttle is now decided by R6 (shared across the three routes, P-32).
6. Partly resolved: R9 (history `sort` allow-list and default). Still decided here: dashboard snapshot `ETag` composition; Visit.version bump on requirement/candidate edits (REPORTING-Q13, P-34).
7. Resolved: L1. `Visit.passOutcome` (`PassOutcome`, nullable) replaces `passReturned`; gate writes it on exit, step-out and close-open; `passNotReturned[]` = today's visits with `passOutcome = not_returned`, read from the column, not from event data.
8. Resolved: L8. `eod_open_items` payload is `{date, count, kind:'eod'|'carryover'}`, so the UI can tell the EOD and carry-over alerts apart.
9. Resolved: REPORTING-Q1. `peakPassesInUse` with no admits is `0` (metrics table, P-10, AC-P-29).
10. Resolved: REPORTING-Q2. Future date allowed for the day view; passes and `passesBlocked` only for today; date range 2000-01-01..today+366, else 422 (P-29, AC-P-23).
11. Resolved: REPORTING-Q3, Q4, Q5 (with R2/R4). `q` rules, 422 for bad values, unknown params ignored, inclusive 366-day span, NULLs last, bad dashboard `?date=` falls back to today (P-6, P-7, P-30, AC-P-24).
12. Resolved: REPORTING-Q6 (running intervals measured to request time, P-31); REPORTING-Q7 (6/min shared, no audit on 429/422, P-32); REPORTING-Q8 and Q9 (EOD CSV pass rows once per number, actual-date filename, P-33); REPORTING-Q13 (Visit.version bump and past-day cache invalidation, P-34). Still open for the admin spec: how admin signals the invalidation (service call or domain event); not edited here (outside this file).
13. Resolved: REPORTING-Q10, Q11, Q12 (frontend rules: past-day views hide the pass pill and alerts panel; "Showing x of y" and walk-ins outside the visit table so Scheduled tile and list agree 12 = 12; Mark no-show vs Cancel visit in the never-arrived section). Frontend specs need the matching edits.
14. Resolved: REPORTING-Q14 (R10 display rounding, frontend; API stays in seconds, P-31); REPORTING-Q15 (R11 QA tooling, R12 two-minute response, P-36); REPORTING-Q16 (alert titles per COORD-Q8, EOD counts the pass blocked that day, carry-over counts earlier-day blocked passes, never twice in one alert, P-23, P-24, AC-P-27).
15. Resolved: GATE-Q8 (re-entry that leaves again before re-admit counts as `exited`), COORD-Q7 (manual block of a free pass raises no `pass_not_returned` alert), JOBS-Q7 (EOD with zero items writes the marker only; later items go to the next morning), SCHED-Q3 (past `scheduled` visits are cleaned up by cancel from the EOD screen), R1/R8 (check order, device id), R6/R7 (limits, no audit on 429).
