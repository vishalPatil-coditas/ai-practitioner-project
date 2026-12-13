# coordination — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (TA/Admin dashboard `/dashboard`, alerts panel) and API (Postman); effects on the Security tablet `/gate` are checked through the gate UI.
**Sources:** `backend/src/modules/coordination/SPEC.md` (rules `C-n`, acceptance `AC-C-n`), `frontend/src/features/coordination/SPEC.md` (UX rules `UX n`, `AC-F-n` = its §9 numbered list, `5.1` = row action table), `backend/test/SPEC.md` (§4.2, §4.8), root `backend/SPEC.md` (error codes, enums, routes), `product-decisions.md` (accepted answers `COORD-Q1..Q17` and global rules R1-R12; supersedes all earlier open questions), `requirement.md` (F-T1..F-T7, D5-D7, D13, D25, D27, D34, E-cases). Gate-side steps are in `backend/src/modules/gate/test-cases.md` (referenced as `TC-G-nnn`).
Developers already cover the same rules with unit and integration tests (frozen clock, 100-iteration races, 20 parallel raises). This file is what QA does by hand, with real roles, two actors and real mistakes.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/data scope, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `C-12` = backend rule, `AC-C-7` = backend acceptance, `UX 4` / `AC-F-5` = frontend rule / acceptance, `E9` / `D27` = requirement edge case / decision.

---

## 0. How to test coordination

### 0.1 What coordination is (in tester words)
Coordination is everything the **TA (recruiter)** does about the live day, between the schedule and the gate:
* **Ready**: TA marks a candidate "Ready to admit" (or removes it). Security can only admit Ready people.
* **Late**: the system (not a person) flags a scheduled candidate Late once the grace period after the slot has passed.
* **No-show**: TA confirms a Late candidate will not come, and can undo it with a reason.
* **Pull-forward**: after a no-show TA asks "who can come earlier?", gets suggestions (same requirement, same day, later slot, not Ready) and moves someone to an earlier slot, optionally emailing them.
* **Contact notes**: TA logs a phone call to a candidate (running late, not reachable, withdrawn, ...).
* **Unscheduled arrivals**: a walk-in recorded by Security is `pending_ta`. TA decides: **add to today**, **link to an existing visit**, or **turn away**. No visit exists until TA decides.
* **Alerts**: 6 types shown in a shared panel and a bell badge: `visit_arrived` (info, no ack), `visit_late`, `unscheduled_arrival`, `passes_full` (critical), `pass_not_returned`, `eod_open_items`. Any TA/Admin acknowledges; it is shared. One toast and one sound per alert, never repeated.

**No UI of its own for jobs and alert rules.** `late-check`, `passes-full-check`, `alerts-reconcile` run every minute on the server. Test them through visible effects: LATE chip, alerts panel and bell badge, toast/sound, dashboard counters, Admin audit feed, visit history, Mailpit (pull-forward email), the gate tablet, and socket frames in DevTools (Network, WS tab). Security has **no** access to any coordination route (403).

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **TA-1** and **TA-2** (two browser profiles) | two-actor races, shared acknowledgement, "Acknowledged by X" |
| **Admin** | settings (grace minutes, pass pool N, office hours, end-of-day time, "passes full" minutes in Settings → "Alerts & operations", 1-240), pass unblock, audit feed, anonymise |
| **Security guard** on a tablet (Device 1) | gate side effects; Security must be blocked on every route here |
| Mailpit | pull-forward "Email updated invite" |
| Optional second TA device with sound on | toast/sound checks (browser blocks sound until the first click) |

### 0.3 Tools
* UI: Chrome/Edge, DevTools Network (throttle, offline, block request URL, WS frames).
* API: Postman/Bruno. Base `/api/v1`. Mutating calls need a valid session cookie, `Origin`, `X-Requested-With: ivm`. TA/Admin do not need `X-Device-Id` (optional). Optional `Idempotency-Key` on every POST; `If-Match: "<version>"` where stated (**required** on pull-forward and resolve).
* Races: Postman Runner / small script for parallel calls, or two real browsers clicking together.

### 0.4 Time and settings (QA cannot freeze the clock)
* All times are IST. Build visits with slots **relative to now** and recreate them daily.
* **Late** (job runs once a minute): ask Admin to set grace to a small value (for example 1 or 0 minutes), create a visit with slot now+2 min, wait ~3 min. A visit is flagged within about 60 s after `slot + grace`, plus ≤3 s to show on screens. If scheduling lets TA create a slot already in the past today, use that; otherwise ask a developer to seed late visits.
* **Passes full** (alert after N minutes at zero free): fill the pool and wait 15 min, or ask Admin to lower the "passes full" minutes setting (Settings → "Alerts & operations", integer 1-240, default 15; COORD-Q12). The countdown runs from the last change of **any** pass (exit, block, unblock, pool change). Saving settings triggers an immediate re-evaluation. Alerts appear on screen within 2 minutes of their threshold (R12).
* **End-of-day alert**: ask Admin to move end-of-day time a few minutes ahead (it must stay ≥ close time); the report job then raises `eod_open_items`. Carry-over alert comes the next office morning (ask dev to trigger).
* **Past-day items** (yesterday's visit, stale pending walk-in): not creatable through the UI; ask a developer for a seeded set.
* **Lost events** (reconcile): developer-assisted only.

### 0.5 Standard test data (create before each run)
| Code | State today | How to get it |
|---|---|---|
| `V-SCHED` | `scheduled`, not late, slot now+30 min | TA creates visit |
| `V-LATE` | `scheduled`, `late=true` | grace trick in 0.4 |
| `V-WAIT` | `arrived_waiting`, not Ready | guard arrives it |
| `V-READY` | `arrived_waiting`, Ready | mark Ready after arrive |
| `V-STEP` | `stepped_out` | admit, step out |
| `V-INSIDE` / `V-EXITED` | `inside` / `exited` | gate actions |
| `V-NOSHOW` | `no_show` | TA confirms no-show on `V-LATE` |
| `V-CANCEL` | `cancelled` | TA cancels a scheduled visit |
| `V-RESCHED` | old visit `rescheduled` | TA reschedules |
| `V-TOMORROW` / `V-YESTERDAY` | other-date visits (`scheduled`, plus a yesterday `no_show`) | TA creates tomorrow; yesterday from dev seed |
| Pull-forward set (all Java, relative to no-show `A`) | `A` no-show (slot T). `B` Java T+30 scheduled. `C` Java T+60 scheduled **Ready**. `D` QA-requirement T+30 scheduled. `E` Java T-30 scheduled. `F` Java **tomorrow**. `G` Java T+30 **arrived**. `H` Java T+90 scheduled. `X-ANON` Java T+45 anonymised candidate | TA creates; Admin anonymise via dev data |
| Unscheduled set | `U-NEW` unknown name/phone, pending. `U-PH-TOM` phone equals the phone of `V-TOMORROW`. `U-PH-SCHED` phone of a today scheduled visit (record via TA data only, gate blocks it, see TC-G-132; use API/dev seed). `U-PH-NS` phone of today `no_show`. `U-NAME` same name as a scheduled candidate, different phone. `U-EMAIL` note contains a candidate's email. `U-INSIDE` phone of a candidate currently inside. `U-STALE` pending row from yesterday (dev seed) | Guard records at `/gate` (TC-G-130) |
| Passes | baseline 15 free; one blocked (`not_returned`), one blocked (`lost`) | gate exit outcomes (TC-G-081/082) |
| Requirements | one active (Java Sr), one second active (QA), one archived | Admin/TA |

Keep a note of each visit's id, `version`, phone and candidate email (for matches and API calls).

---

## 1. Ready to admit (F-T1)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-001 | UI+API | P1 | + | Given `V-SCHED` (not yet arrived). TA clicks **Mark ready** on the dashboard row. Repeat with API `POST /visits/:id/ready` `{}` on another scheduled visit | 200 `VisitDTO` `ready=true`, `readyAt` set; row shows READY at once; visit history has `ready_marked` with TA name. Pre-marking before arrival is allowed | C-1, C-3, AC-C-1, UX 1, AC-F-1 |
| TC-COO-002 | UI | P1 | + | Given `V-WAIT` on the gate tablet. TA marks Ready | Security's **Ready queue** lists the candidate within 3 s with no refresh; counters update; "Admit" becomes enabled on the guard card | AC-F-1, N1, TC-G-100/103 |
| TC-COO-003 | API | P1 | + | Call `POST /visits/:id/ready` twice on a ready visit. Note `version`, `readyAt`, history before and after | Second call 200, **same** `version`, **same** `readyAt`, still one `ready_marked` event (queue position kept) | C-2, AC-C-1 |
| TC-COO-004 | UI+API | P1 | + | Ready visit: click **Ready (undo)** / `DELETE /visits/:id/ready`. Then mark again. With two Ready visits X (first) and Y, un-ready X, re-mark X | `ready=false`, event `ready_cleared`; gate drops it from the Ready queue ≤3 s. Re-mark: new later `readyAt`; X is now **behind** Y in the gate queue | C-2, C-3, AC-C-2 |
| TC-COO-006 | API | P2 | - | `DELETE /visits/:id/ready` on a visit that is **not** Ready (scheduled, waiting) | 200 `VisitDTO` unchanged (idempotent): same `version`, no `ready_cleared` event, no audit row, no socket event. No 500 | C-2, AC-C-3, COORD-Q2, R5 |
| TC-COO-007 | UI+API | P1 | - | Ready on `V-STEP`, `V-INSIDE`, `V-EXITED`, `V-NOSHOW`, `V-CANCEL`, `V-RESCHED` | API 409 `INVALID_TRANSITION{status}`; no event, same `version`. UI: stepped-out shows a **disabled** button with hint "Mark ready again after they return" (D22, COORD-Q13); inside/exited/no-show/cancelled/rescheduled show **no** Ready control | C-1, AC-C-3, UX 2, 5.1, D22, COORD-Q13 |
| TC-COO-008 | API | P1 | - | Ready on a visit dated tomorrow and one dated yesterday | 409 `VISIT_NOT_TODAY`; no change. UI on a past/future date: no row actions at all | C-1, AC-C-3, UX 25, AC-F-15 |
| TC-COO-009 | UI | P1 | + | Pre-mark `V-SCHED` Ready, then the guard scans and **Mark arrived** | Status Waiting and **still Ready** (Ready persists through arrive); guard sees Admit enabled immediately | §8 row "pre-marked then arrives", E1, TC-G-040 |
| TC-COO-010 | UI | P1 | + | Ready visits: (a) guard admits, (b) other Ready visit stepped out, (c) Ready waiting visit "left before admit", (d) Ready scheduled late visit confirmed no-show | After each, `ready=false` automatically; row shows no READY chip; after step-out TA must mark Ready again after return | C-4, D22, TC-G-060/084/090 |
| TC-COO-011 | UI | P2 | C | TA-1 and TA-2 both click **Mark ready** on the same visit at the same moment (and API double call) | Both get 200 (no error toast); exactly one `ready_marked` event; one `readyAt` | C-2, §8 |
| TC-COO-012 | UI | P2 | - | In DevTools block the `/ready` request (or stop the API) and click **Mark ready**; also: guard admits the visit while TA's screen is stale, TA then clicks Ready | Row flips instantly (optimistic) then **reverts** with an error toast. Stale case: toast "Status changed: <status>", row refreshed to real state | UX 1, UX 3, AC-F-1 |
| TC-COO-014 | API | P2 | B | `If-Match` on ready: correct `"<version>"`, stale, missing, malformed (`abc`) | Correct 200; missing OK (optional); stale 412 `VERSION_CONFLICT` with `current`, no change; `W/"<n>"` accepted; malformed (`abc`, `*`, unquoted, empty) → 422 `VALIDATION_ERROR` (no 500) | C-1, C-47, §4.2, S8, R3 |

---

## 2. Late flag (F-T2, job `late-check`)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-020 | UI+API | P1 | + | Given `V-SCHED` with slot S and grace G (see 0.4). Watch dashboard row, alerts panel, visit history | After S+G (≤ ~1 min job delay, ≤3 s display): LATE chip (text + icon), `late=true`, `lateAt` set, event `late_flagged` (actor system), one `visit_late` alert, bell +1, one toast and one sound | C-5, C-6, AC-C-4, F-T2 |
| TC-COO-021 | UI | P1 | B | Visit with slot S, grace G. Check at S+G-1 min and S+G+1 min (wait; compare to a second visit) | Not late before S+G; late after. Flag moves in at exactly the first job run at or after S+G (spec uses `>=`) | C-5, AC-C-4 |
| TC-COO-022 | API | P2 | + | After a visit is flagged, leave it for 5+ minutes (5 job runs). Count `late_flagged` events and `visit_late` alerts | Exactly **one** event and **one** alert (no repeat) | C-6, AC-C-4, D27 |
| TC-COO-023 | UI+API | P1 | + | (a) Visit with slot 10 min ago, grace 15: Admin lowers grace to 5. (b) Another visit already late; Admin raises grace to 60 | (a) Flagged on the next minute run; one alert each. (b) Stays late (raising grace never un-flags); only not-yet-flagged visits wait longer | C-5, C-7, AC-C-5 |
| TC-COO-025 | UI+API | P1 | + | Given `V-LATE` with its `visit_late` alert unacked. Guard arrives it | `late` stays true (chip stays). `visit_late` alert shows resolved ("Condition cleared"/arrived) but is **still unacked** and still counted in badge until acked. New `visit_arrived` alert (info) appears, no Acknowledge button | C-7, C-33, AC-C-6, AC-F-14 |
| TC-COO-026 | API | P2 | - | Today: visit already `arrived_waiting` with passed slot; visit tomorrow; visit yesterday; `cancelled` visit with passed slot | None is flagged late (only today, status `scheduled`); no `visit_late` alert for them | C-5, C-8, COORD-Q17 |
| TC-COO-027 | UI+API | P1 | + | Given `V-LATE`. TA edits the slot (scheduling edit) to a time where `now < newStart + grace` | `late=false`, `lateAt` cleared, LATE chip gone, `visit_late` alert resolved ("Condition cleared") but unacked until ack | C-7, C-34, AC-C-12 |
| TC-COO-028 | API | P2 | B | Dev-assisted or by Admin settings: (a) uncheck today in office days, create a visit with slot 20 min ago, wait 3 min; (b) dev seed a visit whose `slot + grace` falls after midnight (slot 23:50, grace 15) and wait past 00:05 | (a) No `late` flag, no `visit_late` alert on a non-office day; re-enabling the day flags it on the next run for visits dated today. (b) Never flagged: nothing is evaluated across midnight and the visit stays `scheduled` (shown in end-of-day as never arrived) | C-5, C-8, AC-C-39, COORD-Q17, JOBS-Q9 |

---

## 3. No-show and undo (F-T3, E9)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-040 | UI+API | P1 | - | `V-SCHED` (not late): open row menu; then API `POST /visits/:id/no-show` | UI: **no** "Confirm no-show" entry. API 409 `INVALID_TRANSITION` with `details.reason="not_late"`; no change | C-9, AC-C-7, UX 4, AC-F-2, S6 |
| TC-COO-041 | UI+API | P1 | + | `V-LATE`: "Confirm no-show" shows candidate name, slot, "Late since HH:mm", reminder "Check the live view and ask Security first", optional note. Confirm with note of 500 chars (and 501 via API) | Status `no_show`, `noShowAt` set, `ready=false`, event `no_show_confirmed` with note as reason; `visit_late` resolved (still unacked); second step "No-show confirmed. Find a replacement?" with [Pull someone forward]. 501 chars → 422. Confirm button disabled while pending | C-9, C-12, AC-C-7, UX 5, AC-F-3 |
| TC-COO-043 | API | P1 | - | No-show on visit in status `arrived_waiting`, `inside`, `stepped_out`, `exited`, `no_show` (again), `cancelled`, `rescheduled` | 409 `INVALID_TRANSITION{status}` each; no event, same `version` | C-9, AC-C-7 |
| TC-COO-044 | API | P2 | - | No-show and undo on a visit dated tomorrow (not late) and (dev seed) yesterday | 409 `VISIT_NOT_TODAY` for both (it wins over `INVALID_TRANSITION{status}` and `{reason:"not_late"}`); unknown id → 404 first. Precedence: 404 → `VISIT_NOT_TODAY` → `INVALID_TRANSITION{status}` → `INVALID_TRANSITION{not_late}` | C-9, C-11, C-47, AC-C-29, COORD-Q3 |
| TC-COO-045 | UI+API | P1 | C | `V-LATE`. Guard taps **Mark arrived** while TA clicks **Confirm no-show** (two devices, or two parallel API calls; repeat 10x). Also double-click Confirm | Exactly one wins each time: status ends `arrived_waiting` **xor** `no_show`, never both. Loser: 409 `INVALID_TRANSITION`. TA UI loser: "This candidate is now <status>", dialog closes, row refreshed. Guard loser: card refreshes, no error crash. Double click: one `no_show_confirmed` event | C-10, AC-C-8, UX 6 |
| TC-COO-046 | UI | P1 | + | `V-NOSHOW`: guard scans the QR | Card says TA marked no-show, no arrive action, walk-in option offered (cross-module). Gate Expected tab no longer lists the visit | C-9, TC-G-010 |
| TC-COO-048 | UI+API | P1 | B | Undo on `V-NOSHOW`: reason 0 (missing), 3, 4, 5, 500, 501 chars, whitespace-only (`"     "`), exactly "Arrived at gate" | UI blocks <5 (trimmed). API: missing/3/4/501 → 422 `VALIDATION_ERROR`; 5 and 500 OK. Whitespace-only (and whitespace-padded text under 5 real chars) → 422 `VALIDATION_ERROR` (trimmed first, then 5-500). UI shows "Don't enter phone numbers or emails" under the field | C-11, C-47, AC-C-9, AC-C-29, UX 7, AC-F-4, COORD-Q5 |
| TC-COO-049 | UI+API | P1 | + | Undo with reason "Arrived at gate"; then confirm no-show again; undo again | Status `scheduled`, `noShowAt` null, `late` **stays true**, event `no_show_undone` carrying the reason; copy says Security must mark arrived. Guard can now scan and arrive. Round trip repeatable (no-show allowed again because still late) | C-11, AC-C-9, UX 7, E9 |
| TC-COO-050 | API | P2 | - | Undo on `scheduled`, `arrived_waiting`, `inside`, `exited`, `cancelled`; undo on a yesterday `no_show` (dev seed) | 409 `INVALID_TRANSITION`; yesterday: 409 `VISIT_NOT_TODAY` (Admin correction instead); no change. UI: Undo entry only on today's `no_show` rows | C-11, AC-C-9, 5.1 |
| TC-COO-052 | UI | P2 | + | Log a contact note `withdrawn` or `not_reachable` on a **late** visit; then on a not-late visit | Late visit: inline hint with button "Confirm no-show?" opening the dialog. Not late: no hint | UX 14 |
| TC-COO-054 | UI+API | P1 | S | For confirm and undo read the visit history and Admin audit feed | One event each (`no_show_confirmed`, `no_show_undone`) with actor TA, role, time, device if sent, reason; failed calls write nothing | C-46, N7 |
| TC-COO-055 | API | P2 | B | No-show confirm with `note` omitted, `"Called twice"`, whitespace-only (`"   "`), 500 and 501 chars, an unknown body key (`{"foo":1}`), empty body, `If-Match` irrelevant | Omitted/empty body and valid note → 200; whitespace-only → 422 `VALIDATION_ERROR`; 501 → 422; unknown key → 422 (strict body); empty body treated as `{}`. 422 is returned before any 409 business check; no change on failures. A phone- or email-like text in the note is masked in the audit/visit history | C-9, C-47, C-48, AC-C-29, COORD-Q5, R2 |

---

## 4. Pull-forward (F-T4, E13)

Use the pull-forward set from 0.5 with `A` (Java, slot T) as the vacated visit.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-060 | UI+API | P1 | + | Confirm no-show on `A`, click [Pull someone forward] (or `GET /visits/:A/pull-forward-suggestions`). Then mark `B` Ready, then un-ready; anonymise a candidate of one suggestion | Suggestions = `B`, `H` (and `X-ANON` excluded) in slot order; `C` (Ready), `D` (other requirement), `E` (earlier), `F` (tomorrow), `G` (arrived) excluded. While `B` is Ready it disappears (live), returns when un-readied. Cards show name, full phone (`tel:`), requirement, slot, panel text, last outcome | C-13, AC-C-10, UX 8, AC-F-5 |
| TC-COO-062 | API | P2 | B | `limit` = 0, 1, 10, 50, 51, `abc`, empty. With 12 candidates available | Default 10. 1 and 50 accepted; 0, 51, `abc`, empty rejected with 422 `VALIDATION_ERROR`. Never 500 | C-13, C-47, §4.2, COORD-Q11 |
| TC-COO-063 | API | P2 | - | Suggestions for: unknown id; visit dated tomorrow; a visit that is **not** `no_show` (scheduled) | 404; 409 `VISIT_NOT_TODAY`; non-no-show visit: 200 list (no status restriction for suggestions; UI only offers the drawer from `no_show`) | C-13, C-47, 5.1 |
| TC-COO-064 | UI | P2 | + | Late-flagged later visit `H`: is it listed? Log `declined_earlier_slot` for `B`, then `running_late` for `B` (newer) | Late visits included. `B` shows "Declined" badge only while declined is the **newest** note; still selectable; `lastContactOutcome` = outcome of newest note | C-13, C-14, E13, UX 11 |
| TC-COO-066 | UI+API | P1 | + | Suggestion `B` (slot T+30): apply new slot T+5 (UI default off for email; API `notifyCandidate` omitted) with correct `If-Match`. Repeat once with API `slotEnd` omitted | 200 `VisitDTO`: new `slotStart`, `slotEnd` = new start + old duration (when old end existed), `version+1`, event `pulled_forward` with old/new slot. Toast "Moved <name> to HH:mm"; list refreshes; dashboard row updates; **Mailpit shows no email**. Gate Expected list reorders ≤3 s | C-15, C-17, AC-C-11, UX 10, UX 11, AC-F-5 |
| TC-COO-067 | UI+API | P1 | + | Same, with "Email updated invite" checked / `notifyCandidate=true` | Mailpit: updated invite email to the candidate (new time). With default/false: no email | C-17, UX 10 |
| TC-COO-068 | UI+API | P1 | - | Apply with `If-Match` missing, stale; UI: TA-2 changes `B` (edit or note) while TA-1 has the card open, then TA-1 applies | Missing → 428 `PRECONDITION_REQUIRED`; stale → 412 `VERSION_CONFLICT` with `current`; slot unchanged. UI: "This candidate was just changed. Review and retry", card refreshed | C-15, AC-C-11, UX 11, AC-F-6, O22 |
| TC-COO-069 | API | P1 | B | New `slotStart` equal to current slot, 1 min later than current, 1 min earlier than current, much later | Equal or later → 422 `SLOT_NOT_EARLIER`; 1 min earlier accepted if not before now. UI client check blocks it too | C-15, AC-C-11, UX 9 |
| TC-COO-070 | API | P1 | B | `slotStart` earlier than the current minute, exactly the current minute, tomorrow's date, missing, `"25:99"`, not a date, `null` | Before now / other date / invalid → 422 `VALIDATION_ERROR` (path `slotStart`). Current minute accepted. No 500 | C-15, AC-C-11 |
| TC-COO-072 | UI+API | P2 | + | Late-flagged `H` pulled to a slot where `now < slot + grace` | `late=false`, `lateAt` null, LATE chip gone, `visit_late` alert resolved ("Condition cleared") but unacked until ack | C-7, C-17, AC-C-12 |
| TC-COO-073 | API | P2 | - | `replacesVisitId`: `A` (valid), a `scheduled` visit, a Java visit of tomorrow, a QA no-show, random UUID, malformed | Valid accepted and stored only in event `data.replacesVisitId`. All others 422. No schema change visible | C-16 |
| TC-COO-074 | API | P1 | - | Apply pull-forward on targets in status `arrived_waiting`, `inside`, `stepped_out`, `exited`, `no_show`, `cancelled`, `rescheduled`; and on a tomorrow visit; unknown id | 409 `INVALID_TRANSITION{status}`; tomorrow 409 `VISIT_NOT_TODAY`; unknown 404; no change | C-15, AC-C-11 |
| TC-COO-075 | API | P2 | X | Apply pull-forward on a **Ready** scheduled visit; with `slotEnd` earlier than `slotStart`; to a slot outside office hours | Ready target → 409 `INVALID_TRANSITION{reason:"READY"}`, no change. `slotEnd` earlier than `slotStart` → 422 `VALIDATION_ERROR` (path `slotEnd`). Slot outside office hours → 200 (UI shows a warning only). No 500 | C-15, AC-C-30, COORD-Q4 |
| TC-COO-076 | UI | P1 | X | Real flow: `A` is late (slot passed), confirm no-show, open drawer, expand `B`, look at the proposed time, confirm "Move to ..." | The proposed time is **now rounded up to the next 5 minutes** (e.g. 10:32 shows 10:35), never the vacated slot and never earlier than now. If that is not strictly earlier than `B`'s current slot, **Pull forward is disabled for `B`** with the reason. "Move to ..." succeeds with the proposed time (200). A TA who types the vacated (past) slot gets 422 `VALIDATION_ERROR` | UX 9, C-15, C-49, AC-C-28, 5.2, COORD-Q1 |
| TC-COO-077 | UI | P2 | + | E13: "Log call" on `B` with `declined_earlier_slot`, then pick `H`; also `agreed_earlier_slot` then apply | Declined: no slot change, `B` stays listed with "Declined", next candidate on top. Agreed note first in the outcome list; apply after agreement works. Notes appear in contact list | E13, C-17, UX 11, 5.2 |
| TC-COO-079 | UI+API | P1 | C | TA-1 and TA-2 both pull `B` forward at once (different times, same `If-Match`) | One 200, other 412 `VERSION_CONFLICT`; final slot is the winner's; one `pulled_forward` event; loser UI shows conflict message with refreshed data | AC-C-11, AC-F-6, O22 |
| TC-COO-080 | UI | P2 | C | Drawer open for `A`; guard arrives `B` on the tablet; TA applies pull-forward to `B` | 409 `INVALID_TRANSITION`; slot unchanged. UI: toast "This candidate's status changed" and the suggestion list refreshes (`B` dropped after `visit.upsert`) | C-15, UX 8, COORD-Q10 |
| TC-COO-082 | UI | P2 | + | After pulling `B` forward, watch the gate tablet and TA-2's dashboard | Both update ≤3 s: new slot/order; `B` appears in Expected window when slot is within 60 min (gate rule) | N1, TC-G-101 |
| TC-COO-083 | UI | P1 | B | Pull-forward drawer with `A` no-show (slot passed). Check the proposed time of (a) `B` at T+30 (later than now), (b) `B2` whose slot is 2 min from now, (c) `B3` at the same minute as the proposed time. Try at 10:32 and exactly 10:35:00 | Proposal is now rounded up to the next 5 min (10:32 → 10:35; 10:35:00 → 10:35), never earlier than now and never the vacated slot. (a) enabled. (b)/(c): proposal not strictly earlier than the candidate's slot, so **Pull forward is disabled** with the reason shown; the server would answer 422 `SLOT_NOT_EARLIER` | UX 9, 5.2, C-15, C-49, AC-C-28, COORD-Q1 |
| TC-COO-084 | API | P1 | B | `POST /visits/:B/pull-forward` at 10:32 with `slotStart` = `A`'s vacated slot 10:00; = 10:35 (B at 10:45); = 10:35 when B is at 10:34; = 10:32 (current minute) | 10:00 → 422 `VALIDATION_ERROR` on `slotStart` (before now); 10:35 → 200; B at 10:34 with 10:35 → 422 `SLOT_NOT_EARLIER`; 10:32 → 200 (current minute accepted). One `AuditLog visit.pulled_forward` row plus one `pulled_forward` VisitEvent per success; failures write nothing | C-15, C-17, C-49, AC-C-28, AUDIT-Q8, COORD-Q1 |

---

## 5. Contact notes (F-T5)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-090 | UI+API | P1 | + | Open **Log contact** for a visit; save each of the 6 outcomes once (running_late with ETA 30 first). Watch TA-2's dashboard | 201 `ContactNoteDTO` (id, outcome, etaMinutes, note, author, createdAt); list newest first with author/time; `Visit.version` +1 on every save; row on **both** TA screens shows last outcome ≤3 s; no local override. Outcome labels: Running late, Not reachable, Withdrawn, Agreed to come earlier, Declined earlier slot, Other | C-18..C-20, AC-C-13, UX 12, AC-F-7, AC-F-19 |
| TC-COO-092 | API | P1 | B | `etaMinutes` with `running_late`: 0, 1, 480, 481, -5, 1.5, `"30"`, null, omitted | 1 and 480 OK; null/omitted OK; 0, 481, -5, 1.5, `"30"` → 422. UI shows ETA field only for Running late, 1-480 | C-18, C-19, AC-C-13, UX 12 |
| TC-COO-093 | API | P1 | - | `etaMinutes` 30 with `withdrawn`, `not_reachable`, `other`, `agreed_earlier_slot`, `declined_earlier_slot` | 422 for each; no note, no version bump | C-18, AC-C-13 |
| TC-COO-094 | API | P1 | B | `other` without note, with empty note, with 1-char note, note 500, note 501; invalid outcome `"called"`; missing outcome | `other` without note → 422; 1 and 500 chars OK; 501 → 422; invalid/missing outcome → 422. Whitespace-only note (any outcome) → 422 (trim, then reject) | C-18, C-47, AC-C-13, UX 12, COORD-Q5 |
| TC-COO-095 | UI+API | P1 | S | Save a note with text "salary 12 LPA, health issue". Read visit history (dashboard drawer), Admin audit feed, socket frame `visit.upsert` | Event `contact_noted` has outcome/ETA only; **note text appears only in the contact-notes list**, never in history `data`, audit before/after, socket frames or alert payloads | C-19, AC-C-13, S3 |
| TC-COO-096 | UI+API | P2 | - | Look for edit/delete on a saved note; try `PUT`/`PATCH`/`DELETE /visits/:id/contact-notes/:noteId` | No edit/delete UI; no such routes (404/405). Notes immutable | C-20, §10 |
| TC-COO-097 | API | P2 | + | Notes on `exited`, `cancelled`, `rescheduled`, `no_show` visits, a yesterday visit, and a visit with anonymised candidate; unknown id; `GET` list for a visit with no notes | Any status/date accepted (201). Unknown id 404. Empty list `[]`. Anonymised candidate: POST → 409 `INVALID_TRANSITION{reason:"ANONYMISED"}`; GET → 200 with every `note` shown as `"[removed]"` | C-18, AC-C-31, COORD-Q6 |
| TC-COO-099 | UI | P2 | S | Check where the **full phone** is shown: contact dialog, suggestion cards, drawer; dashboard table | Full phone only in the dialog/cards/drawer with `tel:` link and copy button; dashboard table keeps it masked; not shown for read-only past dates beyond the dashboard's own rules | UX 13 |
| TC-COO-100 | UI | P2 | + | Notes for a visit when `readOnly` (past date) | Notes list readable ("notes remain readable"); no Add note, no row actions | 5.1, UX 25, AC-F-15 |
| TC-COO-102 | UI+API | P2 | C | TA-1 and TA-2 save a note on the same visit at the same moment | Both 201; two notes in order; `version` +2; both dashboards show the latest outcome; no lost note | C-19, §8 |

---

## 6. Resolving unscheduled arrivals (F-T6, D13, D25)

Walk-ins are recorded by Security (TC-G-130..141). Everything here is the TA decision. Until TA decides, **no visit exists**.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-110 | API | P1 | + | `GET /unscheduled-arrivals/:id/matches` for `U-PH-TOM` (phone formats `9876543210`, `+919876543210`, `98765 43210` stored differently), `U-NAME`, `U-EMAIL`, `U-NEW` | `U-PH-TOM`: that visit with `matchedOn` containing `phone` whatever the formatting. `U-NAME`: `matchedOn` `name` (similar spelling "Rahul Sharma" vs "Rahul Sharmaa" also matches). `U-EMAIL`: `email` match (case-insensitive). `U-NEW`: `[]` | C-21, AC-C-14, W7.3 |
| TC-COO-112 | API | P2 | B | Matches list scope and order: create visits in `cancelled`, `rescheduled`, `scheduled`, `no_show`, `arrived_waiting`, `stepped_out`, `inside`, `exited` for one phone; many (>20) name-similar candidates; an anonymised candidate; today and other dates | Listed statuses only: scheduled/no_show/arrived_waiting/stepped_out/inside/exited (any date). Order: phone matches first, then today first, then nearest date, then similarity; **max 20**; anonymised never listed | C-21, §8 |
| TC-COO-113 | UI | P1 | + | Open the resolution dialog for: one phone match; no matches; two name-only matches | Preselected radio: one phone match → **Link**; none → **Add**; otherwise nothing preselected and confirm button disabled. Header shows name, phone, note, time, recorded by. Loading skeleton and error+retry while matches load | D25, §5.3, UX 15, AC-F-8 |
| TC-COO-114 | UI+API | P1 | + | `U-NEW`: **Add to today's schedule** with requirement, default slot, optional panel text. Repeat via API with `slotStart` omitted | 200 `{unscheduled(added), visit}`: visit `arrived_waiting`, `source=unscheduled`, `inviteStatus=not_applicable`, **ready=false**, `arrivedAt` = time the guard recorded (not now), slot = that minute (editable), no QR; not flagged back-entered. Candidate created (no email). Toast with "Mark ready now". Alert resolved. Row leaves strip for all TAs ≤3 s | C-23, C-26, AC-C-15, §5.3 |
| TC-COO-115 | API | P1 | - | Add with: no `requirementId`; archived requirement; random UUID requirement; add on `U-NEW` of another day | 422 (missing); 409 `REQUIREMENT_ARCHIVED`; unknown `requirementId` → 404 `NOT_FOUND`; other-day record → 409 `VISIT_NOT_TODAY`; `slotStart` on another date → 422. Nothing created | C-23, C-50, AC-C-15, AC-C-37, COORD-Q15 |
| TC-COO-116 | UI+API | P1 | - | Add `U-PH-SCHED` (candidate already has an active visit today), or a phone whose candidate is inside | 409 `DUPLICATE_VISIT{existingVisitId}`. UI shows the existing visit as a pre-selected **Link** option. No new visit/candidate | C-23, AC-C-15, UX 17, D21 |
| TC-COO-117 | API | P2 | + | Add for a walk-in whose phone belongs to an existing candidate who has a visit tomorrow only | Allowed (other-date visit does not block). The existing candidate is reused (no duplicate candidate) and the tomorrow visit is untouched | C-23, C-28 |
| TC-COO-118 | API | P1 | - | `U-STALE` (pending, from yesterday): add, link, turn away | Add and link → 409 `VISIT_NOT_TODAY`; turn away works (200 `turned_away`). Alert for the stale row stays until acked | C-23, C-24, C-25, §8 |
| TC-COO-119 | UI+API | P1 | + | Link `U-NAME` (or phone match) to today `scheduled` `V-SCHED` | 200: that visit `arrived_waiting`, `arrivedAt` = walk-in recorded time, arrival `linked`, `resolvedVisitId` = that visit, event `unscheduled_linked`, **ready=false**; `visit_arrived` alert raised; not back-entered. Row leaves strip | C-24a, C-29, AC-C-16, AC-F-8 |
| TC-COO-120 | UI+API | P1 | + | Link a walk-in to today `V-NOSHOW` (UI label "Undo no-show and mark arrived") | Visit `arrived_waiting`; history shows both `no_show_undone` (reason "linked from unscheduled arrival") and arrive; `late` stays true | C-24b, E9, AC-C-16 |
| TC-COO-121 | UI+API | P1 | + | `U-PH-TOM`: Link to the tomorrow visit. Check banner "Scheduled <date>. This moves them to today (new visit, old invite QR invalidated)" and confirm label "Reschedule to today and mark arrived". Then scan the **old** QR on the gate. Also try when the candidate already has an active visit today | Old visit `rescheduled`; new visit **today** `arrived_waiting`, not Ready; response `visit` and `resolvedVisitId` are the **new** visit; TA cache shows the new row. Old QR at gate: "Invite replaced" (TC-G-006). Candidate with today's visit: 409 `DUPLICATE_VISIT`, nothing changed | C-24c, AC-C-16, AC-F-18, UX 16, AC-F-8, W7.3 |
| TC-COO-122 | API | P1 | - | Link to visits in status `arrived_waiting`, `stepped_out`, `inside`, `exited`, `cancelled`, `rescheduled`; missing `linkVisitId`; random UUID `linkVisitId` | 409 `INVALID_TRANSITION{status}`; missing → 422; unknown `linkVisitId` → 404. UI: those matches are disabled with a reason. Nothing changed, arrival still `pending_ta` | C-24, C-50, AC-C-16, AC-C-37, §5.3, §8, COORD-Q15 |
| TC-COO-124 | UI+API | P1 | + | Turn away `U-NEW` with reason; again with no reason; reason 300 and 301 chars | 200 `turned_away`, `resolutionReason` stored, **no visit**, alert resolved (unacked until ack). 300 OK, 301 → 422; whitespace-only reason → 422. Record leaves guard's pending list and every TA's strip ≤3 s; danger-styled confirm; UI hint "Don't enter phone numbers or emails" under the reason, and an email- or phone-like value typed anyway is masked in the audit row | C-25, C-47, C-48, AC-C-17, AC-F-9, AUDIT-Q13 |
| TC-COO-126 | API | P1 | - | Resolve the same arrival twice (any action) | Second call 409 `INVALID_TRANSITION` (not pending); no second visit, no second event | C-22, AC-C-18 |
| TC-COO-127 | UI+API | P1 | C | TA-1 **add_to_today** and TA-2 **turn_away** on the same pending row at the same time (10x, plus two TAs add) | Exactly one 200, other 409 `INVALID_TRANSITION` (or 412). If add lost: **no** Visit and **no** new Candidate remain (rolled back). Loser UI: "Already resolved", dialog closes, no error styling | C-22, AC-C-18, UX 17 |
| TC-COO-128 | API | P1 | - | Resolve with `If-Match` missing; stale; correct | 428; 412 `VERSION_CONFLICT` with `current` (arrival and nothing created); correct → 200 | C-22, AC-C-19 |
| TC-COO-129 | UI+API | P1 | S | After add/link, the guard looks for the person on `/gate`; guard tries Admit | Candidate appears in Waiting, **Admit disabled** "Waiting for TA to mark Ready" / API admit → 409 `NOT_READY_TO_ADMIT`. After TA marks Ready, Admit works. Guard never gets Admit for a walk-in before TA decides (admit with arrival id → 404) | C-26, anti-goal 1.4, TC-G-140, TC-G-061 |
| TC-COO-130 | API | P1 | + | Audit and events after each resolve action | One `AuditLog unscheduled.resolved` (before `pending_ta`, after status + `resolvedVisitId`, actor TA); add/link also `visit.arrived` effects on the visit; link-other-date also old visit `rescheduled`; no-show link also `no_show_undone`. Failed resolve writes nothing | C-27, C-46, AC-C-15, AC-C-16 |
| TC-COO-132 | UI | P1 | + | Pending strip: guard records 3 walk-ins; one phone matches; TA-2 resolves one | Strip shows only **today's** `pending_ta`: name, `..last4`, "waiting Nm"; "Resolve" opens the dialog; hidden when none; updates live ≤3 s on all TA screens; alert's **Resolve** opens the same dialog | UX 15, §5, AC-F-9, TC-G-130/138 |
| TC-COO-133 | UI | P2 | C | Dialog open on TA-1 while TA-2 resolves the same record | TA-1 dialog shows "Already resolved by <name>" and closes without error styling; strip updated | UX 17, §6 live events |
| TC-COO-134 | UI | P2 | + | After add/link success click the toast action **Mark ready now** | Visit marked Ready (one request); gate Ready queue shows it ≤3 s | §5.3, C-26 |
| TC-COO-136 | UI+API | P2 | S | Guard records a walk-in named `<img src=x onerror=alert(1)>` / `'; DROP TABLE--` / 120-char Hindi name; TA opens strip, alert, toast, dialog | Rendered as plain text everywhere; no script runs; no error page; `U-ANON`-style anonymised rows show "Anonymised", phone not shown | UX 15, §4.3 |
| TC-COO-137 | API | P1 | - | Resolve with fields not allowed for the action: `turn_away` + `requirementId`; `turn_away` + `linkVisitId`; `add_to_today` + `reason`; `link_visit` + `requirementId`; unknown key `foo`; unknown `action` | 422 `VALIDATION_ERROR` for each (strict body); nothing created, arrival still `pending_ta`. Well-formed but non-existent `requirementId`/`linkVisitId` → 404 (TC-COO-115, 122) | C-50, AC-C-37, COORD-Q15, R2 |
| TC-COO-138 | API | P2 | + | Admin anonymises a past visit's candidate (dev data); a walk-in is then recorded with the same phone (and email in the note) and TA chooses **Add to today** | A **new** candidate is created; the anonymised row is never reused or re-identified. Matches list never shows the anonymised candidate | C-21, C-23, ADMIN-Q14 |

---

## 7. Alerts (F-T7, D27, D34)

How to see: bell badge (shared, shows `unacked`), alerts panel (`/dashboard?panel=alerts`, tabs Open / History), toasts, sound, `GET /alerts`, `GET /alerts/summary`, socket `alert.created` / `alert.updated` in DevTools WS.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-150 | UI+API | P1 | + | Guard arrives `V-SCHED`. Then guard admits (or steps out) it | `visit_arrived` (info): text "<name> arrived (slot HH:mm)"; toast + sound; **badge unchanged** (info alerts are not counted); an **Acknowledge** button is present (dismisses it; COORD-Q16); listed in Open. After admit/step-out/exit/left it auto-resolves and leaves Open. Re-entry (step out, return) = a **new** arrived alert | C-31, C-34, C-35, S9, AC-F-14, AC-C-38, UX 18, UX 22, COORD-Q16 |
| TC-COO-151 | UI | P1 | + | Visit goes Late (TC-COO-020) | `visit_late` (warning): "<name> is late (slot HH:mm)" with Log-contact shortcut and Acknowledge; badge +1; one toast ≈6 s; one sound | UX 19, AC-F-10, AC-C-4 |
| TC-COO-152 | UI+API | P1 | + | Guard records `U-NEW` (TC-G-130) | `unscheduled_arrival` (warning) within 3 s: "Unscheduled arrival at the gate: <name> (..last4)"; **Resolve** opens the resolution dialog for that record; badge +1; payload `{unscheduledId,name,phoneLast4}`; same phone again: no 2nd alert (TC-G-131). After resolve: alert resolved, unacked until ack | C-34, AC-C-27, UX 15, §5.4 |
| TC-COO-153 | UI+API | P1 | + | Fill the pool (all N passes in use). Keep full for under 15 min, then at 15 min (or lower Settings → "Alerts & operations" minutes, 1-240). Watch panel, toast, sound, badge | Before threshold: no alert. At threshold exactly **one** `passes_full` (critical): "All passes in use since HH:mm (n of N). Ready candidates cannot be admitted", pinned at the top, critical toast ≈10 s, distinct sound once, badge +1, payload `{since,inUse,total}`. Alert is raised even if no one is Ready | C-40, AC-C-23, AC-C-35, AC-F-13, UX 19, UX 23, D34, E5, COORD-Q12 |
| TC-COO-154 | UI+API | P1 | + | While the alert is unresolved (also after someone **acknowledges** it, still unresolved): wait several job runs; change another pass state or Admin shrinks N but pool stays full. Then free a pass (guard exit with returned), fill again and wait 15 min again | No second alert while the first is unresolved (no repeat). When a pass frees: alert shows "Resolved" but **still unacked** and in badge until acknowledged. A later full period after that creates a **new** `passes_full` alert (new episode) | C-30, C-33, C-40, AC-C-23, AC-C-35, UX 23, D27, S14, JOBS-Q3 |
| TC-COO-156 | UI | P2 | - | Pool full 15+ min but outside the alert window or on a non-office day (ask Admin to move end-of-day time earlier or to uncheck today) | No `passes_full` alert while outside `[officeOpenTime, endOfDayTime]` or on a non-office day; a full pool between close time and end-of-day time **does** still alert | C-40, AC-C-35, JOBS-Q3 |
| TC-COO-157 | UI+API | P1 | + | Guard exits a visit with **Pass NOT returned** (the same applies to step-out and end-of-day close-open with not returned); then another with **Pass lost** (TC-G-081/082). Admin unblocks the not_returned pass | `pass_not_returned` (warning): "Pass #<n> not returned" with **Open visit** (to that visit) and Acknowledge; payload `{passNumber, visitId}`; badge +1. **Lost**: no alert. After Admin unblock: alert resolved, unacked until ack; blocking the same pass again later = new alert | C-34, AC-C-24, L8, AC-F-17 |
| TC-COO-158 | UI+API | P2 | - | Guard blocks a **free** pass from the Passes sheet with reason `not_returned` (and `lost`) (TC-G-121) | **No** `pass_not_returned` alert for either reason (deliberate manual block); badge unchanged. The alert comes only from an exit/step-out/close-open outcome of `not_returned` (TC-COO-157); `alerts-reconcile` does not create one later either | C-34, C-41, AC-C-32, COORD-Q7 |
| TC-COO-159 | UI+API | P1 | + | Leave open items (inside, stepped out, pending walk-in); ask Admin to move end-of-day time; wait for the report job. Run again / wait one more minute. Next morning (dev trigger) carry-over | One `eod_open_items` (warning) "End of day: <count> open items" per date and one carry-over per date; running again creates **no** duplicate; never auto-resolved, only ack removes it; payload `{date,count,kind}`. Titles: EOD "End of day: N open items" (`kind=eod`); carry-over "Carried over: N open items from earlier days" (`kind=carryover`). A blocked pass counts in the EOD alert of its day and in later carry-over alerts until unblocked, never twice in one alert | §4.3, AC-C-27, AC-C-33, C-43, UX 18, COORD-Q8 |
| TC-COO-160 | UI+API | P1 | + | TA-1 clicks **Acknowledge** on an unacked alert with TA-2 and Admin looking at the panel | TA-1: instant (optimistic), badge -1. TA-2/Admin ≤3 s: item "Acknowledged by TA-1, HH:mm", badge -1. Audit has one `alert.acknowledged`. Acking an info alert via API also works (dismisses it) | C-35, AC-C-21, AC-F-11, UX 18, UX 21, D27 |
| TC-COO-161 | API | P1 | C | `POST /alerts/:id/ack` twice, and from two TAs in parallel; unknown id; malformed id | Both 200 with current state; first ack wins (`acknowledgedById` of winner); exactly one `AuditLog alert.acknowledged`, one `alert.updated`; unknown id 404; malformed id 4xx (no 500) | C-35, AC-C-21 |
| TC-COO-163 | API | P1 | B | `POST /alerts/ack` with `ids`: 0 ids, 1, 100, 101, duplicates (same id 3x), unknown ids, already-acked ids, invalid uuid, missing `ids` | Empty or 101 → 422; 1 and 100 OK. Returns `{acknowledged:n}` = newly acked only (duplicates counted once; unknown/already-acked ignored). One audit row per acked alert (`meta.bulk=true`). Body `{all:true}` or `{all:true,type:"visit_late"}`: acknowledges every unacked alert (of that type), any count, `{acknowledged:n}`; `ids` together with `all`, or neither, → 422; bad `type` → 422 | C-36, AC-C-22, AC-C-36, COORD-Q14 |
| TC-COO-164 | UI | P1 | + | 7 unacked alerts: **Acknowledge all (7)** → confirm; also cancel the dialog. Then (dev seed) 120 unacked of mixed types with the list filtered to one type and on page 1 | Confirm dialog shows the count from the server (summary), not the number of rows on screen; cancel changes nothing. After confirm: badge 0 immediately, all 7 acked server-side. Filtered case: acknowledges **all** unacked alerts of the active type filter on every page (not only the visible ones); other types stay unacked. Failure partway → badge and list refetched. Other TA screen follows ≤3 s | UX 21, AC-F-12, C-36, AC-C-36, COORD-Q14 |
| TC-COO-166 | API | P1 | + | Prepare 3 unacked (requiresAck), 1 acked, 1 `visit_arrived`. `GET /alerts` default, `?state=open`, `?state=all`, `?state=unacked` | Default = unacked (3). `open` = 3 + the info alert (until resolved). `all` = 5 including acked. Order newest first | C-37, AC-C-22 |
| TC-COO-167 | API | P2 | B | `GET /alerts` filters: `type` each of 6 + invalid; `dateFrom`/`dateTo` same day, inverted range, bad format; `page` 0, 1, beyond last; `pageSize` 0/1/max/over max | Valid filters work (dates by IST day of creation, inclusive). Inverted range, bad format, bad `type`/`state`, `page` 0/non-numeric, `pageSize` 0 or 51 or non-numeric → 422 `VALIDATION_ERROR`; `pageSize` 1-50 OK, default 20. `meta` pagination correct; a page past the last returns 200 with an empty list; unknown query params are ignored | C-37, C-47, AC-C-34, §4.2, COORD-Q11, R4 |
| TC-COO-169 | API | P1 | + | `GET /alerts/summary` before and after actions: ack, raise, resolve-but-unacked, info alert | `{unacked:n, byType:{...}}` with **all 6 keys** (zeros included); `n` counts only `requiresAck` and unacked (info never); resolved-but-unacked still counted. Bell badge equals `unacked` on all TA screens | C-38, AC-C-22, UX 18 |
| TC-COO-170 | API | P1 | S | Read `AlertDTO.payload` for each type; anonymise a candidate (dev data, past visit) and re-read their alert | Exact shapes: `visit_late`/`visit_arrived {visitId,candidateName,slotStart}`, `unscheduled_arrival {unscheduledId,name,phoneLast4}`, `passes_full {since,inUse,total}`, `pass_not_returned {passNumber,visitId}`, `eod_open_items {date,count,kind}`. No email, full phone or note text. Anonymised candidate shows `candidateName="Anonymised"` | AC-C-27, C-44, L8, S3 |
| TC-COO-171 | UI | P1 | + | Create 3 alerts at least 5 s apart, then 3 within 1 s (3 walk-ins via API); one critical; watch toasts and sound | Each alert: one toast (6 s; critical 10 s) and one sound. Alerts within 1 s share **one** sound; critical has a different tone. `alert.updated` (ack by another TA, system resolve) never re-toasts; nothing repeats | UX 19, D27, C-42 |
| TC-COO-172 | UI | P2 | + | Fresh page load, do not click; then click anywhere; toggle the panel **sound** off, reload; mute while an alert arrives | Hint "Sound off until you click" until first click; toggle persists in the browser (local only); mute never hides toast or badge | UX 20 |
| TC-COO-173 | UI | P1 | + | Go offline (DevTools), cause 2 alerts from another device, reconnect; also reload the page with existing unacked alerts; also block only WebSocket | After reconnect/reload: badge and list correct (refetch), **no** toast or sound for alerts that already existed; with WS blocked the badge/list stay ≤ ~3 s fresh via polling | UX 19, §6 resync, AC-F-10, N1 |
| TC-COO-174 | UI | P1 | + | TA-1, TA-2 and Admin each open the panel; Security tablet open on `/gate` with DevTools WS | All three see the same list (alerts have no per-user recipient). Security session receives **no** `alert.*` frames, has no bell | C-32, §6, realtime rooms |
| TC-COO-175 | UI+API | P2 | + | Dedupe episodes: two guards arrive the same visit; guard records same phone twice; step out and return the same visit; undo a no-show on a visit that was late (no re-flag) | No duplicate alerts for the same episode (one arrived alert per arrival, one `unscheduled_arrival` per phone). After re-entry a new `visit_arrived` episode. After undo no-show: the visit keeps its Late chip and **no** new `visit_late` alert is raised (intended) | C-11, C-30, C-34, C-42, AC-C-20, COORD-Q9 |
| TC-COO-176 | UI+API | P2 | + | Late visit with an alert: TA cancels it (scheduling). Another late visit: TA reschedules it | All alerts of the old visit resolved ("cancelled"/"rescheduled") and still unacked until ack; new visit (reschedule) has its own lifecycle | C-34, §4.3 |
| TC-COO-177 | UI | P3 | + | Admin corrects a visit's status (e.g. from `arrived_waiting` back to something else, or clears `late`) | `visit_arrived` / `visit_late` re-evaluated: resolved when condition no longer holds | C-34 (`visit.corrected`), AC-C-6 |
| TC-COO-178 | API | P3 | X | Dev-assisted: drop an alert row or disable listeners, wait 1-2 min. Also ask dev for a pending walk-in with no alert | Missing `unscheduled_arrival`, `pass_not_returned`, `visit_late`, `visit_arrived` alerts re-created within ~1 min, no duplicates; alerts for cleared conditions auto-resolved | C-41, AC-C-25, §8 |
| TC-COO-179 | UI | P2 | + | Panel UI: Open (default) vs History tab (paginated, read-only), type filter chips, `passes_full` pinned top, skeleton on load, empty "No open alerts", error with retry, offline (actions disabled), **Open visit**, bell click and `onOpenVisit` | Each state as listed; resolved-by-system items show "Condition cleared" until acked; acknowledged items "Acknowledged by X, HH:mm"; bell goes to `/dashboard?panel=alerts`; Open visit goes to `/dashboard?focus=<id>`; History cannot ack | UX 18, UX 22, UX 23, UX 24, §5 |
| TC-COO-183 | UI+API | P3 | + | Leave a candidate waiting with their `visit_arrived` alert unresolved; look in the Open tab; click **Acknowledge** on it; then admit another waiting candidate and exit one | `visit_arrived` rows have an **Acknowledge** button; ack dismisses it from Open (API ack also 200). Unacked ones are auto-resolved when that visit is admitted or exits and leave Open | C-34, C-35, C-37, UX 22, AC-C-38, COORD-Q16 |
| TC-COO-184 | UI+API | P2 | B | Admin sets "passes full" minutes to 1, then 240, then tries 0 and 241 (Settings → "Alerts & operations"); with 1, fill the pool | 1 and 240 saved; 0 and 241 rejected (422 in API, inline error in UI). With 1: alert raised about 1 min after the last pass change, visible within 2 min (R12). Saving settings re-evaluates immediately | C-40, AC-C-35, COORD-Q12, R12 |
| TC-COO-185 | UI+API | P2 | + | Pool full, alert raised and **acknowledged** but not resolved; wait 2+ job runs; another pass changes state while the pool stays full | No second `passes_full` alert (acknowledged but unresolved still blocks). After a pass frees and the pool fills again, a new episode alerts | C-40, AC-C-35, JOBS-Q3 |

---

## 8. TA dashboard views and real-time effects

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-200 | UI | P1 | + | For each visit state open the row menu as TA and as Admin: `scheduled` not late, `scheduled` late, `arrived_waiting`, `inside`, `exited`, `cancelled`, `rescheduled`, `stepped_out`, `no_show` | Matches 5.1: Ready toggle (sched, waiting; disabled for stepped_out; none otherwise); Confirm no-show only late `scheduled`; Undo and Pull forward only `no_show`; Log contact on all. Menu works with keyboard (Tab/Enter/Esc) | 5.1, UX 1, 2, 4, §5 |
| TC-COO-201 | UI | P1 | + | Switch dashboard to yesterday and tomorrow (read-only dates) | No row actions render; alerts, bell and panel remain usable; notes readable | UX 25, AC-F-15, 5.1 |
| TC-COO-203 | UI | P1 | + | Two TA screens plus guard tablet. Mark Ready, confirm no-show, undo, pull forward, add a note, resolve a walk-in, ack an alert | Every other screen updates ≤3 s with no refresh: row, READY/LATE chips, last contact outcome, counters (Waiting, Ready, No-show, Late as the dashboard defines them), strip, badge. No counter moves twice | N1, AC-F-1, AC-F-7, AC-F-9, AC-F-11 |
| TC-COO-205 | UI | P2 | + | DevTools WS on a TA screen during the actions above; and on the Security tablet | TA: `visit.upsert`, `counters.updated`, `alert.created`, `alert.updated`, `unscheduled.upsert` frames as expected. Security: only gate-room events, no alert/staff frames | §6 (socket effects), AC-F-19 |
| TC-COO-206 | UI | P1 | + | Cross-module check list on the gate tablet after each TA action | Ready → in Ready queue (TC-G-100); no-show → "TA marked no-show" on scan (TC-G-010); pull-forward → moved in Expected; walk-in resolved → guard's Unscheduled badge down (TC-G-138); late → LATE chip and late rows listed first (TC-G-101) | N1, TC-G-103 |
| TC-COO-207 | UI | P2 | C | Leave a TA tab open 30+ min on a laptop that slept; other TA changes visit states; return and click Ready, Confirm no-show, Pull forward on stale rows | Data refreshes on return; stale actions produce clear messages (`Status changed`, conflict text), never silently overwrite | O22, UX 3, UX 11 |

---

## 9. Roles, data scope, audit

### 9.1 Role matrix (every route of this module)
Call each with: no session / Security / TA / Admin. Security calls include `X-Device-Id`. Expected: **no session 401, Security 403, TA 200 and Admin 200** (success codes per route). 403 and 401 bodies must hold no data.

| Route | No session | Security | TA | Admin |
|---|---|---|---|---|
| `POST/DELETE /visits/:id/ready` | 401 | 403 | 200 | 200 |
| `POST /visits/:id/no-show`, `/no-show/undo` | 401 | 403 | 200 | 200 |
| `GET /visits/:id/pull-forward-suggestions`, `POST .../pull-forward` | 401 | 403 | 200 | 200 |
| `GET/POST /visits/:id/contact-notes` | 401 | 403 | 200 / 201 | 200 / 201 |
| `GET /unscheduled-arrivals/:id/matches`, `POST .../resolve` | 401 | 403 | 200 | 200 |
| `GET /alerts`, `GET /alerts/summary`, `POST /alerts/:id/ack`, `POST /alerts/ack` | 401 | 403 | 200 | 200 |

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-220 | API | P1 | S | Run the matrix above for all 14 routes (use valid ids, correct bodies, `If-Match` where needed) | Exactly as in the table. Security never mutates anything (check `version` unchanged). `GET /unscheduled-arrivals` (list/create) belongs to gate (Security has it there, TC-G-139/170) | AC-C-26, §4.2, N6 |
| TC-COO-222 | UI | P1 | S | Log in as Security: try `/dashboard`, `/dashboard?panel=alerts`, direct links to staff pages. Log in as TA: `/gate` | Security cannot reach staff pages (redirect/403), sees no bell, no row actions. TA/Admin land on `/dashboard`. No coordination control ever renders on the gate | UX 25, TC-G-171 |
| TC-COO-223 | UI+API | P2 | S | Repeat core flows (Ready, no-show, pull-forward, note, resolve, ack) as **Admin** | Same permissions as TA (admin implies TA); audit shows role Admin as actor | §2 (§4.2), UX 25 |
| TC-COO-224 | API | P1 | S | Mutating calls (POST/DELETE) without `X-Requested-With`, with a foreign `Origin`; with and without `X-Device-Id` as TA, Admin | Missing/foreign → 403. TA/Admin work with or without device id; when sent, it appears on the resulting event/audit row | N6, §4.2 |
| TC-COO-225 | API | P1 | S | Read raw JSON of every response **and error body** (409, 412, 422, 404) as TA; search for `qrToken`, password/hash, other candidates' email in alerts, note text in events | No `qrToken` or secrets anywhere. Alert payloads have no email/full phone. `VERSION_CONFLICT.current` is the visit as TA is allowed to see it. Error messages name no other person | S3, AC-C-27, C-44 |
| TC-COO-226 | API | P2 | S | Mass assignment: add `status`, `ready`, `late`, `version`, `readyAt`, `authorId`, `createdAt`, `acknowledgedById`, `resolvedAt` to bodies of ready, no-show, pull-forward, notes, resolve, ack | Ignored or 422; never applied; no 500 | S, C-2, C-35 |
| TC-COO-227 | UI+API | P2 | S | Hostile text: notes, no-show note, undo reason, turn-away reason containing `<script>`, `<img onerror>`, `'; DROP`, emoji, Hindi, 500 chars, leading/trailing spaces | Stored and shown as plain text everywhere (notes list, history, dashboard); no script runs; no error page | S, C-18 |
| TC-COO-228 | API | P2 | - | Bad input everywhere: malformed UUID path ids, 1000-char id, array body instead of object, huge JSON, wrong content-type, empty body on POST that needs one | Clean 4xx (400/404/422); never 500; no stack trace | S, §4.2 |
| TC-COO-229 | UI | P2 | S | Log out in tab 1 (or let the session expire); in tab 2 click Ready / Acknowledge / Resolve | 401 → redirected to login; no action applied; after login nothing is replayed automatically | N6 |
| TC-COO-230 | API | P2 | + | Send each mutating POST twice with the **same** `Idempotency-Key` (ready, no-show, undo, pull-forward, note, resolve, ack), then same key with a different body, then a new key | Same key: identical response replayed (`Idempotent-Replay` header), one effect (one note, one event). Same key + different body → 422 `IDEMPOTENCY_KEY_REUSED`. New key behaves normally | root §6, S8 |
| TC-COO-231 | UI+API | P1 | S | For every mutating action in this file (ready, unready, no-show, undo, pull-forward, note, resolve add/link/turn-away, ack single, ack bulk) check history and Admin audit feed | **Exactly one** `VisitEvent` (ready_marked, ready_cleared, no_show_confirmed, no_show_undone, pulled_forward, contact_noted, unscheduled_linked) or `AuditLog` (unscheduled.resolved, alert.acknowledged, bulk = one row per alert; pull-forward writes its VisitEvent **plus** one `AuditLog visit.pulled_forward`; resolve writes one `unscheduled.resolved` row even for link-to-other-date) with actor, role, time, device if sent, old to new. No note text or PII in before/after. Repeated no-op calls (already ready, already acked) write nothing | C-46, N7, AC-C-21 |
| TC-COO-232 | API | P1 | + | After **every failed** call in this file compare visit `version`, events, audit rows, candidate/visit counts, passes | Nothing changed: no half-created visit/candidate after a failed resolve, no event, no version bump | C-22, AC-C-18 |
| TC-COO-233 | API | P1 | B | Order of checks on one route (for example `POST /visits/:id/pull-forward`): (a) no session; (b) Security session; (c) unknown id with no `If-Match`; (d) malformed id (`abc`); (e) valid id, missing `If-Match`; (f) missing `If-Match` plus bad body; (g) bad body with stale `If-Match`; (h) valid body, stale `If-Match`, wrong status | (a) 401; (b) 403; (c) 404; (d) 404 `NOT_FOUND`; (e) 428; (f) 428; (g) 422 (before 412); (h) 412 (before 409). Order: 401, 403, 404, 428, 422, 412, 409. Unknown body keys → 422; unknown query params ignored; bad known param → 422 | C-47, R1, R2, R3 |
| TC-COO-234 | API | P3 | S | Send 310 requests in a minute to `GET /alerts/summary` with one TA session; then check Admin audit feed | Requests above 300/min get 429; limit is per user; 429s are not audited (logged only); normal calls work after the window | C-47, R6, R7 |

---

## 10. Connectivity

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-240 | UI | P1 | - | TA goes offline (DevTools Offline) and tries Ready, no-show, note, resolve, ack | Offline banner from the host page; all actions disabled (no silent queue); after reconnect data refetched and nothing replayed | UX 24, §6 |
| TC-COO-241 | UI+API | P2 | X | Click **Mark ready** (or **Confirm no-show**), cut network before the response; reconnect | Real state shown after refetch: applied once or not at all; ready row reverts if not applied; no duplicate event | UX 1, UX 21, C-2 |
| TC-COO-242 | UI | P2 | - | Throttle to slow 3G: no-show confirm, pull-forward apply, resolve, bulk ack | Spinners, buttons disabled while pending, one request each; no double submit; same final state | UX 5, UX 21 |

---

## 11. Concurrency — two actors (manual, repeat 10x)

Use two browser profiles for TAs plus one tablet, or Postman Runner. Developers run 50-200 iterations in code; QA repeats the real-world versions. Races already listed: Ready TC-COO-011, arrive vs no-show TC-COO-045, pull-forward TC-COO-079, resolve TC-COO-127, ack TC-COO-161, notes TC-COO-102.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-250 | UI | P1 | C | Guard opens the pass picker for a Ready visit; TA un-readies at the same moment | Guard sees "TA removed Ready. Wait for TA" and nothing is admitted; if guard won first, visit inside and Ready cleared. Never admitted when not Ready | C-4, TC-G-067 |
| TC-COO-251 | UI+API | P2 | C | Two TAs confirm no-show on the same late visit; or one confirms while the other undoes | One succeeds, the other 409 `INVALID_TRANSITION`; consistent final status; one event per successful change | C-9, C-11 |
| TC-COO-252 | UI+API | P2 | C | TA-1 pulls `B` forward while TA-2 edits `B`'s slot (scheduling edit) with the same version | One 200, other 412 `VERSION_CONFLICT`; `late` recomputed correctly; no lost update | C-7, §8 |
| TC-COO-253 | UI | P2 | C | Pull-forward a visit to a slot such that the late job would flag it in the next minute (new slot slightly before now is rejected; use slot at the current minute, grace 0) | Either flagged late right after or not; final state consistent (`late` matches slot+grace), alert present iff late | C-7, C-5, §8 |
| TC-COO-254 | UI | P2 | C | Alert storm: guard records 10 walk-ins in a minute (or script `POST /unscheduled-arrivals`); TA has panel open | 10 alerts, each one toast; sounds grouped (one per second burst); badge +10; no duplicates; panel and badge stay responsive | UX 19, D27 |

---

## 12. Usability

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-COO-260 | UI | P2 | + | Time a new TA with 10 min of training: mark Ready, confirm no-show then pull forward, log a call, resolve a walk-in three ways, acknowledge alerts | All completed unaided; note hesitations, unclear wording (labels from UX 12, §5.3, §5.4) | UX, N12 |
| TC-COO-261 | UI | P3 | + | Keyboard-only and screen-reader pass: row menu, dialogs (focus trap, Esc), drawer, alerts panel; 200 % zoom; contrast; greyscale screenshot | Every control reachable and named; focus returns after dialogs; severity and status are not colour-only | §5 (keyboard accessible) |
| TC-COO-262 | UI | P3 | X | Resize to a narrow laptop width and a tablet; open drawer and panel together | No cut-off buttons; drawer and side sheet usable; no horizontal scroll traps | §5 |

---

## 13. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Busy morning."** 8 candidates, 3 late, 2 no-shows, 4 pull-forward candidates with mixed notes. Keep Ready queue, suggestions and alerts accurate from two TA screens and the gate.
2. **"Pull-forward realism."** Use only real timing (slot passed, grace elapsed). Try every way to complete a pull-forward from the drawer without typing a custom time; verify the UI proposes now rounded up to 5 minutes (COORD-Q1) and that the server accepts it.
3. **"Alert noise."** Create all 6 alert types in 2 minutes, mute/unmute, ack singly and in bulk, reload, go offline/online. Look for repeats, wrong badge counts, stuck pins.
4. **"Walk-in puzzle."** Walk-ins with wrong dates, typos in names, phone formats, matches that are inside/exited/cancelled; resolve with every option; confirm Security can never admit any of them first.
5. **"Time boundaries."** Grace at 0 and large; slot at midnight edge; a slot in the last `grace` minutes of the office/calendar day (never becomes late, TA cannot confirm no-show, appears in EOD; COORD-Q17; also a non-office day); change grace and office times while visits wait.
6. **"Undo everything."** No-show then undo then no-show again; ready then un-ready repeatedly; link then try to reverse; ack then see what remains.
7. **"Who did what."** After a messy hour, reconstruct from visit history and Admin audit feed who did every action and why (notes and reasons) and check no PII slipped in.
8. **"Pull-forward then QR."** After pull-forward the candidate walks in with the original invite QR/email; check the gate card, time shown and email (spec silent on QR/email impact).

---

## 14. Traceability (backend acceptance → test cases)

| Spec | Test cases |
|---|---|
| AC-C-1, 2, 3 | TC-COO-001, 003, 004, 007, 008 |
| AC-C-4, 5, 6 | TC-COO-020..023, 025 |
| AC-C-7 | TC-COO-040, 041, 043 |
| AC-C-8 (race) | TC-COO-045 (QA 10x; developers 100x) |
| AC-C-9 | TC-COO-048..050 |
| AC-C-10 | TC-COO-060 |
| AC-C-11, 12 | TC-COO-066, 068..070, 072, 079, 084 |
| AC-C-13 | TC-COO-090, 092..095 |
| AC-C-14 | TC-COO-110 |
| AC-C-15 | TC-COO-114..116 |
| AC-C-16 | TC-COO-119..122 |
| AC-C-17 | TC-COO-124 |
| AC-C-18 (race) | TC-COO-126, 127 |
| AC-C-19 | TC-COO-128 |
| AC-C-20 (20 parallel raises) | developer-only; QA sees dedupe through TC-COO-175, 254 |
| AC-C-21 | TC-COO-160, 161 |
| AC-C-22 | TC-COO-163, 166, 169 |
| AC-C-23 | TC-COO-153, 154 |
| AC-C-24 | TC-COO-157 |
| AC-C-25 (listeners disabled) | TC-COO-178 (dev-assisted) |
| AC-C-26 | TC-COO-220 (role matrix); layering lint is developer-only |
| AC-C-27 | TC-COO-152, 159, 170 |
| AC-C-28 (pull-forward proposal) | TC-COO-076, 083, 084 |
| AC-C-29 (409 precedence, whitespace) | TC-COO-044, 048, 055 |
| AC-C-30 (Ready target, slotEnd, off-hours) | TC-COO-075 |
| AC-C-31 (anonymised contact note) | TC-COO-097 |
| AC-C-32 (manual block, no alert) | TC-COO-157, 158 |
| AC-C-33 (alert titles) | TC-COO-159 |
| AC-C-34 (list validation) | TC-COO-062, 167 |
| AC-C-35 (passes-full setting and window) | TC-COO-153, 154, 156, 184, 185 |
| AC-C-36 (ack all by filter) | TC-COO-163, 164 |
| AC-C-37 (resolve references and fields) | TC-COO-115, 122, 137 |
| AC-C-38 (`visit_arrived` ack and auto-resolve) | TC-COO-150, 183 |
| AC-C-39 (late on office days only) | TC-COO-026, 028 |
| Frontend AC-F-1..19 | 1: TC-COO-001, 002, 012; 2: 040; 3: 041; 4: 048, 049; 5: 060, 066, 077; 6: 068, 079; 7: 090; 8: 113, 119, 121; 9: 124, 132; 10: 151, 173; 11: 160; 12: 164; 13: 153; 14: 025, 150; 15: 008, 201; 16: developer-only (export list); 17: 157; 18: 121; 19: 090, 205 |
| Rules C-1..C-46 | C-1..4 §1; C-5..8 §2; C-9..12 §3; C-13..17 §4; C-18..20 §5; C-21..29 §6; C-30..45 §7; C-46 TC-COO-054, 231; C-47 TC-COO-014, 055, 233, 234; C-48 TC-COO-055, 124; C-49 TC-COO-076, 083, 084; C-50 TC-COO-115, 122, 137. Developer-only: C-30 parallel `ON CONFLICT`, C-41 query details, frozen-clock timing, dependency-cruiser rules |
| Edge cases | E1 TC-COO-009; E5 TC-COO-153; E9 TC-COO-049, 120; E13 TC-COO-064, 077; D22 TC-COO-007, 010; D27 TC-COO-022, 154, 171; D34 TC-COO-153, 156 |
| Binding resolutions (test SPEC 4.8) | R1 TC-COO-090, 203; R11 TC-COO-121, 170; L8 TC-COO-157, 170; L7 and R4 developer-only |

---

## 15. Resolved decisions

All former open questions are answered in `product-decisions.md` (section 7 for `COORD-Q1..Q17`, section 1 for global rules R1-R12). The expected results above already contain the decided behaviour.

| ID | Decision | Affected cases |
|---|---|---|
| COORD-Q1 | Pull-forward proposes now rounded up to the next 5 minutes (never earlier than now, never the vacated slot). If that is not earlier than the candidate's current slot, Pull forward is disabled with the reason. Server rule (new slot at or after now) unchanged | TC-COO-066, 076, 083, 084 |
| COORD-Q2 | `DELETE /ready` on a visit that is not Ready: 200, unchanged (idempotent) | TC-COO-006 |
| COORD-Q3 | 409 precedence: 404, `VISIT_NOT_TODAY`, `INVALID_TRANSITION{status}`, `INVALID_TRANSITION{not_late}` | TC-COO-044, 233 |
| COORD-Q4 | Ready pull-forward target rejected (409); `slotEnd < slotStart` is 422; slot outside office hours allowed with a UI warning | TC-COO-075 |
| COORD-Q5 | Whitespace-only reason or note rejected (trim, then 5-500) | TC-COO-048, 055, 094, 124 |
| COORD-Q6 | Contact note on an anonymised candidate: 409 `INVALID_TRANSITION{reason:"ANONYMISED"}`; existing notes listed as "[removed]" | TC-COO-097 |
| COORD-Q7 | Manually blocking a free pass raises no `pass_not_returned` alert; only an exit/step-out/close-open outcome of `not_returned` does | TC-COO-157, 158 |
| COORD-Q8 | EOD alert "End of day: N open items"; carry-over "Carried over: N open items from earlier days" (same type, different `kind`) | TC-COO-159 |
| COORD-Q9 | Intended: after undoing a no-show the Late chip stays and no new Late alert is raised | TC-COO-175 |
| COORD-Q10 | Pull-forward drawer on `INVALID_TRANSITION`: toast "This candidate's status changed" and the list refreshes | TC-COO-080 |
| COORD-Q11 | Alerts `pageSize` 1-50 (default 20); other lists per R4; inverted range or bad enum is 422 | TC-COO-062, 167 |
| COORD-Q12 | Admin setting "Alerts & operations", integer 1-240, default 15; clock is the last change of any pass | TC-COO-153, 154, 184, 185 |
| COORD-Q13 | Hint text "Mark ready again after they return" | TC-COO-007 |
| COORD-Q14 | "Acknowledge all" acts on all open alerts of the active type filter, ignoring pagination; dialog count from the server | TC-COO-163, 164 |
| COORD-Q15 | Unknown `requirementId`/`linkVisitId` is 404; a field not allowed for the action is 422 | TC-COO-115, 122, 137 |
| COORD-Q16 | `visit_arrived` alerts get an Acknowledge button and auto-resolve when the visit is admitted or exits | TC-COO-150, 183 |
| COORD-Q17 | Late is evaluated only on office days, for visits dated today (IST); nothing flags across midnight | TC-COO-026, 028 |
| Global R1-R7, R12 | Check order, strict body (422), `If-Match` format, list paging, no-op saves, rate limits, audit scope, 2-minute response time | TC-COO-014, 055, 233, 234 |
| Cross-module | JOBS-Q3 (alert window ends at end-of-day time), ADMIN-Q14 (anonymised candidate never re-used), AUDIT-Q8 and AUDIT-Q13 (one audit row per request, masking of free text), GATE-Q12 and gate G-21 | TC-COO-124, 138, 156, 158, 231 |
