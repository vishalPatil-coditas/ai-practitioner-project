# reporting (dashboard, reports, EOD, exports) — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (TA/Admin `/dashboard`, `/reports`, `/reports/eod`) and API.
**Sources:** `backend/src/modules/reporting/SPEC.md` (rules `P-n`, `AC-P-n`), `frontend/src/features/reports/SPEC.md` (UX rules `R-UX n`, acceptance `R-AC n` = its §10 list), `frontend/src/features/dashboard/SPEC.md` (UX rules `D-UX n`, acceptance `D-AC n` = its §9 list), `backend/test/SPEC.md` §4.2, §4.8 (R9, R10, R11, L1, L8), `requirement.md` (F-R1..F-R4, W8, D24, D26), `product-decisions.md` (global rules R1..R12 and `REPORTING-Q1`..`Q16`, all accepted; decisions of other modules that change reporting: GATE-Q8, COORD-Q7/Q8/Q17, JOBS-Q7, SCHED-Q3, REALTIME-Q3/Q4/Q6/Q13).
Developers already cover formulas, frozen-clock jobs, EXPLAIN plans and 110 k-row benchmarks with unit/integration tests. This file is what QA does by hand: build a **known data set, calculate the expected numbers on paper first**, then compare with what the screens, the API and the CSV files say.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/data-scope, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `P-12` = backend rule, `AC-P-7` = backend acceptance, `R-UX 5` / `R-AC 8` = reports frontend, `D-UX 5` / `D-AC 3` = dashboard frontend, `E6` = edge case id, `REPORTING-Q3` = decision in `product-decisions.md` (see "Resolved decisions" at the end), `P-29`..`P-36` = decided rules.

---

## 0. How to test reporting

### 0.1 What reporting is (in tester words)
Reporting **only reads**. It never changes a visit, a pass or a walk-in. It shows three things to TA and Admin:
1. **Dashboard** (`/dashboard`): live counters (Scheduled, Arrived, Waiting out, Inside, Left, Stepped out, No-show/Late), the pass pill and the visit table for **any date** (past and future dates are read-only).
2. **Reports** (`/reports`): visit history with filters, sorting, paging; metrics (no-show rate, late rate, wait, time inside, peak passes); CSV exports.
3. **End-of-day (EOD)** (`/reports/eod`): who is still inside or stepped out, blocked or not-returned passes, scheduled people who never came, and things carried over from earlier days. Security can read today's EOD only (via API; the Security screen lives in `gate`).

Its only side effects: **one audit row per CSV export**, and two background jobs (`eod-report` at `endOfDayTime`, `morning-carryover` after `officeOpenTime`) that raise an `eod_open_items` alert. There is **no screen for jobs or audit** here, so QA checks them through: the TA alert bell/panel, the Admin audit feed, the dashboard and EOD page, and the API.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **TA 1** and **TA 2** (two browser profiles) | two-actor races, live updates, role parity |
| **Admin** | settings (grace, office times, `endOfDayTime`, pass pool N), audit feed, unblock pass, close item, anonymise, corrections |
| **Security guard** on a tablet or second profile (PIN login) | creates the real data (arrive, admit, exit, step-out, walk-in); also negative role tests |
| Mailpit | invite emails (only needed to build data) |
| Excel, LibreOffice Calc, Google Sheets | open CSV files (formula injection, BOM, Hindi names) |

### 0.3 Tools
* UI: Chrome, Edge, Safari. DevTools → Network (watch requests, block a URL, go offline, throttle), Network → WS (Socket.IO frames: `counters.updated`, `visit.upsert`, `subscribe`).
* API: Postman/Bruno, base path `/api/v1`. Success body is `{data, meta?}`; errors `{error:{code,message,details?,requestId}}`. Send the same headers as for gate calls: valid session cookie, `Origin`, `X-Requested-With: ivm`; Security calls also need `X-Device-Id` (8–64 chars `A-Za-z0-9-`, R8); for TA/Admin a missing or malformed `X-Device-Id` is ignored.
* `curl --limit-rate 10k -b cookies.txt <url> -o out.csv` to keep a CSV download open (needed for the 2-concurrent-export and abort tests).
* Postman Runner / k6 for the 30-concurrent-reader test.

### 0.4 Time, jobs and settings (QA cannot freeze the clock)
* **Past days:** QA cannot create visits on a past date by hand. On QA/staging use the seed tool `npm run qa:seed -- past-visits` (R11) to load old/past-dated visits and stale states (preferred, and the only way to have exact figures), or (b) build KD-B on day D, leave `W4` inside overnight, and build KD-A on day D+1. All timings are set with **back-entry** (`occurredAt`, gate/TC-G-160) so durations are exact; this makes events back-entered, so `backEntered=true` is expected on those visits.
* If you cannot build the exact timeline, build any timeline you like and **recompute the expected numbers with the cheat sheet in 0.6**. The method matters more than these exact figures.
* **Late flag:** flips at slot + grace (Admin setting). Create a visit whose slot is already older than grace, or wait. The flag appears within 2 minutes of slot + grace (R12, REPORTING-Q15) and is evaluated only on office days for today's IST date (COORD-Q17); a threshold after midnight never flags.
* **EOD alert (`eod-report`):** Admin sets `endOfDayTime` to now + 3 min (must be ≥ `officeCloseTime`). The job reads the setting every minute (settings cache ≤ 60 s), so it fires the same day if the time is still in the future (spec edge case); the alert is on screen within 2 minutes of the set time (R12, at the default 19:30 by 19:32). **Morning carry-over:** Admin sets `officeOpenTime` to now + 2 min on an office day (needs open items from an earlier day). On QA/staging you can instead run `npm run qa:run-job -- eod-report` (or `morning-carryover`), clear the marker with `npm run qa:reset-job -- <name> <date>`, and move the IST clock with `qa:set-clock` (R11). These tools do not exist in production.
* Everything is IST. Change the OS/browser timezone once (TC-REP-266).
* Past-day metrics are cached 1 h in-process, today never (P-12); the cache is invalidated by an Admin correction or anonymisation of a visit of that date (P-34).

### 0.5 Standard test data
Two requirements: **REQ-A** (most visits) and **REQ-B**. Offsets are minutes from `T0` (a time earlier today, at least 2 h ago, after 00:00 IST). All passes returned unless stated. N = 15 passes.

**KD-A (the "test day", normally today)**
| Code | Req | Timeline (min from T0) | State now | Wait s | Inside s | Notes |
|---|---|---|---|---|---|---|
| V1 | A | arrive 0, admit 10 (#1) | inside | 600 | running | |
| V2 | A | arrive 5, admit 20 (#2) | inside | 900 | running | |
| V3 | A | arrive 15, admit 20 (#3), step-out 40 (returned) | stepped_out | 300 | 1200 | |
| V4 | A | **late** (arrived after slot+grace), arrive 20, admit 30 (#4), exit 60 (returned) | exited | 600 | 1800 | late stays true |
| V5 | A | arrive 20, admit 40 (#5), exit 100 (returned) | exited | 1200 | 3600 | |
| V6 | A | arrive 60, admit 65 (#6), exit 100 **not_returned** | exited, pass #6 blocked | 300 | 2100 | |
| V7 | A | arrive 60, **left before admit** 65 | exited | 300 | none | leftBeforeAdmit |
| V8 | A | arrived, not Ready | arrived_waiting | running | none | |
| V9 | A | arrived, TA marked Ready | arrived_waiting (ready) | running | none | |
| V10 | **B** | slot later today, not late | scheduled | none | none | |
| V11 | A | slot passed beyond grace, never arrived | scheduled, late | none | none | |
| V12 | A | late, TA marked No-show | no_show | none | none | late flag stays |
| V13 | A | TA cancelled | cancelled | none | none | |
| V14 | A | TA rescheduled to tomorrow (creates a new visit tomorrow) | rescheduled | none | none | |
| U1 | **B** | walk-in, TA "add to today" | arrived_waiting, source `unscheduled` | running | none | |
| U2 | – | walk-in recorded by guard, still pending | `pending_ta` (no visit) | | | |
Also: `V-ANON` = a past visit of an anonymised candidate (Admin anonymise).

**KD-B (the day before, read-only now)** all REQ-A
| Code | Timeline | State | Wait s | Inside s |
|---|---|---|---|---|
| W1 | arrive 0, admit 10, step-out 30, return+arrive 40, admit 50, exit 80 | exited (re-entry) | 1200 (600+600) | 3000 (1200+1800) |
| W2 | late, TA marked No-show | no_show | none | none |
| W3 | arrive 0, admit 30 (exact same instant as W1's step-out), exit 40 | exited | 1800 | 600 |
| W4 | arrive 0, admit 60, **never exited, never closed** | inside | 3600 | running |

**Expected figures (hand-calculated, use as the answer key)**
| Figure | KD-A all req. | KD-A REQ-A | KD-A REQ-B | KD-B | A + B all req. |
|---|---|---|---|---|---|
| scheduled | 12 | 11 | 1 | 4 | 16 |
| arrived | 10 | 9 | 1 | 3 | 13 |
| noShow / noShowRate | 1 / 0.0833 | 1 / 0.0909 | 0 / 0 | 1 / 0.25 | 2 / 0.125 |
| late / lateRate | 3 / 0.25 | 3 / 0.2727 | 0 / 0 | 1 / 0.25 | 4 / 0.25 |
| avgWaitSec / maxWaitSec | 600 / 1200 | 600 / 1200 | null / null | 2200 / 3600 | 1080 / 3600 |
| avgInsideSec | 2175 | 2175 | null | 1800 | 2050 |
| peakPassesInUse | 4 | 4 | 0 (no admits, REPORTING-Q1) | 2 | 4 |
| leftBeforeAdmit | 1 | 1 | 0 | 0 | 1 |

**Display (R10):** `avgInsideSec` 2175 s shows as `36m` (nearest minute), `avgWaitSec` 600 s as `10m`, 4320 s as `1h 12m`, under 60 s as `<1m`; seconds are never shown on the reports screens. **Visit table (REPORTING-Q11):** U1 (walk-in-added, `source = unscheduled`) is never a row of the dashboard visit table (it is in the Unscheduled section), so the table has 12 scheduled-set rows + V13 and V14 (hidden by the default `all` filter) and the Scheduled tile (12) and its list (12 rows) agree.

**Dashboard counters KD-A:** scheduled 12, arrived 10, waiting 3, waitingReady 1, inside 2, steppedOut 1, left 4, leftBeforeAdmit 1, noShow 1, late 1, lateTotal 3, cancelled 1, unscheduledPending 1. Passes: total 15, inUse 2, free 12, blocked 1.
**Dashboard counters KD-B:** scheduled 4, arrived 3, waiting 0, waitingReady 0, inside 1, steppedOut 0, left 2, leftBeforeAdmit 0, noShow 1, late 0, lateTotal 1, cancelled 0, unscheduledPending 0.
**EOD KD-A (TA):** inside 2 (V1, V2), steppedOut 1 (V3), passesBlocked 1 (#6), passNotReturned 1 (V6), scheduledNoArrival 2 (V10, V11), carriedOver 1 (visit W4). EOD alert count = inside 2 + stepped out 1 + passes blocked **that day** 1 + never arrived 2 = **6** (W4 and any pass blocked on an earlier day are not counted, REPORTING-Q16). Alert title: "End of day: 6 open items".

### 0.6 Cheat sheet (hand calculation)
* **Counters:** `scheduled` = status not cancelled/rescheduled and source not unscheduled (no-shows are included). `arrived` = ever arrived (any source, any status). `waiting` = `arrived_waiting`. `inside`, `steppedOut` (separate from left), `left` = exited incl. left-before-admit, `noShow`, `late` = still `scheduled` and late, `lateTotal` = late flag on any status. Identity: **arrived = waiting + inside + steppedOut + left**.
* **Metrics:** base set = scheduled-set above. `noShowRate` = noShow / scheduled, `lateRate` = late / scheduled (late flag on any status in the base set), 4 decimals, `null` if scheduled = 0. Wait sample = arrived and (admitted or left-before-admit), value = total wait; still-waiting excluded. Inside sample = admitted and not currently inside; stepped-out included. Peak = running count of admits (+1) and step-out/exit (−1), **−1 before +1 at the same instant**, per day, max over days; intervals never closed count to end of day.

---

## 1. Dashboard snapshot (API)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-001 | API | P1 | + | As TA `GET /dashboard/snapshot` (no date) on KD-A day | 200 `data` has `serverTime`, `asOf` (same instant as `serverTime`), `date` = today IST, `counters`, `passes`, `passList`, `visits`, `alerts`, `unscheduledPending`, `settings.graceMinutes`; header `ETag`. `visits` has 15 rows (V1..V14, U1), ordered by slot then id. `passes.total` = 15 | AC-P-5, P-5 |
| TC-REP-002 | API | P1 | + | Repeat with `If-None-Match: <ETag>`; then do one visit change (e.g. TA marks V8 Ready) and repeat with the old ETag | Unchanged → 304, empty body. After the change → 200 with a **different** ETag | AC-P-4 |
| TC-REP-003 | API | P1 | + | Change each thing separately and compare ETags: guard arrives a visit; guard admits (pass state); TA acks an alert; guard records a walk-in; Admin changes `graceMinutes`; TA adds a contact note to V9 | ETag differs after every one of the six changes; the contact note shows as `lastContactOutcome` on V9 | P-5 |
| TC-REP-004 | API | P2 | X | With V8 waiting, send `If-None-Match` again 2 minutes after the last 200 with no data change | 304 (ETag does not include time). The client must keep timers from `asOf` itself, not expect `waitSeconds` to refresh | P-5, D-UX 9 |
| TC-REP-005 | API | P2 | + | Call twice 60 s apart with changed data in between; compare `waitSeconds` of V8 and `asOf` | `asOf` moves forward; `waitSeconds` of a waiting row = `asOf` − arrival (≈ +60 s); closed rows (V4) keep fixed `waitSeconds` 600 and `insideSeconds` 1800 | P-5, R11 |
| TC-REP-006 | API | P1 | + | `?date=<TODAY-1>` (KD-B) and a date that has a cancelled and a rescheduled visit (KD-A date viewed as past, or KD-B) | 200; includes cancelled and rescheduled rows, `asOf` present, `unscheduledPending` is an array of walk-in objects (not visits) | AC-P-4, R10 |
| TC-REP-007 | API | P1 | B | Bad `date`: `2026-13-01`, `2026-02-30`, `12-12-2026`, `2026-12-1`, `20261212`, `abc`, empty `date=`, `' OR 1=1--` | 422 `VALIDATION_ERROR` with `details[].path` for `date`; never 500, no stack trace, error body does not echo secrets | §4.2, P-5 |
| TC-REP-008 | API | P2 | B | Range edges of `date`: `1999-12-31`, `2000-01-01`, today + 366 days, today + 367 days, `1970-01-01`, `2999-12-31`, `0001-01-01` | Accepted range is 2000-01-01 to today + 366 days (REPORTING-Q2): `2000-01-01` and today + 366 → 200 (all counters 0, empty arrays on empty days); `1999-12-31`, today + 367, `1970-01-01`, `2999-12-31`, `0001-01-01` → 422 `VALIDATION_ERROR` with `details[].path` `date`. No 500, no timeout | P-29, AC-P-23 |
| TC-REP-009 | API | P1 | + | Date with no visits (e.g. a Sunday in the past) | 200, every counter 0, `visits` `[]`, `computedAt` present | §8 |
| TC-REP-010 | API | P1 | + | Inspect rows: V14 (rescheduled), U1 (walk-in-added), V6 (not returned), V9 (with contact note) | V14 has `rescheduledToId`; U1 has `source=unscheduled` and `unscheduledArrivalId`; V6 shows its pass outcome `not_returned` and `passNumber`; V9 has `lastContactOutcome`; inside visits have `currentPassNumber` | P-5 |
| TC-REP-011 | API | P1 | + | `alerts`: leave one unacknowledged alert from an earlier day, create one today; ack the old one; call again | Before ack: both listed (unacked ∪ today's). After ack: old one gone, today's stays | AC-P-5 |
| TC-REP-012 | API | P2 | + | `passes`/`passList` for a **past** date, a **future** date and today | Pass data is current-state, so it is returned only for today (`passList` with the pool, `passes` counts). Past and future dates: `passList` `[]` and `passes` `null`; the UI hides the pass pill and the alerts panel there (REPORTING-Q10, see TC-REP-077) | P-5, P-29, REPORTING-Q10 |
| TC-REP-014 | API | P1 | + | Future date `?date=<tomorrow>` (has V14's new visit) and `?date=<today + 366>` | 200 with the day's scheduled visits (tomorrow: 1 scheduled visit), `counters.scheduled` = number of visits, `arrived` 0, `passList` `[]`, `passes` `null`, `unscheduledPending` `[]` | REPORTING-Q2, P-29, AC-P-23 |
| TC-REP-015 | API | P2 | B | Query handling on the snapshot: unknown param `foo=1`, repeated `date`, `date=today`, `date=` (empty), a burst of more than 300 calls in one minute by one user | Unknown param ignored (200). `date=today` and empty `date=` → 422 (known param, bad value). More than 300 requests in a minute → 429 `RATE_LIMITED` (R6), not audited | P-30, P-35, R2, R6 |
| TC-REP-013 | API | P2 | S | Search the whole snapshot JSON for `qrToken`, `token`, `password`, `secret`, `deviceId`, session ids | None present. Candidate email and full phone **are** expected (TA/Admin DTO) | root §6 visibility |

---

## 2. Counters: definitions and live deltas

Use KD-A. After every action below re-read `counters` (snapshot API or dashboard tiles) and check **only** the listed deltas moved. Always also check the identity `arrived = waiting + inside + steppedOut + left` and `left ≥ leftBeforeAdmit`.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-020 | API | P1 | + | KD-A baseline counters | Exactly the KD-A counters in 0.5 (scheduled 12, arrived 10, waiting 3, waitingReady 1, inside 2, steppedOut 1, left 4, leftBeforeAdmit 1, noShow 1, late 1, lateTotal 3, cancelled 1, unscheduledPending 1). Identity holds: 10 = 3+2+1+4 | AC-P-1, P-2, P-3 |
| TC-REP-021 | API | P1 | + | KD-B baseline (past day) | Counters as in 0.5 KD-B (inside 1 = W4 still inside; left 2; late 0, lateTotal 1; arrived 3 = 0+1+0+2) | AC-P-1 |
| TC-REP-022 | UI+API | P1 | + | Guard **arrives** a scheduled visit (V10) | arrived +1, waiting +1. `scheduled` unchanged. If it was late (like V11): `late` −1 but `lateTotal` unchanged | P-2, AC-P-3 |
| TC-REP-023 | UI+API | P1 | + | TA marks V8 **Ready**, then un-readies; then guard **admits** V9 | Ready: `waitingReady` +1; un-ready −1. Admit V9: waiting −1, inside +1, `waitingReady` −1 (Ready cleared), arrived unchanged; passes `inUse` +1, `free` −1 | P-2, AC-P-1 |
| TC-REP-024 | UI+API | P1 | + | **Step out** V1 then **Mark returned** | Step out: inside −1, `steppedOut` +1, **left unchanged** (D24). Return: steppedOut −1, waiting +1, arrived unchanged (counted once) | D24, P-2, AC-P-2 |
| TC-REP-025 | UI+API | P1 | + | **Exit** V2 (pass returned) | inside −1, left +1, passes inUse −1. With `not_returned`: passes `blocked` +1 and `inUse` −1, `free` unchanged | P-2 |
| TC-REP-026 | UI+API | P1 | + | **Left before admit** for V8 | waiting −1, left +1, **leftBeforeAdmit +1**, no pass touched | E12, AC-P-2 |
| TC-REP-027 | UI+API | P1 | + | TA marks V11 **No-show**, then **Undo** | No-show: noShow +1, `late` (outstanding) −1, scheduled unchanged, lateTotal unchanged. Undo: noShow −1, late +1 again | E9, P-2 |
| TC-REP-028 | UI+API | P1 | + | TA **cancels** V10 | scheduled −1, cancelled +1. Row stays in snapshot `visits` (API); on the dashboard the row leaves the table under the default `all` filter (visible only with status filter `cancelled`, REALTIME-Q6) | P-2, REPORTING-Q11 |
| TC-REP-037 | UI+API | P1 | + | Re-entry that leaves again before re-admit: V3 (stepped out) returns (arrived again, waiting), then the guard records **Left** before re-admit | `left` +1 (counted as Exited), `steppedOut`/`waiting` back to 0, **`leftBeforeAdmit` unchanged** (not in the sub-count, GATE-Q8); identity holds | GATE-Q8, P-2, P-3 |
| TC-REP-029 | UI+API | P1 | + | TA **reschedules** V10 to tomorrow; read today and tomorrow | Today: scheduled −1 (old row `rescheduled`). Tomorrow: scheduled +1 (new visit). Nothing else moves | P-2 |
| TC-REP-030 | UI+API | P1 | + | Walk-in flow: guard records walk-in (pending), TA "add to today", another one "turn away" | Pending: `unscheduledPending` +1 only. Add to today: pending −1, arrived +1, waiting +1, **scheduled unchanged** (arrived may exceed scheduled). Turn away: pending −1 only | P-2, §8 |
| TC-REP-031 | UI+API | P2 | + | Re-entry: V3 (stepped out) returns, is admitted again, exits | arrived counted once; `left` +1 only at the final exit; `leftBeforeAdmit` stays unchanged | §8, P-2 |
| TC-REP-032 | UI+API | P2 | + | Day with only a walk-in added (no scheduled visits) | scheduled 0, arrived 1, waiting 1. Metrics for that day: rates `null` (see TC-REP-124) | §8 |
| TC-REP-033 | API | P2 | + | Admin corrects a visit status (e.g. waiting → exited with `exitedAt`) | Counters recompute from state right away; identity still holds | E9, P-1 |
| TC-REP-034 | API | P1 | + | Compare three sources at the same moment: snapshot `counters`, dashboard tiles, `counters.updated` WS frame payload | All equal. The UI never computes counters itself | D-UX 4, P-4 |
| TC-REP-035 | API | P1 | + | Reconciliation: Scheduled = scheduledNoArrival (EOD) + noShow + (arrived − walk-ins arrived) | KD-A: 12 = 2 + 1 + (10 − 1) | P-2, P-21 |
| TC-REP-036 | API | P2 | + | Run the same action list in a different order and with two guards at once (arrive/admit/exit on different visits in parallel) | Final counters equal the hand-calculated result; identity never broken at any read | P-3, P-4 |

---

## 3. Dashboard UI (`/dashboard`)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-040 | UI | P1 | + | TA opens `/dashboard` on KD-A day | 7 tiles: Scheduled 12, Arrived 10, Waiting out "3 (1 ready)", Inside 2, Left 4 with "1 left before admit", Stepped out 1 (own tile), No-show / Late "1 / 1". Header "Today . <weekday dd Mon>", passes "2/15 (1 blocked)". Skeletons (7 tiles, 8 rows) show on first load | D-AC 1, 3, 4, D-UX 1–4 |
| TC-REP-041 | UI | P1 | + | Click the **Inside** tile, then click it again | Table filtered to inside rows, tile highlighted, "Showing 2 of …". Second click clears. Tile numbers never change with the filter | D-UX 5 |
| TC-REP-042 | UI | P1 | + | Click **Arrived**, **Left**, **Waiting out**, **Stepped out**; click both halves of No-show / Late | Arrived: tile 10; the table lists the 9 scheduled-source rows that ever arrived (the walk-in U1 is in the Unscheduled section, never a table row, REPORTING-Q11). Left: 4 rows (incl. left-before-admit). Waiting: 3 rows minus U1 = 2 table rows. Stepped out: 1. No-show half: 1 row; Late half: only V11 (scheduled and late) | §5.3, D-UX 5, REPORTING-Q11 |
| TC-REP-043 | UI | P2 | + | Click **Scheduled** tile | List shows **12 rows** = the tile (12); the walk-in U1 is not a row, cancelled V13 and rescheduled V14 are hidden by `all`. "Showing 12 of 12" (y = all visits of the date excluding cancelled/rescheduled under `all`, x = rows after filters) | §5.3, REPORTING-Q11 |
| TC-REP-044 | UI | P2 | + | View KD-B (or any day with 0 left-before-admit) | Left tile shows only the number, **no** "left before admit" sub-line | D-UX 4 |
| TC-REP-045 | UI | P1 | + | Passes pill: admit until `free = 0` (or Admin lowers N to the in-use count); then unblock/release | At 0 free: red "FULL". With blocked passes: suffix "(n blocked)". Updates without reload within 3 s | D-UX 3, D-AC 5 |
| TC-REP-046 | UI+API | P1 | + | Two screens: TA dashboard + guard tablet. Guard arrives V10, then admits V9, then exits V1 | Within 3 s each: row status, tile counts, pass pill change with no refresh; row highlights ~1.5 s on arrival/admit/exit/step-out | D-AC 2, D-UX 10, N1 |
| TC-REP-047 | UI | P1 | + | Table rows content (V4, V6, V9, V11, U1, V12) | Phone masked `..last4`; V11 amber tint + "LATE" text chip; V9 "READY" chip; U1 "Walk-in" chip; V4 shows LATE chip even though exited; V6 pass column shows "not returned" chip; back-entered chip on back-entered rows; invite bounced visit shows "Invite failed" (tooltip "Phone the candidate"). Never colour alone | D-UX 8, 15, 16 |
| TC-REP-048 | UI | P2 | + | Default order and sorting | Default slot asc then name. Headers Name, Slot, Arrived, Wait, Inside toggle asc/desc and write e.g. `sort=-wait` to the URL; other headers are not sortable | D-UX 7, D-AC 1 |
| TC-REP-049 | UI | P1 | + | Filters: requirement = REQ-B, status = Waiting, search; then reload; then copy URL to another browser | AND semantics, instant, URL carries `req`/`status`/`q`, reload and shared link restore them. Requirement list contains only requirements present in that day's snapshot. "Showing x of y" | D-AC 7, D-UX 6 |
| TC-REP-050 | UI | P1 | B | Search: `s` (1 char), `sh` (2), full name, UPPER/lower case, phone fragment, email fragment, requirement code | 1 char filters nothing. From 2 chars, case-insensitive match on name, phone, email, requirement code, others hide | D-AC 8, D-UX 6 |
| TC-REP-051 | UI | P2 | - | Search hostile text: `(`, `[`, `\`, `.*`, `<script>`, `%`, emoji | No crash, no regex error, no HTML rendered; matches literally | D-UX 6 |
| TC-REP-052 | UI | P2 | + | Empty states | Filters with no match: "No candidates match these filters" + Clear filters. Day with nothing: "Nothing scheduled for this date" | D-UX 14 |
| TC-REP-053 | UI | P1 | + | Timers: watch V8 (waiting) and V1 (inside) for 90 s with DevTools Network open; then reload | Wait and Inside timers advance ~90 s with **no network request**; `mm:ss` under 1 h then `Xh Ym`; exited rows show frozen totals (V4 10:00 wait, 30m inside); after reload timers continue from the server value | D-AC 11, D-UX 9 |
| TC-REP-054 | UI | P2 | X | Set the PC clock 5 min wrong (and once a different timezone) and reload | Timers and header date still right (server `asOf`/server today, not browser date) | D-UX 2, 9, F6 |
| TC-REP-055 | UI | P1 | + | Click a row (V6): details drawer | Full timings (slot, first arrived, admitted, exited, wait, inside), pass number, **full phone with tel: link**, email, invite status, panel text, notes, event timeline with actor names; Esc closes; row actions column click does not open the drawer | D-UX 12, 15, §5.2 |
| TC-REP-056 | UI | P2 | + | `?focus=<visitId>` (from alert link): visit visible; visit hidden by a filter; unknown id | Row scrolls into view and pulses 2 s, param removed. Hidden by filter → filters cleared first. Unknown id → toast "Visit not on this date" | D-UX 18 |
| TC-REP-057 | UI | P1 | - | Block only the websocket in DevTools (keep REST) for 10 s, change data from the tablet, then unblock | After ~3 s chip "Reconnecting...", then "Updating every 3 s"; data stays ≤3 s fresh via polling; on reconnect snapshot replaces cache, **no older state overwrites newer** | D-AC 9, D-UX 11 |
| TC-REP-058 | UI | P1 | - | Go fully offline | Chip "Offline", banner "You are offline. Data may be out of date", row actions disabled. Back online: resync, banner gone | D-UX 11 |
| TC-REP-064 | UI | P2 | - | Go offline, let the guard side raise 3 alerts (for example late/arrival alerts), come back online | On resync **one summary toast** "3 new alerts" and the alert sound plays **once** (not 3 times); the alerts panel lists all 3 | REALTIME-Q13, D-UX 11 |
| TC-REP-059 | UI | P2 | - | Make `/dashboard/snapshot` fail on first load (block URL); then on an already loaded page | First load: error card with **Retry**. With cached data: data stays plus banner "Live updates paused" | D-UX 1 |
| TC-REP-060 | UI | P1 | C | TA 1 and TA 2 both on `/dashboard`. TA 1 marks Ready, marks No-show, cancels; guard arrives another | TA 2 sees every change ≤3 s; tile numbers equal the API counters at all times | N1, D-UX 10 |
| TC-REP-061 | UI | P2 | X | Keep dashboard open, put laptop to sleep 5 min, wake; or switch tab for 2 min | On wake/visible: immediate refetch, no stale rows, no duplicate rows | §6 |
| TC-REP-062 | UI | P3 | + | Keyboard and a11y: `/` focuses search, rows tabbable, Esc closes drawer, tiles have button names, 44 px rows, contrast, zoom 200 % | All usable; status never colour-only | D-UX 20 |
| TC-REP-063 | UI | P3 | X | Leave the dashboard open across IST midnight (ask dev to trigger the day change) | URL without `date`: refetches for the new today and header updates. URL with pinned `date`: shows the past-day banner | `server.day_changed`, §8 |

---

## 4. Date switching, past and future days

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-070 | UI | P1 | + | Switch to KD-B day (prev arrow / picker / `?date=`) | Banner "Read-only: past day" + "Back to today", header "<weekday dd Mon>" without "Today", Live chip hidden, **Actions column absent**, counters as KD-B. DevTools WS: no `subscribe` frame; Network: no polling over 15 s | D-AC 10, 15, D-UX 13 |
| TC-REP-071 | UI | P1 | + | On the past day apply status filter `cancelled` / `rescheduled` / `no_show` | Cancelled and rescheduled rows are available (API returns them). The default `all` filter hides them on **every** date, so on a past day they are reachable only via the status filter (REPORTING-Q11). Details drawer opens read-only (no contact-note actions) | R10, D-AC 15 |
| TC-REP-072 | UI | P1 | + | Past day W4 (inside since yesterday) | Counted as `inside` 1 on that past day (counters = current state of that date) | P-1 |
| TC-REP-073 | UI | P1 | + | Switch to **tomorrow** (has V14's new visit) | Banner "Read-only: future day"; Actions hidden; live updates ON (WS `subscribe {date}`). TA 2 creates another visit for tomorrow: appears ≤3 s. Leaving the page sends `unsubscribe` | D-UX 13, §6 |
| TC-REP-074 | UI+API | P2 | B | (a) Open 5 tabs each on a different future date. (b) With a WS client on one socket: subscribe 3 extra distinct dates, a 4th extra date, a duplicate of an existing one, `unsubscribe` of today, and a date outside today ± 366 days | (a) Each tab has its own socket and works independently, no crash, no wrong data. (b) Today's room is automatic and not counted; extra dates 1–3 → `ok:true`; the 4th extra date → `ok:false, code:"SUBSCRIPTION_LIMIT"`; duplicate → `ok:true` (no-op); unsubscribing today → no-op `ok:true`; date outside ±366 days → `ok:false, code:"INVALID_DATE"`. In the UI an `ok:false` shows a generic toast and the screen stays usable (REALTIME-Q3, Q4) | REALTIME-Q3, REALTIME-Q4, §6 |
| TC-REP-075 | UI | P2 | + | Date switcher: prev/next, picker, **Today** button (disabled on today), browser Back/Forward, reload with `?date=` | Date in URL, Back/Forward walks dates within 2000-01-01 .. today + 366 days (outside = back to today, TC-REP-076), future dates allowed. Cached date shows previous data while loading (no skeleton); uncached shows skeleton | §5.2, D-UX 19 |
| TC-REP-076 | UI | P3 | - | `/dashboard?date=garbage`, `?date=2026-02-30`, `?date=1999-01-01` | No crash, no blank page: the dashboard falls back to **today** (header "Today . ..."), URL corrected (REPORTING-Q4) | REPORTING-Q4, P-29 |
| TC-REP-077 | UI | P1 | + | Open a past day (KD-B) and a future day; compare with today | On past and future days the pass pill and the alerts panel are hidden (shown as "—"); on today both are visible. No stale "today" pass usage is shown on another date | REPORTING-Q10, P-5 |

---

## 5. History API (`GET /reports/visits`)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-080 | API | P1 | + | No params, as TA | Today only; `data` rows are visit objects; `meta{page:1,pageSize:50,total}`; total for KD-A day = 15 (all statuses, walk-in included); order `visitDate desc, slotStart asc` | P-6, AC-P-6 |
| TC-REP-081 | API | P1 | + | Only `dateFrom`; only `dateTo` | The missing bound equals the given one (single day) | §4.2 |
| TC-REP-082 | API | P1 | B | Ranges: from > to; exactly 366 days; 367 days; 1 day; 5 years | from>to → 422 `VALIDATION_ERROR`, `details[0].path` names the field. The span counts **inclusive days** (`to − from + 1`): 366 inclusive days OK, 367 → 422 (REPORTING-Q4). Never 500 | P-7, AC-P-6 |
| TC-REP-083 | API | P1 | B | `pageSize` 1, 50, 200, 201, 0, −1, `abc`; `page` 1, 2, 0, −1, beyond last page | 1/50/200 OK; 201 → 422. `pageSize` 0, −1, `abc` → 422; `page` 0, −1, `abc` → 422; `page` past the last → 200 with `data: []` and the true `meta.total` (R4, REPORTING-Q4) | AC-P-6, P-30 |
| TC-REP-084 | API | P1 | + | Filters on KD-A: `status=exited` · `status=exited,no_show` · `late=true` · `late=false` · `requirementId=<REQ-B>` · `status=exited,no_show&late=true` · `status=cancelled` · `status=rescheduled` · `status=arrived_waiting` | 4 · 5 · 3 (V4, V11, V12) · 12 · 2 (V10, U1) · 2 (V4, V12) · 1 (V13) · 1 (V14) · 3 (V8, V9, U1). `meta.total` equals the number of rows over all pages | P-6, AC-P-6 |
| TC-REP-085 | API | P2 | - | Bad filters: `status=bogus`, `status=exited,,no_show`, `status=EXITED`, `late=yes`, `requirementId=abc`, unknown valid uuid, array params `status[]=exited` | 422 `VALIDATION_ERROR` for each invalid value (known param, bad value); unknown valid uuid → 200 with 0 rows. Extra unknown params (e.g. `foo=1`) are ignored. No 500 | P-6, P-30, REPORTING-Q4 |
| TC-REP-086 | API | P1 | + | `q`: part of a name (lower/upper), phone fragment `9876`, `98765 43210` with space, email fragment, 2 chars, 1 char, 64+ chars | Matches name OR phone digits OR email, case-insensitive, partial; walk-in visits are searchable. `q` of 1 char → 422 `VALIDATION_ERROR`; 65 chars → 422 (max 64); empty or whitespace-only `q` → no filter (REPORTING-Q3) | P-6, REPORTING-Q3 |
| TC-REP-087 | API | P2 | - | `q` hostile: `%%`, `__`, `'; DROP TABLE "Visit";--`, `<script>`, `ab` (no digits), `--` (no digits), 10 KB string, emoji | Plain text search; no SQL error. `%` and `_` are literal: `%%` and `__` match only text containing those characters (so they do **not** match everything); the phone clause applies only when `q` has ≥ 2 digits, so `ab` and `--` do not match through it; the 10 KB string → 422 (max 64). Error bodies do not echo the input | P-6, REPORTING-Q3 |
| TC-REP-088 | API | P1 | + | Sort: each of `visitDate, slotStart, candidateName, status, arrivedAt, waitSeconds, insideSeconds` asc and with `-` prefix; multi-field `-status,candidateName`; across KD-A and KD-B | Order correct against KD figures (waitSeconds desc starts V5 1200). NULLs (never arrived / no wait / no inside) sort **last in both directions** (`sort=waitSeconds` and `sort=-waitSeconds`; R4, REPORTING-Q5) | AC-P-6, R9, P-30 |
| TC-REP-089 | API | P1 | - | Unknown sort: `exitedAt`, `candidate`, `-`, empty `sort=`, `VisitDate`, `slotStart;drop` | 422 `VALIDATION_ERROR` each | AC-P-6 |
| TC-REP-090 | API | P1 | B | Stable paging with ties: `sort=status&pageSize=5` pages 1–3; repeat twice; also default sort across KD-A+KD-B range | Pages together contain every row exactly once; identical order each time (id tie-break); no duplicates, no gaps | R9, AC-P-6 |
| TC-REP-091 | API | P1 | + | Row values vs KD: V4, V7, V13, U1, W1 | V4: exited, late true, wait 600, inside 1800. V7: leftBeforeAdmit true, no inside time. V13: cancelled with cancel timestamp. U1: source `unscheduled`. W1 (re-entry): wait **1200**, inside **3000** (sums). Back-entered visits flagged | P-8, E12 |
| TC-REP-092 | API | P2 | + | Row for a visit currently **inside** (V1) and waiting (V8); call twice 60 s apart | `insideSeconds`/`waitSeconds` of a still-running interval are measured **to the request time**: V1 `insideSeconds` = request time − admit, ≈ +60 s on the second call; V8 `waitSeconds` likewise. Closed rows (V4) stay 600 / 1800 | P-31, REPORTING-Q6 |
| TC-REP-093 | API | P2 | S | Anonymised visit (`V-ANON`) in history | Name `"Anonymised"`, email and phone null, timings kept; `q` with the old name finds nothing | P-8, O17 |
| TC-REP-094 | API | P1 | S | Response and error bodies scanned for `qrToken`, token hash, passwords; error bodies for echoed `q` or phone | None present; 422 bodies carry only `details[{path,message}]`, `requestId` | N8, S3 |
| TC-REP-095 | API | P2 | + | `q` digit rule: `q=98` (2 digits), `q=9876543210`, `q=a9` (1 digit), `q=+91 98765`; stored phone is `+919876543210` | `98` and `9876543210` match the phone by digits; `a9` has < 2 digits so the phone clause is skipped (matches names/emails only); `+91 98765` matches the phone (digits `9198765`). Query is case-insensitive and trimmed | P-6, REPORTING-Q3 |
| TC-REP-096 | API | P2 | S | Role and check order on history: Security **without** `X-Device-Id`; Security with a valid id; TA with a malformed `X-Device-Id`; Security with a bad `dateFrom` | Security without id → 400 `DEVICE_ID_REQUIRED` (before 403); Security with id → 403 `FORBIDDEN`; TA with malformed id → 200 (ignored, R8); Security with bad `dateFrom` → 403 (role before validation) | R1, R8, P-35 |
| TC-REP-097 | API | P2 | + | History for a visit that is a re-entry still waiting and for a walk-in row: `status` and timings in JSON and in the CSV (TC-REP-143) | `waitSeconds` is the sum of closed intervals plus the running one measured to the request time; CSV `status` shows `arrived_waiting` so a reader can tell the visit was still open | P-31, REPORTING-Q6 |

---

## 6. Reports page (`/reports`): filters, table, metrics cards

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-100 | UI | P1 | + | TA opens `/reports` (no params), DevTools Network | `GET /reports/visits` and `GET /reports/metrics` with `dateFrom` = today−6, `dateTo` = today (IST), `pageSize=50`. Metrics panel above the table | R-AC 1, R-UX 1 |
| TC-REP-101 | UI | P1 | + | Presets: Today, Yesterday, Last 7 days, Last 30 days, This month, Custom | Dates computed in IST; URL `dateFrom`/`dateTo` change; `page` resets to 1; custom range works; on the 1st/last day of a month "This month" is correct | R-UX 2, §5 |
| TC-REP-102 | UI | P1 | B | Pick a 366-day range, then 367 and a 400-day range | 366 allowed. 367/400: no request sent, message "Choose 366 days or fewer". Typing a bad range in the URL: invalid values dropped, defaults applied | R-AC 3, R-UX 3 |
| TC-REP-103 | UI | P1 | + | Status multi-select `no_show,exited`; Late Any/Yes/No; requirement select (include an **archived** requirement); Reset | URL/request carry `status=no_show,exited`, page = 1. Archived requirement selectable. Reset restores defaults | R-AC 2, §5 |
| TC-REP-104 | UI | P1 | B | Search box: type `s`, `sh`; type fast then stop; clear | Under 2 chars nothing is sent. One request ~400 ms after typing stops (not one per key) | §5, R-UX 2 |
| TC-REP-105 | UI | P1 | + | Reload; copy URL to TA 2's browser; open a URL with junk: `?status=bogus&page=-3&pageSize=9999&sort=foo&dateFrom=xx&late=maybe` | Filters restored exactly from the URL. Junk is dropped to defaults (unknown sort dropped, default order), no crash, no 422 page | R-AC 18, §7 |
| TC-REP-106 | UI | P1 | - | Block `/reports/metrics` only (DevTools); then block `/reports/visits` only | The failing block shows its own error with **Retry**; the other block still renders | R-UX 1 |
| TC-REP-107 | UI | P2 | + | Filters that match nothing | "No visits for these filters" + Reset filters, shows the active range in IST | R-UX 4 |
| TC-REP-108 | UI | P1 | + | Sort headers: Date, Slot, Candidate, Status, Arrived, Waited, Inside; click "Waited" twice; others (Requirement, Flags, Pass) | First request has no `sort`; default order shown. Click toggles asc/desc: `sort=waitSeconds` then `sort=-waitSeconds`; page resets to 1; non-listed columns have no sort control | R-AC 19, R-UX 5 |
| TC-REP-109 | UI | P2 | + | Paging: next/prev/page size, change a filter on page 3 | Total from `meta.total`; no flicker (previous data kept while loading); filter change resets to page 1; page in URL | §6 |
| TC-REP-110 | UI | P1 | + | Cell formats on KD rows | Durations rounded to the nearest minute, never seconds (R10): `1h 12m` (4320 s) / `36m` (2175 s) / `<1m` (under 60 s) / `—`; times `HH:mm` IST, date only in Date column; unset = `—`; phone masked last 4; V7 shows "Left before admit" instead of Exited; late chip also on exited/inside rows; walk-in and back-entered chips | R-UX 6, 7, 9 |
| TC-REP-111 | UI | P1 | + | Click a row: detail sheet. Open as TA, then as Admin | Full phone with working **copy** button, all timings IST, notes and panel text. Admin also sees "Audit trail" and "Correct this visit" links to `/admin/audit...`; TA sees neither | R-AC 4, §5 |
| TC-REP-112 | UI | P2 | + | Anonymised row (`V-ANON`) | Muted text, "Anonymised" tag, phone `—`, still counted in metrics | R-AC 5, R-UX 8 |
| TC-REP-113 | UI | P1 | + | Metrics cards for KD-A day (range = that day, no requirement) | Scheduled 12, Arrived 10, No-show 1 and 8.3 %, Late 3 and 25.0 %, Avg wait 10m, Max wait 20m, Avg time inside **36m** (2175 s rounds to the nearest minute, R10; never 37m, never seconds), Peak passes 4, Left before admit 1 | R-UX 10, F-R2, REPORTING-Q14 |
| TC-REP-118 | UI | P2 | B | Duration display on cards and rows with 59 s, 60 s, 89 s, 90 s, 4320 s, 2175 s (build via back-entry or compare API seconds) | `<1m`, `1m`, `1m` (rounds down), `2m` (rounds up), `1h 12m`, `36m`. No seconds anywhere on `/reports` (live mm:ss timers belong to the dashboard, TC-REP-053) | R10, REPORTING-Q14 |
| TC-REP-114 | UI | P1 | + | Same with requirement REQ-B and with a day with 0 scheduled | REQ-B: no-show **0.0 %** and late 0.0 % (not `—`), avg wait/inside `—`. 0 scheduled day: rate and average cards show `—`, never `0%` | R-AC 6, R-UX 10 |
| TC-REP-115 | UI | P2 | B | Rate rounding display: build or find a day with 16 scheduled and 1 no-show (API 0.0625); also 1/12 and 3/11 | UI shows `6.3%` for 0.0625 (one decimal of fraction × 100), 8.3 % for 0.0833, 27.3 % for 0.2727 | R-AC 20 |
| TC-REP-116 | UI | P2 | + | Set Status, Late or search while looking at metrics | Metrics request carries only `dateFrom`, `dateTo`, `requirementId`; note "Metrics cover the date range and requirement only." shown under the cards; card values do not change | R-AC 7, R-UX 11 |
| TC-REP-117 | UI | P2 | + | "By day" table with range KD-B..KD-A | Collapsed by default; expands; rows ascending by date, same columns as totals; days without visits omitted; scrolls horizontally on a narrow window; no charts | R-UX 12, P-11 |

---

## 7. Metrics API (`GET /reports/metrics`)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-120 | API | P1 | + | KD-A date, no requirement | Exactly the "KD-A all req." column in 0.5: 12, 10, 1, 0.0833, 3, 0.25, 600, 1200, 2175, peak 4, leftBeforeAdmit 1 | AC-P-7..10 |
| TC-REP-121 | API | P1 | + | KD-A with `requirementId` = REQ-A, then REQ-B | REQ-A column and REQ-B column of 0.5 (REQ-B: wait/inside figures `null`, `peakPassesInUse` **0**, REPORTING-Q1) | P-6, §5 metrics |
| TC-REP-122 | API | P1 | + | Range KD-B..KD-A | `totals` = "A + B" column (16, 13, 2/0.125, 4/0.25, 1080, 3600, 2050, 4, 1). `byDay` has 2 entries ascending (KD-B first) with the KD-B / KD-A values; each entry has `date` | AC-P-11, P-11 |
| TC-REP-123 | API | P1 | + | Range with no visits | `scheduled` 0, `arrived` 0, rates `null`, `avgWaitSec`, `maxWaitSec`, `avgInsideSec` `null`, `byDay` `[]`, `peakPassesInUse` **0** (never `null`) | §8, REPORTING-Q1 |
| TC-REP-124 | API | P2 | + | Day with only a walk-in (TC-REP-032) | scheduled 0, arrived 1, `noShowRate` `null`, `lateRate` `null` | §8, P-2 |
| TC-REP-125 | API | P1 | + | Wait sample: read `avgWaitSec`; V8 stays waiting; then admit V8; then another waiting visit leaves before admit | While waiting: figures unchanged (still-waiting excluded). After admit: V8's wait joins the average. Left-before-admit wait also joins | AC-P-8, E12 |
| TC-REP-126 | API | P1 | + | Inside sample: V1 still inside; then exit V1; then step out V2 | Still inside is excluded; after exit its inside time joins the average; a stepped-out visit is included | AC-P-9, §8 |
| TC-REP-127 | API | P1 | + | Re-entry visit W1 and V3-style return | Wait and inside are **sums** of all intervals (W1 wait 1200, inside 3000); arrived counts once | §8 |
| TC-REP-128 | API | P1 | + | Peak ordering: KD-A (release at the same instant as an admit); KD-B with the unclosed W4 | KD-A peak **4** (a wrong order would give 5). KD-B peak **2** (W4 counts until end of day). A day with admits and no exits: peak = number of admits | AC-P-10, P-10 |
| TC-REP-129 | API | P2 | + | Peak with `requirementId`: admit 2 REQ-A and 1 REQ-B visits together | No filter 3, REQ-A 2, REQ-B 1 (own concurrency) | P-10 |
| TC-REP-130 | API | P2 | + | Undo a no-show (E9); cancel a visit; reschedule a visit away | Undo: noShow −1, `late` unchanged. Cancel/reschedule: `scheduled` −1 and rate denominators drop; rescheduled visit shows under the new date in `byDay` | E9, §8 |
| TC-REP-131 | API | P2 | B | Rates are fractions: confirm JSON values `0.0833`, `0.2727`, `0.25` and not percentages; 4 decimals | Fractions 0..1, rounded to 4 decimals, `null` (not 0) when scheduled = 0 | R9, AC-P-7 |
| TC-REP-132 | API | P2 | - | Validation: from > to, > 366 days, bad date, bad `requirementId` | 422 `VALIDATION_ERROR`; no 500 | §4.2 |
| TC-REP-133 | API | P2 | - | Send `status`, `late`, `q` to metrics | Ignored: same figures as without them, 200 (unknown query params are ignored, R2/REPORTING-Q4). UI never sends them | R-UX 11, P-30 |
| TC-REP-134 | API | P1 | + | Admin anonymises every candidate of KD-B; call metrics before and after | Identical numbers (timings kept) | AC-P-11, O17 |
| TC-REP-135 | API | P2 | + | Cache: change today's data and re-query at once; Admin corrects a visit of a **past** day (or anonymises its candidate) and re-query within the hour | Today always fresh. A past-day correction or anonymisation invalidates that day's cache entry: the next metrics call shows the corrected figures immediately. Without any correction a past day may be served from the 1 h cache | P-12, P-34, REPORTING-Q13 |
| TC-REP-136 | API | P2 | + | Build KD with back-entry (`occurredAt`) and compare wait/inside with the **business** times | Metrics use `occurredAt` (e.g. V1 wait exactly 600 s), not the time QA entered them | P-10, root back-entry |
| TC-REP-137 | API | P1 | B | Metrics with `requirementId` = a requirement that has visits but **no admits** (REQ-B in KD-A), and a range with no visits at all; also UI cards | `peakPassesInUse` = `0` in both (never `null`, never missing); the UI card shows `0`, not `—` | REPORTING-Q1, AC-P-29 |
| TC-REP-138 | API | P2 | + | Admin edits a requirement title and a candidate name used by visits of KD-A; call the snapshot with the old ETag | 200 with a **different** ETag (the edit bumped `Visit.version` of the affected visits), new title/name visible | REPORTING-Q13, P-34, AC-P-28 |
| TC-REP-139 | API | P2 | + | Anonymise a past-day candidate; re-request that day's metrics and history | Metrics unchanged (O17) but served fresh (cache entry invalidated); the history row shows `"Anonymised"` | REPORTING-Q13, P-34 |

---

## 8. CSV exports

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-140 | API | P1 | + | `GET /reports/export/visits.csv?dateFrom=<TODAY>&dateTo=<TODAY>`; inspect raw bytes (hex view) and headers | Starts with UTF-8 BOM `EF BB BF`; header row exactly: `visitDate, slotStart, slotEnd, candidateName, candidateEmail, candidatePhone, requirementCode, requirementTitle, panelText, notes, status, source, late, leftBeforeAdmit, backEntered, firstArrivedAt, firstAdmittedAt, exitedAt, waitSeconds, insideSeconds, passNumber, passOutcome, noShowAt, cancelledAt, cancelReason, inviteStatus`; CRLF line ends; `Content-Type: text/csv; charset=utf-8`; `Cache-Control: no-store`; `Content-Disposition: attachment; filename="visits_<TODAY>_<TODAY>.csv"` | AC-P-12, P-17, P-18 |
| TC-REP-141 | API | P1 | + | Compare file with the history API for the same filters | Data rows = `meta.total` (15 for KD-A day); order is `visitDate, slotStart, id` even when `sort=-candidateName&page=3&pageSize=5` is sent (ignored) | P-17, §4.2 |
| TC-REP-142 | API | P2 | + | Filenames: only `dateFrom`; only `dateTo`; none; one day; range | `visits_<from>_<to>.csv` with the effective dates (a missing bound = the other; no params = today twice) | R9, AC-P-12 |
| TC-REP-143 | API | P1 | + | Cell formats for V4, V7, V13, U1, W1 against UI/API | Timestamps `YYYY-MM-DD HH:mm:ss` IST; booleans `true`/`false`; nulls empty; `waitSeconds`/`insideSeconds` numbers (V4 600, 1800; a still-running interval such as V1's inside time is measured to the request time and its `status` cell reads `inside`, REPORTING-Q6); `passNumber`, `passOutcome` (`not_returned` for V6); `cancelledAt`, `cancelReason` on V13; `source` `unscheduled` on U1 | P-17 |
| TC-REP-144 | API | P1 | + | Export with each filter (`status`, `late`, `requirementId`, `q`) | Row count = history `meta.total` for the same filters | P-14, F-R3 |
| TC-REP-145 | UI+API | P1 | S | After an export, Admin opens the audit feed; export once more with `q` set | **Exactly one** `export.visits_csv` row per export: actor, role, time, entity type `export`, `meta.filters` (`dateFrom`, `dateTo`, `requirementId`, `status`, `late`, `hasQuery`) and `meta.rowCount` = data rows. `q` text appears **nowhere** (`hasQuery: true` only); no before/after | AC-P-12, P-15, P-16 |
| TC-REP-146 | API | P1 | S | Start an export with `curl --limit-rate 10k`, kill curl mid-download; also let one finish | Audit row exists for both (written before the first byte); aborted file is incomplete but no server error; second export = second audit row | P-15, §8 |
| TC-REP-147 | API | P1 | - | **Dev-assisted:** dev forces the audit insert to fail in a test environment, then export | 500 and **zero** CSV bytes (no partial file) | AC-P-14, P-15 |
| TC-REP-148 | API | P1 | S | Formula injection: create candidates/notes via TA UI or API: name `=HYPERLINK("http://x","y")`, `+1+1`, `-2+3`, `@SUM(1+1)`, name starting with a TAB, name starting with CR (API only); notes `@cmd`; panelText `=1+1`; cancel reason `-x`; then export | Each such text cell begins with `'` (e.g. `'=HYPERLINK(""http://x"",""y"")` quoted with doubled quotes). Open in Excel, LibreOffice, Google Sheets: **nothing calculates**, nothing opens | AC-P-13, P-18 |
| TC-REP-149 | API | P1 | + | Phone `+919876543210`; a note equal to `+919876543210`; notes with comma, quote, line break, 2000 chars | Phone written unchanged (E.164 exemption). Comma/quote/newline cells quoted per RFC 4180 and not split into extra rows; long text intact | AC-P-13, P-18 |
| TC-REP-150 | API | P2 | + | Hindi, accented, emoji names; open the file in Excel by double click | Characters correct (BOM), no `???`; columns not shifted | P-18 |
| TC-REP-151 | API | P2 | S | Anonymised visit (`V-ANON`) in export | `candidateName` = `Anonymised`, email and phone empty, timings and counts kept | P-8, O17 |
| TC-REP-152 | API | P2 | + | Empty result (`q` that matches nothing) | 200, BOM + header only; audit row with `rowCount` 0. (UI disables the button instead, TC-REP-161) | P-15, R-UX 14 |
| TC-REP-153 | API | P1 | B | Rate limit: 6 exports in one minute, then the 7th (mix visits/metrics/EOD in a second run); second user in parallel | 7th → 429 `RATE_LIMITED` with `Retry-After`, JSON body (no CSV). The limit is **shared** across the three export routes (6/min/user in total, R6): e.g. 2 visits + 2 metrics + 2 EOD, then any 7th → 429. Next minute works. A second user is not blocked. The 429 writes **no audit row** (exactly 6 export audit rows exist) | AC-P-14, §4.2, P-32, REPORTING-Q7 |
| TC-REP-154 | API | P2 | C | Hold 2 slow exports open (`curl --limit-rate`), start a 3rd | 3rd → 429 `RATE_LIMITED` (max 2 concurrent per process). After one finishes a new one starts | §4.2, P-19 |
| TC-REP-155 | API | P1 | - | Export validation: from > to, > 366 days, bad date, bad `requirementId`; with Security and no session | 422 `VALIDATION_ERROR` JSON (no CSV, no partial file); Security (with valid `X-Device-Id`) 403 `FORBIDDEN`, without it 400 `DEVICE_ID_REQUIRED`; no session 401. Rejected calls (422, 403, 429) write **no audit row**: an audit row exists only when streaming actually started (REPORTING-Q7) | §4.2, P-14, P-32, R1 |
| TC-REP-156 | API | P1 | + | `GET /reports/export/metrics.csv?dateFrom=<B>&dateTo=<A>` | Columns `date,scheduled,arrived,noShow,noShowRate,late,lateRate,avgWaitSec,maxWaitSec,avgInsideSec,peakPassesInUse,leftBeforeAdmit`; one row per `byDay` entry (KD-B, KD-A) then a final `TOTAL` row; values = TC-REP-122; rates as ratios (0.125 not 12.5%); nulls empty cells; filename `metrics_<from>_<to>.csv`; BOM; audit `export.metrics_csv`, no PII | AC-P-12, P-20 |
| TC-REP-157 | API | P2 | + | Metrics CSV with `requirementId`; with extra `status`/`q` | Figures = metrics API for the same filters; extra params ignored as TC-REP-133 | P-20, P-30 |
| TC-REP-158 | API | P2 | C | During a slow export (`curl --limit-rate`) add a visit with the same filter | File complete and well-formed; row count may exceed the audit `rowCount` by the new rows (allowed); no duplicate or cut row | §8 |
| TC-REP-159 | API | P2 | X | Large export: ask dev for ≥ 20 k rows (import) or the 110 k set; start download, watch browser/Task Manager | First byte quickly (spec < 500 ms), browser memory stays flat, file row count = audit `rowCount`; cancelling the download stops the server read (ask dev to confirm) | AC-P-15, P-19 |
| TC-REP-160 | UI | P1 | + | `/reports` with filters set → **Export visits (CSV)** → Cancel; then again → confirm | Dialog text: "This file contains personal data. Exports are logged with your name." Cancel: **no request**. Confirm: `GET /reports/export/visits.csv` with the current filters and **no `page`**; spinner "Preparing file…"; file saved named exactly as `Content-Disposition`; page does not navigate; audit row exists | R-AC 8, 9, R-UX 13 |
| TC-REP-161 | UI | P2 | + | Button states: invalid filter range, empty history, download in progress, metrics export | Visits button disabled for invalid filters, while pending and when the list is empty. **Export metrics (CSV)** uses the metrics filters. Both buttons visible to TA and Admin | R-UX 13, 14 |
| TC-REP-162 | UI | P1 | - | Trigger a JSON error on export (send 7 exports within a minute; or block/modify the response in DevTools) | 429: toast "Too many exports. Wait a minute."; other server error: toast with the server message; page stays; no file saved | R-AC 10, R-UX 15 |
| TC-REP-163 | UI | P2 | + | Browsers: Chrome, Edge, Safari download; two exports with the same filename | File name exact (e.g. `visits_2026-12-06_2026-12-12.csv`), no navigation, browser handles duplicates | R-AC 8, 22 |
| TC-REP-164 | API | P1 | S | Export validation failure and Security attempt, then check the audit feed as Admin: 422 (bad date), 403 (Security), 429 (7th export), and one successful export | Only the successful export has an `export.*` audit row; 422, 403 and 429 produce none (audit row only when streaming starts, R7) | P-15, P-32, REPORTING-Q7, AUDIT-Q12 |
| TC-REP-165 | API | P1 | + | `GET /reports/eod/export.csv` on KD-A with pass #6 (blocked, visit outcome `not_returned`) and a pass blocked on an earlier day (#9, carried over) | Pass #6 appears **once** (one row, `section = pass_blocked`, `passNumber` 6, `reason` = `blocked;not_returned`); #9 is a `carried_over` row with `passNumber`, `passState`, `blockedReason`, `reason`, `since` filled and `visitDate`, `candidateName`, `candidatePhone`, `requirementCode`, `slotStart`, `status`, arrival columns empty; the W4 visit is a `carried_over` row with visit columns filled | P-33, REPORTING-Q8, AC-P-26 |
| TC-REP-166 | API | P1 | + | EOD export with `date` omitted, `date=today`, explicit today, and a past date; read `Content-Disposition` | Filename is `eod_<actual IST date>.csv` in all four cases (e.g. `eod_2026-12-14.csv`), never `eod_today.csv` | P-33, REPORTING-Q9 |

---

## 9. End-of-day report (API)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-170 | API | P1 | + | KD-A as TA: `GET /reports/eod` | `asOf`, `date` = today; `inside` 2, `steppedOut` 1, `passesBlocked` 1 (#6), `passNotReturned` 1 (V6), `scheduledNoArrival` 2 (V10, V11), `carriedOver` 1 item `{kind:"visit", visit: W4}` | AC-P-16, P-21 |
| TC-REP-171 | API | P1 | + | Pass #6 is in both `passesBlocked` and `passNotReturned`. Admin unblocks #6; then repeat with an exit using `lost` | After unblock: `passesBlocked` 0, `passNotReturned` still 1 (it reads the visit's outcome). `lost` pass: in `passesBlocked` only, not in `passNotReturned` | P-21, L1, R9 |
| TC-REP-172 | API | P1 | B | `date` values: omitted, `today`, explicit today, past (KD-B), future, `tomorrow`, `2026-02-30`, empty | Omitted/`today`/explicit = today. Past date (TA/Admin): 200, visit sections from stored data, `passesBlocked` `[]`. Future date: 200 (see TC-REP-182). Bad strings (`2026-02-30`, empty, `tomorrow`) and dates outside 2000-01-01..today + 366 → 422 | §4.2, P-22, P-29 |
| TC-REP-173 | API | P1 | + | KD-B date as TA | `inside` has W4; `steppedOut` empty; `scheduledNoArrival` empty; `carriedOver` empty. `passesBlocked` is `[]` for a past date even though pass #6 is blocked today (pass data is current-state, returned only for today, REPORTING-Q2) | P-21, P-29 |
| TC-REP-174 | API | P1 | + | `carriedOver` kinds: yesterday's inside visit (W4), a stepped-out visit from an earlier day, a pass blocked on an earlier day, a pass blocked **today** | Visit items for visitDate < D with inside/stepped_out; `{kind:"pass", pass}` only for passes blocked on an earlier IST date; today's blocked pass is **not** carried over. After Admin corrects W4 it disappears. Blocked pass stays until Admin unblocks (E7) | P-21, E7 |
| TC-REP-175 | API | P1 | + | `scheduledNoArrival`: late and not-late scheduled; TA marks one no-show; one arrives; one cancelled | Only status `scheduled` rows (late or not) listed; marked no-show/arrived/cancelled rows leave | P-21 |
| TC-REP-176 | API | P1 | + | E6: V1 still inside (exit forgotten); Security/Admin closes it via close-open; another stays open overnight | Before: listed in `inside`. After close-open: gone from `inside`. Next morning (still open): in `carriedOver` | E6, P-21 |
| TC-REP-177 | API | P1 | S | Security session, today: `GET /reports/eod`; then `date=<yesterday>`, `date=<tomorrow>`, `date=today` | Today: 200, items have gate-style fields only, `scheduledNoArrival` **[]**, `carriedOver` **[]** even though data exists, `passesBlocked` present. Other dates: 403 `FORBIDDEN` | AC-P-17, P-22 |
| TC-REP-178 | API | P1 | S | Search Security EOD JSON (and its 403 body) for `@`, a full 10-digit phone, `notes`, `email`, `inviteStatus` | None; only `phoneLast4` | G-24, AC-P-21 |
| TC-REP-179 | API | P1 | + | Reconcile EOD with dashboard counters | EOD `inside` count = Inside tile, `steppedOut` = Stepped-out tile; `scheduledNoArrival` + noShow + (arrived − walk-ins) = Scheduled (see TC-REP-035) | P-1, P-21 |
| TC-REP-180 | API | P1 | + | EOD is read-only: call 5 times, run the EOD job (TC-REP-210); compare visit `version`s, pass states, snapshot ETag before/after | Nothing changes; no visit closed or marked no-show automatically | P-23, R-UX 23 |
| TC-REP-181 | API | P2 | + | A date with nothing open | All six arrays empty, 200 | P-21 |
| TC-REP-182 | API | P1 | + | TA `GET /reports/eod?date=<tomorrow>` (one scheduled visit) and `date=<today + 366>`; then `date=<today + 367>` | 200: `scheduledNoArrival` lists tomorrow's scheduled visit, `inside`, `steppedOut`, `passNotReturned` empty, `passesBlocked` `[]`, `carriedOver` `[]` (even though W4/#6 are open today). today + 367 → 422 | REPORTING-Q2, P-29, AC-P-23 |
| TC-REP-183 | API | P1 | + | Admin manually blocks a **free** pass (#12, reason `lost`/other) with no visit involved; read EOD, wait for the EOD alert | `passesBlocked` lists #12; `passNotReturned` does **not**; no `pass_not_returned` alert was raised at block time (COORD-Q7); the EOD alert count of that day includes #12 | COORD-Q7, P-21, P-23 |
| TC-REP-184 | API | P2 | S | Security `GET /reports/eod` with no `X-Device-Id`; with a 7-char id; with a valid id for **today** and for `date=<tomorrow>` | No/invalid id → 400 `DEVICE_ID_REQUIRED` (before the role/date 403); valid id today → 200 (scoped); valid id tomorrow → 403 `FORBIDDEN` | R1, R8, P-35, GATE-Q5 |

---

## 10. End-of-day page (`/reports/eod`)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-190 | UI | P1 | + | TA opens `/reports/eod` (KD-A) | `GET /reports/eod?date=<today>`. Summary bar chips per section: Inside 2, Stepped out 1, Passes 1 (de-duplicated, not 2), Scheduled never arrived 2, Carried over 1. Order: Carried over (with banner "1 items from earlier days still open"), Still inside, Stepped out, Passes, Scheduled but never arrived. "Last updated hh:mm:ss" from `asOf` and a Refresh button | R-AC 11, R-UX 16, 17, 19 |
| TC-REP-191 | UI | P1 | + | Clear every open item (or open a clean day) | "All clear. Nothing to reconcile" (EmptyState); empty sections collapsed with their empty text | R-AC 12 |
| TC-REP-192 | UI | P1 | + | Carry-over rows as TA and as Admin | Row shows "From <dd Mon>" badge, original visit date and status. Admin: "Correct" link to `/admin/audit?tab=tools&visitId=<id>`; TA: text "Ask an Admin to correct" | R-AC 13, R-UX 17, §5 |
| TC-REP-193 | UI | P1 | + | Inside / Stepped-out tables | Name, masked phone with reveal, requirement, slot, arrived, admitted, pass #, time since admit that **ticks live** on today (≈ +60 s in a minute) | R-UX 18, F6 |
| TC-REP-194 | UI | P1 | + | Pass section: pass #6 appears in both API lists | Shown **once** (de-duplicated by pass number). Admin sees "Unblock in Settings" → `/admin/settings?tab=passes`; TA does not | R-UX 17, §5, R-AC 21 |
| TC-REP-195 | UI | P1 | + | TA: **Mark no-show** on V11 (late) with and without a note (500 / 501 chars) | Confirm dialog; note ≤ 500 accepted, 501 blocked. `POST /visits/:id/no-show` sent; row leaves after refetch; dashboard noShow +1, late −1 | R-AC 14, R-UX 21 |
| TC-REP-196 | UI | P1 | C | TA 1 has the Mark no-show dialog open for V11; meanwhile TA 2 marks it no-show (or the visit arrives); TA 1 confirms | 409: message "This visit is no longer scheduled", list refetches, row gone. Same when it was removed by live invalidation | R-UX 21, §9 |
| TC-REP-197 | UI | P1 | - | Not-late scheduled row (V10) in the never-arrived section; also all rows when viewing a past date | V10 (not late): no Mark no-show (needs `late=true`); TA/Admin see **Cancel visit** instead (clean-up). V11 (late): **Mark no-show**. Past date: Mark no-show stays hidden ("Ask an Admin to correct", unchanged frontend rule), but **Cancel visit** is offered for a past `scheduled` visit (SCHED-Q3, W8.3) | R-UX 21, §8 edge, REPORTING-Q12 |
| TC-REP-198 | UI | P1 | + | Admin **Close item** on V1 (inside): fill exit time, reason, outcome | Dialog validated: exit time not in future and not before admit (hint, server decides), reason 5–500 chars (try 4/5/500/501), outcome required for inside (no default) and **hidden** for stepped-out (no `passOutcome` sent). Result: row leaves, visit exited back-entered, counters left +1, pass freed/blocked by outcome | R-AC 15, 23, R-UX 22 |
| TC-REP-199 | UI | P1 | S | TA opens EOD; also Admin opens a **past** date | TA never sees "Close item" (hidden, not disabled). Past day: no Close item for anyone; Admin uses "Correct" link. A crafted close-open for a past visit returns 409 `VISIT_NOT_TODAY` | R-AC 15, R-UX 22, 24 |
| TC-REP-200 | UI | P2 | C | Close item dialog open; guard exits that visit meanwhile; Admin submits | Clear error (409 invalid transition), list refreshed, nothing double-closed; double-click on submit sends one close | gate close-open, R-UX 22 |
| TC-REP-201 | UI | P1 | + | Live refresh on today: guard changes 5 visits within one second | Page refetches **once** after ~1 s debounce (Network), rows/counts update, "Last updated" changes. Past date: no live refetch. Refresh button forces a refetch | R-AC 16, §6 |
| TC-REP-202 | UI | P2 | + | Date picker: earlier day, future day, `?date=` junk | Earlier day read-only, URL updated. Future day: the server answers 200 with that day's scheduled visits and empty `passesBlocked`/`carriedOver` (TC-REP-182); the page shows them read-only (the frontend wording "No data for a future date" must not hide real scheduled visits). Junk `?date=`: no crash, falls back to today. Out-of-range dates (before 2000-01-01 or after today + 366) are not requested | R-UX 16, §9, REPORTING-Q2 |
| TC-REP-203 | UI | P3 | X | Open EOD across IST midnight (ask dev) | "Today" resets and data refetches | `server.day_changed` |
| TC-REP-204 | UI | P2 | + | Day older than retention (anonymised) | Names show "Anonymised"; counts unchanged | §9 |
| TC-REP-205 | UI+API | P1 | + | EOD **Export** (summary bar) → confirm | Same dialog text; file `eod_<date>.csv` exactly; columns `section, visitDate, candidateName, candidatePhone, requirementCode, slotStart, status, arrivedAt, admittedAt, steppedOutAt, passNumber, passState, blockedReason`; `section` values `inside, stepped_out, pass_blocked, pass_not_returned, scheduled_no_arrival, carried_over`; BOM, CRLF, formula-safe; audit `export.eod_csv` with `meta{date,rowCount}`; role TA/Admin only (Security 403); two further columns `reason`, `since` (P-33); a pass in both lists is one row (REPORTING-Q8); filename uses the actual IST date also for the default date (REPORTING-Q9) | R-AC 22, P-25, P-33, R-UX 20 |

---

## 11. Jobs and alerts (visible effects only)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-210 | UI+API | P1 | + | With KD-A open items, Admin sets `endOfDayTime` to now+3 min; wait; keep TA on `/dashboard` and the alert panel open | Not before the set time. At that minute **exactly one** `eod_open_items` alert (warning, requires ack) appears: bell badge +1, toast/sound once, listed in the panel and in snapshot `alerts`; payload `{date, count: 6, kind:'eod'}` (count = inside 2 + stepped 1 + passes blocked that day 1 + never-arrived 2). Title "End of day: 6 open items". Visible on screen within 2 minutes of the set time (R12) | AC-P-18, P-23, P-36, REPORTING-Q16 |
| TC-REP-211 | UI | P1 | + | Wait 5 more minutes; ack the alert; wait again | No second alert for the same date (dedupe + marker); ack does not recreate it | AC-P-18, P-23 |
| TC-REP-212 | UI+API | P1 | + | Variation of counts: add one more blocked pass and one carried-over visit on a clean test day, then trigger | `count` = inside + steppedOut + **passes blocked that day** + scheduledNoArrival (carried-over visits **not** added; a pass blocked on an earlier day is **not** counted, it belongs to the carry-over alert). Verify with EOD API | P-23, REPORTING-Q16 |
| TC-REP-213 | UI+API | P1 | + | Run on a day with **no** open items (all clear) | No alert; marker is written (a later change the same day does not alert) | AC-P-18 |
| TC-REP-214 | UI | P1 | + | Compare visits, passes, counters before and after the job | No status, version, pass or counter changed; nothing auto-closed or auto no-showed | P-23, R-UX 23 |
| TC-REP-215 | UI | P2 | - | Admin sets `endOfDayTime` to a time already passed today; or removes today from office days then sets a near time | No alert today for a past time; none on a non-office day. Applies again next office day | §8, P-23 |
| TC-REP-216 | UI+API | P1 | + | Morning: earlier-day open items (W4 inside, and/or blocked pass); Admin moves `officeOpenTime` to now+2 min on an office day | One alert `eod_open_items`, payload `kind:'carryover'`, `count` = earlier-day inside + stepped_out visits + blocked passes whose block date is earlier than today (still blocked); title "Carried over: N open items from earlier days"; it is distinct from the EOD alert (different kind, key and title); second run creates nothing; visible within 2 minutes of `officeOpenTime` (R12) | AC-P-19, P-24, L8, COORD-Q8 |
| TC-REP-217 | UI | P2 | + | Open the alert's link/entry from the bell; then Admin fixes an item; reload | Link opens the EOD page; fixed item disappears on refetch; carry-over count reflects reality | §8, R-UX 17 |
| TC-REP-218 | UI | P2 | + | No earlier-day open items on a morning | No carry-over alert | P-24 |
| TC-REP-219 | UI+API | P1 | + | Pass #6 blocked today (KD-A). Run EOD (alert 1); next morning, still blocked, run carry-over (alert 2); Admin unblocks #6; next morning again | Alert 1 "End of day: N open items" counts #6 once. Alert 2 "Carried over: N open items from earlier days" counts #6 once (blocked on an earlier day). After the unblock the next carry-over no longer counts it. #6 is never counted twice within one alert | REPORTING-Q16, AC-P-27, P-23, P-24 |
| TC-REP-220 | UI+API | P2 | + | Day with zero open items at `endOfDayTime`; afterwards a visit is left `inside` the same evening; Security closes it before midnight, another one stays open | No EOD alert at `endOfDayTime`, marker written (no later same-day alert). The still-open item appears in the next morning's carry-over alert; the closed one does not | JOBS-Q7, P-23, AC-P-18 |
| TC-REP-221 | UI+API | P2 | + | QA tooling on staging: `qa:run-job -- eod-report` twice, `qa:reset-job -- eod-report <date>`, run again; check production-safety | First run raises the alert (within 2 min on screen), second run raises nothing (marker), after reset a run is allowed (dedupe key still prevents a duplicate alert). Commands are unavailable on production | R11, R12, P-36, REPORTING-Q15 |

---

## 12. Roles, sessions and data scope

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-230 | API | P1 | S | Call every route with **no session**: `/dashboard/snapshot`, `/reports/visits`, `/reports/metrics`, `/reports/export/visits.csv`, `/reports/export/metrics.csv`, `/reports/eod`, `/reports/eod/export.csv` | 401 `UNAUTHENTICATED` on all, JSON body, no data | root §4.2 |
| TC-REP-231 | API | P1 | S | **Security** (valid `X-Device-Id`) on the same 7 routes | `/reports/eod` today = 200 (scoped, TC-REP-177). Every other route 403 `FORBIDDEN`, no data in the body | P-9, P-14, AC-P-4, AC-P-14 |
| TC-REP-232 | API | P1 | S | **TA** and **Admin** on all 7 routes | Both 200 on all (Admin ⊇ TA); identical data for identical calls; exports allowed for both (D26) | P-14, D26 |
| TC-REP-233 | API | P2 | S | Security: missing / 7 / 65 char / illegal-char `X-Device-Id` on `/reports/eod`; session from device 1 with device 2's id | 400 `DEVICE_ID_REQUIRED` for missing/invalid (7 chars, 65 chars, illegal characters; valid format `^[A-Za-z0-9-]{8,64}$`); mismatch → 401 `UNAUTHENTICATED` (GATE-Q10) | root §4.2, R8, P-35 |
| TC-REP-242 | API | P2 | S | **TA** and **Admin** with a missing, 7-char or illegal-character `X-Device-Id` on `/dashboard/snapshot` and `/reports/visits` | 200: for TA/Admin the device id is optional and a malformed value is ignored, not rejected (R8) | R8, P-35 |
| TC-REP-234 | API | P2 | S | Security session idle-locked (or `POST /auth/lock`), call `/reports/eod` | 423 `SESSION_LOCKED`, no data | auth |
| TC-REP-235 | UI | P1 | S | Security logs in and opens `/dashboard`, `/reports`, `/reports/eod`; unauthenticated user opens them; TA/Admin open them | Security: redirected to `/gate`, **no** report request in Network. Not logged in: login, returns to the page. TA/Admin allowed | R-AC 17, D-AC 13, R-UX 24 |
| TC-REP-236 | UI | P2 | S | Admin-only controls as TA: "Close item", "Correct this visit", "Audit trail", "Unblock in Settings", "Correct" link | Hidden for TA (not disabled); present for Admin | R-UX 24 |
| TC-REP-237 | UI | P3 | S | While an Admin has the EOD page open, another Admin changes this user to TA; user clicks Close item | 403 shown as Forbidden message, session role refreshed, Admin controls disappear | §9 |
| TC-REP-238 | API | P1 | S | Data-scope sweep: every 2xx/4xx/429 body and every CSV for `qrToken`, `tokenHash`, `password`, `secret`, `deviceId`, stack traces, SQL text, the `q` text | None. CSV carries only the specified columns | N8, S3, P-16 |
| TC-REP-239 | API | P2 | S | Fuzz all query params (every route): SQL strings, `%00`, 10 KB values, repeated params (`dateFrom` twice), arrays, unicode, very large `page` | Clean 200/4xx; no 500, no DB error text, no timeouts | N, §4.2 |
| TC-REP-240 | UI+API | P2 | S | Check the audit feed after normal use: open dashboard, history, metrics, EOD many times | Reads create **no** audit rows; only exports (`export.visits_csv`, `export.metrics_csv`, `export.eod_csv`) | §1, S4 |
| TC-REP-241 | UI | P2 | S | As TA open `/admin/...` URL from the detail-sheet link text, and as Admin the "Correct this visit" link | TA blocked (Forbidden/redirect); Admin lands on the tool for that visit | R §5 |

---

## 13. Performance, devices, time zone

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-REP-260 | API | P2 | B | Dataset of ~300 visits for one day (TA CSV import, or dev seed). Postman Runner 30 calls of snapshot; note timings and response size (gzip) | Typical p95 < 250 ms, gzip payload < 120 KB, 304 much faster. Record numbers (QA sees end-to-end time, not DB time) | N4, AC-P-20, P-27 |
| TC-REP-261 | API | P2 | C | 30 parallel clients on snapshot (Runner/k6) while a guard keeps changing data | No 5xx, no timeouts, no pool errors | P-27 |
| TC-REP-262 | API | P2 | B | History page of 50 on the big dataset; metrics for 31 days and 366 days; repeat the past-day request | History p95 < 200 ms; metrics < 400 ms / < 1.5 s first time; repeat of past days < 100 ms | P-27 |
| TC-REP-263 | UI | P2 | B | `/dashboard` with 300 rows: typing in search, sorting, switching filters, scroll, 10 min with timers | Smooth (no freezing), only timer cells update each second, no memory growth | D-UX 9, N4 |
| TC-REP-264 | UI | P2 | X | Ask dev to restart the backend while dashboard and EOD are open | Chip goes Reconnecting/Offline then recovers; counters correct after resync; no duplicate toasts or rows | D-UX 11 |
| TC-REP-265 | UI | P3 | + | Layouts: desktop 1280+, laptop 1024, tablet portrait; Chrome, Edge, Safari | 7 tiles wrap sensibly, tables scroll, by-day table scrolls horizontally, dialogs usable | D layout, R-UX 12 |
| TC-REP-266 | UI+API | P1 | + | Set OS/browser timezone to UTC and to US Pacific; create/inspect a visit with slot 00:30 IST and one at 23:30 IST; export CSV | Dashboard, history, EOD and CSV show **IST** times and the IST visit date regardless of browser timezone; the 00:30 IST visit sits on its IST date | N10, §5 |
| TC-REP-267 | UI | P3 | + | Accessibility: zoom 200 %, screen reader names on tiles/buttons/dialogs, focus trap in the export dialog and drawer | Usable; messages not colour-only | D-UX 20 |

---

## 14. Exploratory charters (30–45 min each, note bugs and questions)

1. **"Calculator."** Build KD-A/KD-B (or your own), calculate every counter, metric, EOD section and CSV row by hand first, then compare with dashboard, `/reports`, API and CSV. Any difference of even one is a bug or a spec question.
2. **"Number moves."** Keep the dashboard open on two screens and have a guard run every state change in a random order (arrive, ready, admit, step out, return, exit, left before admit, walk-in, no-show, undo, cancel, reschedule). After each step confirm only the expected counters moved and the identity still holds.
3. **"Past is read-only."** Browse past, today and future dates on the dashboard and EOD; try to act on anything (buttons, URLs, API) and check nothing writes. Compare past-day numbers after Admin corrections.
4. **"CSV attacker."** Try to smuggle formulas through every free-text field (name, notes, panel text, cancel reason, reschedule note, walk-in name/note) including leading spaces, TAB, CR, `=` after a comma; open the files in three spreadsheet programs; test unicode and very long values.
5. **"Export abuse."** Click export repeatedly, from two users, with slow downloads and aborted downloads; compare audit rows with files; look for exports that leave no audit row or that send data after an error.
6. **"Ragged edges of filters."** Combine all history filters with odd values (symbols in `q`, 366-day edges, one-day ranges, all statuses, requirements archived/renamed), switch sorts, and page through while data changes underneath.
7. **"Sleepless EOD."** Leave open items (inside, stepped out, blocked pass, late no-shows, pending walk-ins), run through `endOfDayTime`, the next morning and the carry-over alert, and resolve them as Security, TA, Admin. Check what each role can and cannot see or fix.
8. **"Data scope."** As Security, TA, Admin and logged-out user, look in every response, CSV and error for anything the role should not see (email, notes, full phone, tokens, other days).
9. **"Stale screen."** Leave dashboard, history and EOD open for hours, switch tabs, sleep, lose Wi-Fi, change a requirement title or candidate name elsewhere, and see whether anything shows old data without a hint (requirement or candidate edits bump `Visit.version`, so the ETag changes: REPORTING-Q13, TC-REP-138).

---

## 15. Traceability (spec acceptance → test cases)

| Spec | Test cases |
|---|---|
| AC-P-1, P-2, P-3 | TC-REP-020..037, 040..043, 070..072 |
| AC-P-2, AC-P-3 | TC-REP-024, 026, 022, 027, 037 |
| AC-P-4 (snapshot role, ETag, past day) | TC-REP-002..004, 006, 012, 014, 231 |
| AC-P-5 | TC-REP-001, 010, 011 |
| AC-P-6 (history filters, sort, paging) | TC-REP-080..091, 100..109 |
| AC-P-7, 8, 9 (rates, wait, inside) | TC-REP-120, 121, 125, 126, 113..115 |
| AC-P-10, 11 (peak, byDay, anonymised) | TC-REP-122, 128, 129, 134 |
| AC-P-12 (export, BOM, audit, filenames) | TC-REP-140..145, 156, 160, 166, 205 |
| AC-P-13 (CSV safety) | TC-REP-148..150 |
| AC-P-14 (audit failure, Security 403, 7th export 429) | TC-REP-147 (dev-assisted), 153, 154, 155, 164, 231 |
| AC-P-23 (date range, future/past day data) | TC-REP-008, 012, 014, 077, 172, 173, 182 |
| AC-P-24 (q rules, unknown params, NULLs last) | TC-REP-015, 083..088, 095, 133 |
| AC-P-25 (running intervals to request time) | TC-REP-092, 097, 143 |
| AC-P-26 (EOD CSV pass rows, filename) | TC-REP-165, 166, 205 |
| AC-P-27 (alert titles and counts across days) | TC-REP-210, 212, 216, 219, 220, 221 |
| AC-P-28 (version bump, cache invalidation) | TC-REP-135, 138, 139 |
| AC-P-29 (peak 0, re-entry left before re-admit, device id check order) | TC-REP-037, 096, 137, 184, 233, 242 |
| AC-P-15 (large export) | TC-REP-159 |
| AC-P-16, 17 (EOD TA and Security) | TC-REP-170..178, 190..199 |
| AC-P-18, 19 (jobs) | TC-REP-210..216 (fake-clock/job-retry assertions are developer-only; QA sees the alert and the EOD page) |
| AC-P-20 | TC-REP-260..262 timings only; EXPLAIN/index plans are developer-only |
| AC-P-21 | developer-only (`LiveReadService` query count); Security scope visible in TC-REP-177/178 |
| AC-P-22 | developer-only (layering lint, no writes except audit and job markers); QA sees read-only behaviour in TC-REP-180, 214, 240 |
| P-3 property test, P-4 p95 30 ms, P-26 indexes, P-28 no N+1 | developer-only |
| Reports frontend AC 1–23 | R-AC 1: 100 · 2: 103 · 3: 102 · 4: 111 · 5: 112 · 6: 114 · 7: 116 · 8, 9, 10: 160, 162 · 11, 12, 13: 190..192 · 14: 195 · 15: 198, 199 · 16: 201 · 17: 235 · 18: 105 · 19: 108 · 20: 115 · 21: 194 · 22: 160, 205 · 23: 198 |
| Dashboard frontend AC 1–16 | D-AC 1: 040 · 2: 046 · 3, 4: 040 · 5: 045 · 6: 022/027 · 7, 8: 049, 050 · 9: 057 · 10: 070 · 11: 053 · 12: row actions covered in `coordination` · 13: 235 · 14: alerts panel covered in `coordination` · 15: 070, 071 · 16: developer-only (`liveCache`) |
| Frontend decisions (REPORTING-Q10, Q11, Q12, Q14; REALTIME-Q3, Q4, Q6, Q13) | 042, 043, 064, 071, 074, 076, 077, 110, 113, 118, 197, 202 |
| Edge cases | E6 TC-REP-176; E7 171, 174, 183; E9 027, 130; E12 026, 091, 125; stepped-out 024; re-entry 031, 037, 127; unscheduled-added 030, 124; no visits 009, 123; anonymised 093, 112, 134, 139, 151; range 082; export while data changes 158; client abort 146; EOD retry/crash developer-only; not-late no arrival 197; `endOfDayTime` change 210, 215; items after EOD time 220 |

---

## 16. Resolved decisions

All questions found while writing these cases were answered by the product owner in `product-decisions.md` (root, section 8 and the global rules in section 1). The cases above already carry the decided results.

| ID | Decision | Affected cases |
|---|---|---|
| REPORTING-Q1 | `peakPassesInUse` with no admits is `0` (never `null`). | TC-REP-121, 123, 137 |
| REPORTING-Q2 | Future date allowed for the day view (shows scheduled visits), `carriedOver` and `passesBlocked` `[]`. Past date: passes and `passesBlocked` only for today, `[]` otherwise; visit sections from stored data. Accepted dates 2000-01-01 .. today + 366, else 422. | TC-REP-008, 012, 014, 172, 173, 182, 202 |
| REPORTING-Q3 | In `q`, `%` and `_` are literal; phone clause only when `q` has at least 2 digits; 1 char → 422; max 64. | TC-REP-086, 087, 095 |
| REPORTING-Q4 | R2/R4: `page=0` → 422, past-last → empty, `pageSize` 1–200 (default 50), unknown params ignored; 366-day limit counts inclusive days; bad dashboard `?date=` falls back to today. | TC-REP-015, 076, 082, 083, 085, 133, 157 |
| REPORTING-Q5 | NULLs sort last in both directions (R4). | TC-REP-088 |
| REPORTING-Q6 | Running intervals are measured to the request time; CSV rows carry the status. | TC-REP-092, 097, 143 |
| REPORTING-Q7 | 6/min shared across all three exports; a 429 or 422 writes no audit row; audit only when streaming starts. | TC-REP-153, 155, 164 |
| REPORTING-Q8 | EOD CSV lists a pass once per number with reasons joined (`blocked;not_returned`); carried-over pass rows fill `passNumber`, `reason`, `since`, visit columns empty. | TC-REP-165, 205 |
| REPORTING-Q9 | EOD filename uses the actual IST date, never `eod_today.csv`. | TC-REP-166, 205 |
| REPORTING-Q10 | Past-day views hide the pass pill and the alerts panel ("—"). | TC-REP-012, 077 |
| REPORTING-Q11 | "Showing x of y": y = all visits of the date excluding cancelled/rescheduled under `all`; `all` hides them on every date; walk-ins are never visit-table rows, so the Scheduled tile and its list agree (12 and 12). | TC-REP-028, 042, 043, 071 |
| REPORTING-Q12 | In "never arrived", a late visit offers Mark no-show, a not-late one offers Cancel visit. | TC-REP-197 |
| REPORTING-Q13 | Requirement or candidate edits bump `Visit.version`; past-day metrics cache invalidated by Admin correction or anonymisation; otherwise 1 h cache. | TC-REP-135, 138, 139 |
| REPORTING-Q14 | R10: nearest minute (2175 s → `36m`, `1h 12m`, `<1m`), never seconds. | TC-REP-110, 113, 118 |
| REPORTING-Q15 | R11 QA tooling (`qa:run-job`, `qa:reset-job`, `qa:seed`, `qa:set-clock`) and R12 two-minute response. | Section 0.4, TC-REP-210, 216, 221 |
| REPORTING-Q16 | Alert titles per COORD-Q8; a blocked pass is counted in the EOD alert of the day it was blocked and in the carry-over alert on later mornings until unblocked, never twice in one alert. | TC-REP-210, 212, 216, 219 |

Decisions of other modules applied here: GATE-Q8 (TC-REP-037), COORD-Q7 (TC-REP-183), JOBS-Q7 (TC-REP-220), SCHED-Q3 (TC-REP-197), REALTIME-Q3/Q4 (TC-REP-074), REALTIME-Q6 (TC-REP-028), REALTIME-Q13 (TC-REP-064), R1/R8 (TC-REP-096, 184, 233, 242), GATE-Q10 (TC-REP-233).
