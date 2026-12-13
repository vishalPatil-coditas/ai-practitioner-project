# jobs — QA Test Cases

**Audience:** QA. **Level:** black-box. The jobs module has **no screen and no REST endpoint of its own**, so every case is tested through its visible effects (TA dashboard, alerts, Admin screens and audit feed, Mailpit, socket events in DevTools, health URLs, server logs) and through the API (Postman).
**Sources:** `backend/src/modules/jobs/SPEC.md` (rules `R1`-`R55`, edge cases `E-` = its section 8 table rows, acceptance `AC1`-`AC26`), root `backend/SPEC.md` section 8 (jobs catalogue) and 10.7 (retention scope), `backend/test/SPEC.md` (4.4 time-freezing, 4.7 jobs, 4.8 R15/L11), `frontend/src/features/admin/SPEC.md` (Settings, Run retention now, audit log, `AC-A-n` = its numbered acceptance list), `frontend/src/features/coordination/SPEC.md` (alerts), `requirement.md` (F-T2, F-T7, F-I1, W8, W9, D6, D16, D29, D31, D34, O23, O26), `product-decisions.md` (accepted answers: global rules R1-R12 and rows `JOBS-Q1`..`JOBS-Q15`, plus `COORD-Q8/Q9/Q12/Q17`, `SCHED-Q16`, `REPORTING-Q16`, `AUDIT-Q1`, `INVITES-Q2`, `ADMIN-Q2`).
Developers already cover the same rules with a frozen clock and `runJob(name)` (cron is **not** registered in `NODE_ENV=test`). This file is what QA does by hand in a running environment where cron **is** registered, with real waiting, real Admin settings changes and real mistakes.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/data-scope, `C` concurrency or duplicate/restart safety (needs two actors, two instances or a restart), `X` exploratory.
Trace column: `R12` = jobs module rule, `AC9` = jobs acceptance, `E-restart` = jobs edge-case row, `ROOT-8` = root jobs catalogue, `AC-A-16` = Admin frontend acceptance, `W8`/`F-T2`/`D34` = requirement IDs. **DEV** in a scenario = needs a developer or DevOps helper (DB access, restart, log access, second instance). The label does not change the expected result.

---

## 0. How to test the jobs module

### 0.1 What jobs is (in tester words)
Background workers (pg-boss, stored in the same Postgres) that do things nobody clicks. QA cannot call them directly (there is no job REST API and no job screen). The list, with the schedule (all in IST, `Asia/Kolkata`):

| Job | When | What you will see |
|---|---|---|
| `late-check` | every minute, effective on office days for visits dated today (IST) | Visit gets the **Late** flag at slot + grace minutes (visible within 2 minutes); `visit_late` alert for TA; Late chip on TA and gate screens; history event `late_flagged` by "System" |
| `passes-full-check` | every minute, effective on office days between office open time and end-of-day time | After all passes are in use for N minutes (default 15, setting `passesFullAlertMinutes`, Admin -> Settings -> "Alerts & operations", integer 1-240; clock runs from the last change of **any** pass) a **critical `passes_full` alert** to all TA/Admin; it resolves itself when a pass frees |
| `alerts-reconcile` | every minute | Repairs missing alerts (pending walk-ins, passes blocked as `not_returned`) and resolves alerts whose cause is gone |
| `daily-tick` | every minute | Dispatcher. After End-of-day time (default 19:30) on an office day, queues `eod-report`; after office open time (default 09:00) queues `morning-carryover` |
| `eod-report` | queued by daily-tick | One `eod_open_items` alert (warning, `kind=eod`, title "End of day: N open items") if anything is open; never changes visit status; once per date |
| `morning-carryover` | queued by daily-tick | One `eod_open_items` alert (`kind=carryover`, title "Carried over: N open items from earlier days") for items from **earlier days** still Inside / Stepped out / pass blocked; once per date |
| `invites-reconcile` | every 5 minutes | Sends invites that were lost (visit saved, email never queued) |
| `email-send` | event driven (visit saved, rescheduled, cancelled, resend) | The email in Mailpit; retries 3 times (30 s, 60 s, 120 s) then invite status **Failed** |
| `retention-purge` | 02:00 IST daily, **and** Admin "Run retention now" | Old candidates' personal data anonymised in place (visits that are not in a terminal state, or that hold a pass, are skipped); exactly one `retention.run` audit row per run, also with zero counts |
| `housekeeping` | 03:00 IST daily | Deletes expired sessions (>7 d), idempotency records (>24 h), import preview rows (>24 h; batches >30 d), job markers (>60 d) |

Failures are visible only as **structured log lines** (`job.failed`, `job.failed_final`, `job.dead_lettered`, `job.queue_lag`) and through `GET /api/health/ready`, which carries `jobs.queueLagSeconds` and `jobs.deadLetterCount` (spec R50-R52, R6; JOBS-Q5). There is no in-app alert and no job screen in the MVP (D17).

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **Admin**, **TA** (two TA users if possible), **Security** guard | Admin changes the settings that drive timing; TA sees alerts/late flags; Security checks what a guard may see |
| Two browser profiles (TA and Security) with DevTools open on the Network tab, filter `WS` | to watch `visit.upsert`, `alert.created`, `alert.updated`, `passes.updated` frames arrive |
| Mailpit (local inbox) | invite emails, retry results |
| **QA staging environment** with the `qa:` tooling of `product-decisions.md` R11 (`qa:run-job`, `qa:reset-job`, `qa:seed`, `qa:set-clock`, short idle-lock/session presets, mail fault-injection domains), never production | the official way for QA to trigger jobs and seed past data (see 0.4) |
| **DEV helper** with: DB read/write on the QA database, access to server logs, ability to restart the app, optionally a second app instance, a way to run `TZ=UTC` | what the `qa:` scripts do not cover (restart, kill, DB down, second instance, log search, forced handler failure) |

### 0.3 Tools
* UI: Admin `/admin/settings` (General, Passes, Retention tabs, and the "Alerts & operations" section holding `passesFullAlertMinutes`, JOBS-Q14), Admin `/admin/audit?tab=log` (log) and `?tab=tools` (Run retention now), TA dashboard (alerts, bell, toast, Late chips), TA End-of-day report, gate tablet `/gate`.
* API: Postman/Bruno, base `/api/v1`. Mutating calls need session cookie, `Origin`, `X-Requested-With: ivm`. Health is **outside** `/api/v1`: `GET /api/health`, `GET /api/health/ready`.
* Socket frames: browser DevTools, Network, WS tab.
* QA scripts (QA/staging only, `product-decisions.md` R11): `npm run qa:run-job -- <name>` runs any job now; `npm run qa:reset-job -- <name> <date>` clears the run marker (`eod:{date}`, `carryover:{date}`, retention run marker) so a once-a-day job can run again; `npm run qa:seed -- past-visits` creates old and past-dated visits and stale states; `qa:set-clock` moves IST time forward on staging.
* Logs: ask DEV for `docker logs` / CloudWatch access. Search for `job.failed`, `job.failed_final`, `job.dead_lettered`, `job.queue_lag`, `job.dead_letter_growth`.

### 0.4 Time and settings (QA cannot freeze the clock) - recipes per job
Rules of thumb for every recipe below:
* **Cron must be registered.** In `NODE_ENV=test` no cron schedule exists (R7, AC26); nothing in this file fires there. Run these cases in a QA/staging environment (`NODE_ENV` not `test`). Confirm with DEV once that cron is on (TC-JOB-170). `runJob(name)` is test-only; **the official way for QA to run a job now is `npm run qa:run-job -- <name>`, and to repeat a once-a-day job `npm run qa:reset-job -- <name> <date>`** (`product-decisions.md` R11, JOBS-Q1; QA/staging only, never production). Past-dated data: `npm run qa:seed -- past-visits`; moving IST time forward: `qa:set-clock`.
* Per-minute jobs fire on the minute (second :00 IST). Nothing may show **before** the threshold. Anything job-driven must be on screen **within 2 minutes** of its threshold (cron tick up to 60 s, processing, socket up to 3 s; R12, JOBS-Q2); the EOD alert is visible by 19:32 for the default 19:30.
* All jobs read Admin settings at each run (cache at most 60 s; JOBS-Q4, JOBS-Q13), so a setting change applies at the next run and always within a minute.
* Settings limits to respect: `graceMinutes` 0-240, `passesFullAlertMinutes` 1-240 (ADMIN-Q2), `officeOpenTime < officeCloseTime <= endOfDayTime`, `HH:mm` 24 h, `officeDays` non-empty, `retentionMonths` 1-120.

| Job | Recipe (set up, wait, where the effect shows) |
|---|---|
| `late-check` | Admin sets grace to **1**. TA creates visit with slot **now+3 min** (clock minute). T0 = slot. Nothing before T0+1 min; Late chip, `late_flagged` event and `visit_late` alert appear at the T0+1 minute tick and no later than 2 minutes after it. To skip waiting: `npm run qa:run-job -- late-check` after T0+1. Reset grace afterwards |
| `passes-full-check` | Admin sets pass pool to **2** numbers (Passes tab) and `passesFullAlertMinutes` to **2**. Set office hours to include now. Admit two Ready visits (pool full). Wait 2 min from the **last change of any pass** (the second admit; a block, unblock or pool change also restarts the clock). Critical alert shows within 2 minutes of the threshold (or run `npm run qa:run-job -- passes-full-check`). Free a pass: alert resolves within 2 min. Only on office days, between office open time and end-of-day time |
| `daily-tick` (EOD) | Admin sets `endOfDayTime` to **now+3 min** (raise `officeCloseTime` no higher than it; keep `officeOpenTime < officeCloseTime`). Leave an Inside visit, a Stepped-out visit and a blocked pass. Alert at the first tick `>=` that time (visible within 2 minutes; by 19:32 for the default 19:30), or `qa:set-clock` to move IST time forward, or `npm run qa:run-job -- daily-tick`. **One shot per date**: afterwards the marker `eod:{date}` exists; to repeat the same day run `npm run qa:reset-job -- eod <date>` (or test again tomorrow) |
| `daily-tick` (carry-over) | Needs items from **earlier days**: `npm run qa:seed -- past-visits` creates a yesterday visit still `inside` and a pass blocked since yesterday. Admin sets `officeOpenTime` to **now+3 min** (below close time). Alert (`kind=carryover`) at the first tick `>=` open time. Marker `carryover:{date}`: first tick of the day after open time writes it, so on a normal day the carry-over has **already run** when QA starts; run `npm run qa:reset-job -- morning-carryover <date>` (clears `carryover:{date}`) and then `npm run qa:run-job -- daily-tick` to repeat |
| `invites-reconcile` | DEV creates a visit with `inviteStatus=pending` and no EmailMessage (or kills the app right after a TA saves a visit, before the email is queued). Wait up to 7 min (5 min cron + 2 min age rule) or run `npm run qa:run-job -- invites-reconcile` once the message is older than 2 min. Email appears once in Mailpit |
| `email-send` retry | Save a visit with a recipient at `fail-temp.example.test` (retryable failure; `product-decisions.md` R11 mail fault-injection) and watch attempts at about +30 s, +60 s, +120 s, then **Failed**; a recipient at `fail-perm.example.test` fails permanently. Alternative: stop Mailpit (SMTP) before saving. First invite email to a normal recipient must arrive within 2 minutes of the save. Ask DEV for the env values of `EMAIL_QUEUE_RETRY_DELAY_SEC`/`EMAIL_QUEUE_RETRY_LIMIT` (test env uses 1 s) |
| `retention-purge` | Admin sets `retentionMonths` small (for example 1 or 6). `npm run qa:seed -- past-visits` seeds visits with `visitDate` older/younger than the cut-off (data table 0.5). Admin presses **Run retention now** (Data tools tab) or QA runs `npm run qa:run-job -- retention-purge`; to repeat after a run use `npm run qa:reset-job -- retention-purge <date>` where the run marker blocks a repeat. The 02:00 cron needs no waiting |
| `housekeeping` | DEV backdates rows (sessions, idempotency records, import batches, job markers) beyond the thresholds (or `npm run qa:seed -- past-visits` stale states). Run `npm run qa:run-job -- housekeeping`; no waiting for 03:00. Evidence is DB state, audit `auth.session_revoked` rows and import status |

### 0.5 Standard test data
| Code | State | How to get it |
|---|---|---|
| `J-LATE-1` | `scheduled`, slot now+3 min, grace 1 | TA creates; Admin sets grace |
| `J-LATE-2` | `scheduled`, slot now+3 min, then **arrives** (Security) at now+2 min | create, scan, arrive |
| `J-LATE-3` | `scheduled`, slot now+3 min, then TA **cancels** it at now+1 min | create, cancel |
| `J-LATE-4` | `scheduled` slot now+3 min, then TA **reschedules** it to a later time | create, reschedule |
| `J-LATE-5` | visit dated **tomorrow** with slot earlier than now+grace on that day (not yet reached) | TA creates |
| `J-POOL` | pool of 2 passes, 2 Ready visits inside | Admin settings, admit |
| `J-EOD-ITEMS` | one `inside`, one `stepped_out`, one pass `blocked` (not_returned), one `scheduled` with no arrival (all today) | gate + TA actions |
| `J-CARRY` | visit dated yesterday still `inside`, plus one pass blocked since yesterday | `npm run qa:seed -- past-visits` |
| `J-WALKIN` | one `pending_ta` unscheduled arrival | Security records |
| `J-INV-LOST` | visit with `inviteStatus=pending` and no EmailMessage | DEV |
| `J-OLD-*` | candidates with visits `visitDate` = cut-off, cut-off minus 1 day, cut-off plus 1 day (cut-off = today minus `retentionMonths`); one candidate with an old and a **newer** visit; one old visit still `inside`; one old visit in a waiting status (`scheduled`); one old visit that holds a pass; one old unscheduled arrival with name/phone/note; one old email message | `qa:seed -- past-visits` or DEV seed |
| `J-BULK` | 1 200 eligible old visits | DEV seed (script) |
| `J-HK-*` | sessions expired/revoked 8 d and 6 d ago; idempotency record 25 h and 23 h old; import batch `previewed` 25 h old; import batch 31 d and 29 d old; job marker 61 d and 59 d old | DEV backdates |

Keep a note of each visit id, the times you set, and the Admin settings values you changed (restore them after each run).

---

## 1. late-check (flag exactly at slotStart + grace, once)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-001 | UI | P1 | + | `J-LATE-1` (slot T0, grace 1). Watch TA dashboard from T0-2 min. Note the minute when the **Late** chip appears | No Late chip and no `visit_late` alert at or before T0+0:59. Chip, row update (`visit.upsert` frame) and one `visit_late` warning alert "<name> is late (slot HH:mm)" at the tick for T0+1 min, and no later than 2 minutes after that moment | ROOT-8, F-T2, D6, R73, JOBS-Q2 |
| TC-JOB-002 | UI | P1 | B | Grace = 0 (Admin), slot T0 | Flag appears at the tick for T0 itself (rule is `now >= slotStart + grace`), not at T0+1 | ROOT-8, test-SPEC 4.4 item 6 |
| TC-JOB-003 | UI | P1 | B | Grace = 15 (default), slot T0. Check at T0+14, T0+15, T0+16 | Not late at T0+14; late from the T0+15 tick; still exactly one flag at T0+16 | ROOT-8, D34 |
| TC-JOB-004 | UI+API | P1 | + | After the flag, wait 5 more minutes. Open visit history (TA) and `GET /visits/:id` | Exactly **one** `late_flagged` event with actor "System" (actorKind=system), exactly one `visit_late` alert, `lateAt` unchanged between reads | R10, R12, AC7 |
| TC-JOB-005 | UI | P1 | - | `J-LATE-2`: guard arrives the person at T0+0:30 (before slot+grace) | Never flagged Late (status is no longer `scheduled`); no `visit_late` alert, even 10 minutes later | ROOT-8 predicate |
| TC-JOB-006 | UI | P1 | - | `J-LATE-3` cancelled and `J-LATE-4` rescheduled before the threshold; watch the old and new slot | Cancelled visit never Late. Rescheduled: no flag at the old threshold; Late only relative to the **new** slot. If the visit had already been flagged Late before being rescheduled/moved later, Late is recomputed and the chip clears when it is no longer late at the new slot | ROOT-8, R64, JOBS-Q6 |
| TC-JOB-007 | UI | P1 | - | `J-LATE-5` dated tomorrow with a slot time that has passed in clock terms today | Not flagged today (job considers only visits dated today, IST, on office days) | ROOT-8, R13, R60, COORD-Q17 |
| TC-JOB-008 | UI | P2 | + | Already-Late visit: TA confirms **No-show** (button appears only when Late), then undoes it | Late flag stays; no second `late_flagged` event, no new Late alert after undo (the candidate is present) | D6, R10, R65, COORD-Q9 |
| TC-JOB-009 | UI | P2 | B | Admin **lowers** grace from 15 to 5 while a visit is 8 minutes past slot and not yet flagged (grace 15). Save | Flagged on the next minute tick without restart (every job reads settings at each run, cache at most 60 s), visible within 2 minutes of the save | R74, JOBS-Q4 |
| TC-JOB-010 | UI | P2 | B | Admin **raises** grace after a visit is already Late | Late flag is **not** removed by a settings change (raising grace never clears flags already set); only visits not yet flagged are affected | R64, JOBS-Q6 |
| TC-JOB-011 | UI | P1 | C | Create 5 visits with the **same** slot T0. Watch dashboard | All 5 get Late at the same tick; 5 `late_flagged` events, 5 alerts, one each; counters (Late count) = 5, no double count | R10, ROOT-8 |
| TC-JOB-012 | UI | P2 | + | Two TA users watch dashboards, Security watches gate list when the flag lands | All screens show the Late chip within about 3 s of each other, no refresh needed; Security sees the Late chip (text + icon) but **no** TA controls | N1, F-T2 |
| TC-JOB-013 | API | P2 | S | `GET /alerts` as TA for the new `visit_late` alert; same call as Security and without session | TA 200; Security 403; no session 401. Alert payload has no email, no full phone, no notes | L8, R54 |
| TC-JOB-014 | UI+API | P2 | + | Admin audit feed (`/admin/audit?tab=log`, source `visit_event`) for the visit | Row `late_flagged`, actor column "System", time in IST with seconds, no PII in before/after | R12, AC7, Admin UX 15 |
| TC-JOB-015 | UI | P2 | X | Slot edited (TA) to a later time **before** the threshold, then to an earlier time past the threshold | Flag follows the current slot (test spec 4.4: "late recomputed after slot edit/pull-forward"); one event per flagging; an already Late visit moved later has Late recomputed and cleared when no longer late | test-SPEC 4.4, R64, JOBS-Q6 |
| TC-JOB-016 | UI | P1 | + | TA creates a visit dated today with a slot already past by more than the grace (already late at creation), on an office day | Late chip, `late_flagged` event and `visit_late` alert appear within 2 minutes of creating the visit | SCHED-Q16, R73, JOBS-Q2 |

---

## 2. passes-full-check (15 minutes of zero free passes)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-020 | UI | P1 | + | `J-POOL` (2 passes, `passesFullAlertMinutes`=2, inside office hours). Admit the second visit at T0. Watch TA | No alert before T0+2 min. By 2 minutes after T0+2 min (the threshold): **critical** `passes_full` alert "All passes in use since HH:mm (2 of 2). Ready candidates cannot be admitted", critical toast + sound once, pinned until acknowledged | ROOT-8, F-T7, D34, AC-F-13 (coordination), R61, R73 |
| TC-JOB-021 | UI | P1 | B | Same, but free one pass at T0+1:30 (before the threshold), then refill it at T0+1:50 | Timer restarts from the latest pass state change: no alert at T0+2; alert only 2 min after the last change (episode start = `max(stateChangedAt)`) | ROOT-8 |
| TC-JOB-022 | UI | P1 | + | While the alert is open, wait 5 more minutes | Still exactly **one** unresolved `passes_full` alert (no duplicate every minute) | ROOT-8 |
| TC-JOB-023 | UI | P1 | + | Free a pass (guard exit with Pass returned) while the alert is open | Alert **auto-resolves** within about 1-2 min (state updates via `alert.updated`); toast not re-fired | ROOT-8 |
| TC-JOB-024 | UI | P1 | + | Fill again after resolution and wait the threshold | A **new** alert is raised for the new episode | ROOT-8 |
| TC-JOB-025 | UI | P2 | + | TA acknowledges the alert; pool stays full | Ack does not create a new alert and does not resolve it: an acknowledged but unresolved alert still blocks a new one (dedupe) until a pass becomes free | ROOT-8, R63, JOBS-Q3 |
| TC-JOB-026 | UI | P2 | B | Blocked pass counts as not free: 2 passes, one in use, one blocked | Counts as `freeCount=0`: alert after the threshold. Admin unblocks: resolves | ROOT-8, E8 |
| TC-JOB-027 | UI | P2 | B | Admin changes `passesFullAlertMinutes` from 15 to 2 while the pool has been full for 5 min | Alert raised on the next tick (threshold uses the current setting, read at each run; value must be an integer 1-240) | ROOT-8, R74, JOBS-Q4, ADMIN-Q2 |
| TC-JOB-028 | UI | P2 | - | Pool full **outside** office hours (set office window to a past range) | No alert. The window is office days between `officeOpenTime` and `endOfDayTime` (outside it, or on a non-office day, nothing is raised) | ROOT-8, R61, JOBS-Q3 |
| TC-JOB-029 | API | P2 | S | Pool full; Security session and TA session read counters/alerts | Security sees the "0 of N free" counter but no alerts API (403); TA/Admin both receive the alert (all TA/Admin) | F-T7, L8 |
| TC-JOB-030 | UI | P3 | X | Admin reduces pool N so that `freeCount` becomes 0 without any admit (E8) | Same rules apply; the clock starts from the pool change (last change of any pass) and the alert shows `passesFullAlertMinutes` later, within 2 minutes | E8, R62, JOBS-Q3 |
| TC-JOB-031 | UI | P1 | B | Pool full for longer than the threshold, but the time is after `endOfDayTime` (or before `officeOpenTime`) on an office day; use `qa:set-clock` or set the office times around now | No `passes_full` alert while outside the window; after the window opens (or the times are restored) the alert follows within 2 minutes | R61, JOBS-Q3 |
| TC-JOB-032 | UI | P2 | B | Pool full, `passesFullAlertMinutes`=2. At T0+1:30 TA/Admin blocks or unblocks a pass, or Admin changes the pool (a change of any pass, not only exit/admit) | Clock restarts from that change: no alert at T0+2; alert 2 minutes after the last change (within 2 more minutes) | R62, COORD-Q12, JOBS-Q3 |

---

## 3. alerts-reconcile (self-healing alerts)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-040 | UI | P1 | + | `J-WALKIN`: Security records a walk-in. DEV deletes its alert row (simulates a lost after-commit event). Wait 1-2 min | Alert for the pending walk-in is back, one only, and TA sees it (bell count +1) | ROOT-8, 1.4 loss protection |
| TC-JOB-041 | UI | P1 | + | Pass blocked as `not_returned` (guard exit "Pass NOT returned"). DEV deletes the `pass_not_returned` alert. Wait 1-2 min | Alert re-created once. A pass blocked as `lost` never gets one | ROOT-8, L8 |
| TC-JOB-042 | UI | P1 | + | TA resolves the pending walk-in (add to today / turn away). Wait 1-2 min | The walk-in alert is resolved (condition cleared); no re-creation on later ticks | ROOT-8 |
| TC-JOB-043 | UI | P1 | + | Admin unblocks the `not_returned` pass. Wait 1-2 min | `pass_not_returned` alert resolves | ROOT-8 |
| TC-JOB-044 | UI | P1 | C | Leave the system idle for 10 minutes with 1 walk-in pending and 1 blocked pass | Alert counts unchanged: still 1 + 1, no duplicates (dedupe key upserts) | R10, ROOT-8 |
| TC-JOB-045 | UI | P2 | + | TA acknowledged a walk-in alert, then reconcile runs again | Ack state kept; no new unacked alert appears | ROOT-8 (dedupeKey), R10 |
| TC-JOB-046 | UI | P2 | - | Security/Admin manually blocks a **free** pass (not an exit outcome). Wait 2-3 min for reconcile ticks | No `pass_not_returned` alert is raised or re-created by reconcile (the block was deliberate); that alert comes only from an exit/step-out with outcome "not returned" | COORD-Q7, ROOT-8 |

---

## 4. daily-tick, EOD report and morning carry-over

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-060 | UI+API | P1 | + | `J-EOD-ITEMS` (inside 1, stepped-out 1, blocked pass 1, scheduled no-arrival 1). Admin sets `endOfDayTime` = now+3 min. Wait for it | Nothing before that minute. At the first tick `>=` it, one `eod_open_items` **warning** alert titled exactly "End of day: 4 open items" (count = inside + stepped out + passes blocked + scheduled no-arrival; a pass blocked and "not returned" is counted once); `payload.kind='eod'`, `payload.date` = today (IST); visible within 2 minutes of the time (by 19:32 for the default 19:30). To avoid waiting: `qa:set-clock` or `npm run qa:run-job -- daily-tick` | AC9, R21, R26, R73, ROOT-8, L8, COORD-Q8 |
| TC-JOB-061 | API | P1 | + | Right after TC-JOB-060: `GET /reports/eod` as TA; compare lists with the alert count | Same items on demand (inside, steppedOut, passesBlocked, scheduledNoArrival); visit statuses unchanged (still Inside / Stepped out / Scheduled) - EOD never mutates status | ROOT-8, R55 |
| TC-JOB-062 | UI | P1 | C | After the alert, wait 10 more minutes with the app running | No second EOD alert (marker `eod:{date}` exists and daily-tick no longer enqueues). Dashboard shows one alert only | AC10, R22, R25 |
| TC-JOB-063 | UI | P1 | B | Admin changes `endOfDayTime` to a **later** time (for example +10 min) after today's EOD already ran | No second run today; the new time applies tomorrow | E-eod-changed, AC10 |
| TC-JOB-064 | UI | P1 | B | Before today's EOD: set `endOfDayTime` = T0+5, then at T0+2 change it to T0+8 (save) | No EOD at T0+5; exactly one at T0+8 (settings read fresh each run) | AC16, R20 |
| TC-JOB-065 | UI | P2 | B | Admin sets `endOfDayTime` **below** the current time (no marker yet today; keep `officeCloseTime <=` it) | EOD dispatched on the next tick (documented as acceptable) | E-eod-lowered, R21 |
| TC-JOB-066 | UI | P1 | + | Today has no open items at EOD time | No alert (alert only "if any"); marker `eod:{date}` still written, so no re-run later even if an item appears after. Items that become open after EOD the same day are picked up by tomorrow's carry-over (intended); Security can still close them until midnight | R25, ROOT-8, JOBS-Q7 |
| TC-JOB-067 | UI | P1 | + | `J-CARRY` (yesterday visit still inside; blocked pass since yesterday). Admin sets `officeOpenTime` = now+3 min on an office day with no `carryover:{date}` marker (`npm run qa:reset-job -- morning-carryover <date>`; seed with `npm run qa:seed -- past-visits`) | At the first tick `>=` open time (within 2 minutes): one `eod_open_items` alert titled "Carried over: N open items from earlier days" with `payload.kind='carryover'` and a count of the earlier-day items (inside + stepped out + blocked passes; **no** scheduled-no-arrival) | R21, R25, R26, ROOT-8, W8.2, COORD-Q8 |
| TC-JOB-068 | UI | P1 | B | Carry-over boundary: open time 09:00 - check at 08:59 and 09:00 (use Admin to put open time at now+2 min and watch the tick before and at it) | Not dispatched at 08:59-equivalent; dispatched once at 09:00-equivalent | AC15, R21 |
| TC-JOB-069 | UI | P2 | + | Wait 5 min after the carry-over alert | No second carry-over alert today | R25 |
| TC-JOB-070 | UI | P2 | X | Compare wording on the alert list for `kind=eod` vs `kind=carryover` | EOD alert reads "End of day: N open items"; carry-over alert reads "Carried over: N open items from earlier days"; both have type `eod_open_items` and differ by `payload.kind` and title, so the two are told apart on the alert list | R26, COORD-Q8, JOBS-Q8 |
| TC-JOB-071 | API | P1 | S | `GET /alerts` as Security / no session / TA for the EOD alert; `GET /reports/eod` as Security with `date=yesterday` | Alerts: Security 403, no session 401, TA/Admin 200. Reports EOD as Security: today only (other date 403), `scheduledNoArrival` and `carriedOver` empty. Alert payload holds counts and date only, no names | L8, ROOT-6.6, R54 |
| TC-JOB-072 | UI | P1 | C | Duplicate delivery (DEV sends two `eod-report` jobs for the same date, or kills the app mid-run and restarts) | Only **one** `eod_open_items` alert exists afterwards | AC11, R24, R41 |
| TC-JOB-073 | UI | P1 | C | DEV forces the report body to fail once (for example by making the report query fail), then lets the retry run | No half result: no marker left after the failure; the retry raises the alert; still exactly one alert | AC12, R24 |
| TC-JOB-074 | UI | P2 | + | EOD runs while a guard has the End-of-day sheet open | Sheet content unchanged by the job (job only raises an alert); TA sees the alert live (`alert.created` frame) | ROOT-8, R14 |
| TC-JOB-075 | UI+API | P1 | + | Pass blocked as `not_returned` today (`J-EOD-ITEMS`). Check the EOD alert count today; the next office morning (`qa:seed`/`qa:set-clock`) check the carry-over alert; then Admin unblocks the pass and run the next carry-over | Counted once in today's EOD alert; counted once in the next mornings' carry-over alert(s) while still blocked, never twice within the same alert; after unblock it is not counted | R26, REPORTING-Q16, JOBS-Q8 |
| TC-JOB-076 | UI | P1 | B | Default settings (`endOfDayTime` 19:30, office day) with open items. Note when the EOD alert appears on the TA screen | EOD alert visible by 19:32 at the latest (cron tick at most 60 s + processing + socket at most 3 s) | R73, JOBS-Q2, PD-R12 |
| TC-JOB-077 | UI | P2 | + | Move `endOfDayTime` with Admin settings (two different times in a row, before EOD has run) and observe when the EOD alert arrives each time | Each change applies within a minute (settings read at each run, cache at most 60 s); one EOD alert in total for the date | R74, JOBS-Q4, JOBS-Q13 |

---

## 5. Office-day rules (Sunday and friends)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-080 | UI | P1 | + | On a real Sunday (or Admin removes **today's weekday** from `officeDays` in Settings) with no markers, `endOfDayTime` and `officeOpenTime` already passed | No EOD alert and no carry-over alert, even after 5 minutes | AC14, R21 |
| TC-JOB-081 | UI | P1 | + | Restore today's weekday in `officeDays`, save | On the next tick the missed carry-over/EOD (if no marker and time already past) are dispatched | R20, R21 |
| TC-JOB-082 | UI | P1 | + | Saturday open items are not alerted on Sunday; check Monday morning (or simulate by DEV with markers) | Monday's carry-over includes Saturday's still-open items | E-sunday, W8.2 |
| TC-JOB-083 | API | P2 | B | `officeDays` boundaries via `PUT /admin/settings`: empty array, `[0]`, `[8]`, duplicates `[1,1]`, `[7]` only | Empty/duplicate/out-of-range rejected 422 (non-empty unique ISO weekdays 1-7); `[7]` accepted | Admin spec settingsSchema |
| TC-JOB-084 | UI | P2 | X | Non-office day: does `late-check` / `passes-full-check` still run? Create a visit dated today (non-office day) with a passed slot | Not flagged: `late-check` evaluates only office days, and `passes-full-check` raises no alert either; no crash, no `visit_late` alert, no `late_flagged` event | R60, R61, JOBS-Q9, COORD-Q17 |
| TC-JOB-085 | API | P2 | S | `PUT /admin/settings` changing `officeDays`/times as TA, Security and without session | 403 / 403 / 401; nothing changes | ROOT-10.2 |

---

## 6. Invites: email-send and invites-reconcile

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-100 | UI | P1 | + | TA creates a visit with a valid email. Watch Mailpit and the visit's invite status | One email with inline QR, in Mailpit within 2 minutes of saving the visit; status goes Pending -> Sent (live via `invite.status_changed`); exactly 1 email | F-I1, ROOT-8, R73, PD-R12 |
| TC-JOB-101 | UI | P1 | - | Stop SMTP (Mailpit) then save a visit. Watch status and clock | Status stays pending/sending, retries at about +30 s, +60 s, +120 s (3 retries, backoff x2); then **Failed** (TA badge, live update, generic text "Send failed. Will retry." while retrying). `job.failed` logs with `willRetry=true`, last one `job.failed_final`. Repeat with a recipient at `fail-temp.example.test` (R11 fault-injection) instead of stopping SMTP | AC21, AC24, R4, R50, D31, R72, INVITES-Q2 |
| TC-JOB-102 | UI | P1 | + | Same, but start Mailpit again after the first retry | Email arrives on a later attempt; status Sent; exactly **one** email, no duplicates | R10, ROOT-8 |
| TC-JOB-103 | UI | P1 | + | After final failure, restore SMTP and use TA **Resend** | New email sent once; status Sent; no automatic re-send of the old failed message | F-I1 |
| TC-JOB-104 | UI | P2 | B | Bulk: import 100 visits (valid emails) | All 100 emails delivered, none lost, none duplicated (Mailpit count 100); sending spread by the per-second limit (about 10/s); a 100-row import is fully sent within 10 minutes | ROOT-8 (`SES_MAX_SEND_RATE`), R4, R73, PD-R12 |
| TC-JOB-105 | UI | P2 | + | Reschedule, edit-with-notify and cancel one visit | One matching email per action (updated invite / cancellation), no duplicates | ROOT-8 |
| TC-JOB-106 | UI | P1 | + | `J-INV-LOST` (DEV). Wait up to 7 minutes | Invite is sent by `invites-reconcile`: one email, status Sent | ROOT-8, 1.4 |
| TC-JOB-107 | UI | P1 | - | A visit whose invite was queued less than 2 minutes ago (SMTP slow/down) at the 5-minute tick; and a visit already Sent | Reconcile does not queue a second email for either (check Mailpit count) | ROOT-8 predicate |
| TC-JOB-108 | UI | P2 | C | Stop the app (DEV) right after a TA saves a visit, wait 3 min, start the app | Within about 7 minutes of restart the invite goes out once | E-restart, ROOT-8 |
| TC-JOB-109 | UI | P2 | X | Email job waiting in the queue longer than 5 min (DEV pauses the email worker or holds the queue for 6+ min) | `job.queue_lag` logged within 60 s; `GET /api/health/ready` stays 200 with `jobs.queueLagSeconds` above 300 shown as a non-failing detail | AC22, R52, R6, JOBS-Q5 |
| TC-JOB-110 | API | P1 | S | Read email logs/Mailpit and server logs for a sent and a failed invite | Logs contain job name, id, attempt, no recipient address, no name, no QR token (PII-free payload and messages) | R11, R54, AC23 |
| TC-JOB-111 | UI | P2 | - | Save a visit with a recipient at `fail-perm.example.test` (permanent failure, R11 mail fault-injection) | Invite ends **Failed** with no retry cycle; TA sees only the generic "Send failed permanently."; provider error text is visible to Admin and in logs only; `job.failed*` logs carry no recipient address | R72, INVITES-Q2, INVITES-Q14, R54 |

---

## 7. retention-purge (manual run and 02:00 cron)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-120 | UI | P1 | + | Admin `/admin/audit?tab=tools`, **Run retention now**; type `ANONYMISE`, confirm | One `POST /admin/retention/run` sent; toast "Retention job queued" with the `jobId` and a link to the audit log filtered to `retention.run` | AC-A-16, Admin UX 13 |
| TC-JOB-121 | API | P1 | + | `POST /admin/retention/run` as Admin | 202 `{data:{queued:true, jobId}}`; request does not wait for the work | R30, root 6.6 |
| TC-JOB-122 | UI | P1 | + | `J-OLD-*` with `retentionMonths`=6. Run retention. Open the three boundary candidates | Visit dated **cut-off minus 1 day** anonymised; visit **exactly on the cut-off date** and cut-off plus 1 day kept (rule `visitDate < today - retentionMonths`, strict). Anonymised: candidate name "Anonymised", email/phone empty, notes and QR token cleared; statuses, times, requirement and pass numbers kept | ROOT-8, ROOT-10.7, D16, W9 |
| TC-JOB-123 | UI | P1 | + | Check the whole scope after the run: candidate, visit notes, history reasons, contact notes, email messages (address, subject, last error), unscheduled arrival (name, phone, note), import batch rows | All listed personal fields cleared; `AuditLog` rows untouched; unscheduled/emailed records of other (young) candidates untouched | ROOT-10.7, R30 |
| TC-JOB-124 | UI | P1 | + | Dashboard and Reports metrics (totals, no-show rate, avg wait, peak passes) for a range covering the purged visits, **before and after** the run | Identical numbers (aggregates and timings kept); only names show "Anonymised" | D16, N8, ROOT-10.7 |
| TC-JOB-125 | UI | P1 | + | Candidate with an old visit and a **newer** non-anonymised visit | Old visit data anonymised, but the **candidate** record keeps its name/phone/email (only anonymised when no newer non-anonymised visit) | ROOT-10.7 |
| TC-JOB-126 | UI | P2 | B | Old visit that is still `inside`/`stepped_out`, or an old pass still held | Skipped: the visit is **not** anonymised (name/phone/notes intact) and is listed in the run summary (counts per reason and visit ids, in the `retention.run` audit meta and the job log); a later run anonymises it once it is terminal and no longer holds a pass | R30, R34, JOBS-Q10 |
| TC-JOB-127 | UI | P1 | + | Open the audit log (`action=retention.run`) after the run | Exactly **one** `retention.run` row with counts per entity (visits, candidates, events, notes, emails, walk-ins) and the skipped summary, time in IST; `meta` holds only allow-listed non-personal data. Actor: the Admin who clicked for a manual run (`requestedById`), "System" for the 02:00 cron run | AC19, ROOT-8, R35, R36, JOBS-Q11, AUDIT-Q1 |
| TC-JOB-128 | UI | P1 | C | Run retention a second time immediately | Nothing more is anonymised, aggregates unchanged; a **second** `retention.run` audit row with zero counts is written (one row per executed run, even with zero counts) | AC19, R10, R36, JOBS-Q12 |
| TC-JOB-129 | UI+API | P1 | + | Scan the QR of an anonymised visit on the gate; search the old name/phone | Scan gives the "QR not recognised" result (`QR_UNKNOWN`: an anonymised visit has no token, GATE-Q3); search never matches the old person | gate TC-G-016/027, ROOT-10.7 |
| TC-JOB-130 | UI | P1 | + | `J-BULK` 1 200 eligible visits. Run retention and watch the app meanwhile (open dashboard, scan, admit) | Job finishes without errors (batches of 500, so 3 batches); counts in the audit row add up to the seeded 1 200; the app stays usable; no timeout/`job.failed` | AC19, R30 |
| TC-JOB-131 | API | P1 | C | Two Admins (or one double-click) press **Run retention now** while the first job is still queued/active (large `J-BULK` set) | Both answer 202 (within the limit of 2 per minute per user); both carry the **same** `jobId`; only one run happens, only one `retention.run` row | AC18, R30, L11, PD-R6 |
| TC-JOB-132 | UI | P3 | C | Press **Run retention now** shortly before 02:00 IST so it overlaps the cron run (DEV helps with timing/large data) | Cron and manual runs collapse into one job (shared key `retention-purge`); one audit row | R30, L11 |
| TC-JOB-133 | UI | P1 | - | Admin settings form dirty (unsaved change). Look at the **Run retention now** button | Disabled with tooltip "Save your settings first" (job uses the saved value) | Admin UX 13 |
| TC-JOB-134 | UI | P1 | - | Confirmation: type `anonymise` (lowercase), `ANONYMISE ` (space), nothing, cancel | Only exact `ANONYMISE` enables confirm (exact text in the Admin UI); cancel sends nothing | AC-A-16 |
| TC-JOB-135 | API | P1 | S | `POST /admin/retention/run` as no session, TA, Security; as Admin without `X-Requested-With` or with a foreign `Origin` | 401 / 403 / 403 / 403 / 403; no job queued; no audit row | ROOT-10.2, N6 |
| TC-JOB-136 | API | P2 | S | Inspect the 202 response and error responses | Only `queued` and `jobId`; no counts, names or candidate data | R11, G-24 analogy |
| TC-JOB-137 | UI | P2 | B | `retentionMonths` at 1, 6, 120; try 0 and 121 in the form and via `PUT /admin/settings` | 1 and 120 accepted; 0 / 121 blocked (field error; API 422); cut-off moves accordingly on the next run | R14, AC-A-18 |
| TC-JOB-138 | UI | P2 | + | Run retention with **nothing** eligible | Completes; exactly one `retention.run` audit row with zero counts; no error | R14 (no-op is success), R36, JOBS-Q12, AUDIT-Q1 |
| TC-JOB-139 | UI | P1 | + | Mixed data via `npm run qa:seed -- past-visits`: old visit in `inside`, old visit in `stepped_out`, old visit still `scheduled`, old visit holding a pass, plus old terminal visits. Run `npm run qa:run-job -- retention-purge` | Only the terminal visits that hold no pass are anonymised; the four live/pass-holding visits stay intact and appear in the run summary; counts in the single `retention.run` row add up (anonymised + skipped = eligible by date) | R34, R36, JOBS-Q10, PD-R11 |

---

## 8. housekeeping (03:00 IST)

All cases here are **DEV-assisted** (backdating rows, enqueueing the 03:00 job). Evidence is DB state plus the visible effects listed.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-140 | API | P1 | + | `J-HK-*`: run housekeeping | Sessions expired/revoked **more than 7 days** ago are gone, 6-day-old ones stay; idempotency records > 24 h gone, 23 h stay; `JobExecution` > 60 d gone, 59 d stay | AC20, R32 |
| TC-JOB-141 | UI | P1 | + | Import batch still `previewed` 25 h old; batch 31 d old; batch 29 d old | The 25 h batch has its rows removed and shows status **expired** (cannot be committed); 31 d batch deleted; 29 d batch still exists | R32 |
| TC-JOB-142 | UI | P2 | + | Sessions that expired (not logged out) in the cleanup set | Audit rows `auth.session_revoked` appear for expiry (visible in Admin audit log); no row for already-revoked sessions twice | ROOT-8 |
| TC-JOB-143 | UI | P1 | - | **Active** data safety: a live Security session, today's idempotency record, a fresh import preview, today's `JobExecution` marker | None deleted; users stay logged in, today's EOD/carry-over not re-run | R32 |
| TC-JOB-144 | API | P1 | C | DEV makes one task fail (for example by locking its table) | The other tasks still delete their rows; job logs `job.failed` and retries once (`retryLimit 1`); per-task counts logged | AC20, R32, E-hk |
| TC-JOB-145 | API | P2 | C | Run housekeeping twice in a row | Second run deletes nothing more; no errors | R10 |
| TC-JOB-146 | API | P2 | S | Check housekeeping log lines | Counts only; no session ids, tokens, user names | R54 |

---

## 9. Restart, duplicate-run and multi-instance safety (DEV-assisted)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-160 | API | P1 | C | Stop the app 10 minutes while a visit crosses its Late threshold; start the app | On restart the visit is flagged by the first run; **one** `late_flagged` event; not ten queued runs (at most one queued `late-check`) | AC17, E-down10 |
| TC-JOB-161 | UI | P1 | C | App down across today's EOD time (EOD never ran), restart later the **same** day | `daily-tick` dispatches EOD once; one alert; no duplicates after more minutes | AC13, R22, E-down-eod |
| TC-JOB-162 | UI | P1 | C | App down from before EOD until after midnight, restart next day | No EOD for the missed day; next office morning the carry-over alert lists the old items | R22, E-down-midnight, W8.2 |
| TC-JOB-163 | API | P1 | C | `SIGTERM` the app while `retention-purge` on `J-BULK` is running | Process waits up to 30 s for the handler, then exits; after restart the unfinished job is retried and completes; end state same as one clean run (counts correct, exactly **one** `retention.run` row: the retry of the same job does not write a second row) | AC5, R5, R36, JOBS-Q12 |
| TC-JOB-164 | API | P1 | C | Two app instances on one database (production mode). Create 5 visits sharing one slot | Each job runs once per slot: 5 `late_flagged` events, 5 alerts, no doubles; one EOD alert; one email per invite | AC8, R40 |
| TC-JOB-165 | UI | P2 | C | Same two-instance setup: Admin changes `endOfDayTime` on instance A, EOD time reached | Instance B may use cached settings for at most 60 s (settings cache TTL); acceptable, since the MVP is single-instance. EOD still fires once, within a minute of the change taking effect | R42, R74, JOBS-Q13 |
| TC-JOB-171 | API | P1 | + | On QA staging run `npm run qa:run-job -- late-check` (and `-- daily-tick`, `-- housekeeping`) | Each job executes immediately once through the job wrapper (system actor, normal logs); cron stays registered; effects identical to a scheduled run | R70, JOBS-Q1, PD-R11 |
| TC-JOB-172 | API | P1 | + | After EOD ran today, run `npm run qa:reset-job -- eod <today>`, then `npm run qa:run-job -- daily-tick` | The marker `eod:{today}` is removed and EOD is dispatched again once and writes a new marker; other days' markers untouched | R71, JOBS-Q1, PD-R11 |
| TC-JOB-173 | API | P1 | S | Try `qa:run-job` / `qa:reset-job` with `NODE_ENV=production` (DEV, on a production-like build; never on real production) | Both scripts refuse to run with a clear error; nothing executed or deleted | R70, R71, PD-R11 |
| TC-JOB-166 | API | P2 | + | Start the app with Postgres briefly unreachable, then reachable | App recovers without manual action; jobs resume; no lost rows | AC6, E-pg-down |
| TC-JOB-167 | UI | P2 | C | Kill the app (no graceful stop) during an `email-send` | After restart the email is sent once (job expires and retries); no double email | E-expire, R10, R41 |
| TC-JOB-168 | API | P3 | C | Start two instances at the same moment | Both boot; no error about schema migration or schedules; one schedule per job | E-two-start, R3 |
| TC-JOB-169 | API | P2 | - | Boot a build where a scheduled job has no handler (DEV test build) | App refuses to start with a clear error | AC2, R3 |
| TC-JOB-170 | API | P1 | + | Ask DEV to show the stored schedules in this environment | Seven schedules with the crons in the table (0.1) and `tz=Asia/Kolkata`; none in `NODE_ENV=test`; no stale unknown schedule after a deploy that removed one | AC1, AC3, R3, R44, R7 |

---

## 10. Failure visibility and health

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-180 | API | P1 | + | `GET /api/health` and `GET /api/health/ready` without a session | 200 for both; ready includes the pg-boss check with non-failing details `jobs.queueLagSeconds` (number, 0 when no job waits) and `jobs.deadLetterCount` (number); public | AC1, AC33, R6, root 6.6, JOBS-Q5 |
| TC-JOB-181 | API | P1 | - | `GET /api/v1/health` | 404 (health lives outside `/api/v1`) | R5 (resolution), test-SPEC e2e |
| TC-JOB-182 | API | P1 | - | DEV stops Postgres for 1 minute, then starts it | `/api/health/ready` 503 meanwhile; back to 200 without restart; per-minute jobs resume | AC6, R6 |
| TC-JOB-183 | API | P1 | - | DEV makes a handler always fail (test build) | Each attempt logs `job.failed` (warn, fields job name, id, attempt, willRetry, duration, error); last logs `job.failed_final` (error); the job lands in the dead-letter queue and `job.dead_lettered` is logged **once** and never re-queued | AC21, R50, R51 |
| TC-JOB-184 | UI | P2 | - | During a failing job, look at TA/Admin screens | No alert or banner for job failure (no `AlertType`; only logs/health). Business screens keep working | R50, D17 |
| TC-JOB-185 | API | P1 | S | Search all `job.*` log lines and the health response for candidate email, name, phone, QR token, cookie, DB connection string | None present | AC23, R11, R54 |
| TC-JOB-186 | UI | P2 | - | Failed `eod-report` (DEV) | No proactive alert that day; the same content is still available at `GET /reports/eod`; next morning's carry-over alerts open items | R55 |
| TC-JOB-187 | API | P2 | - | Logs of a queue backed up > 5 min and of dead-letter growth | `job.queue_lag` (warn) within 60 s; `job.dead_letter_growth` when count increases | AC22, R52 |
| TC-JOB-189 | API | P2 | + | Make a job dead-letter (DEV, test build) and read `GET /api/health/ready` before and after | `jobs.deadLetterCount` rises by 1 and stays non-failing (readiness still 200); `job.dead_letter_growth` is logged; no job screen or in-app alert shows it (MVP) | R6, R52, JOBS-Q5 |
| TC-JOB-188 | API | P2 | S | Health response shape | No stack traces, hostnames or credentials in either health body, also when 503 | G-24 analogy, R54 |

---

## 11. Roles, security, data scope (all routes touched by jobs)

The module owns no route. These are the routes through which job effects are visible or triggered.

| Route | No session | Admin | TA | Security |
|---|---|---|---|---|
| `POST /admin/retention/run` | 401 | 202 | 403 | 403 |
| `GET /api/health`, `GET /api/health/ready` | 200 | 200 | 200 | 200 |
| `GET /alerts`, `GET /alerts/summary`, `POST /alerts/:id/ack` | 401 | allowed | allowed | 403 |
| `GET /reports/eod` | 401 | any date | any date | today only; other date 403 |
| `GET /admin/audit` (retention.run, auth.session_revoked, system events) | 401 | allowed | 403 | 403 |
| `PUT /admin/settings` (drives timing) | 401 | allowed | 403 | 403 |

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-200 | API | P1 | S | Call every route in the matrix above with each role (and no session) | Statuses exactly as in the table; 403 bodies carry no data | root 6.6, RBAC |
| TC-JOB-201 | API | P1 | S | Call `/jobs`, `/api/v1/jobs`, `/api/v1/queues`, `/admin/jobs`, `/api/v1/pgboss` as Admin | 404 (no job API exists; no list/cancel/replay) | Out of scope |
| TC-JOB-202 | API | P1 | S | `POST /admin/retention/run` with body junk (extra fields `trigger`, `requestedById`, `date`, array, huge JSON) as Admin | Extra body keys (`trigger`, `requestedById`, `date`) -> 422 `VALIDATION_ERROR` (strict body, PD-R2), nothing queued; an empty/missing body is treated as `{}` and gives 202; array or huge JSON gives a clean 4xx, never 500; `requestedById` always comes from the session | R11, R30, PD-R2, JOBS-Q11 |
| TC-JOB-203 | API | P1 | S | Alerts and event payloads created by jobs (`visit_late`, `passes_full`, `eod_open_items`, `pass_not_returned`) read as TA | Ids and counts only plus read-time projections (name/phone last 4 for TA/Admin); no email, no full phone, no notes | L8, R54 |
| TC-JOB-204 | API | P1 | S | Security socket/room: watch WS frames on the gate tablet while jobs fire | Security gets visit and passes frames for today but never `alert.*` or staff-only events | realtime scope |
| TC-JOB-205 | UI | P1 | S | Security opens the Admin tools URL (`/admin/audit?tab=tools`) | Redirected/blocked; no retention button | UX role rules |
| TC-JOB-206 | UI | P2 | S | Admin session expires (or idle) then presses Run retention | 401 -> login; nothing queued; no job after re-login unless pressed again | ROOT-10.1 |
| TC-JOB-207 | API | P2 | S | Replay a captured `POST /admin/retention/run` with the same `Idempotency-Key` | Replayed response (same `jobId`), one job | G-20 analogy, root 6.7 |
| TC-JOB-208 | API | P1 | S | One Admin calls `POST /admin/retention/run` 3 times within one minute | First two answer 202 (same `jobId` while the job is still queued/active); the third answers 429 `RATE_LIMITED` with `Retry-After`; no extra job and **no** audit row for the 429 | R30, PD-R6, PD-R7 |

---

## 12. IST midnight, timezone and timing

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-JOB-220 | UI | P1 | B | Leave the app running across 23:59 -> 00:01 IST on an office day (or move IST time to just before midnight with `qa:set-clock`). Watch alerts and flags | No EOD or carry-over fires at midnight; markers use the **IST** date (new `eod:{date}`/`carryover:{date}` for the new day); no duplicate alerts; dashboards roll to the new day | R13, E-midnight, N10 |
| TC-JOB-221 | UI | P1 | + | DEV runs the app with `TZ=UTC` on the host; run TC-JOB-060 and TC-JOB-067 | Same results; `payload.date` of the alerts equals the **IST** date, also between 18:30 UTC and 00:00 UTC | N10, R13 |
| TC-JOB-222 | UI | P1 | B | Around 18:30-19:00 UTC (= 00:00-00:30 IST): visit with slot 00:10 IST today; weekday check on a Sunday/Monday boundary | Visit's date is the IST date; Late flag at 00:10 + grace IST; office-day decision uses the IST weekday (Sunday 00:00 IST is already Sunday) | test-SPEC 4.4 item 6, R13 |
| TC-JOB-223 | UI | P2 | B | Slot at 23:50 IST with grace 15: threshold is past midnight. Leave until 00:10 | Never flagged: a threshold that falls after midnight does not flag; the visit is handled by end-of-day and the next morning's carry-over | ROOT-8, R60, JOBS-Q9, COORD-Q17 |
| TC-JOB-224 | UI | P2 | - | At **05:30 IST** (= 00:00 UTC) on an office day | Nothing job-related changes (no EOD/carry-over duplicate, no date flip) | N10 |
| TC-JOB-225 | UI | P2 | + | Change the tablet/PC timezone to UTC/US and repeat TC-JOB-001 | Late flag still at slot + grace in IST; tablet timezone irrelevant | N10 |
| TC-JOB-226 | UI | P3 | X | Daylight/clock drift: ask DEV to move the **server** clock +5 minutes and back | No duplicates after correction (markers and dedupe keys hold); no missing EOD that day | R10, R13 |
| TC-JOB-227 | UI | P2 | + | Use `qa:set-clock` to move IST time forward to just before `endOfDayTime` on an office day, then past it | EOD alert appears within 2 minutes after the time is passed, without real waiting; markers use the moved IST date | R72, R73, PD-R11 |

---

## 13. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Silent night."** Leave a QA environment running 24 h with real data across 02:00, 03:00, 09:00, 19:30 and midnight. In the morning check: one `retention.run` row, one carry-over alert, one EOD alert yesterday, no duplicate late flags, no `job.failed` in logs.
2. **"Admin plays with the clock."** Change `endOfDayTime`, `officeOpenTime`, `officeDays`, grace, `passesFullAlertMinutes` repeatedly (earlier, later, past, Sunday) and predict each job's reaction before looking. Note every prediction that was wrong.
3. **"Alert noise."** Create late, walk-in, pass-blocked, pool-full and EOD conditions together; check TA alert list for duplicates, missing, stale or never-resolving alerts over 30 minutes.
4. **"Dead email."** Break SMTP, save visits, cancel some of them while failing, restore SMTP at odd moments; check each visit ends with exactly one right email or a clear Failed status.
5. **"Retention nerves."** Run retention on mixed data (old inside visit, candidate with old+new visit, same phone different candidate, old walk-in); compare every report before and after; try to find a personal field that survived or an aggregate that moved.
6. **"Kill it."** Kill the app at random moments during retention, EOD, email sending and late flagging; restart; look for duplicates, lost work, stuck markers.
7. **"Two of everything."** Two TA users, two Admins, two app instances (if available): same buttons and conditions simultaneously.

---

## 14. Traceability (acceptance -> test cases)

| Spec | Test cases |
|---|---|
| AC1, AC2, AC3 (boot, schedules, missing handler, unknown schedule) | TC-JOB-169, 170, 180 (DEV for schedule inspection) |
| AC4 (enqueue before start) | developer-only (service-level) |
| AC5 (graceful stop) | TC-JOB-163 |
| AC6 (DB down, health 503, auto recovery) | TC-JOB-166, 182 |
| AC7 (system actor, `job:{name}:{id}`) | TC-JOB-004, 014 (`requestId` format is developer-only) |
| AC8 (two instances) | TC-JOB-164 |
| AC9-AC10 (EOD dispatch, marker) | TC-JOB-060, 062, 063 |
| AC11-AC12 (duplicate delivery, rollback on failure) | TC-JOB-072, 073 |
| AC13 (catch-up same day) | TC-JOB-161, 162 |
| AC14 (Sunday) | TC-JOB-080..082 |
| AC15 (open time boundary) | TC-JOB-067, 068 |
| AC16 (settings change before EOD) | TC-JOB-064 |
| AC17 (no backlog after downtime) | TC-JOB-160 |
| AC18 (manual retention with a job already queued) | TC-JOB-131, 132 |
| AC19 (retention batches, audit, rerun) | TC-JOB-122..130 |
| AC20 (housekeeping thresholds, isolated failure) | TC-JOB-140..145 |
| AC21 (failed/final/dead-letter logs) | TC-JOB-101, 183 |
| AC22 (queue lag) | TC-JOB-109, 187 |
| AC23 (no PII in logs/payloads) | TC-JOB-110, 146, 185, 188 |
| AC24 (email-send options) | TC-JOB-101 (retry timing) |
| AC25, AC26 (fake clock, `runJob`, test mode) | developer-only (frozen-clock integration tests, `runJob` outside test mode throws); QA only confirms cron on in non-test env (TC-JOB-170) and uses `qa:run-job` on staging (TC-JOB-171) |
| R1, R2, R4 (pool size, registration order, queue defaults), R43 (no leader flags) | developer-only (infrastructure, layering lint, DB constraint tests) |
| R10-R14 (idempotent handlers, id-only payloads, system actor, clock) | TC-JOB-004, 044, 072, 110, 167 |
| Late-check rules (ROOT-8, F-T2, D6; R60, R64, R65) | TC-JOB-001..016 |
| Passes-full rules (ROOT-8, F-T7, D34; R61-R63) | TC-JOB-020..032 |
| Alerts-reconcile (ROOT-8) | TC-JOB-040..046 |
| W8 (EOD / carry-over; R25, R26) | TC-JOB-060..077 |
| W9, D16, O7/O17 (retention; R34-R36) | TC-JOB-120..139, 208 |
| F-I1, D31, O20 (invites) | TC-JOB-100..111 |
| N5, N10, N11, O23, O26 | TC-JOB-160..173, 180..189, 220..227; N11 backups = DevOps check, not QA |
| R70-R72 (QA tooling), R73 (2-minute target), R74 (settings freshness) | TC-JOB-171..173, 227; TC-JOB-001, 016, 020, 076, 100, 104; TC-JOB-009, 027, 064, 077, 165 |
| AC27-AC33 (new acceptance) | TC-JOB-171..173 (AC27); TC-JOB-016, 007, 084, 223 (AC28); TC-JOB-020, 025, 031, 032 (AC29); TC-JOB-010, 015 (AC30); TC-JOB-060, 067, 075 (AC31); TC-JOB-126, 127, 128, 138, 139, 163 (AC32); TC-JOB-180, 189 (AC33) |
| Admin frontend AC 13, 16, 18, 23 | TC-JOB-120, 133, 134, 137 |
| Edge cases (jobs section 8) | down 10 min: 160; down across 19:30: 161; across midnight: 162; EOD time changed: 063..065; Sunday: 080; manual vs 02:00: 131/132; expiry: 167; two instances start: 168; missing handler: 169; Postgres down: 166, 182; housekeeping task failure: 144 |

---

## 15. Resolved decisions

All questions raised while writing these cases were answered by the product owner in `product-decisions.md` (section 11 "Jobs", plus the global rules and the cited rows of other modules). The decisions are final; the expected results above already use them.

| ID | Decision | Affected cases |
|---|---|---|
| JOBS-Q1 | Official QA way to trigger jobs on QA staging (never production): `npm run qa:run-job -- <name>` and `npm run qa:reset-job -- <name> <date>` (global rule R11), plus `qa:seed`, `qa:set-clock`, short-TTL presets, mail fault-injection domains | 0.3, 0.4 recipes, TC-JOB-060..073, 106, 120..145, 171, 172, 173, 227 |
| JOBS-Q2 | Anything job-driven is on screen within 2 minutes of its threshold (rule R12); the EOD result is visible by 19:32 | TC-JOB-001..003, 016, 020, 060, 076, 100 |
| JOBS-Q3 | `passes-full-check` runs on office days between `officeOpenTime` and `endOfDayTime`; an acknowledged but unresolved alert still blocks a new one; the clock runs from the last change of any pass (COORD-Q12) | TC-JOB-020, 021, 025, 028, 030, 031, 032 |
| JOBS-Q4 | Every job reads settings fresh at each run (settings cache at most 60 s) | TC-JOB-009, 027, 064, 077 |
| JOBS-Q5 | Failures are visible in logs and in `/api/health/ready` as `jobs.queueLagSeconds` and `jobs.deadLetterCount`; no job UI in the MVP | TC-JOB-109, 180, 183, 184, 187, 189 |
| JOBS-Q6 | Moving a slot later (edit, pull-forward, reschedule) recomputes Late and clears it if no longer late; raising grace does not clear flags already set | TC-JOB-006, 010, 015 |
| JOBS-Q7 | EOD with zero open items: no alert, marker still written; items that open after EOD are picked up by the next morning's carry-over | TC-JOB-066 |
| JOBS-Q8 | Per COORD-Q8: EOD "End of day: N open items", carry-over "Carried over: N open items from earlier days", same type `eod_open_items`, different `kind` and title | TC-JOB-060, 067, 070, 075 |
| JOBS-Q9 | Per COORD-Q17: late evaluated only on office days and only for today's IST date; a threshold after midnight never flags | TC-JOB-007, 084, 223 |
| JOBS-Q10 | Retention skips visits that are not terminal (`inside`, `stepped_out`, waiting) or that hold a pass, and lists them in the run summary | TC-JOB-126, 139 |
| JOBS-Q11 | Manual retention run: the actor is the Admin who clicked (`requestedById`); cron run: System | TC-JOB-127, 202 |
| JOBS-Q12 | One `retention.run` audit row per executed run, also with zero counts; a retry after a crash does not write a second row | TC-JOB-127, 128, 138, 163 |
| JOBS-Q13 | Settings cache TTL at most 60 s; an EOD-time change takes effect within a minute; the MVP is single-instance | TC-JOB-077, 165 |
| JOBS-Q14 | `passesFullAlertMinutes` is edited in Admin -> Settings -> "Alerts & operations" (integer 1-240, default 15) | 0.1, 0.3, TC-JOB-020..027 recipes |
| JOBS-Q15 | Per R12: first invite email within 2 minutes of saving; a 100-row import fully sent within 10 minutes | TC-JOB-100, 104 |
| Other rows used | R2 strict body and R6 rate limit 2/min on manual retention (TC-JOB-202, 208); COORD-Q7 manual block raises no `pass_not_returned` alert (TC-JOB-046); COORD-Q9 undo no-show keeps Late chip, no new alert (TC-JOB-008); REPORTING-Q16 blocked-pass counting (TC-JOB-075); AUDIT-Q1 retention audit meta (TC-JOB-127); INVITES-Q2, Q14 fail domains and generic TA text (TC-JOB-101, 111); GATE-Q3 `QR_UNKNOWN` (TC-JOB-129); ADMIN-Q2 range 1-240 (TC-JOB-027) | as listed |