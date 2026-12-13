# gate — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (Security tablet `/gate`) and API.
**Sources:** `backend/src/modules/gate/SPEC.md` (rules `G-n`, `AC-G-n`), `frontend/src/features/gate/SPEC.md` (UX rules `UX n`, `AC-F-n` = its §9 numbered list), `backend/test/SPEC.md`, `product-decisions.md` (project root; decisions `GATE-Q1`..`GATE-Q12` and the global rules R1-R12 are applied below).
Developers already cover the same rules with unit and integration tests (frozen clock, 200-iteration races). This file is what QA does by hand, with real devices, real roles and real mistakes.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `G-12` = backend rule, `AC-G-7` = backend acceptance, `UX 12` / `AC-F-5` = frontend rule / acceptance.

---

## 0. How to test the gate

### 0.1 What gate is (in tester words)
The Security guard on the gate tablet scans the candidate's invite QR (or searches by name/phone), then records: **arrived → admitted with a pass number → exited (or stepped out)**, or **left before admit**. The guard can also record a **walk-in (unscheduled arrival)**, but can never admit them. TA (the recruiter) marks people **Ready**/**No-show**; Security cannot. Passes (visitor badges) are a pool of N (baseline 15, numbers 1–15). A pass can be `free`, `in_use` or `blocked`.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| Security guard **A** and **B** (PIN login) | shift change, two-guard races, attribution |
| **TA** and **Admin** accounts | to create visits, mark Ready/No-show, change settings, unblock passes, read audit |
| **Device 1** = tablet, **Device 2** = second browser profile or second tablet | `X-Device-Id` is stored per browser (`localStorage`); a second profile = a second device |
| A phone/laptop to display QR codes | plus a printed QR for glare/print tests |
| Mailpit (local email inbox) | the QR arrives in the invite email; save QR images from it |

### 0.3 Tools
* UI: Chrome (Android tablet), Safari (iPad), Edge. DevTools → Network (to see calls, throttle, go offline).
* API: Postman/Bruno. Every Security call needs: valid session cookie, `Origin`, `X-Requested-With: ivm`, `X-Device-Id` (8–64 chars `A-Za-z0-9-`). State-changing calls accept optional `Idempotency-Key` and `If-Match`. Base path `/api/v1`.
* Races: Postman Runner / a small script for parallel calls, or two real tablets tapping together.

### 0.4 Time and settings (QA cannot freeze the clock)
* Build visits with slots **relative to now** (for example now+20 min, now+3 h, now−30 min) and re-create them each day.
* Ask Admin to set/confirm: grace minutes (late threshold), `officeCloseTime`/`endOfDayTime` (move them to a few minutes ahead to see the End-of-day badge), pass pool N. Idle lock is **environment-only** (10 min, not Admin-editable, ADMIN-Q11): on QA/staging use the short-idle preset (1 min) from R11.
* QA staging tooling (R11, never production): `npm run qa:seed -- past-visits` creates yesterday/past-dated visits and stale states (needed for the "yesterday" cases); `qa:set-clock` moves IST time forward.
* All times are IST. Set the tablet to a different timezone once (TC-G-164) and confirm nothing moves.

### 0.5 Standard test data (create before each run)
| Code | State today | How to get it |
|---|---|---|
| `V-SCHED` | `scheduled`, slot within next 60 min | TA creates visit, email sent, save QR |
| `V-EARLY` | `scheduled`, slot ≥ 2 h ahead | same |
| `V-LATE` | `scheduled`, slot already passed beyond grace (late flag) | same, slot in the past |
| `V-WAIT-NR` | `arrived_waiting`, **not** Ready | guard arrives it |
| `V-WAIT-R` | `arrived_waiting`, Ready | arrive, TA marks Ready |
| `V-INSIDE` | `inside` with a pass | admit `V-WAIT-R` |
| `V-STEP` | `stepped_out` | step out `V-INSIDE` |
| `V-NOSHOW` | `no_show` | late visit, TA marks No-show |
| `V-EXITED` | `exited` | exit an inside visit |
| `V-CANCEL` | `cancelled` | TA cancels a scheduled visit |
| `V-RESCHED-OLD` | old QR of a visit TA rescheduled (to another date, and once to a later time today) | TA reschedules |
| `V-OTHER-DATE` | `scheduled` tomorrow and 5 days ahead | TA creates |
| `V-SHARMA-1/2` | two today visits, same name "A. Sharma", different phone, requirement, slot | TA creates |
| `V-ANON` | candidate anonymised (retention/anonymise on request) | Admin |
| Passes | baseline 1–15 `free`; also one blocked (not_returned), one `in_use` | admit/exit as needed |

Keep a note of each visit's QR file, phone, and last 4 digits.

---

## 1. QR scan

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-001 | UI | P1 | + | Given `V-SCHED`. On `/gate` tap **Scan QR**, allow camera, show its QR | Card in ≤5 s: name, slot, requirement, `..last4`, **one** primary button "Mark arrived". Status still `scheduled` on TA dashboard (scan changes nothing). Camera stopped | AC-G-1, AC-F-1, UX 1, 4, 5 |
| TC-G-002 | API | P1 | + | `POST /gate/scan` with `{token:"IVM1.<token>"}`, then again with the bare token (no prefix) | Both 200 `GateVisitDTO`, `actions=["arrive"]`. Visit history/event count unchanged after both | AC-G-1, G-1 |
| TC-G-003 | API | P2 | + | Scan the same valid QR 5 times | Always 200, never creates a visit event, status and `version` unchanged | G-1 |
| TC-G-004 | UI+API | P1 | - | Scan `V-OTHER-DATE` (tomorrow) QR | UI: "Scheduled for <weekday date>", buttons Record unscheduled arrival / Scan again, **no arrive**. API: 409 `QR_WRONG_DATE`, `details{visitId,candidateName,visitDate,slotStart,phoneLast4}`, `canRecordUnscheduled=true` | AC-G-2, AC-F-2, G-2 |
| TC-G-005 | UI+API | P1 | - | Scan `V-CANCEL` QR | UI "Invite cancelled" + unscheduled option. API 409 `QR_CANCELLED` with the same `details` | AC-G-2, AC-F-3 |
| TC-G-006 | UI+API | P1 | - | Scan `V-RESCHED-OLD` (old QR, new date ≠ today) | "Invite replaced: candidate was rescheduled" (**not** "wrong date"). API 409 `QR_INVALIDATED{reason:"rescheduled"}`. Then scan the **new** QR → 200 | G-2 order, UX 6 |
| TC-G-007 | UI+API | P1 | - | Scan a well-formed but unknown token (43 chars `A-Za-z0-9_-`, never issued) | UI "QR not recognised" + Search by name / Scan again. API 404 `QR_UNKNOWN` | AC-G-2 |
| TC-G-008 | UI | P2 | - | Scan a non-IVM QR (website URL, WiFi QR, product barcode) | "Not an interview invite". DevTools Network: **no** `/gate/scan` request | UX 2 |
| TC-G-009 | API | P2 | B | Malformed tokens: 42 chars, 44 chars, illegal chars (`+ / = space`), empty string, `IVM1.` only, lowercase `ivm1.<token>`, token with newline, 10 KB string | Present but badly formed tokens → 404 `QR_UNKNOWN`. No 500s, no stack traces. Missing or empty `token` field (also whitespace-only) → 422 `VALIDATION_ERROR` | G-1, G-28 |
| TC-G-010 | UI+API | P1 | - | Scan `V-NOSHOW` | 200 card "TA marked this person as no-show. Ask TA", **no** arrive action, offers Record unscheduled arrival. API `actions=[]`; arrive call returns 409 | G-2, §5.3 |
| TC-G-011 | UI | P1 | + | Scan `V-INSIDE`, `V-STEP`, `V-EXITED`, `V-WAIT-NR`, `V-WAIT-R` | Card matches state: inside → Exit + Step out; stepped_out → "Mark returned"; exited → "Visit finished", no buttons; waiting not ready → Admit disabled with reason; ready → Admit enabled | §5.3 |
| TC-G-012 | UI | P2 | X | Hold the same QR in front of the camera for 5 s | One request only (same payload within 3 s ignored); one card; no duplicate arrive | UX 3 |
| TC-G-013 | UI | P1 | - | Camera permission: block it, then open Scan; deny; no camera device; open over plain `http://` (non-localhost) | Plain-language message + "Search instead"; after allowing in browser settings the Scan button works again without reinstall | UX 1 |
| TC-G-014 | UI | P2 | + | Camera stops (indicator light off) after: decode, closing the sheet, auto-lock, switching tab/app, leaving the page | Camera off in every case | UX 5 |
| TC-G-015 | UI | P2 | + | On a result card tap **Scan next** | Scanner reopens with one tap | UX 5 |
| TC-G-016 | UI+API | P2 | X | Scan the QR of an anonymised candidate (`V-ANON`) | UI "QR not recognised" + Search by name / Scan again. API 404 `QR_UNKNOWN` with `canRecordUnscheduled=true` (the token is nulled on anonymise; there is no `QR_INVALIDATED{anonymised}`) | G-2, gap 9, GATE-Q3 |
| TC-G-019 | UI+API | P2 | + | TA edits the slot time and the email of `V-SCHED` (same date). Then scan the **original** QR (and the QR in the updated invite email) | Both scan 200 for the same visit: the QR token is generated once per visit and is unchanged by an edit. After cancel or reschedule the old QR is rejected (TC-G-005/006) | G-2, SCHED-Q5 |
| TC-G-017 | UI | P1 | B | Performance: 20 scans on a real tablet, mixed lighting, QR on phone screen and on paper. Time camera-sees-QR → card visible | 95 % of scans ≤5 s; none hang | N2, UX 4 |
| TC-G-018 | UI | P3 | X | Damaged/creased printed QR, screen glare, tilted 45°, tiny QR, two QRs in frame, QR upside down | Either decodes correctly or nothing happens; never opens the wrong candidate | F-G1 |

---

## 2. Search and match

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-020 | UI+API | P1 | + | Search "rah", "RAH", " rah ", a phone fragment ("9876"), a full name | Partial, case-insensitive matches on name or phone digits; rows show name, `..last4`, requirement, slot, status badge. Name-prefix matches listed first, then by slot | G-3, UX 8 |
| TC-G-021 | UI+API | P1 | + | `V-SHARMA-1/2`: search "sharma" | Both rows, visibly different by `..last4`/requirement/slot | AC-G-3, AC-F-4 |
| TC-G-022 | UI+API | P2 | B | Query length: 0, 1, 2, 64, 65 chars; 1-digit phone query | <2 chars: UI sends nothing; API 422. 64 OK. 65 → 422. Phone matching needs ≥2 digits | G-3, UX 8 |
| TC-G-023 | API | P2 | B | Create 25 visits with "Test" names; search "test" | Max 20 results | G-3 |
| TC-G-024 | UI+API | P1 | + | Search for: a visit tomorrow; a cancelled visit today; a rescheduled visit today; an exited visit today | Tomorrow's: **not** found (today only). Cancelled/rescheduled/exited today: found with **no** actions (so guard can explain) | G-3 |
| TC-G-025 | API | P1 | S | Inspect raw JSON of search, match, scan, snapshot | No email, notes, invite status, full phone, other dates, history. Phone only as `phoneLast4` | G-24, UX 8 |
| TC-G-026 | UI+API | P2 | - | Hostile input: `%`, `_`, `'`, `"; DROP TABLE`, `<script>alert(1)</script>`, emoji, Hindi/accented names, leading/trailing spaces | Treated as plain text; no error page; no HTML rendered; `%`/`_` do not match everything | G-3 |
| TC-G-027 | API | P2 | S | Search the name/phone of `V-ANON` | Never matches; if a row appears elsewhere it shows "Anonymised" | G-3 |
| TC-G-028 | UI | P2 | + | Search with no match | EmptyState with **Record unscheduled arrival** button; inline spinner while loading; retry on error (block network) | UX 9 |
| TC-G-029 | UI | P3 | + | Type "sharma" quickly in DevTools Network | One request ~250 ms after typing stops, not one per key | UX (debounce) |
| TC-G-030 | API | P2 | + | `GET /gate/match?q=`: candidates today (scheduled, no_show, waiting, stepped_out, inside) and other dates within ±30 days (scheduled, no_show); one 31 days out; one `exited` today | Order: today first, then nearest date. Max 10. Fields exactly `visitId, candidateName, phoneLast4, visitDate, requirementTitle, status`. The 31-day-out and exited ones are missing | G-5 |
| TC-G-031 | UI | P2 | + | With a result list open, TA changes that visit's status | The row's badge/actions update live without retyping | §6 (overlay) |

---

## 3. Arrive

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-040 | UI | P1 | + | `V-SCHED`: scan → **Mark arrived** (1 tap) | Status Waiting; confirmation + Scan next; TA dashboard shows it ≤3 s; event "arrived" in visit history with guard's name | AC-G-5/AC-F-1, F-G7 |
| TC-G-041 | UI | P1 | + | `V-EARLY` arrives | Allowed. Card note "Early by …"; appears under **Waiting**, **not** in Expected; stays Waiting until TA marks Ready | E1 |
| TC-G-042 | UI | P2 | + | `V-LATE` arrives | Allowed; LATE chip (text + icon, not colour only); late flag unchanged | G-10 |
| TC-G-043 | UI+API | P1 | C | Double-tap **Mark arrived** fast; API: two parallel arrive calls | One 200, one 409 `INVALID_TRANSITION{status:"arrived_waiting"}`; exactly **one** "arrived" event; UI shows no error (409 treated as "already done") | AC-G-5, G-11, UX 11 |
| TC-G-044 | API | P1 | - | Arrive a visit dated tomorrow / yesterday | 409 `VISIT_NOT_TODAY` | G-11 |
| TC-G-045 | API | P1 | - | Arrive from every non-allowed status: `arrived_waiting`, `inside`, `exited`, `no_show`, `cancelled`, `rescheduled` | 409 `INVALID_TRANSITION` with `details.status`; no event written | G-10, G-11 |
| TC-G-046 | API | P2 | - | Arrive with a random UUID that matches no visit; with a malformed id (`abc`, empty, 1000 chars) | Unknown UUID → 404 `NOT_FOUND`; malformed id (`abc`, 1000 chars) → 404 `NOT_FOUND`; no stack trace | G-11, G-28 |
| TC-G-047 | UI+API | P1 | + | `V-STEP` returns: card shows "Mark returned" + hint "TA must mark Ready again"; tap it | Status Waiting, Ready **cleared**, event arrived with `reEntry=true`. Admit disabled "Waiting for TA to mark Ready" until TA marks Ready. Never shows Admit while stepped_out | AC-G-6, UX 15 |
| TC-G-048 | API | P2 | - | Arrive with stale `If-Match`; with correct `If-Match` | Stale → 412 `VERSION_CONFLICT` with `current`, state unchanged. Correct → 200 | AC-G-14, G-11 |
| TC-G-049 | API | P2 | + | Same `Idempotency-Key` sent twice on arrive; then different key | Same key → identical response replayed, one event. New key → 409 (already arrived) | G-20, S8 |
| TC-G-050 | UI | P2 | C | Card open for `V-SCHED`; before guard taps, TA marks it cancelled/rescheduled/no-show | Tap → clear message + card refreshes with fresh state; nothing arrives | G-11, UX 14 |
| TC-G-051 | API | P2 | X | Send extra/forbidden body fields on arrive (`status`, `ready`, `passNumber`, `arrivedAt`) | 422 `VALIDATION_ERROR` (unknown body keys are rejected, strict); never changes those fields; no event | G-26, G-28 |

---

## 4. Admit and pass allocation

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-060 | UI | P1 | + | `V-WAIT-R`, 4 of 15 free. Tap **Admit**, then tap pass 5 (2 taps) | Inside with pass #5; counter "3 of 15"; 4 s "Admitted with pass #5"; TA dashboard Inside +1 ≤3 s; pass 5 shows `in_use` with holder name; Ready cleared | AC-G-7, AC-F-5, UX 10 |
| TC-G-061 | UI+API | P1 | - | Open `V-WAIT-NR` | UI: Admit disabled "Waiting for TA to mark Ready". API admit → 409 `NOT_READY_TO_ADMIT`; visit unchanged | AC-G-23, AC-F-6, G-7 |
| TC-G-062 | UI+API | P1 | - | Use up all passes (or Admin sets N small). Open a Ready visit | UI: Admit disabled "0 of N passes free", counter red, picker **cannot open**. API admit → 409 `POOL_FULL{free,total}` | AC-F-7, G-13 |
| TC-G-063 | UI | P1 | + | Open picker with some passes in use, one blocked, one deactivated by Admin | Only **free + active** numbers, ascending, 64×64 tiles, **nothing preselected**; tapping a number submits immediately | UX 13, §5.2 |
| TC-G-064 | API | P1 | B | Admit with `passNumber`: 0, −1, 16 (outside pool), 9999, 10000, 1.5, "5" (string), null, missing, 2^53 | 422 `PASS_INVALID` or validation error. Visit unchanged. Never 500 | G-13, S |
| TC-G-065 | API | P1 | - | Admit onto a blocked pass; onto an in-use pass | 409 `PASS_BLOCKED`; 409 `PASS_IN_USE`. The response **never reveals the holder**. Visit still `arrived_waiting`, same `version`, no event, no audit row | AC-G-12, G-13 |
| TC-G-066 | API | P1 | - | Admit from each wrong status (`scheduled`, `inside`, `stepped_out`, `exited`, `no_show`); also: blocked pass **and** not-ready visit together | `INVALID_TRANSITION`. Combined case: visit-side error wins (`NOT_READY_TO_ADMIT`, not `PASS_BLOCKED`) | G-13 |
| TC-G-067 | UI | P1 | C | Picker open; TA removes Ready for that visit; guard picks a pass | Message "TA removed Ready. Wait for TA"; card refreshed; nothing admitted | UX 14 |
| TC-G-068 | UI | P1 | C | Two guards on the same ready queue; both open picker, both pick pass 7 | One succeeds. Other sees "Pass #7 is no longer free"; picker reopens with the refreshed list; no duplicate holder | AC-F-8, UX 14 |
| TC-G-069 | API | P1 | + | After every failed admit above: compare visit status, `version`, events, passes counts | Nothing changed (atomic): no half-assigned pass, no event, no audit | AC-G-12 |
| TC-G-070 | API | P1 | + | After a good admit: read visit, pass, passes summary, TA dashboard, history, audit feed | `admittedAt` set, `ready=false`, `passNumber` set, wait time recorded, one `admitted` event, one `pass.assigned` audit row, pass `in_use` held by visit, `passes.inUse` +1 | AC-G-7 |
| TC-G-071 | UI+API | P1 | B | E8: N=5, 5 inside. Admin lowers N to 3. Ready visit waiting | Admit → `POOL_FULL` (and UI disabled "0 of 3") even though raw free passes exist. After exits bring inside to 2 → admit works; at exactly N inside → blocked | E8, G-13, UX 13 |
| TC-G-072 | API | P2 | - | Admit with `occurredAt`, stale `If-Match` | Stale → 412 `VERSION_CONFLICT`, UI "This visit changed. Check and try again", no auto-retry | AC-G-14, UX 16 |
| TC-G-073 | UI | P2 | X | Admit button pressed with slow network (throttle 3G) | Spinner on the pressed button, all card actions disabled, one request, no double admit | UX 11 |
| TC-G-074 | UI | P2 | + | After admit when TA marks Ready **again** before the 4 s banner ends | If `admit` is enabled in the response the primary button becomes Admit immediately (only for waiting people) | UX 11 |

---

## 5. Exit, step-out and pass outcome

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-080 | UI | P1 | + | `V-INSIDE`: tap **Exit** → **Pass returned** | Exited; pass back to `free`, counter +1; visit still shows the pass number it had (history); `totalInsideSec` > 0 on report. Admin audit: one `pass.released` row (plus the `exited` event) | AC-G-15, AC-G-34, AC-F-9 |
| TC-G-081 | UI+API | P1 | + | Exit → **Pass NOT returned** | Exited; pass `blocked (not_returned)` shown in PassesSheet with reason; counter does **not** go up; TA gets a `pass_not_returned` alert; request body carried `passOutcome:"not_returned"`. Audit: **one** `pass.blocked` row (reason `not_returned`), no `pass.released` row, plus the `exited` event | AC-G-15, AC-G-34, AC-F-9, L8, GATE-Q12 |
| TC-G-082 | UI+API | P1 | + | Exit → **Pass lost** | Exited; pass `blocked (lost)`; **no** `pass_not_returned` alert. Audit: one `pass.blocked` row (reason `lost`), no `pass.released` row | AC-G-15, AC-G-34, L8, GATE-Q12 |
| TC-G-083 | UI+API | P1 | - | Exit sheet: no button preselected (no default). API: missing `passOutcome`; invalid value ("ok"); legacy `passReturned:true`; null | 422 for all. Visit still `inside`, pass still `in_use` | AC-G-15, R2, UX 10 |
| TC-G-084 | UI | P1 | + | `V-INSIDE` **Step out** → Pass returned | `stepped_out`; pass `free`; Ready cleared; `steppedOutAt` set; appears in Stepped-out tab | AC-G-16, AC-F-10 |
| TC-G-085 | UI+API | P2 | - | Step out with `not_returned` / `lost` | Pass blocked as in exit; visit `stepped_out`; one `pass.blocked` audit row (reason in the row), no `pass.released` row | G-16, G-30 |
| TC-G-086 | UI | P1 | + | Full re-entry: step out → Mark returned → TA marks Ready → Admit | New admit works with a free pass; if the old pass got blocked it is **not** offered | AC-F-10, D22 |
| TC-G-087 | API | P1 | - | Exit/step-out from: `scheduled`, `arrived_waiting`, `exited`, `stepped_out` (exit), `no_show` | 409 `INVALID_TRANSITION`; no pass touched | G-15 |
| TC-G-088 | UI+API | P1 | C | Double-tap an outcome button; parallel exit calls | One success; second 409; pass released **once** (not freed twice, no negative counters) | G-20 |
| TC-G-089 | API | P2 | + | Check TA dashboard counters after exit/step-out/left: Inside, Exited, Stepped out, Left | Each moves exactly once, no double counting | E12 |

---

## 6. Left before admit

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-090 | UI | P1 | + | `V-WAIT-NR` (never admitted): **Left before admit** → confirm | Exited, counted under Left on the dashboard, no pass touched, `leftBeforeAdmit=true`. Needs a confirm step (tap + confirm) | AC-G-17, E12 |
| TC-G-091 | UI | P2 | + | Cancel the confirm dialog | No change | UX 10 |
| TC-G-092 | UI+API | P1 | + | Re-entry case: admit → step out → mark returned → leave again before re-admit | Exited with `leftBeforeAdmit=false` (he *was* admitted earlier); event type `exited`; TA dashboard counts him as **Exited**, not in the left-before-admit sub-count of Left | AC-G-17, G-17, GATE-Q8 |
| TC-G-093 | API | P2 | - | Left-before-admit from `scheduled`, `inside`, `exited`, `stepped_out` | 409 `INVALID_TRANSITION` | G-17 |
| TC-G-094 | UI+API | P2 | + | Dashboard counts: one never-admitted visit leaves before admit; one re-entry visit leaves again before re-admit; one normal exit | Left = Exited + left-before-admit, with left-before-admit shown as a sub-count of 1. The re-entry candidate is counted as Exited only (not in the sub-count). Each visit counted exactly once | G-17, GATE-Q8 |

---

## 7. Tabs, counters, live updates

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-100 | UI | P1 | + | Several Ready people, marked Ready at different times, different slots | **Ready queue** ordered by Ready time then slot; numbered 1,2,3; first person highlighted "Next"; counts on tab labels equal rows | G-8, UX 7 |
| TC-G-101 | UI | P1 | B | Expected tab: scheduled at now+30, now+59, now+60, now+61 min; plus late not-arrived | Within [now, now+60] listed by slot; +61 excluded; **late not-arrived listed** (first, amber). Time passes → rows move in at the right minute | G-8, UX 7 |
| TC-G-102 | UI | P3 | + | Select a tab, reload page | Same tab remembered (per tab session) | §5.2 |
| TC-G-103 | UI | P1 | + | Two screens (guard tablet + TA). TA marks Ready / No-show / pulls forward / edits; guard watches | Guard screen updates ≤3 s with no refresh: row, READY chip, counts, tab position | N1, F-G5 |
| TC-G-104 | API | P2 | + | `GET /gate/visits?tab=` for every tab vs the tabs on screen | Identical sets | AC-G-24 |
| TC-G-105 | API | P2 | + | `GET /gate/snapshot`; repeat with `If-None-Match`; change something; repeat | Unchanged → 304; any visit/pass/unscheduled/settings change → different ETag. Security `date=yesterday` → 403 `FORBIDDEN`; TA/Admin may read other dates | AC-G-25, G-32 |
| TC-G-106 | API | P2 | + | Snapshot content | Has `asOf`, `passes` summary, `unscheduledPending` (array of unscheduled objects), no cancelled/rescheduled rows | G-9, AC-G-29 |
| TC-G-107 | UI | P2 | X | Set the tablet clock 5 minutes wrong, look at wait timers | Timers are right (use server `asOf` plus local clock), not off by 5 min | R11, AC-G-29 |
| TC-G-108 | UI | P3 | + | Empty tabs and first load | Skeleton on first load; EmptyState with tab name ("Nobody is waiting outside"); error shows retry card **and keeps last data** (block network on snapshot only) | UX 28 |
| TC-G-109 | UI | P3 | X | Screenshot in greyscale | Late, Ready, Waiting still distinguishable (text + icon) | UX 27 |
| TC-G-110 | UI | P3 | X | Leave `/gate` open across IST midnight (or ask dev to trigger day change) | Sheets close, snapshot refetches for the new day, no yesterday data shown | `server.day_changed` |
| TC-G-111 | UI | P2 | + | Counter "Passes free X of N": admit/exit/block/unblock/Admin changes N | Always equals free passes the server allows; red at 0 | F-G5, G-7 |
| TC-G-112 | UI | P1 | + | Two Ready people in the queue; the first ("Next") is not at the gate. Guard opens the **second** Ready person and admits him with a pass | Allowed: 200, no extra confirmation, still ≤2 taps. The queue is a recommendation, not a rule. The first person stays first and keeps the "Next" highlight | G-8, AC-G-30, GATE-Q1 |
| TC-G-113 | UI | P2 | C | Gate tab and a search result list open on `V-SCHED`; TA cancels it, then reschedules another visit | The cancelled and the rescheduled rows disappear from every gate tab live (≤3 s); dashboard follows its status filter. Search still shows today's cancelled visit with no actions if re-run | G-8, G-3, REALTIME-Q6 |
| TC-G-114 | API | P1 | S | `GET /gate/visits?date=<yesterday and tomorrow>` as Security; then with `date=today`; then as TA and Admin | Security other date → 403 `FORBIDDEN`; today → 200; TA/Admin → 200 | G-32, AC-G-36, GATE-Q5 |

---

## 8. Passes

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-120 | UI | P2 | + | Open **Passes** sheet | Every pass shown free / in use (holder name) / blocked (reason). No unblock control anywhere | §5.2, UX 25 |
| TC-G-121 | UI+API | P1 | + | Free pass tile → "Mark lost / not returned" → pick reason, note | Pass `blocked`; counter −1; audit `pass.blocked`; gone from picker; **no** `pass_not_returned` alert is raised for TA (a deliberate manual block) | AC-G-20, E7, COORD-Q7 |
| TC-G-122 | API | P1 | B | Block: in-use pass; already blocked pass; pass 0, 16, abc; note 300 vs 301 chars; reason `damaged` | 409 `PASS_IN_USE`; 409 `PASS_BLOCKED`; 422/404 invalid number; 300 OK, 301 → 422; invalid reason → 422 | AC-G-20, G-21 |
| TC-G-123 | UI | P1 | + | **Admin** unblocks the pass (Admin → Settings → Passes) | Becomes free; guard's counter and picker update live; audit `pass.unblocked` | AC-G-20 |
| TC-G-124 | API | P1 | S | Security calls the Admin unblock endpoint; TA calls it | 403 | G-21, RBAC |
| TC-G-125 | API | P2 | + | `GET /gate/passes` | `summary` equals the count of states in `passes`; holder shows visit id + candidate name only | G-24 |
| TC-G-126 | UI | P2 | C | Admin adds pass numbers / removes a pass that is `in_use` / removes a free pass | New number appears free; removed free number gone from picker; removed **in-use** pass stays held until exit; counter updates live. Re-adding a removed number that still exists reactivates the **same** pass row with its state (and holder) kept | G-21 sync, RF1, ADMIN-Q13 |
| TC-G-127 | UI+API | P1 | C | Guard admits free pass 3 while Admin/Security blocks pass 3 at the same time | Exactly one wins; the loser gets a clear message; no pass both blocked and held | AC-G-13 |
| TC-G-128 | UI+API | P2 | + | Admin removes a **blocked** pass number from the pool, then re-adds it | Same pass row comes back `active` and still `blocked` with its reason; it is not offered in the picker until Admin unblocks it | G-21, ADMIN-Q13 |
| TC-G-129 | UI+API | P2 | + | Block a free pass with a note containing `call 9876543210 or a@b.com` | UI shows "Don't enter phone numbers or emails" under the note field. Block succeeds; Admin audit row shows the phone/email-like parts masked | G-31, AC-G-35, AUDIT-Q13 |

---

## 9. Unscheduled arrivals (walk-ins)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-130 | UI+API | P1 | + | Unknown person: **Record unscheduled arrival**, name + phone, submit | 201 `pending_ta`; "Recorded. TA has been alerted"; **no Visit exists**; TA sees alert and the record; guard's Unscheduled (n) badge +1 | AC-G-21, AC-F-13 |
| TC-G-131 | UI+API | P1 | C | Submit the same phone again / double tap | 200 returns the **same** record; no second row; no second alert | AC-G-21, G-22 |
| TC-G-132 | UI+API | P1 | - | Phone of a today visit in status scheduled, stepped_out, arrived_waiting, inside | 409 `ALREADY_SCHEDULED_TODAY{visitId,status}`; UI opens that visit's card "Already on today's list". Try phone formats `9876543210`, `+919876543210`, `0091 9876543210`, `98765 43210`, `098765-43210`: all valid (R9) and treated as the same number (`+919876543210`) | G-22, UX 19, R9 |
| TC-G-133 | UI+API | P2 | + | Phone of a today visit in `no_show`, `exited`, `cancelled`, `rescheduled` | **Allowed** (201), TA decides | G-22 |
| TC-G-134 | UI+API | P1 | B | Validation: name 1 char / 2 / 120 / 121 / whitespace-only; phone 9 digits, 11 digits not starting with 0 (e.g. `19876543210`), starts 5, letters, empty; note 300 / 301; `suspectedVisitId` not existing | Form blocks invalid; API 422 `VALIDATION_ERROR` with field errors; valid boundaries accepted (an 11-digit number `0` + valid mobile is valid). Invalid `suspectedVisitId` → 422. Unknown body keys → 422 | G-22, G-28, UX 19, R9 |
| TC-G-135 | UI | P1 | + | Unscheduled form, type a name/phone that matches a **today scheduled** visit; pick it | Form closes, normal visit card opens (Mark arrived), **no unscheduled record created** | AC-F-12, UX 17 |
| TC-G-136 | UI | P2 | + | Pick a match dated another day / a today `no_show`; submit | Message "Scheduled for 14 Dec. TA will decide"; record created with `suspectedVisitId`. Pick a today waiting/inside match → opens its card instead | UX 18 |
| TC-G-137 | UI | P1 | + | Scan a wrong-date/cancelled/rescheduled QR → **Record unscheduled arrival** | Form prefilled with candidate name, hint "phone ends 4821", full phone still asked; submit sends `suspectedVisitId` | AC-F-17, UX 6 |
| TC-G-138 | UI | P1 | + | TA resolves a pending record (link to visit / add as new visit / reject) | Guard's pending list updates live and the row leaves; the guard cannot do this themselves | W (coordination) |
| TC-G-139 | API | P1 | S | Security `GET /unscheduled-arrivals` with other `date` and `status` values; TA/Admin same calls | Security: today + `pending_ta` only, name + phone only; any `date` other than today → 403 `FORBIDDEN`. TA/Admin: any date/status | G-24, G-32, GATE-Q5 |
| TC-G-140 | UI+API | P1 | S | Look for any way to admit a walk-in: UI buttons, admit endpoint with the unscheduled id | None. Admit with that id → 404. Guard never gets Admit for a walk-in | anti-goal 1.4 |
| TC-G-141 | UI | P2 | - | Go offline mid-form | Typed text kept, "Not sent", submit disabled; after reconnect submit works once | UX 20 |
| TC-G-142 | API | P1 | S | Security `GET /unscheduled-arrivals?date=<yesterday>` and `?date=<tomorrow>`; then `?date=<today>` | Other dates → 403 `FORBIDDEN` (same as the snapshot); today → 200 with pending rows only | G-32, AC-G-36, GATE-Q5 |
| TC-G-143 | UI+API | P2 | S | Record a walk-in "Asha Rao, 9876543210". Open the guard's pending list and the raw API JSON; compare with a scheduled candidate in search | The guard sees the walk-in's name and phone **as entered** (he typed it). Scheduled candidates still show only `..last4`, never the full phone | G-24, REALTIME-Q5 |
| TC-G-144 | UI+API | P1 | B | Phone values in UI and API: `5876543210`, `+14155550123`, `02212345678` (landline), `98765`, `98765 4321x`, `+91 98765 43210`, `0091-98765-43210` | First five → 422 `VALIDATION_ERROR` (UI blocks them with the same rule). Last two accepted and stored as `+919876543210`. UI and API agree on every value | G-22, AC-G-33, R9, GATE-Q6 |

---

## 10. End of day and close-open

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-150 | UI | P1 | + | Leave one visit Inside and one Stepped out; ask Admin to move office close time; open **End of day** | Badge with open count after close time. Sheet opens on `/gate` (URL unchanged). Shows Inside, Stepped out, Passes blocked. **No** scheduled-no-arrival or carried-over sections; line "Earlier days and no-shows are resolved by TA/Admin" | AC-F-16, AC-F-19, R9 |
| TC-G-151 | UI+API | P1 | + | Close the **Inside** visit: time, reason ≥5 chars, outcome | Cannot submit without outcome. Result `exited`, flagged back-entered, event `eod_closed`, pass freed/blocked per outcome, `Visit.passOutcome` stored; row leaves the sheet | AC-G-18, AC-F-16/18 |
| TC-G-152 | UI+API | P1 | + | Close the **Stepped out** visit | No outcome picker; API body with `passOutcome` → 422; closes with time + reason | AC-F-18, G-18 |
| TC-G-153 | API | P1 | B | Reason 4 / 5 / 500 / 501 chars; `exitedAt` in future, before admit time, before visit date, exactly now; missing fields | Boundaries respected; 422 `BACKDATE_INVALID{reason}` or `VALIDATION_ERROR`; no change on failure | G-18, G-14 |
| TC-G-154 | API | P1 | - | Close-open on a visit of yesterday (create via Admin test data or old seed) as Security and as Admin | Both get 409 `VISIT_NOT_TODAY`. Admin fixes via Admin correction instead. Create the yesterday data with `npm run qa:seed -- past-visits` (staging only, R11) | AC-G-18, L9, GATE-Q11 |
| TC-G-155 | API | P2 | - | Close-open on `scheduled`, `arrived_waiting`, `exited` | 409 `INVALID_TRANSITION` | G-18 |
| TC-G-156 | UI | P2 | + | A pass both "not returned" and blocked appears once in the sheet | De-duplicated by pass number | §5.2 |
| TC-G-157 | UI | P2 | C | Sheet open; TA/other guard closes or admits something | Sheet list refreshes live | §6 `useEodReport` |
| TC-G-158 | API | P2 | S | TA calls close-open | 403 `FORBIDDEN` (allowed roles: Security and Admin only; no state change) | G-18, AC-G-37, §4.2, GATE-Q9 |
| TC-G-159 | UI+API | P2 | + | Close-open a visit with reason `phone 9876543210 mail a@b.com` | UI shows "Don't enter phone numbers or emails" under the reason. Close succeeds; Admin audit row shows the phone and email masked, not the raw values. Reason of 4 chars after trimming → 422 | G-31, AC-G-35, AUDIT-Q13 |

---

## 11. Back-entry (paper-log time) — all five actions

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-160 | UI+API | P1 | + | Arrive / admit / exit / step-out / left-before-admit each with `occurredAt` 20 min ago (UI: "Set earlier time (paper log)") | Accepted; event time = given time; event and visit flagged back-entered (icon on row) | AC-G-19, S12 |
| TC-G-161 | API | P1 | + | `occurredAt` within 60 s of now | Treated as "now": **not** flagged | G-14 |
| TC-G-162 | API | P1 | B | `occurredAt`: future (+1 min), 00:00 IST of visit date (−1 s and exact), exact time of the previous event, 1 s before previous event | Future / before date / before previous event → 422 `BACKDATE_INVALID` with `reason` `future` / `before_visit_date` / `before_previous_event`. Exactly at the bounds accepted | AC-G-19 |
| TC-G-163 | UI | P2 | B | Time field in the UI | Collapsed by default; cannot pick a time later than now | UX (BackEntryTimeField) |
| TC-G-164 | UI+API | P2 | B | Timezone: set tablet to UTC / US timezone; send `occurredAt` without offset and with `+00:00` | Offset-less = IST; `+00:00` converted to IST; UI shows IST times | N10 |
| TC-G-165 | UI+API | P1 | + | Back-entered admit when passes are full **now** but were free earlier | Rejected: capacity always checked against **current** pool | E11, G-14 |

---

## 12. Security, roles, sessions

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-170 | API | P1 | S | Call every gate route as: no session, TA, Admin, Security. Routes: scan, search, match, snapshot, visits, arrive, admit, exit, step-out, left-before-admit, close-open, passes, block, unscheduled POST/GET | No session → 401. Role table: scan/match/arrive/admit/exit/step-out/left-before-admit/unscheduled POST = Security only; search/snapshot/visits/passes/unscheduled GET = S,T,A; close-open/block = S,A. Any other combination → 403 | §4.2 |
| TC-G-171 | UI | P1 | S | Log in as TA and as Admin, open `/gate`. Log in as Security, open TA/Admin URLs (`/dashboard`, `/schedule`, `/admin/...`) | TA/Admin redirected to `/dashboard`; Security cannot reach staff pages (redirect/403). No TA controls (Ready, No-show, pull-forward, reschedule, cancel) on the gate | UX 25 |
| TC-G-172 | API | P1 | S | `X-Device-Id`: missing; 7 chars; 65 chars; with `_` or space; valid. Check every gate and unscheduled route | Security: missing/invalid → 400 `DEVICE_ID_REQUIRED`. Valid → works. TA/Admin: header optional; a malformed value is **ignored** (request succeeds, no 400). Session started on device 1 used with device 2's valid id → 401 `UNAUTHENTICATED` (see TC-G-182) | AC-G-22, G-25, R8, GATE-Q10 |
| TC-G-173 | API | P1 | S | Mutating calls without `X-Requested-With`, with a foreign `Origin` | 403 `FORBIDDEN` with `details.reason:"csrf"`; no state change; not audited; not counted as a failed login | N6, G-25, GATE-Q10, R7 |
| TC-G-174 | UI | P2 | S | Clear browser storage / block storage on the gate | Blocking screen "device cannot be used" with Reload; no Security request sent. Device id **not** regenerated on logout | UX 24, AC-F-15 |
| TC-G-175 | API | P1 | S | Search every JSON (including **error** bodies) for `@`, full 10-digit phone, "note", "email", "inviteStatus" | None present; only `phoneLast4` | G-24 |
| TC-G-176 | UI | P1 | + | Idle 10 min (environment setting, not Admin-editable; on QA staging use the 1-min preset) with a sheet and camera open | Camera stops, sheets close, LockScreen shown; PIN unlock; socket reconnects, snapshot current; **no earlier action replayed**; any API call while locked → 423 `SESSION_LOCKED` | AC-F-14, UX 22 |
| TC-G-177 | UI | P1 | + | Shift change: Guard A taps Switch/Lock, Guard B logs in on the same tablet | Clean UI (no card, default tab), header shows B's name, B's actions attributed to B (check Admin audit feed). A logged in on another device is signed out (S10) | E15, UX 23 |
| TC-G-178 | UI | P2 | S | Admin resets the guard's PIN or disables the account while logged in | Guard sent to login ≤ a few seconds; old session unusable | UX 23 |
| TC-G-179 | API | P2 | S | Hammer scan and search (e.g. 125 calls in a minute, mixed) | Calls 1-120 succeed; the 121st within the minute → 429 `RATE_LIMITED`; limit is combined for scan+search per user; allowed again in the next minute; normal use never throttled | §4.2, G-29, AC-G-31, GATE-Q2 |
| TC-G-180 | UI+API | P1 | S | For every action in this file (arrive, admit, exit, step-out, left, close-open, block, unscheduled create) check Admin audit feed | Exactly **one** AuditLog row per request (admit/exit/step-out/close-open also have their visit event): admit `pass.assigned`; exit/step-out/close-open `pass.released` for `returned`, one `pass.blocked` for `not_returned`/`lost`; with actor, role, device, time, no PII in before/after | G-26, G-30, N7, AC-G-34 |
| TC-G-181 | API | P2 | S | Mass assignment / tampering: bodies with unexpected fields, array instead of object, huge JSON, wrong content-type | Clean 4xx (unknown body keys → 422 `VALIDATION_ERROR`; array instead of object → 422); no 500; no field set outside spec | S, G-28 |
| TC-G-182 | API | P1 | S | Steal Guard A's session cookie and call `GET /gate/snapshot` with a different valid `X-Device-Id`; then call again from the real device | Stolen call → 401 `UNAUTHENTICATED` (not 403). The real session is **not** revoked and keeps working. Admin audit shows an `auth.device_mismatch` row (repeat 5 times in a minute → still one row) | G-25, GATE-Q10, AUTH-Q10 |
| TC-G-183 | API | P2 | S | Call a non-scan route (for example `GET /gate/passes`) 305 times in a minute as one Security user | Calls up to 300 succeed; the next → 429 `RATE_LIMITED`. Other users are unaffected | G-29, R6 |
| TC-G-184 | API | P2 | S | After a 429, check state and audit: login status, session, Admin audit feed, visit events | No audit row for the 429 (it is only logged); no visit or pass change; the session is not locked or signed out; a 429 on a login-type call is not counted as a failed login | G-29, R6, R7 |
| TC-G-185 | API | P1 | S | Provoke failures: admit onto an in-use pass (409), stale `If-Match` (412), invalid body (422), wrong role (403), unknown visit (404). Then check the Admin audit feed and visit history | No new `AuditLog` or `VisitEvent` row for any of them | G-26, R7, AC-G-12 |
| TC-G-186 | API | P1 | S | Check order: (a) Security without `X-Device-Id` calling a TA-only route; (b) TA calling admit on an unknown id; (c) Security admit on an unknown id with a stale `If-Match`; (d) admit with an invalid body and a stale `If-Match`; (e) admit with a valid body, stale `If-Match` and a business conflict (pass in use) | (a) 400 `DEVICE_ID_REQUIRED`; (b) 403; (c) 404; (d) 422; (e) 412. Order is 401 → 400 → 403 → 404 → 422 → 412 → 409 | G-28, AC-G-32, R1 |

---

## 13. Connectivity and device

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-190 | UI | P1 | - | Go offline (airplane mode / DevTools Offline) for 3+ s | Red banner "Offline: use paper log"; Scan, search, every action, EOD, form disabled; reconnect → snapshot refreshes first, then actions re-enable; **no queued action replays** | AC-F-11, UX 20–21 |
| TC-G-191 | UI | P2 | - | Block only the websocket (keep REST) | Chip shows "Reconnecting…" (amber), then "Updating every 3 s" once polling takes over; **not** blocking; data stays ≤3 s fresh. With the network fully off the chip is "Offline" and the gate banner stays "Offline: use paper log." | UX 20, REALTIME-Q8 |
| TC-G-192 | UI+API | P1 | X | Tap **Admit** → pass, then cut the network before the response arrives | After reconnect check the real state: either admitted once or not at all, never twice; a user retry reuses the same `Idempotency-Key` (visible in DevTools) and does not double-admit | §6, G-20 |
| TC-G-193 | UI | P2 | X | Throttle to slow 3G during scan, search, admit | Spinners, no frozen UI, no duplicate actions, still ≤5 s on normal Wi-Fi | UX 11 |
| TC-G-194 | UI | P2 | X | PWA: install to home screen; put app in background for 30 min; wake tablet; release a new app version | Refetch on return; API responses never cached by the service worker; update never reloads mid-action | UX 21, 27 |
| TC-G-195 | UI | P3 | X | Leave gate screen on for an hour | Screen does not sleep (wake lock, best effort); no memory/lag growth | UX 27 |

---

## 14. Concurrency — two actors (manual, repeat 10×)

Use two tablets/profiles with different guards, or Postman Runner. Developers run 50–200 iterations in code; QA repeats the real-world versions.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-200 | UI | P1 | C | Two Ready visits, one free pass left; both guards tap the same pass | One admitted; other gets clear message; `count(in_use) ≤ N` | AC-G-9, AC-F-8 |
| TC-G-201 | UI | P1 | C | Last free pass, two Ready visits, each guard picks a different pass number (only one remains valid) | At most one success | RF1, AC-G-11 |
| TC-G-202 | API | P1 | C | Same visit admitted in parallel with pass 1 and pass 2 | One 200, one 409 `INVALID_TRANSITION{status:"inside"}`; only one pass `in_use`; the other stays free | AC-G-10 |
| TC-G-203 | UI | P2 | C | Admit onto pass X while another guard exits (returns) the visit holding X | Consistent result either way; no pass held by two visits; no negative free count | C5 |
| TC-G-204 | UI | P2 | C | Guard admits while TA un-readies / marks no-show / cancels the same visit | Admit succeeds only if Ready at that instant; otherwise clear message; never admit after cancel | G-12 |
| TC-G-205 | UI | P2 | C | Both guards arrive the same visit | One event; the other sees "already arrived" and fresh card | AC-G-5 |
| TC-G-206 | UI | P2 | C | Admin shrinks/grows pass pool while a guard has the picker open | Picker refreshes; invalid pass → `PASS_INVALID` message "reload settings"; no crash | UX 14 |

---

## 15. Usability and devices (N12: usable after 10 min training)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-G-210 | UI | P1 | + | Count taps from scan result to done: arrive, admit, exit, step-out, left-before-admit, block | Arrive 1; Admit 2; Exit 2; Step-out 2; Left 2 (tap + confirm); never >2 after scan/search | F-G7, UX 10 |
| TC-G-211 | UI | P1 | + | Real tablet, landscape and portrait, gloved/wet finger if possible | Buttons ≥56 px, rows ≥72 px, pass tiles 64 px, text ≥16 px; no hover-only/long-press-only actions; portrait stacks panes; nothing cut off | UX 26 |
| TC-G-212 | UI | P1 | X | Usability test with a non-technical person (no help): scan+arrive, admit, exit with lost pass, record walk-in, search two same names, handle "wrong date" QR | Completes all 6 unaided after 10 min of training; note hesitations, wrong taps, unclear words | N12 |
| TC-G-213 | UI | P2 | + | Browsers/OS: Chrome Android, Safari iPad (barcode fallback), Edge desktop | Same behaviour; camera works; scan fallback library works when `BarcodeDetector` is missing | F6 |
| TC-G-214 | UI | P3 | + | Accessibility: browser zoom 200 %, screen reader labels on buttons, keyboard focus order on sheets, contrast | Usable; every button has a name; focus trapped in sheets; messages not colour-only | UX 27 |

---

## 16. Exploratory charters (30–45 min each, note bugs and questions)

1. **"Impatient guard."** Tap everything twice, fast; swipe back during a sheet; rotate the tablet mid-action; press browser Back and Refresh with a card open.
2. **"Chaotic morning."** 10 candidates arrive within a minute; some early, some late, two with the same name, one without QR, one with an old QR. Keep the gate list accurate.
3. **"Pass shortage."** Fill the pool, lose two passes, lower N, bring N back, have TA mark ready for 5 people; watch counter, picker, ready queue.
4. **"Walk-in pressure."** Record many walk-ins, some matching today's list, some with typos in phone, some cancelled people; confirm TA's view and the guard's badge match.
5. **"Paper-log recovery."** Pretend wifi was down 40 minutes. Back-enter arrivals, admits and exits in order, then out of order.
6. **"Wrong QR zoo."** Scan every QR you have: old, new, other date, cancelled, forged, random barcode, photo of a QR, two QRs in view.
7. **"Role bleed."** Look in every response and screen for anything a guard should not see (email, notes, full phone, other days, TA buttons).
8. **"Shift change under load."** Switch guards with a card, sheet and camera open; check nothing leaks across guards.
9. **"End of day."** Leave messy state (inside, stepped-out, blocked passes, pending walk-ins) and see what Security can and cannot resolve.

---

## 17. Traceability (backend acceptance → test cases)

| Spec | Test cases |
|---|---|
| AC-G-1, 2 | TC-G-001..011, 016, 019 |
| AC-G-3, 4 | TC-G-020..021, 030, 135 |
| AC-G-5, 6 | TC-G-040, 043, 047 |
| AC-G-7, 8..11 | TC-G-060, 068, 070, 200..202 |
| AC-G-12, 13, 14 | TC-G-065, 069, 072, 127 |
| AC-G-15, 16, 17 | TC-G-080..085, 090..092, 094 |
| AC-G-18, 19 | TC-G-151..154, 160..162 |
| AC-G-20 | TC-G-121..124 |
| AC-G-21 | TC-G-130..132 |
| AC-G-22 | TC-G-172, 182 |
| AC-G-23, 24, 25 | TC-G-061, 100..105, 114 |
| AC-G-26..29 | developer-only (layering lint, frozen-clock tests); QA sees `asOf` in TC-G-106/107 |
| AC-G-30 | TC-G-112 |
| AC-G-31 | TC-G-179, 183, 184 |
| AC-G-32 | TC-G-046, 051, 181, 186 |
| AC-G-33 | TC-G-132, 134, 144 |
| AC-G-34 | TC-G-080..082, 085, 180 |
| AC-G-35 | TC-G-129, 159 |
| AC-G-36 | TC-G-105, 114, 139, 142 |
| AC-G-37 | TC-G-158 |
| Frontend AC 1–19 | TC-G-001, 004, 005, 021, 060..062, 068, 080..086, 135, 130, 176, 150..152, 190, 174 |
| Edge cases E1–E15 | E1 TC-041; E2 TC-004..006; E3/E4 TC-020..021; E5 TC-062; E6 TC-150..154; E7 TC-081..082, 121; E8 TC-071; E9 TC-010; E11 TC-160..165; E12 TC-090..092; E15 TC-177 |

---

## 18. Resolved decisions

All former open questions are answered in `product-decisions.md` (project root), section 2 (gate) and section 1 (global rules R1-R12).

| ID | Decision | Affected cases |
|---|---|---|
| GATE-Q1 | The ready queue is a recommendation, not a rule: the first person is highlighted "Next", but the guard may admit any Ready candidate, with no extra confirmation. | TC-G-100, 112 |
| GATE-Q2 | Rate limits per R6: scan+search 120/min/user (combined), default 300/min/user; a 429 is not audited and not a failed login. | TC-G-179, 183, 184 |
| GATE-Q3 | The QR of an anonymised visit has no token, so the scan returns 404 `QR_UNKNOWN` ("QR not recognised"); `QR_INVALIDATED{anonymised}` is removed. | TC-G-016 |
| GATE-Q4 | Missing or empty `token` → 422 `VALIDATION_ERROR`; a present but badly formed token → 404 `QR_UNKNOWN`. | TC-G-009 |
| GATE-Q5 | Security asking `GET /gate/visits` or `GET /unscheduled-arrivals` for a date other than today → 403 `FORBIDDEN`, same as the snapshot. | TC-G-105, 114, 139, 142 |
| GATE-Q6 | Phones per R9: India-only mobile (10 digits starting 6-9, optional `+91`/`0091`/`0`), stored as `+91…`, anything else → 422; same in UI and API. | TC-G-132, 134, 144 |
| GATE-Q7 | Intended: a candidate who steps out and never returns is closed by Security at end of day through close-open (today only). | TC-G-150, 152 |
| GATE-Q8 | Dashboard Left = Exited + left-before-admit sub-count; a re-entry candidate who leaves again before re-admit counts as Exited only. | TC-G-089, 092, 094 |
| GATE-Q9 | close-open is Security and Admin only; TA gets 403. | TC-G-158, 170 |
| GATE-Q10 | Device mismatch → 401 `UNAUTHENTICATED` (session kept, `auth.device_mismatch` audit); CSRF rejection → 403 `FORBIDDEN` with `details.reason:"csrf"`. | TC-G-172, 173, 182 |
| GATE-Q11 | QA tooling per R11 on staging only: `qa:seed -- past-visits`, `qa:run-job`, `qa:set-clock`, idle-lock presets. | TC-G-154, 176, section 0.4 |
| GATE-Q12 | Exit/step-out/close-open: `returned` → `pass.released`; `not_returned`/`lost` → one `pass.blocked` row (reason in the row) plus the visit event. | TC-G-080..082, 085, 180 |

Other decisions applied here: R1 check order (TC-G-186), R2 strict bodies and malformed ids (TC-G-046, 051, 181), R7 failed requests not audited (TC-G-185), R8 device-id format for TA/Admin (TC-G-172), SCHED-Q5 same QR after edit (TC-G-019), COORD-Q7 manual block raises no alert (TC-G-121), ADMIN-Q11/Q13 (section 0.4, TC-G-126, 128), AUDIT-Q13 masking (TC-G-129, 159), REALTIME-Q5/Q6/Q8 (TC-G-143, 113, 191).
