# admin — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (Admin console: `/admin/settings`, `/admin/audit?tab=tools`) and API.
**Sources:** `backend/src/modules/admin/SPEC.md` (rules `A-n` = §5 rules 1-20, `AC-A-n` = §9 acceptance, `EC-n` = §8 edge cases), `frontend/src/features/admin/SPEC.md` (UX rules `UX n` = §8, `AC-F-n` = §10), `backend/test/SPEC.md` (§4.2, §4.8 R13/R14/L5), root `backend/SPEC.md` (error codes, routes), `product-decisions.md` (accepted 2026-12-13: global rules R1-R12 and `ADMIN-Q1`..`ADMIN-Q15`; rules `A-21`..`A-24` and `AC-A-20`..`AC-A-26` are the new SPEC rules/acceptance).
**Not covered here:** user management (users file) and viewing/filtering the audit feed (audit file). The audit feed is used below only as an **oracle** to confirm that an Admin action wrote its audit row.
Developers already cover the same rules with unit and integration tests (frozen clock, Testcontainers, 50-iteration races, layering lint). This file is what QA does by hand, with real roles, two browsers and real mistakes.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/data-scope, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `A-5` = backend rule, `AC-A-3` = backend acceptance, `EC-4` = backend edge case, `UX 8` / `AC-F-6` = frontend rule / acceptance, `R14` / `L5` = binding resolution.

---

## 0. How to test the admin module

### 0.1 What admin is (in tester words)
The Admin-only control surface. It has **no screen of its own for most things** except the Admin console. In scope here:
* **Settings** (`/admin/settings`, tabs General, Passes, Invite email, Retention): pass pool (list of pass numbers, N = how many), grace minutes (when a visit becomes "late"), retention months, office days and hours, end-of-day time, "passes full" alert minutes, office name/address/instructions, privacy notice, invite and cancellation email subject/body. The save is a **full replacement** (strict body: every field, no extras) guarded by a version (`If-Match`).
* **Public settings** (`GET /settings/public`): the small read-only subset every role (Admin, TA, Security) can read. It feeds the gate tablet ("passes free X of N") and TA screens.
* **Pass unblock** (Settings -> Passes tab): the only way a `blocked` pass (lost / not returned) becomes `free` again. Security can block but never unblock.
* **Visit corrections** (`/admin/audit?tab=tools` -> Data tools): Admin fixes a visit's status or timestamps with a mandatory reason. Recorded as a `corrected` visit event, never as back-entry.
* **Retention run** ("Run retention now" button, `POST /admin/retention/run`): queues the job that anonymises old visits (names/phones/emails/notes wiped, counts and times kept).
* **Anonymise on request** (Data tools tab, `POST /admin/candidates/:id/anonymise`): immediate deletion request for one candidate (DPDP); refused while the candidate has live or future visits.

Many effects are **not on the Admin screens**: test them through the gate tablet, TA dashboard, Mailpit emails, reports, alerts, socket frames in DevTools, and the audit feed.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **Admin A** and **Admin B** (two browser profiles) | version conflicts (412), "changed elsewhere" banner, race tests |
| **TA** account | role checks, visit data for corrections, cancel/reschedule visits, mark Ready |
| **Security guard** on a gate tablet (PIN login, `X-Device-Id`) | role checks, live `settings.updated` / pass counter, blocking passes |
| Postman/Bruno | raw requests, strict body tests |
| Mailpit | see invite email output after template edits |

### 0.3 Tools
* UI: Chrome with DevTools -> Network (check which requests go out, throttle, offline) and WS tab (socket frames `settings.updated`, `passes.updated`, `visit.upsert`).
* API: base path `/api/v1`. Every state-changing call needs: valid session cookie, `Origin`, `X-Requested-With: ivm`. Security calls also need `X-Device-Id` (8-64 chars `A-Za-z0-9-`). Settings PUT and correction need `If-Match: "<version>"` (format `"<n>"` or `W/"<n>"`); unblock, anonymise and retention run do **not** need it. Errors use the envelope with a stable `code` (`VALIDATION_ERROR`, `VERSION_CONFLICT`, `PRECONDITION_REQUIRED` = 428, `CORRECTION_INVALID`, `PASS_IN_USE`, `PASS_BLOCKED`, `POOL_FULL`, `PASS_INVALID`, `INVALID_TRANSITION`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED` = 429).
* **Order of checks (R1):** 401 session -> 400 `DEVICE_ID_REQUIRED` (Security only) -> 403 role -> 404 unknown/malformed id -> 428 missing `If-Match` -> 422 validation -> 412 stale -> 409 business rule. Unknown body keys -> 422; text is trimmed; a missing body on `{}` routes counts as `{}`. A save that changes nothing -> 200, no version bump, no audit row, no event (R5).
* **Rate limits (R6):** admin routes 60/min/user, `POST /admin/retention/run` 2/min/user. A 429 is not audited.
* Re-fetch `GET /admin/settings` before every PUT test to get the current `version` (and put it in `If-Match`).

### 0.4 Time and settings (QA cannot freeze the clock)
* The jobs that react to settings run **every minute** (`late-check`, `daily-tick`, `passes-full-check`, `alerts-reconcile`). After a settings change, wait up to 2 minutes and refresh; do not assert instantly.
* Build visits relative to now (slot = now-20 min, now+30 min) and re-create them each day. To see the end-of-day effect, set `endOfDayTime` a few minutes ahead of the clock (it must stay >= `officeCloseTime`, so set both).
* The nightly retention run (02:00 IST) cannot be waited for: use the "Run retention now" button / `POST /admin/retention/run`. **Old visits** (older than the retention months) cannot be created through normal UI: use the QA staging tooling of R11 (staging only, never production): `npm run qa:seed -- past-visits` creates old/past-dated visits and stale states, `npm run qa:run-job -- retention-purge` runs a job now, `npm run qa:reset-job -- <name> <date>` clears a run marker, `qa:set-clock` moves IST time forward. Alternative: set `retentionMonths` low (1) on an environment that already holds old visits.
* Never edit settings on a shared environment while other testers run gate tests; settings are global and live (every device updates instantly). Always **restore the baseline** at the end of each test (Restore defaults, then Save).

### 0.5 Standard test data (create before each run)
| Code | What | How to get it |
|---|---|---|
| `S-BASE` | Baseline settings: passes 1-15, grace 15, retention 6, office days Mon-Sat (1-6), open 09:00, close 19:00, EOD 19:30, passes-full 15, template defaults | "Restore D34 defaults" per tab then Save; record `version` |
| `BODY-OK` | A valid full PUT body: the 16 fields `passNumbers, graceMinutes, retentionMonths, officeDays, officeOpenTime, officeCloseTime, endOfDayTime, passesFullAlertMinutes, officeName, officeAddress, reportingInstructions, privacyNotice, inviteSubject, inviteBody, cancellationSubject, cancellationBody` copied from `GET /admin/settings` (remove `id`, `version`, `updatedAt`, `updatedById`). `inviteBody` contains `{{privacyNotice}}` | Postman collection variable; every negative PUT test changes **one** field only |
| `V-EXIT-PAST` | `exited` visit on an earlier day with a wrong `exitedAt` (for example, "never left" fixed at 23:00) | dev seed / yesterday's data |
| `V-INSIDE-P4` | `inside` today with pass 4 | TA creates, guard arrives, TA marks Ready, guard admits with pass 4 |
| `V-EXITED-TODAY` | `exited` today with pass 7 released free | complete a visit |
| `V-WAIT`, `V-SCHED`, `V-NOSHOW`, `V-CANCEL` | `arrived_waiting`, `scheduled`, `no_show`, `cancelled` today | as in gate file |
| `V-RESCHED` | a visit with status `rescheduled` | TA reschedules to another date (old row) |
| `V-ANON` | an already anonymised visit (name "Anonymised") | after a retention run / anonymise |
| `V-OTHERDAY` | visit of yesterday/earlier day in any status | dev seed |
| `C-DONE` | candidate with only finished visits (exited, no_show, cancelled), one old (> retention) | dev seed |
| `C-LIVE` | candidate with a `scheduled` visit tomorrow (and variants: today scheduled, waiting, inside, stepped_out) | TA creates |
| `C-MIX` | candidate with an old visit (> retention) and a newer visit inside the window | dev seed |
| `C-UNSCH` | candidate whose unscheduled arrival was linked (`resolvedVisitId`) to one of their visits | guard records walk-in, TA links |
| `C-FUTURE-DONE` | candidate with a **cancelled** and a **rescheduled** visit dated tomorrow, nothing else live | TA creates, cancels, reschedules |
| Passes | free, `in_use` (with holder), `blocked(not_returned)`, `blocked(lost)`, one blocked pass that is later removed from the pool | guard exits with outcomes / blocks free pass |

### 0.6 Boundary values used below
| Field | Valid edge | Invalid edge |
|---|---|---|
| `passNumbers` | 1 entry; 200 entries; values 1 and 9999; unsorted input (stored sorted) | empty; 201 entries; 0; -1; 10000; 1.5; "5"; null; duplicates `[1,1,2]` |
| `graceMinutes` | 0; 240 | -1; 241; 1.5; "15" |
| `retentionMonths` | 1; 120 | 0; 121 |
| `officeDays` | `[1]`; `[1,2,3,4,5,6,7]` | `[]`; `[0]`; `[8]`; `[1,1]`; `["Mon"]` |
| times | `00:00` open is allowed only if close later; `23:59` EOD; close == EOD | `24:00`; `9:00`; `09:00:00`; `7pm`; open == close; open > close; close > EOD |
| `passesFullAlertMinutes` | 1; 240 | 0; 241 (422 in UI and API, ADMIN-Q2); -1 |
| `officeName` | 1; 150 chars (after trim) | empty; whitespace-only; 151 |
| `officeAddress` | 1; 500 | empty; 501 |
| `reportingInstructions` | empty (optional); 2000 | 2001 |
| `privacyNotice` | 1; 2000 | empty or whitespace-only (required, ADMIN-Q3); 2001 |
| `inviteSubject`, `cancellationSubject` | 1; 200 | empty; 201 |
| `inviteBody`, `cancellationBody` | 1; 5000 | empty; 5001 |
| correction `reason`, anonymise `reason` | 10; 500 (after trim) | 9; 501; 10 spaces |
| unblock `note` | omitted; 300 | 301; number type |

---

## 1. Access, roles and session

Role matrix for every route of the module. **No session -> 401. Admin -> allowed. TA -> 403 `FORBIDDEN`. Security (valid `X-Device-Id`) -> 403 `FORBIDDEN`**, except `GET /settings/public` (all three roles allowed).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-001 | API | P1 | S | `GET /settings/public` as no session, Admin, TA, Security (valid device id) | No session 401. Admin, TA, Security 200 with exactly `graceMinutes, passTotal, officeOpenTime, officeCloseTime, endOfDayTime, officeDays` (no `idleLockMinutes`, ADMIN-Q11) | AC-A-1, A-7, ADMIN-Q11 |
| TC-ADM-002 | API | P1 | S | `GET /admin/settings` as no session, Admin, TA, Security | 401 / 200 / 403 `FORBIDDEN` / 403 `FORBIDDEN`. TA/Security error body contains no settings data | AC-A-1 |
| TC-ADM-003 | API | P1 | S | `PUT /admin/settings` with `BODY-OK` and correct `If-Match` as no session, TA, Security, Admin | 401 / 403 / 403 / 200. After the TA and Security attempts `GET /admin/settings` shows unchanged `version` and no audit row | AC-A-1, A-1 |
| TC-ADM-004 | API | P1 | S | `POST /admin/visits/:id/correct` (valid body and `If-Match`) as no session, TA, Security, Admin | 401 / 403 / 403 / 200. Visit unchanged after TA/Security attempts (version, no `corrected` event) | AC-A-1, A-8 |
| TC-ADM-005 | API | P1 | S | `POST /admin/passes/:number/unblock` on a blocked pass as no session, TA, Security, Admin | 401 / 403 / 403 / 200. Pass is still `blocked` after the first three | AC-A-1, AC-A-12, A-14 |
| TC-ADM-006 | API | P1 | S | `POST /admin/candidates/:id/anonymise` (valid reason) on `C-DONE` as no session, TA, Security | 401 / 403 / 403. Candidate data intact | AC-A-1, A-19 |
| TC-ADM-007 | API | P1 | S | `POST /admin/retention/run` as no session, TA, Security | 401 / 403 / 403; no job queued (no `retention.run` row afterwards) | AC-A-1, A-18 |
| TC-ADM-008 | API | P2 | S | `GET /admin/audit` as TA and Security (feed content itself is tested in the audit file) | 403 `FORBIDDEN` | AC-A-18, A-20 |
| TC-ADM-009 | UI | P1 | S | Log in as TA, open `/admin/settings`, `/admin/audit?tab=tools` by typing the URL. Repeat as Security | Forbidden page / redirect. DevTools Network shows **no** `/admin/*` request. The nav shows no "Admin" entry for TA and Security | AC-F-17, UX 2 |
| TC-ADM-010 | UI | P2 | + | Log in as Admin: open `/admin/settings?tab=passes` and `/admin/audit?tab=tools` directly (deep link), then reload | Correct tab opens and survives reload; pass unblock reachable in Passes tab; correction, anonymise, retention run in Data tools | AC-F-23 |
| TC-ADM-011 | API | P1 | S | Mutating admin calls (PUT settings, correct, unblock, anonymise, retention run) without `X-Requested-With`, then with a foreign `Origin` (Admin session) | 403 `FORBIDDEN` with `details.reason:"csrf"` for each; nothing changed, no audit row (CSRF rejections are not audited, R7) | root §6 CSRF, GATE-Q10, A-21 |
| TC-ADM-012 | API | P2 | S | Security session: call `GET /settings/public` without `X-Device-Id`; with an invalid id (7 chars); with a valid id that differs from the session's device | 400 `DEVICE_ID_REQUIRED`; 400 `DEVICE_ID_REQUIRED`; 401 `UNAUTHENTICATED` (device mismatch, GATE-Q10; the session is not revoked and an `auth.device_mismatch` audit row is written, throttled 1/min/session). Valid matching id: 200 | root §6 device rule, GATE-Q10, R8 |
| TC-ADM-013 | API | P2 | S | Security tablet idle past the lock time (default 10 min) or after `POST /auth/lock`; call `GET /settings/public` | 423 `SESSION_LOCKED`; after PIN unlock 200 | §4 contract, AC-A-1 |
| TC-ADM-014 | API | P2 | S | Admin logs out (or session revoked by another Admin resetting credential), then replays the saved PUT/correct request | 401; no change | N-security |
| TC-ADM-015 | UI | P3 | S | Log in as Admin on the gate path `/gate` | Redirected to staff area; no Admin console control appears on the gate screen | UX 2 |

---

## 2. Reading settings and public settings

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-020 | API | P1 | + | `GET /admin/settings` as Admin | 200, all 16 editable fields plus `version`, `updatedAt`, `updatedById`. `ETag` header equals `"<version>"`. `passNumbers` sorted ascending | §4, A-1 |
| TC-ADM-021 | API | P2 | + | `GET /admin/settings` with `If-None-Match` of the current ETag; then after a PUT | Unchanged -> 304 (if supported, per root ETag rule); after a PUT new ETag and 200 | root §6 ETag |
| TC-ADM-022 | API | P1 | S | Compare `GET /settings/public` as TA/Security with the full settings | Public has **no** `retentionMonths`, templates, privacy notice, `passNumbers` list, `version`, `updatedById`, `passesFullAlertMinutes`, `idleLockMinutes`; it **does** have `endOfDayTime`. `passTotal` equals the number of entries in `passNumbers` | AC-A-1, A-7 |
| TC-ADM-023 | API | P1 | + | Change `passNumbers` from 15 to 12 entries (PUT), then read public settings | `passTotal` = 12 immediately; (a stale cached copy must not be served: no second PUT needed) | A-7, A-5 |
| TC-ADM-024 | API | P2 | + | `idleLockMinutes` is not an Admin setting: look at `GET /settings/public`, `GET /admin/settings`, the Settings page and the `settings.updated` socket frame; read `GET /auth/me` as Security | Not present in public settings, admin settings, UI or socket frame. Security's `GET /auth/me` carries the idle lock (default 10, environment-only, D28) | §4, ADMIN-Q11, REALTIME-Q2 |
| TC-ADM-025 | UI | P2 | + | Open `/admin/settings` with a throttled network, then offline | Skeleton while loading; offline/failed load shows inline error with Retry; Retry works after reconnect; no empty form that could be saved | UX 1 |
| TC-ADM-026 | UI | P2 | + | Page header / form on first load | Form shows the stored values; Save disabled (not dirty); no "changed elsewhere" banner | UX 6 |
| TC-ADM-027 | API | P2 | S | Look at `GET /admin/settings` and `PUT` responses for secrets | No password hashes, tokens, env values (SES keys, DB URL). Only the settings fields | S |

---

## 3. PUT settings: validation of numbers and lists

For each case: send `BODY-OK` with **one** field changed and the current `If-Match`. Unless stated, expected failure is **422 `VALIDATION_ERROR`** with `details[{path,message}]` naming the field, **nothing changed** (`version` same, no audit row, no `settings.updated` socket frame).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-040 | API | P1 | B | `passNumbers`: `[1]` (1 entry), `[1..200]`, `[9999]`, `[1,9999]` | 200 each; `GET` shows stored numbers sorted; `passTotal` = entry count | A-2, R14 |
| TC-ADM-041 | API | P1 | B | `passNumbers`: `[]`, 201 entries, `[0,1]`, `[-5]`, `[10000]`, `[1.5]`, `["5"]`, `[null]`, `[1,1,2]`, `"1-15"` (string), missing field | 422 `VALIDATION_ERROR`, `details.path` = `passNumbers`. No 500 | AC-A-3, EC-4, EC-19, R14 |
| TC-ADM-042 | API | P2 | + | `passNumbers`: `[5,3,1,2]` (unsorted) | 200; `GET` returns `[1,2,3,5]` | A-2 |
| TC-ADM-043 | API | P1 | B | `graceMinutes`: 0 and 240 | 200 each | A-2 |
| TC-ADM-044 | API | P1 | B | `graceMinutes`: -1, 241, 300, 1.5, "15", null | 422, path `graceMinutes` | AC-A-3, A-2 |
| TC-ADM-045 | API | P1 | B | `retentionMonths`: 1 and 120 | 200 | A-2, R14 |
| TC-ADM-046 | API | P1 | B | `retentionMonths`: 0, 121, -1, 6.5, "6" | 422, path `retentionMonths` | AC-A-3, EC-19, R14 |
| TC-ADM-047 | API | P2 | B | `passesFullAlertMinutes`: 1 and 240 | 200 | A-2 |
| TC-ADM-048 | API | P2 | B | `passesFullAlertMinutes`: 0, -1, 241, 1.5 | All 422 (0, -1, 241, 1.5). 241 is rejected in the API **and** blocked in the UI (same 1-240 bound, ADMIN-Q2) | A-2, ADMIN-Q2 |
| TC-ADM-049 | API | P2 | - | Several invalid fields in one request (`graceMinutes` 300 and `retentionMonths` 121 and `passNumbers` `[1,1]`) | One 422 listing **all** offending paths in `details`; nothing changed | AC-A-3 |

---

## 4. PUT settings: office days and times

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-060 | API | P1 | B | `officeDays`: `[1]`, `[1,2,3,4,5,6,7]`, `[7,1]` (unordered) | 200 each (1 = Monday, 7 = Sunday) | A-2 |
| TC-ADM-061 | API | P1 | B | `officeDays`: `[]`, `[0]`, `[8]`, `[1,1]`, `["Mon"]`, `[1.5]` | 422, path `officeDays` | A-2 |
| TC-ADM-062 | API | P1 | B | Times valid: open `00:00` with close `00:01`; close `19:00` with EOD `19:00` (equal); EOD `23:59` | 200 each (close == EOD is allowed) | A-2, R14 |
| TC-ADM-063 | API | P1 | B | Time formats: `24:00`, `9:00`, `09:00:00`, `7pm`, `19.30`, `""`, `null`, `1900`, `09:60` for each of the three time fields | 422 naming the field | A-2 |
| TC-ADM-064 | API | P1 | B | `officeOpenTime` == `officeCloseTime`; `officeOpenTime` later than `officeCloseTime` | 422 (open must be strictly earlier) | AC-A-3, A-2 |
| TC-ADM-065 | API | P1 | B | `officeCloseTime` `19:31` with `endOfDayTime` `19:30` (close one minute after EOD); and close `20:00` with EOD `19:30` | 422 (close must be <= EOD). Nothing changed | AC-A-3, EC-19, R14 |
| TC-ADM-066 | API | P2 | B | `endOfDayTime` `24:00` and EOD earlier than close | 422 | A-2 |
| TC-ADM-067 | UI | P1 | B | In the form set close time later than EOD time (for example 19:45 vs 19:30) and Save | Blocking field error on the offending field; **no PUT request** in Network | AC-F-18, UX 7 |
| TC-ADM-068 | UI | P2 | + | Edit open, close, EOD with the time control; save; reload | Values persist exactly (24 h, IST); no timezone shift. Change the browser timezone to UTC once and confirm displayed times do not move | N10, UX 20 |

---

## 5. PUT settings: text fields and email templates

Placeholders allowed in all four template fields: `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}` (cancellation fields: all except `{{qrImage}}`).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-080 | API | P1 | B | Text lengths valid: `officeName` 150, `officeAddress` 500, `reportingInstructions` 2000, `privacyNotice` 2000, subjects 200, bodies 5000 chars (invite body still contains `{{privacyNotice}}`) | 200 each; stored and returned unchanged (no truncation) | A-2 |
| TC-ADM-081 | API | P1 | B | One char over each limit (151, 501, 2001, 2001, 201, 5001) | 422 with the field path; nothing changed | A-2 |
| TC-ADM-082 | API | P1 | B | `officeName`, `officeAddress`, `inviteSubject`, `inviteBody`, `cancellationSubject`, `cancellationBody` empty string, and (separately) whitespace only | Empty and whitespace-only (trimmed first) -> 422 `VALIDATION_ERROR` naming the field | A-2, ADMIN-Q10 |
| TC-ADM-083 | API | P1 | - | Empty `reportingInstructions`; empty and whitespace-only `privacyNotice` | Empty `reportingInstructions` -> 200 (optional, 0-2000). Empty or whitespace-only `privacyNotice` -> 422 naming `privacyNotice` (required, 1-2000, D26). UI behaves the same (AC-F-9) | A-2, AC-F-9, ADMIN-Q3, EC-20 |
| TC-ADM-084 | API | P1 | - | `inviteBody` with unknown placeholder `{{unknown}}`; old names `{{visitDate}}`, `{{slotStart}}`; wrong case `{{CANDIDATENAME}}`; `{{{candidateName}}}`; unclosed `{{candidateName`; then (valid) `{{ candidateName }}` with spaces | 422 naming the placeholder for `unknown`, `visitDate`, `slotStart`, `CANDIDATENAME`, triple braces and the unclosed `{{`. `{{ candidateName }}` is accepted (spaces inside braces tolerated, names case-sensitive) | AC-A-3, EC-16, L5, ADMIN-Q10, INVITES-Q6 |
| TC-ADM-085 | API | P1 | - | `inviteBody` without `{{privacyNotice}}` | 422 naming `privacyNotice` is required; nothing changed | AC-A-3, EC-17, R8 |
| TC-ADM-086 | API | P1 | - | `{{qrImage}}` in `cancellationBody`; and in `cancellationSubject` | 422 naming `qrImage`; nothing changed | AC-A-3, L5 |
| TC-ADM-087 | API | P2 | + | `{{qrImage}}` in `inviteBody` and `inviteSubject`; all nine placeholders in `inviteBody`; all except `qrImage` in the cancellation fields; `{{privacyNotice}}` in cancellation body (not mandatory there) | 200 | A-2, L5 |
| TC-ADM-088 | API | P2 | - | Cancellation body without `{{privacyNotice}}` | 200 (mandatory in invite body only) | A-2 |
| TC-ADM-089 | API | P1 | S | Save HTML and script in text fields (`<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `"><svg onload=alert(1)>`) in `inviteBody`, `officeName`, `officeAddress`, `privacyNotice` | Accepted and stored as plain text (not stripped). On the Settings page the text shows literally, **no alert** appears. Next invite email in Mailpit shows the text escaped, no script executes. Public `officeName` is rendered as text in gate/TA headers | A-2, UX 11 |
| TC-ADM-090 | API | P2 | X | Unicode and long single line: Hindi, emoji, accented text, RTL text, a 5000-char body with no spaces | Stored and shown back identically; page layout not broken | A-2 |
| TC-ADM-091 | API | P2 | - | Text fields with wrong types: number, null, array, object | 422 with the field path | A-2 |
| TC-ADM-092 | API | P2 | + | Text trimming: send `officeName` `"  Test Office  "` and `reportingInstructions` `"   "` (whitespace only) | 200. `GET` returns `"Test Office"` (trimmed) and `reportingInstructions` empty (optional field, whitespace counts as empty) | A-2, R2, ADMIN-Q10 |
| TC-ADM-093 | API | P2 | - | Send a template body that is only whitespace/newlines (`inviteBody` `"   \n  "`) and an `officeAddress` of 600 spaces | 422 for each (trimmed to empty, required field) | A-2, ADMIN-Q10 |

---

## 6. PUT settings: protocol, no-op, audit, concurrency

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-100 | API | P1 | + | Settings at `version N`. PUT valid change (grace 20) with `If-Match:"N"` | 200, `version` N+1, `updatedById` = the Admin, `updatedAt` newer. GET returns the new value. One `settings.updated` socket frame (WS tab on a second staff browser) | AC-A-2, A-1, A-5 |
| TC-ADM-101 | API | P1 | - | PUT without `If-Match` | 428 `PRECONDITION_REQUIRED`; nothing changed | AC-A-2, A-1 |
| TC-ADM-102 | API | P1 | - | PUT with stale `If-Match:"N-1"` | 412 `VERSION_CONFLICT` with `current` (the stored settings); nothing changed, no audit row | AC-A-2, EC-1 |
| TC-ADM-103 | API | P2 | - | `If-Match` variants: `"abc"`, `""`, `*`, `"-1"`, `"9999999"` | `"abc"`, `""`, `*`, `"-1"` -> 422 `VALIDATION_ERROR` (format must be `"<n>"` or `W/"<n>"`). `"9999999"` (well-formed, stale) -> 412 `VERSION_CONFLICT`. Never 500 | A-1, A-21, R3, ADMIN-Q4 |
| TC-ADM-104 | API | P1 | - | Check order: valid `If-Match` with an invalid body; stale `If-Match` with an invalid body; missing `If-Match` with an invalid body | 422; 422 (validation before version check); 428 (missing precondition before validation). Nothing changed | A-1, A-21, R1, ADMIN-Q4 |
| TC-ADM-105 | API | P1 | + | PUT body identical to stored values (send `BODY-OK` unchanged) | 200 with the current row; `version` **unchanged**; **no** audit row; **no** `settings.updated` frame | AC-A-6, A-4 |
| TC-ADM-106 | API | P1 | + | No-op variants: same `passNumbers` in different order; same values with a stale `If-Match` | Different order = same set -> no-op 200. Stale `If-Match` -> 412 (not a silent 200) | A-4, A-1 |
| TC-ADM-107 | API | P1 | - | Strict body: add `id:1`; `version`; `updatedAt`; `updatedById`; `idleLockMinutes`; `foo:"x"` (one per request) | 422 `VALIDATION_ERROR` each (strict body, R2; `idleLockMinutes` is not an Admin setting, ADMIN-Q11); nothing changed | AC-A-3, §4, R2, ADMIN-Q11 |
| TC-ADM-108 | API | P1 | - | Missing field: omit each of the 16 fields in turn | 422 naming the missing field (16 requests; use Postman Runner). No partial update | AC-A-3, §4 |
| TC-ADM-109 | API | P1 | C | Admin A and Admin B both load version N. A saves grace 20 (200). B saves grace 25 with `If-Match:"N"` | B gets 412 `VERSION_CONFLICT` with `current` (A's values). Final grace = 20 | EC-1, AC-A-2 |
| TC-ADM-110 | API | P1 | C | Fire two PUTs with the same `If-Match` and different changes in parallel (Postman Runner, repeat 10x) | Exactly one 200 and one 412 every time; `version` advanced by exactly 1; no merged mix of both bodies | A-1 |
| TC-ADM-111 | API | P1 | + | Audit after a change of `graceMinutes` and `inviteBody` together (read audit feed `entityType=settings`) | One `settings.updated` row, entity `settings` id `"1"`. `before/after` contain `graceMinutes` only. `inviteBody` appears **only** in `meta.changedFields`; template text appears nowhere in the audit row. Actor, role, device set | AC-A-7, A-5 |
| TC-ADM-112 | API | P2 | + | Audit for a change of `passNumbers` and `officeDays` (array fields) | One `settings.updated` row; no PII. `before/after` carry the **full lists** of `passNumbers` and `officeDays` (max 200 numbers); text fields never appear there, only in `meta.changedFields` | A-5, ADMIN-Q12 |
| TC-ADM-113 | API | P1 | - | After **every** failed PUT in sections 3-6 (422, 412, 428, 403) | No audit row, `version` unchanged, no socket frame, no change in public settings | AC-A-3, AC-A-19 |
| TC-ADM-115 | API | P2 | S | Send 61 requests within one minute to admin routes as one Admin (for example `GET /admin/settings`), then wait 60 s and retry | The 61st gets 429 `RATE_LIMITED` with a `Retry-After` header; no audit row is written for the 429; after the window a call succeeds. `GET /settings/public` is not limited at 60/min (default 300/min) | A-22, R6, ADMIN-Q15, AC-A-22 |
| TC-ADM-114 | API | P2 | X | Double submit: click Save twice quickly in the UI (or two identical API calls) | First 200 (`version` +1). Second (same `If-Match`): 412 `VERSION_CONFLICT` (stale precondition wins over the no-op rule), never a second version bump. In the UI the Save button is disabled while pending, so only one request goes out and no error toast appears | A-1, A-4, UX 1 |

---

## 7. Settings page (UI)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-120 | UI | P1 | + | Open `/admin/settings`; walk through tabs General, Passes, Invite email, Retention and "Alerts & operations" (holds `passesFullAlertMinutes`, COORD-Q12); reload on each | `?tab=general`, `passes`, `invite`, `retention` (and the Alerts & operations tab slug defined by the frontend spec) in the URL; reload keeps the tab | §3 route, AC-F-23 |
| TC-ADM-121 | UI | P1 | + | Change grace to 20, Save (DevTools Network open) | One `PUT /admin/settings` with the **full** body (all 16 fields, no `id/version`) and `If-Match` of the loaded version; success toast; form resets clean; Save disabled again | AC-F-5, UX 6 |
| TC-ADM-122 | UI | P1 | + | Save is enabled only when dirty **and** valid; make a change then revert it by hand; make an invalid value | Reverted = not dirty (Save disabled); invalid = Save disabled/blocked; field error under the field on blur and on submit | UX 6, UX 7 |
| TC-ADM-123 | UI | P2 | + | Edit fields on several tabs, then **Discard** | All edits revert to server values; dirty indicator cleared | UX 6 |
| TC-ADM-124 | UI | P1 | + | "Restore D34 defaults" in each section | Fills fields (pool 1-15, grace 15, Mon-Sat, 09:00, 19:00, EOD 19:30, passes-full 15); **does not save** (no request until Save). Fields that differ from defaults are marked in the section header | UX 6, D34 |
| TC-ADM-125 | UI | P1 | - | Pass numbers field: type `1-15, 20, 22`, tab out; then try `1-3,3`, `0`, `-2`, `1.5`, `abc`, `1-`, `5-1`, empty, `1-201`, `10000`, `1-200` | Valid input shows chips and counter "N = 17 passes". Invalid: chips and N. Invalid tokens highlighted, message "Use whole numbers like 1-15, 20", Save disabled. `1-200` valid (N = 200); `1-201` and `10000` rejected. Duplicates give a field error | UX 9, AC-F-7, AC-F-18 |
| TC-ADM-126 | UI | P1 | + | E8 confirmation: 12 passes in use, change pool from 1-15 to 1-10, Save | `ConfirmDialog` **before** any request: "N goes from 15 to 10. 12 passes are in use now; new admissions stay blocked until fewer than 10 are in use. Passes you remove that are in use or blocked stay until returned or unblocked." Cancel -> no PUT in Network, form stays dirty. Confirm -> PUT | UX 14, AC-F-6, E8 |
| TC-ADM-127 | UI | P2 | + | Growing the pool (15 to 20) or changing only grace | No E8 dialog (only on shrink) | UX 14 |
| TC-ADM-128 | UI | P1 | C | Admin A edits the form (dirty). Admin B saves any change | A sees non-blocking banner "Settings were changed elsewhere. Save will ask you to reconcile." A's unsaved edits stay. A presses Save | UX 12, EC-1 |
| TC-ADM-129 | UI | P1 | C | Continue TC-ADM-128: A's Save returns 412 | Blocking banner "Someone else changed this." with **Load latest** (A's edits discarded, form shows B's values) and **Reapply my changes** (only A's edited fields kept, rest from latest, `version` from `current`, **second Save required**). Nothing auto-saved or auto-retried | UX 8, AC-F-5 |
| TC-ADM-130 | UI | P2 | C | Admin A has a **clean** form; Admin B saves | A's form refreshes by itself to B's values (no banner) without reload | §6 live events |
| TC-ADM-131 | UI | P1 | - | Server-side 422 the client does not catch (for example resend the failing request from DevTools "Copy as cURL" with a bad field such as `passesFullAlertMinutes` 241 or an empty `privacyNotice`; client and server rules are now identical) | Server `details[].path` maps to the matching field error under the field | UX 7 |
| TC-ADM-132 | UI | P1 | - | Invite template validations: unknown placeholder `{{foo}}`, `{{visitDate}}`; invite body without `{{privacyNotice}}`; `{{qrImage}}` in cancellation body/subject; empty privacy notice | Each blocks Save with a field error; no request sent. Also blocked: wrong-case `{{DATE}}`, `{{{date}}}`, unclosed `{{`, `passesFullAlertMinutes` 241. `{{ date }}` (spaces) is accepted | AC-F-9, AC-F-19, UX 7, ADMIN-Q2, Q3, Q10 |
| TC-ADM-133 | UI | P2 | + | Placeholder palette | Invite fields show all nine placeholders; cancellation fields show the list **without** `{{qrImage}}`. Privacy notice field helper text "Shown in every invite (D26)." | §5 components, UX 11 |
| TC-ADM-134 | UI | P1 | + | Template **Preview** with unsaved edits (invite, then cancellation) | `POST /invites/template/preview` carries the unsaved values and `kind`. Dialog shows subject, HTML tab (sandboxed iframe) and Text tab. Nothing saved (reload shows old values) | AC-F-8, UX 11 |
| TC-ADM-135 | UI | P1 | S | Preview with `<script>alert(1)</script>` and `<a href="javascript:alert(1)">x</a>` in the body | No alert; script not executed; iframe has `sandbox=""` (inspect element) | UX 11 |
| TC-ADM-136 | UI | P2 | - | Preview when the endpoint fails (go offline / server 422) | Message shown inside the dialog; the form and its edits are unaffected | EC (frontend §9) |
| TC-ADM-137 | UI | P3 | X | Preview with a very long single line (no spaces) | Scrolls inside the iframe; dialog layout intact | frontend §9 |
| TC-ADM-138 | UI | P2 | - | Go offline, press Save | Save fails with a clear error, no success toast, form stays dirty, nothing lost; after reconnect Save works once | UX 1 |
| TC-ADM-139 | UI | P3 | + | Save pending state: throttle to slow 3G, press Save | Save button disabled while pending (no second request) | UX 1 |

---

## 8. Effects of settings changes on other modules

Always wait up to 2 minutes for job-driven effects (jobs run every minute). Restore the baseline after each case.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-150 | UI | P1 | + | Live fan-out: keep a gate tablet (Security) and a TA browser open, WS tab visible. Admin changes grace/office name and saves | Both receive a `settings.updated` frame with `PublicSettings` (no templates, no retention, no `version`) within ~3 s without refresh; changed value visible where shown | A-5, §6 events |
| TC-ADM-151 | UI | P1 | + | Gate counter "Passes free X of N": Admin changes pool 1-15 to 1-20 | Gate tablet counter shows N = 20 live; the picker offers 16-20 as free; Admin PassesPanel summary "of 20" | A-3, AC-A-4 |
| TC-ADM-152 | UI | P1 | + | Grace **lowered**: visit `scheduled` slot now-10 min, grace 15 (not late). Admin sets grace 5 | Within ~2 min the visit gets the LATE flag (TA dashboard and gate, chip text + icon); a `late_flagged` event appears in history | A-6 |
| TC-ADM-153 | UI | P1 | + | Grace **raised**: with a visit already flagged late, Admin raises grace to 60 | The visit **stays** late (flag is not removed); a new visit with slot now-10 min is not flagged | A-6 |
| TC-ADM-154 | UI | P1 | + | End of day: set `officeCloseTime` and `endOfDayTime` to 3-4 minutes from now (EOD >= close), leave one visit `inside` | After EOD passes: gate "End of day" badge/open count; one `eod_open_items` alert for TA/Admin. Saving the same settings again does not create a second alert | A-6, EC-5, EC-15 |
| TC-ADM-155 | UI | P2 | + | `endOfDayTime` already in the past today, visit still inside, Admin saves | Next minute the EOD report job runs **once** (single `eod_open_items` alert); further saves or waiting do not run it again | EC-5 |
| TC-ADM-156 | UI | P2 | + | EOD moved to a later time after the report already ran today | No second run today (already done); applies from the next day | EC-5, EC-15 |
| TC-ADM-157 | UI | P2 | + | Remove today's weekday from `officeDays` (keep at least one day), leave a visit inside, wait past EOD | No EOD report/alert for today (not an office day). Add the day back afterwards | A-2, daily-tick rule |
| TC-ADM-158 | UI | P2 | + | `passesFullAlertMinutes` 1: fill the pool (all passes in use) during office hours | After >= 1 min (measured from the last change of **any** pass: exit, block, unblock, pool change) with no free pass a critical `passes_full` alert appears for TA/Admin within 2 minutes; freeing a pass resolves it. Alert only on office days between open time and EOD, otherwise none. An **acknowledged but unresolved** alert still blocks a new one until a pass becomes free | A-2, A-6, JOBS-Q3, COORD-Q12 |
| TC-ADM-159 | UI | P2 | + | `retentionMonths` lowered (6 to 1) | PUT alone changes no data and writes no `retention.run` row; data is anonymised only at the next run (TC-ADM-264) | A-6, EC-14 |
| TC-ADM-160 | UI | P1 | + | Invite email after editing: change `officeName`, `officeAddress`, `reportingInstructions`, `privacyNotice`, `inviteSubject`, `inviteBody`; TA creates a visit | New invite in Mailpit uses the new subject/body, placeholders replaced (candidate name, date, time, office, address, requirement, instructions, privacy notice, QR image). Already-sent emails unchanged | F-I4, D26 |
| TC-ADM-161 | UI | P2 | + | Edit cancellation subject/body; TA cancels a visit | Mailpit cancellation email uses the new text, no QR image | F-I4, L5 |
| TC-ADM-162 | UI | P2 | + | `officeName` appears in public settings; change it | New value visible where the app shows the office name (headers/emails) without re-login | A-7, §6 |
| TC-ADM-163 | UI | P3 | X | Edit settings while the nightly/EOD job could be running (set EOD to now+1 min, press Save repeatedly around that minute) | No errors; job uses the settings it started with; change applies at the next tick | EC-15 |
| TC-ADM-164 | UI | P2 | + | Change office open/close times | Public settings (`officeOpenTime`, `officeCloseTime`) updated live; the gate End-of-day badge timing follows the new values | A-6, gate file §10 |
| TC-ADM-165 | UI | P2 | + | Move `endOfDayTime` (and close time) to now+3 min; watch the settings cache: do not restart anything | The change takes effect within 1 minute (settings cache TTL <= 60 s, every job reads settings fresh); EOD runs at the new time, with zero open items no alert is raised and the run marker is still written | A-6, JOBS-Q4, JOBS-Q7, JOBS-Q13 |
| TC-ADM-166 | UI | P2 | + | Lower `graceMinutes` on a **non-office day** (remove today from `officeDays`, keep a scheduled visit past its slot), wait 2 minutes; then restore the day | No Late flag appears while today is not an office day (Late is evaluated only on office days, for visits dated today IST); after the day is restored the flag appears within 2 minutes | A-6, COORD-Q17, JOBS-Q9 |
| TC-ADM-167 | UI | P2 | + | Set `officeName` to `Test, "Office" <HQ>` (accepted, <=150) and have TA create a visit; read the invite in Mailpit | Settings accept the text as typed. The email From header shows the name sanitised (commas, quotes and angle brackets removed, max 100 chars, RFC 2047 encoded, no CR/LF); the body shows the name escaped as text | A-2, INVITES-Q11 |

---

## 9. Pass pool sync and pass unblock

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-170 | UI+API | P1 | + | Grow pool 1-15 to 1-20 | New passes 16-20 `free`; PassesPanel and `GET /gate/passes` show 20; `PassSummary.total` = 20; one `settings.updated` and one `pass.pool_synced` audit row; gate tablet counter updates live | A-3, AC-A-4 |
| TC-ADM-171 | UI+API | P1 | + | Shrink 1-15 to 1-10 with 3 passes in use, two of them 12 and 14 | 200. Passes 11-15 `active=false`; 12 and 14 stay `in_use` until their visits exit; `PassSummary.total` = 10; guard picker offers only active free numbers; one `pass.pool_synced` row | AC-A-4, EC-3 |
| TC-ADM-172 | UI+API | P1 | + | E8: pool 1-15, 12 inside, shrink to 1-10 (PUT succeeds). Ready visit waits | PUT 200 (no passes revoked). Admit -> 409 `POOL_FULL`, gate UI "0 of 10 free". After exits bring in-use below 10, admit works; at exactly 10 inside still blocked | AC-A-5, EC-2 |
| TC-ADM-173 | UI | P1 | + | Continue TC-ADM-171: guard exits visit with pass 12 (outcome returned) | Pass 12 does **not** become free-and-active (stays out of the pool); never offered in the picker; counter total stays 10 | EC-3 |
| TC-ADM-174 | UI+API | P2 | + | Remove a pass number that is currently `blocked` from the pool; then Admin unblocks it | Stays blocked after removal; unblock makes it `free` but **inactive** (not in picker, not counted in N) | A-3, A-14 |
| TC-ADM-175 | API | P2 | B | Non-contiguous pool `[1,2,3,10,100,9999]`; and pool of exactly 1 pass `[1]`; and 200 passes | N = 6 / 1 / 200; gate picker shows exactly those numbers ascending; admit works for each | A-2, A-3 |
| TC-ADM-176 | API | P2 | X | Re-add a number that was removed while still `in_use`; or remove and re-add the same number in two quick saves | The **same pass row is reactivated**; its state (`in_use`/`blocked`) and holder are kept. Never two rows for one number or two holders for one pass | A-3, ADMIN-Q13, EC-26, AC-A-26 |
| TC-ADM-177 | UI+API | P1 | C | Guard admits pass 3 while Admin removes 3 from the pool in the same second (repeat 10x) | Serialised: either admit succeeded then pass 3 is deactivated-but-held, or admit fails (`PASS_INVALID`/`POOL_FULL`). Never an admit onto an inactive pass; no duplicate holders | A-3, test C6 |
| TC-ADM-178 | UI | P1 | + | PassesPanel (Passes tab): view | Lists passes (number, state badge, blocked reason `not_returned`/`lost`, holder name, since). Summary "In use X · Free Y · Blocked Z of N" matches `GET /gate/passes`. A removed-from-pool pass is labelled "removed from pool" only if `active=false` | §5, UX 10 |
| TC-ADM-179 | UI | P1 | + | Unblock a `blocked(lost)` pass with a note: **Unblock** -> confirm | Dialog text "Pass 7 is blocked (lost). Confirm it is back at the gate." with optional note. After confirm: pass `free`; gate counter +1 live; picker offers it; `pass.unblocked` audit row with `after.state="free"` and the note as reason | AC-F-10, AC-A-12, A-14 |
| TC-ADM-180 | UI | P1 | + | Unblock a `blocked(not_returned)` pass that has an open `pass_not_returned` alert | Pass `free`; the TA alert resolves (within ~1 min); `passes.updated` frame on staff and gate | AC-A-12, §6 |
| TC-ADM-181 | UI | P2 | + | Only blocked rows show "Unblock"; as TA or Security no Admin Passes tab exists | Free and in-use rows have no Unblock button. Security tablet's Passes sheet has no unblock control | UX 10 |
| TC-ADM-182 | API | P1 | - | Unblock a `free` pass; an `in_use` pass | 409 `INVALID_TRANSITION`; pass state unchanged; no audit row | AC-A-12, EC-10 |
| TC-ADM-183 | API | P1 | B | Unblock `note`: omitted body `{}`; empty string; 300 chars; 301 chars; number; null | `{}` OK (200 `PassDTO` state `free`); 300 OK; 301 -> 422; wrong type -> 422; extra key (`{"foo":1}`) -> 422; no body at all is treated as `{}` -> 200 | §4, A-14, R2, ADMIN-Q6 |
| TC-ADM-184 | API | P2 | B | Unblock pass numbers not in the table: 0, -1, 9999 (not in pool), 10000, `abc`, 1.5 | 404 `NOT_FOUND` for every one (well-formed unknown number and malformed `abc`/`1.5` alike). Never 500 | §4, A-21, ADMIN-Q8, EC-30 |
| TC-ADM-185 | API | P1 | C | Two Admins (or two parallel calls) unblock the same blocked pass | One 200; other 409 `INVALID_TRANSITION`; one `pass.unblocked` audit row; pass free once (summary free count +1 only) | A-14 |
| TC-ADM-186 | UI+API | P1 | C | Admin unblocks pass 5 while the guard simultaneously tries to admit onto pass 5 (it was blocked when the picker opened) | Admit either fails (`PASS_BLOCKED`) or succeeds after unblock; consistent final state; never both blocked and held | root §5.2 |
| TC-ADM-187 | UI | P2 | + | PassesPanel live: guard blocks a free pass on the tablet | Panel updates without reload (`passes.updated`) and the row shows blocked with reason | §6 live events |

---

## 10. Visit corrections: API

`CORR` = `POST /admin/visits/:id/correct` with `{reason, set:{...}}` and the current visit `version` in `If-Match`. Reason used unless stated: "Wrong exit time entered by guard" (>= 10 chars). On every failure: visit `version` unchanged, no `corrected` event, no pass change, no socket event.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-200 | API | P1 | + | `V-EXIT-PAST`: set `exitedAt` to a correct time on the visit's date (before now) | 200 `VisitDTO`, `version` +1, `exitedAt` updated, inside-duration recomputed. History shows one `corrected` event with `data.before/after.exitedAt`, the reason, actor, role, device. `backEntered` unchanged (not set). `visit.corrected`/`visit.upsert` emitted | AC-A-8, A-11-13, R13 |
| TC-ADM-201 | API | P1 | B | `reason`: missing; 9 chars; 10 chars; 500; 501; 10 spaces; null; number | Missing/9/501/spaces/null/number -> 422 (`VALIDATION_ERROR`); 10 and 500 -> accepted | AC-A-8, A-9 |
| TC-ADM-202 | API | P1 | - | `set` missing; `set:{}`; only `reason` in the body | 422 (`set` must have at least one key) | A-9, EC-8 |
| TC-ADM-203 | API | P1 | - | No `If-Match` header; stale `If-Match` | 428 `PRECONDITION_REQUIRED`; 412 `VERSION_CONFLICT` with `current` | §4, A-8 |
| TC-ADM-204 | API | P1 | - | Unknown visit id (valid UUID); malformed id (`abc`, 1000 chars, empty) | 404 `NOT_FOUND` for the unknown UUID and for every malformed id (404 is checked before the missing `If-Match` 428). No stack trace | §4, A-21, ADMIN-Q8 |
| TC-ADM-205 | API | P1 | - | Correct a `rescheduled` visit (`V-RESCHED`) with any `set` | 422 `CORRECTION_INVALID` (admin spec wins over root §6.6, ADMIN-Q1); visit unchanged | AC-A-9, EC-18, R13, ADMIN-Q1 |
| TC-ADM-206 | API | P1 | - | `set.status:"rescheduled"` on a `scheduled`/`arrived_waiting` visit | 422 `CORRECTION_INVALID`, visit unchanged | AC-A-9, A-9 |
| TC-ADM-207 | API | P1 | B | `set.status`: each allowed target (`scheduled, arrived_waiting, inside, stepped_out, exited, no_show, cancelled`) from several sources, supplying the needed timestamps/pass | 200 when the resulting row is valid; otherwise 422 `CORRECTION_INVALID` listing the broken invariants. Never 500; never a half-applied change. Check each move against the from-to matrix in SPEC rule 24 (see TC-ADM-236..239); cells marked T-A..T-E are "TBD engineering" and are not asserted | A-9, A-10, A-24, ADMIN-Q7 |
| TC-ADM-208 | API | P1 | - | Invalid status: `"done"`, `""`, `null`, `"EXITED"`, number | 422 `VALIDATION_ERROR` | A-9 |
| TC-ADM-209 | API | P1 | - | Set `status:"exited"` **without** `exitedAt` (for an inside visit) | 422 `CORRECTION_INVALID`; no default time is applied | AC-A-9, EC-7, A-9 |
| TC-ADM-210 | API | P1 | + | `status:"exited"` **with** `exitedAt` on the visit date and before now, for an inside visit | 200; visit exited; its pass released (see TC-ADM-218) | A-9, A-11 |
| TC-ADM-211 | API | P1 | B | Timestamps (`arrivedAt`, `admittedAt`, `steppedOutAt`, `exitedAt`, `firstArrivedAt`): now + 1 min (future) | 422 `CORRECTION_INVALID` | AC-A-9, A-9 |
| TC-ADM-212 | API | P1 | B | Timestamp on the day before the visit date; on the day after; 23:59:59 IST of the previous day; 00:00:00 IST of the visit date (allowed if <= now) | Other days -> 422 `CORRECTION_INVALID`; 00:00:00 of the visit date accepted when the resulting order is valid | AC-A-9, A-9 |
| TC-ADM-213 | API | P1 | B | Timezone input: `2026-12-12T10:30:00` (no offset), `...+05:30`, `...+00:00` (converted: `05:00Z` = 10:30 IST), `...Z` | Offset-less treated as IST; others converted. Day check uses the **IST** day (a UTC time that falls on the next IST day is judged as IST). Response shows IST | A-9 |
| TC-ADM-214 | API | P2 | - | Bad timestamp formats: `"yesterday"`, `1733990000` (epoch number), date only `2026-12-12`, `""`, `null`, `2026-13-40T00:00:00Z` | 422 `VALIDATION_ERROR`; no 500 | A-9 |
| TC-ADM-215 | API | P1 | - | Impossible order: `firstAdmittedAt` earlier than `firstArrivedAt`; `exitedAt` earlier than `admittedAt` | 422 `CORRECTION_INVALID` with `details` naming the violated invariant (I4 monotonic timestamps; both examples) | AC-A-9, A-10 |
| TC-ADM-216 | API | P1 | - | `ready:true` while the resulting status is `exited` or `inside`; `leftBeforeAdmit:true` on an admitted visit; `inside` without `admittedAt`/`passNumber` | 422 `CORRECTION_INVALID` (invariants I1-I6; `inside` without `passNumber` is 422 `CORRECTION_INVALID`, ADMIN-Q7). Visit unchanged | AC-A-9, A-10, ADMIN-Q7 |
| TC-ADM-217 | API | P1 | + | `V-EXITED-TODAY` corrected to `inside` with `passNumber:7`, pass 7 free, `in_use < N` | 200; pass 7 `in_use` held by the visit (visible in PassesPanel with holder); `passes.updated` frame; gate counter -1; visit Inside on TA dashboard | AC-A-10, A-11 |
| TC-ADM-218 | API | P1 | + | `V-INSIDE-P4` to `exited` with `exitedAt` and `passOutcome` each of: omitted, `returned`, `not_returned`, `lost` (use four visits) | `returned` -> pass 4 `free`. Omitted -> 422 `CORRECTION_INVALID` (no default, `passOutcome` is required when a pass is released), visit unchanged. `not_returned` -> pass `blocked(not_returned)` and a `pass_not_returned` TA alert. `lost` -> `blocked(lost)`, **no** alert. Counter reflects each | AC-A-11, A-11, R2, ADMIN-Q7 |
| TC-ADM-219 | API | P1 | - | Correct to `inside` with a pass that is `in_use` by someone else; a `blocked` pass; with the pool full (`in_use = N`) | 409 `PASS_IN_USE`; 409 `PASS_BLOCKED`; 409 `POOL_FULL`. Visit and passes unchanged, no event, no partial change | AC-A-10, EC-6 |
| TC-ADM-220 | API | P1 | B | `passNumber`: 0, -1, 1.5, "7", not in pool (e.g. 99 when pool is 1-15), inactive (removed) pass, null | 422 `PASS_INVALID` (unknown number) or `VALIDATION_ERROR` (wrong type); inactive pass: per spec "free active pass" required -> rejected. No 500 | A-11 |
| TC-ADM-221 | API | P2 | + | `V-INSIDE-P4` corrected to a different `passNumber` (6) while staying `inside` | With `passOutcome:"returned"` the old pass 4 is released (free) and pass 6 is `in_use`; only one pass held; one `corrected` event. Without `passOutcome` -> 422 `CORRECTION_INVALID` (a pass is released, so the outcome is required), nothing changed | A-11, ADMIN-Q7 |
| TC-ADM-222 | API | P2 | - | `passOutcome` invalid (`"ok"`, `"damaged"`, `true`) | 422 | §4, R2 |
| TC-ADM-223 | API | P2 | - | `passOutcome` supplied when the visit holds no pass / stays inside on the same pass | 422 `CORRECTION_INVALID` (no pass is released); visit unchanged | A-11, ADMIN-Q6, EC-24 |
| TC-ADM-224 | API | P1 | + | Correct an anonymised visit (`V-ANON`) | 200 allowed; `corrected` event written; no PII appears in the response or event | EC-9 |
| TC-ADM-225 | API | P1 | + | Correct `V-OTHERDAY` (earlier day) as Admin; same call as TA and Security | Admin 200 (any visit date). TA and Security 403 | A-8, D23 |
| TC-ADM-226 | API | P2 | + | Change `late` (true/false) and `ready` via `set` on a valid status; and `slotStart` within the same day | Applied if the resulting row is valid. `slotStart` must be on the visit date; a slot **later than now** is accepted (a plan, not an event); a `slotStart` on another date is 422. After a slot correction on a `scheduled` visit the Late flag is recomputed (cleared when `now < newSlot + grace`; visible on dashboard) | §4, A-9, ADMIN-Q5, EC-23 |
| TC-ADM-227 | API | P1 | - | Mass assignment in `set`: `id`, `version`, `candidateId`, `visitDate`, `qrToken`, `backEntered`, `anonymisedAt`, `notes`, and an unknown key `foo` | 422 `VALIDATION_ERROR` for each unknown or non-allowed key (strict, R2; `visitDate` cannot be changed, use Reschedule); those fields are **never** changed; `backEntered` stays as before | A-9, A-12, §4, R2, ADMIN-Q5, ADMIN-Q6 |
| TC-ADM-228 | API | P1 | + | Correction to the **same** value that is already stored (for example `exitedAt` unchanged) | No-op: 200 with the current `VisitDTO`, `version` unchanged, **no** `corrected` event, no audit row, no socket frame, no pass change. With one changed and one unchanged key only the changed one is applied and listed | A-13, R5, ADMIN-Q6, EC-22, AC-A-21 |
| TC-ADM-229 | API | P1 | + | Audit trail check: after a good correction read the visit history and the audit feed (`entityType=visit`) | Exactly **one** `corrected` visit event (feed action `visit.corrected`); **no** extra `AuditLog` row; `data.before/after` list changed fields only, no name/phone/email; reason shown; actor role Admin, device id when sent | AC-A-8, A-13, AC-A-19 |
| TC-ADM-230 | API | P1 | C | Two Admins correct the same visit with the same `If-Match` in parallel (repeat 10x) | One 200, one 412 every time; only one `corrected` event | A-11, A-8 |
| TC-ADM-231 | API | P1 | C | Admin corrects `V-EXITED-TODAY` to `inside` pass 7 while a guard admits another visit onto pass 7 | One wins, the other gets `PASS_IN_USE`; pass 7 has exactly one holder; no half-change | AC-A-10, test C5 |
| TC-ADM-232 | API | P2 | C | Admin corrects a visit while TA edits/cancels the same visit (parallel) | Whoever commits second with the old version gets 412; no lost update | A-8 |
| TC-ADM-233 | UI+API | P1 | + | Cross-module: correct a visit's `exitedAt`/status, then check TA dashboard counters, visit history, gate snapshot, reports (`/reports/metrics` for that date) | Counters (Inside/Exited), inside/wait durations and report values follow the corrected data; other visits unchanged; socket `visit.upsert` (cause `corrected`) seen live on the TA dashboard | A-13, §6 |
| TC-ADM-234 | UI | P2 | + | Stale alert: a visit from yesterday still `inside` (carry-over alert `eod_open_items`); Admin corrects it to `exited` with `exitedAt` | Alert count drops/resolves within ~2 min | §6 (coordination resolves stale alerts) |
| TC-ADM-235 | API | P1 | S | Error bodies of correction failures | No candidate name, phone, email or notes in `message` or `details`; 409 pass errors do not reveal personal data of the holder | S3, N8 |
| TC-ADM-236 | API | P1 | B | From-to matrix, moves **to `inside`** (from `scheduled`, `arrived_waiting`, `stepped_out`, `exited`, `no_show`): once without `passNumber`, once with a free pass and `admittedAt`, once with a pass already in use | Without `passNumber`: 422 `CORRECTION_INVALID`. With free pass: 200, pass `in_use`, `exitedAt` cleared (when coming from `exited`), `ready` false, `leftBeforeAdmit` cleared (from `exited`). Pass in use: 409 `PASS_IN_USE`. No partial change on failure | A-24, A-11, ADMIN-Q7, AC-A-24 |
| TC-ADM-237 | API | P1 | B | From-to matrix, moves **away from `inside`** (to `arrived_waiting` with `arrivedAt`, `stepped_out`, `exited` with `exitedAt`): each without `passOutcome`, then with `returned`, `not_returned`, `lost` | Without `passOutcome`: 422 `CORRECTION_INVALID`. With: pass released (`returned` -> `free`) or `blocked(not_returned\|lost)`; visit holds no pass afterwards (I3). Also a pass swap while staying `inside` needs `passOutcome` | A-11, A-24, ADMIN-Q7, AC-A-24 |
| TC-ADM-238 | API | P1 | B | From-to matrix, moves **to `exited`** from `scheduled`, `arrived_waiting` (also with `leftBeforeAdmit:true`), `stepped_out`, `no_show`; and `exited` -> `arrived_waiting` | Without `exitedAt`: 422 `CORRECTION_INVALID`. With `exitedAt` on the visit date, <= now and >= `firstAdmittedAt`: 200, `ready` cleared. `leftBeforeAdmit:true` accepted only when `firstAdmittedAt` is null. Leaving `exited` clears `leftBeforeAdmit` | A-24, ADMIN-Q7, AC-A-24 |
| TC-ADM-239 | API | P2 | X | From-to matrix cells marked **TBD engineering** (SPEC rule 24, T-A..T-E): move to `scheduled` from a progressed status; to `stepped_out` without `steppedOutAt`; to `no_show`/`cancelled` from `arrived_waiting`/`inside`/`stepped_out`/`exited`; out of `cancelled` | Behaviour not yet decided: record the actual result (code, cleared fields) and send to engineering; do not mark pass/fail. `rescheduled` is never a source or target (see TC-ADM-205/206) | A-24, ADMIN-Q7 |

---

## 11. Visit corrections: UI (Data tools tab)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-240 | UI | P1 | + | `/admin/audit?tab=tools`: use VisitFinder: type 1 char, then 2 chars of a name, add a date range | 1 char: no search sent. 2+: results list (name, date, slot, requirement, status). Selecting loads the correction panel | §5 VisitFinder |
| TC-ADM-241 | UI | P1 | + | Panel layout: current value and new value side by side for changed fields; "Apply correction" state | Disabled until at least one field changed **and** reason valid (>= 10 chars after trim). Sends **only changed fields** (check request body) with `If-Match` of the loaded version | AC-F-13, UX 17 |
| TC-ADM-242 | UI | P1 | + | Correct `V-EXIT-PAST` exit time with the date-time control, reason, Apply | `POST` carries ISO with `+05:30`. Toast with "View audit trail" link; panel refreshes from the response; link opens the audit feed filtered to the visit | UX 18, UX 20 |
| TC-ADM-243 | UI | P1 | - | Select a `rescheduled` visit | No correction form; text "Rescheduled visits can't be corrected. Use the reschedule flow." | AC-F-21, UX (R13) |
| TC-ADM-244 | UI | P1 | - | Set status `exited` without an exit time; then a timestamp in the future; then a timestamp on another date | Client blocks each inline (submit disabled/field error); no request sent | AC-F-21, UX 17 |
| TC-ADM-245 | UI | P1 | - | Reach a server 422 `CORRECTION_INVALID` (for example `ready` with `inside` if the client lets it through, or an order violation) | Banner on the panel shows the server `message`; entered values stay; no auto-retry | AC-F-14, UX 17 |
| TC-ADM-246 | UI | P1 | - | Pass-related correction to `inside` with pass in use / pool full | Warning "This will allocate or release pass N" before apply; 409 `PASS_IN_USE` / `POOL_FULL` message in a banner, form not cleared | UX 17 |
| TC-ADM-247 | UI | P1 | C | Open the panel; another Admin (or TA) changes the visit; press Apply | 412 -> blocking banner "Someone else changed this." with Load latest / Reapply; **not** auto-retried | UX 8 |
| TC-ADM-248 | UI | P2 | + | Deep link `/admin/audit?tab=tools&visitId=<existing id>`; and with a deleted/unknown id | Existing: panel loads with the visit. Unknown: `EmptyState` "Visit not found" | frontend §9 |
| TC-ADM-249 | UI | P2 | + | From the audit log (audit file area) click "Correct this visit" on a visit row | Opens Data tools with `visitId` set and the visit loaded | UX 16 |
| TC-ADM-250 | UI | P2 | + | Correction panel for an anonymised visit | Panel works (only non-PII fields shown); name shows "Anonymised" | EC-9 |
| TC-ADM-251 | UI | P2 | X | Double-click Apply; Apply with slow network | One request (submit disabled while pending); one `corrected` event in history | UX 1 |
| TC-ADM-252 | UI | P3 | X | Try hostile reason text (`<script>`, very long text pasted, emoji) | Stored and displayed as text; length limit 500 enforced; no HTML rendered in the audit view | S |
| TC-ADM-253 | UI+API | P1 | S | Reason/note masking: type an email (`a@b.com`) and a phone (`9876543210`) into the correction `reason`, the anonymise `reason` and the unblock `note` (UI and API) | Under each of these fields the UI shows "Don't enter phone numbers or emails". The request is accepted (200/204, not rejected). In the audit feed and visit history the email-like and phone-like parts are masked (mask token: TBD engineering); the rest of the text stays | A-23, AUDIT-Q13, AC-A-23 |

---

## 12. Retention run

Retention needs **old** data (visits older than `retentionMonths`). Create fixtures with `npm run qa:seed -- past-visits` (R11, staging only); the run can also be started with `npm run qa:run-job -- retention-purge`. The run is asynchronous: after the 202, wait up to ~1 minute and read the `retention.run` audit row (Audit tab, `action=retention.run`).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-260 | API | P1 | + | `POST /admin/retention/run` with `{}` as Admin | 202 `{data:{queued:true, jobId}}`; later exactly one `retention.run` audit row: entity `system`, `meta:{trigger:"manual", anonymisedVisits, anonymisedCandidates, skippedVisits, requestedById}`; the actor is the **Admin who clicked** (a scheduled 02:00 run shows actor System, `trigger:"scheduled"`). Counts and trigger are visible in the audit feed meta | A-17, A-18, R14, JOBS-Q11, AUDIT-Q1 |
| TC-ADM-261 | API | P1 | C | Send the request twice quickly (Postman Runner, 5 parallel; also double-click in UI) | All responses 202 with the same/valid `jobId`; only one job executes (one `retention.run` row for the burst) | AC-A-16, A-18, EC-11 |
| TC-ADM-262 | API | P1 | + | Request body variants: no body, `{}`, `{"x":1}`, wrong content type | `{}`/no body -> 202; extra field `{"x":1}` -> 422 `VALIDATION_ERROR` (no job queued); never 500 | §4, R2, ADMIN-Q6 |
| TC-ADM-263 | UI+API | P1 | + | Run on `C-DONE` (old visits). Before the run capture `/reports/metrics` for the old date range and the visit list; after the run compare | Old visits: name "Anonymised", email/phone empty, notes and panel text empty, `anonymisedAt` set. **Status, flags, timestamps, durations, requirement, pass numbers unchanged**; `/reports/metrics` for that range **identical** before/after | AC-A-13, A-16 |
| TC-ADM-264 | UI+API | P1 | + | After TC-ADM-159 (retention lowered 6 to 1) press Run | Larger set anonymised than at 6 months; count in the audit row matches; no errors; PUT itself had not purged | EC-14, A-6 |
| TC-ADM-265 | API | P1 | B | Cutoff boundary: a visit exactly `retentionMonths` calendar months ago (same calendar day) and one a day older; one a day newer | Only the older-than-cutoff visit (`visitDate < today - months`) is anonymised; the exact cutoff day and newer stay intact (fixtures from `qa:seed -- past-visits`) | A-15, R11 |
| TC-ADM-266 | API | P1 | + | `C-MIX` (old visit + newer visit in window) | Old visit anonymised; the **candidate** row is kept (name/contact intact) until the newer visit ages out | AC-A-14, EC-12 |
| TC-ADM-267 | API | P1 | + | Run twice in a row (second after the first finished) | Second run changes nothing and writes its **own** `retention.run` row with zero counts (one row per executed run, even with zero counts) | AC-A-15, A-17, JOBS-Q12, AUDIT-Q1 |
| TC-ADM-268 | API | P1 | + | Scope check on an anonymised old visit using owner APIs/screens: contact notes, unscheduled arrival rows, import batch data, email log | Contact note text, unscheduled `name/phone/note`, imported row data, email `toEmail/subject/error` wiped; `VisitEvent` `reason` null and `data` only has allow-listed keys (`changedFields, passNumber, passOutcome, reEntry`) | A-16, §10.7 |
| TC-ADM-269 | UI+API | P1 | + | Gate/search effects: scan the old QR of an anonymised visit; search the old name/phone on the gate | `QR_UNKNOWN` (token nulled); search never matches (see gate TC-G-016, TC-G-027) | A-16, GATE-Q3 |
| TC-ADM-270 | UI+API | P2 | + | Large run: `qa:seed -- past-visits` with > 1000 old visits (more than 500 per batch); run | All eligible rows anonymised, counts equal to seeded numbers; TA and gate screens stay responsive during the run; no errors | A-17 |
| TC-ADM-271 | UI | P1 | + | RunRetentionButton: click "Run retention now" | Typed-confirmation dialog; type `ANONYMISE` exactly -> button enabled; wrong case (`anonymise`), extra space, partial -> disabled. Cancel sends nothing | AC-F-16, §5 |
| TC-ADM-272 | UI | P1 | + | Confirm the run | One `POST /admin/retention/run` (once, check Network); 202; toast "Retention job queued" with `jobId` and a link to `/admin/audit?tab=log&action=retention.run` | AC-F-16, UX 13 |
| TC-ADM-273 | UI | P1 | + | Change any retention-tab field (form dirty) | "Run retention now" disabled with tooltip "Save your settings first"; after Save it is enabled and the run uses the **saved** value | UX 13 |
| TC-ADM-274 | UI | P2 | + | Retention tab text | Helper text states anonymisation is irreversible and keeps aggregate figures; shows what is wiped | UX 13 |
| TC-ADM-275 | UI | P2 | + | Scheduled run: the morning after (02:00 IST) read the audit feed | A `retention.run` row with `trigger:"scheduled"` exists once per night, actor System. On QA staging with no schedule use `npm run qa:run-job -- retention-purge` (and `qa:reset-job` to clear the run marker) instead of waiting | A-18, D29 |
| TC-ADM-276 | UI | P2 | S | Look for any way to undo an anonymisation (UI buttons, API) | None exists; data stays wiped | §10 out of scope |
| TC-ADM-277 | API | P2 | + | Run when nothing is eligible | 202; audit row with zero counts (still written); no errors | A-17, JOBS-Q12 |
| TC-ADM-278 | API | P1 | + | Old visits (older than the cutoff) that are `arrived_waiting`, `inside`, `stepped_out`, or hold a pass (`qa:seed -- past-visits`); run retention | Those visits are **skipped**: not anonymised, listed in the run summary / audit `meta.skippedVisits`; their candidates stay intact. Old visits in terminal states are anonymised in the same run. A later run after they are closed anonymises them | A-15, JOBS-Q10, EC-27 |
| TC-ADM-279 | API | P2 | S | Click "Run retention now" / call `POST /admin/retention/run` 3 times within one minute (after the first run finished) | 1st and 2nd 202; 3rd 429 `RATE_LIMITED` with `Retry-After`; the 429 writes no audit row. (Concurrent clicks while a job is queued still coalesce into one job, TC-ADM-261) | A-22, R6, ADMIN-Q15, AC-A-16 |

---

## 13. Anonymise on request (DPDP)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-280 | API | P1 | + | `C-DONE` (finished visits of any age), reason of 10+ chars | 204 empty body. All the candidate's visits (any age) anonymised immediately; name "Anonymised", contact fields empty; status/times/pass numbers unchanged. One `candidate.anonymised` audit row (entity `candidate`, `reason`, `meta:{visits:n}`) with no name/phone/email | AC-A-17, A-19 |
| TC-ADM-281 | API | P1 | + | `C-UNSCH`: candidate with a linked unscheduled arrival | The linked unscheduled arrival row name/phone/note are wiped too | AC-A-17, A-19 |
| TC-ADM-282 | API | P1 | B | `reason`: missing, 9 chars, 10, 500, 501, 10 spaces, null | 422 for missing/9/501/spaces/null; 10 and 500 accepted (use fresh candidates for accepted cases) | §4, A-19 |
| TC-ADM-283 | API | P1 | - | `C-LIVE` variants: visit `scheduled` today; `scheduled` tomorrow; `arrived_waiting`; `inside`; `stepped_out` | 409 `INVALID_TRANSITION` with `details.reason="ACTIVE_VISITS"` each; nothing changed (candidate name intact, no audit row) | AC-A-17, EC-13, R14 |
| TC-ADM-284 | API | P1 | + | After the TA cancels/completes the blocking visit, repeat the call | 204 | A-19 |
| TC-ADM-285 | API | P2 | + | `C-FUTURE-DONE` (visit dated tomorrow, status `cancelled` and `rescheduled`; also `no_show`/`exited` today) | Not blocking: 204 (only `scheduled`, `arrived_waiting`, `inside`, `stepped_out` on today or later block) | A-19 |
| TC-ADM-286 | API | P3 | B | An old visit (before today) still in status `scheduled` (stale fixture from `qa:seed -- past-visits`) | Not blocking by the rule (`visitDate >= today` only); candidate anonymised | A-19 |
| TC-ADM-287 | API | P1 | + | Repeat the request on an already anonymised candidate | 204 again; **no** new audit row | AC-A-17, A-19 |
| TC-ADM-288 | API | P1 | C | Two parallel anonymise calls for the same candidate | Both 204; one `candidate.anonymised` row only; no deadlock/500 | A-19 |
| TC-ADM-289 | API | P1 | - | Unknown candidate id (valid UUID); malformed id | 404 `NOT_FOUND` for both the unknown UUID and a malformed id | §4, A-21, ADMIN-Q8 |
| TC-ADM-290 | API | P1 | + | Aggregates after anonymise: compare dashboard counters and `/reports/metrics` for the candidate's dates before and after | Identical numbers; only personal fields change | AC-A-13, N8 |
| TC-ADM-291 | UI+API | P1 | + | Cross-module after anonymise: gate scan old QR and search by name; TA schedule/search for the name; invite email history of the candidate | Scan `QR_UNKNOWN`; search by old name finds nothing; TA lists show "Anonymised"; contact notes empty | A-16, A-19 |
| TC-ADM-292 | API | P2 | S | Inspect the 409/422/404 error bodies | `details` has only `reason`; no candidate name, phone, email | N8 |
| TC-ADM-293 | UI | P1 | + | AnonymiseCandidatePanel: find a person via VisitFinder, select | Confirmation text names the person and says "This cannot be undone."; Submit disabled until typed word `ANONYMISE` matches (case exact) **and** reason valid (>= 10 chars) | AC-F-15, UX 19 |
| TC-ADM-294 | UI | P1 | + | Submit a valid anonymise | One `POST /admin/candidates/:id/anonymise`; 204; message "Candidate anonymised"; search results refresh and the name now reads "Anonymised" | AC-F-15, UX 19 |
| TC-ADM-295 | UI | P1 | - | Candidate with a live/future visit (`C-LIVE`) | Message "This candidate has live or future visits. Close or cancel them first." (409 `ACTIVE_VISITS`); form stays filled; nothing anonymised | AC-F-20, UX 19 |
| TC-ADM-296 | UI | P2 | - | Select an already anonymised visit (name "Anonymised") | "Already anonymised"; Submit disabled; no request | frontend §9 |
| TC-ADM-297 | UI | P2 | X | Select the wrong person (two candidates named "A. Sharma"): verify the confirmation names the right visit/phone-last-4/date | Confirm text lets the Admin tell them apart; wrong pick can be cancelled before submit | UX 19 |
| TC-ADM-298 | UI | P2 | X | Anonymise a candidate, then TA creates a new visit for the same email/phone | A **new** candidate is created with the entered name/contact; the anonymised row is never re-identified (stays "Anonymised"); old visits of the anonymised candidate stay anonymised | A-19, ADMIN-Q14, EC-28, AC-A-17 |
| TC-ADM-299 | API | P2 | B | Anonymise `reason` / correction `reason` with leading and trailing spaces; extra key `{"reason":"...","x":1}` on anonymise | Reason is trimmed before the 10-char check (10 spaces -> 422); extra key -> 422 `VALIDATION_ERROR`; nothing changed | A-9, A-19, R2, ADMIN-Q6, ADMIN-Q10 |

---

## 14. Cross-cutting security, data scope and robustness

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-ADM-310 | API | P1 | S | Inspect the WebSocket frames on the **gate tablet** (Security) and a TA browser after an Admin settings save | Frames carry `PublicSettings` only; no `inviteBody`, privacy notice, retention, `version` | §6, A-7 |
| TC-ADM-311 | API | P1 | S | Search every response and error body of this module (including 4xx/5xx) for: password, token, secret, DB host, stack traces (`at ` lines), SQL text | None present | S |
| TC-ADM-312 | API | P1 | S | Malformed requests on each admin route: invalid JSON, empty body on PUT, array instead of object, wrong content type, 10 MB body, JSON with deep nesting | 400 `MALFORMED_REQUEST` / 413 / 422; no 500; nothing changed | S |
| TC-ADM-313 | API | P1 | S | Injection strings (`'; DROP TABLE`, `%`, `_`, `${7*7}`, template syntax `{{7*7}}`, null byte, `<script>`) in reasons, notes, template and office text | Treated as plain text; stored/returned as typed; unknown `{{...}}` in template fields -> 422 naming it; no execution | A-2 |
| TC-ADM-314 | API | P1 | S | Audit completeness: for each successful admin mutation (settings change, pass pool sync, unblock, correction, anonymise, retention run) read the audit feed | Exactly one row each (`settings.updated`, plus `pass.pool_synced` if `passNumbers` changed, `pass.unblocked`, `corrected` visit event only, `candidate.anonymised`, `retention.run`); actor, role, device filled; no PII in `before/after` | AC-A-19, N7 |
| TC-ADM-315 | API | P1 | S | Failed or no-op calls (422, 409, 412, 428, 403, 429, no-op PUT, no-op correction, repeated anonymise) | No audit row written, no event emitted, no version change | AC-A-19, A-4 |
| TC-ADM-316 | UI+API | P2 | S | Privilege check by session swap: Admin copies the PUT request as cURL, then runs it with a TA cookie | 403; settings unchanged | D19 |
| TC-ADM-317 | API | P2 | S | Hammer `POST /admin/retention/run` and `PUT /admin/settings` (e.g. 100 calls/min) | Admin routes allow 60/min/user, retention run 2/min: calls beyond that get 429 `RATE_LIMITED` (see TC-ADM-115, TC-ADM-279); no corruption; one job only; 429s not audited | A-18, A-22, ADMIN-Q15 |
| TC-ADM-318 | UI | P2 | S | Session expiry mid-edit: leave settings form dirty, expire the session (or log out in another tab), press Save | Redirect to login or clear 401 message; edits are not sent; after login the form reloads from server | N-security |
| TC-ADM-319 | UI | P2 | X | Browser Back/Forward, reload, and two tabs of the same Admin on `/admin/settings` | No stale save; second tab's Save after first tab's save gets 412 and the conflict banner | UX 8 |
| TC-ADM-320 | UI | P3 | X | Accessibility and usability: keyboard-only navigation of the settings tabs and dialogs, screen reader labels on Save/Discard/Unblock, zoom 200 %, colour not the only signal for "differs from default"/errors | Usable; focus trapped in dialogs; messages not colour-only | N12 |
| TC-ADM-321 | UI | P2 | X | Browsers: Chrome, Edge, Safari desktop for the date-time control (IST conversion) and the sandboxed preview iframe | Same behaviour; times sent with `+05:30` | UX 20 |

---

## 15. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Settings vandal."** Change every setting to its edge value at once (N=200 from 1, grace 0, retention 1, one office day, close = EOD), save, then watch gate tablet, TA dashboard, alerts and Mailpit for oddities. Restore baseline.
2. **"Two Admins."** Both edit different tabs of the same form, save in different orders, with the gate tablet and a TA open. Is anything lost, merged wrongly or shown stale?
3. **"Shrinking pool under load."** Guards admit and exit while Admin shrinks and grows the pool several times; blocked and in-use passes are removed and re-added. Hunt for a pass held twice, an admit on an inactive pass, wrong counters.
4. **"Template trickery."** Try every placeholder, odd spacing/case, nested braces, HTML, very long text, newline tricks, then inspect Preview and real Mailpit emails (also in cancellation).
5. **"Time traveller."** Use EOD/open/close/office-day changes around the current minute; look for double EOD alerts, missed ones, late flags changing, and whether the next day behaves.
6. **"Wrong fix."** Use corrections to break a visit on purpose: backwards timestamps, status moves in every direction, pass swaps, outcomes. Is any invalid combination accepted? Check the visit still renders on TA, gate and reports.
7. **"Right to be forgotten."** Anonymise candidates in every visit state, then try to find them by scan, search, reports, exports, emails, alerts, audit feed (reason text), notes. Look for leaked PII.
8. **"Retention on a busy day."** Start the retention run while guards and TA work; watch for errors, slow screens, wrong counters.
9. **"Role bleed."** Use TA and Security sessions against every route and screen of this module; check responses, socket frames and error bodies for data they must not see.

---

## 16. Traceability (backend and frontend acceptance -> test cases)

| Spec | Test cases |
|---|---|
| AC-A-1 | TC-ADM-001..008, 011, 022, 024 |
| AC-A-2 | TC-ADM-100..103 |
| AC-A-3 | TC-ADM-041, 044, 046, 048, 049, 061, 064..065, 083..086, 107..108, 113 |
| AC-A-4, 5 | TC-ADM-151, 170..172 |
| AC-A-6 | TC-ADM-105..106 |
| AC-A-7 | TC-ADM-111..112 |
| AC-A-8, 9 | TC-ADM-200..201, 205..206, 209, 211..212, 215..216, 229 |
| AC-A-10, 11 | TC-ADM-217..219, 231 |
| AC-A-12 | TC-ADM-179..180, 182, 185 |
| AC-A-13..15 | TC-ADM-263, 266..267, 290 |
| AC-A-16 | TC-ADM-261, 262, 279 |
| AC-A-17 | TC-ADM-280..281, 283, 287, 298 |
| AC-A-18 | audit file (feed); TC-ADM-008 for the 403 only |
| AC-A-19 | TC-ADM-113, 229, 314..315; "layering lint confirms admin writes only through owners" is developer-only |
| AC-A-20 (check order) | TC-ADM-103..104, 204 |
| AC-A-21 (correction no-op, strict keys, slotStart) | TC-ADM-223, 226..228 |
| AC-A-22 (rate limit) | TC-ADM-115, 279, 317 |
| AC-A-23 (reason masking) | TC-ADM-253 |
| AC-A-24 (from-to matrix) | TC-ADM-207, 236..239 |
| AC-A-25 (retention skips non-terminal) | TC-ADM-278 |
| AC-A-26 (pass re-add) | TC-ADM-176 |
| Backend rules A-1..A-7 (settings) | TC-ADM-020..024, 040..049, 060..068, 080..093, 100..115 |
| A-8..A-13 (corrections) | TC-ADM-200..239 |
| A-14 (unblock) | TC-ADM-179..187 |
| A-15..A-19 (retention/anonymise) | TC-ADM-260..299 |
| A-20 (audit viewer) | audit file |
| A-21 (check order, strict body, CSRF code) | TC-ADM-011, 103..104, 107, 184, 204, 262, 289 |
| A-22 (rate limits) | TC-ADM-115, 279, 317 |
| A-23 (reason masking) | TC-ADM-253 |
| A-24 (from-to table) | TC-ADM-207, 236..239 |
| Edge cases EC-20..33 | EC-20 TC-083; EC-21 TC-048; EC-22 TC-228; EC-23 TC-226; EC-24 TC-223, 237; EC-25 TC-236; EC-26 TC-176; EC-27 TC-278; EC-28 TC-298; EC-29 TC-103..104; EC-30 TC-184, 204, 289; EC-31 TC-115, 279; EC-32 TC-253; EC-33 TC-107, 183, 262, 299 |
| Product decisions ADMIN-Q1..Q15, JOBS-Q3/Q4/Q10..Q13, COORD-Q12/Q17, INVITES-Q6/Q11, AUDIT-Q1/Q12/Q13, GATE-Q10, REALTIME-Q2, R1-R12 | See section 17 "Resolved decisions" |
| Edge cases EC-1..19 | EC-1 TC-102, 109, 128; EC-2 TC-172; EC-3 TC-171, 173; EC-4 TC-041; EC-5 TC-154..156; EC-6 TC-219; EC-7 TC-209; EC-8 TC-202; EC-9 TC-224, 250; EC-10 TC-182; EC-11 TC-261; EC-12 TC-266; EC-13 TC-283; EC-14 TC-159, 264; EC-15 TC-154, 163; EC-16 TC-084; EC-17 TC-085; EC-18 TC-205; EC-19 TC-041, 046, 065 |
| Frontend AC-F-1..4, 22 | user management and audit feed: users/audit files (not here) |
| AC-F-5..9 | TC-ADM-121, 125..126, 129, 132, 134 |
| AC-F-10 | TC-ADM-179 |
| AC-F-11, 12 | audit file |
| AC-F-13, 14, 21 | TC-ADM-241, 243..245 |
| AC-F-15, 20 | TC-ADM-293..295 |
| AC-F-16 | TC-ADM-271..272 |
| AC-F-17, 18, 19, 23 | TC-ADM-009, 010, 067, 125, 132 |
| AC-F-24 | users file |
| Binding resolutions R13, R14, L5 | R13 TC-ADM-200, 205..212, 229; R14 TC-ADM-041, 046, 065, 260..262, 283; L5 TC-ADM-084..088, 133 |
| Developer-only (not testable black-box) | Layering lint, `transition()` publishes no events, no direct SQL in `AnonymisationService`, advisory pool lock internals, job `retryLimit 2` behaviour and batch transaction boundaries, cron string registration, `NODE_ENV=test` no-cron rule, DB CHECK constraints `chk_settings`, 50-iteration race counts. QA covers the visible effects in sections 6, 9, 10, 12 |

---

## 17. Resolved decisions

All open questions of the earlier draft are answered in `product-decisions.md` (accepted 2026-12-13, section 9 and the global rules in section 1). Decisions marked "TBD engineering" are listed in SPEC rule 24.

| ID | Decision | Affected cases |
|---|---|---|
| ADMIN-Q1 | Correcting a `rescheduled` visit (or targeting `rescheduled`) is 422 `CORRECTION_INVALID`; the admin spec wins over root §6.6 | TC-ADM-205, 206 |
| ADMIN-Q2 | `passesFullAlertMinutes` is an integer 1-240 in UI and API | TC-ADM-047, 048, 131, 132 |
| ADMIN-Q3 | `privacyNotice` is required (1-2000, empty/whitespace -> 422); `reportingInstructions` optional (0-2000) | TC-ADM-083, 132 |
| ADMIN-Q4 | Check order per R1/R3: 428 -> 422 -> 412; malformed `If-Match` (`*`, empty, `abc`, `"-1"`) -> 422 | TC-ADM-103, 104, 114 |
| ADMIN-Q5 | Corrected `slotStart` must be on the visit date and may be later than now; event timestamps <= now and on the visit date; `visitDate` cannot be corrected; Late recomputed after a slot correction | TC-ADM-226, 227 |
| ADMIN-Q6 | Unknown keys -> 422; correction to the stored value is a no-op (200, no version bump, no event); `passOutcome` without a released pass -> 422; extra body on `retention/run` -> 422 | TC-ADM-107, 183, 223, 227, 228, 262, 299 |
| ADMIN-Q7 | From-to table published in SPEC rule 24: to `inside` needs a free `passNumber` (else 422 `CORRECTION_INVALID`) and clears `exitedAt`; away from `inside` needs `passOutcome`; to `exited` needs `exitedAt`; `rescheduled` never source or target; undecided cells are TBD engineering | TC-ADM-207, 215, 216, 218, 221, 236..239 |
| ADMIN-Q8 | Malformed id/number in the path -> 404 `NOT_FOUND` | TC-ADM-184, 204, 289 |
| ADMIN-Q9 | QA tooling per R11 (`qa:seed -- past-visits`, `qa:run-job`, `qa:reset-job`, `qa:set-clock`), staging only | Sections 0.4, 12; TC-ADM-200, 225, 234, 260..270, 275, 286 |
| ADMIN-Q10 | Whitespace-only text rejected after trim; placeholders case-sensitive, spaces inside braces tolerated, `{{{x}}}` / unclosed `{{` / unknown -> 422 | TC-ADM-082, 084, 092, 093, 132, 299 |
| ADMIN-Q11 | `idleLockMinutes` stays environment-only (10 min, D28); removed from admin scope and public settings | TC-ADM-001, 022, 024, 107 |
| ADMIN-Q12 | `passNumbers` and `officeDays` appear in audit as full before/after lists (max 200); text fields only as `changedFields` | TC-ADM-111, 112 |
| ADMIN-Q13 | Re-adding a removed number that still exists reactivates the same pass row, keeping state and holder | TC-ADM-176 |
| ADMIN-Q14 | After anonymise-on-request a new visit with the same email/phone creates a new candidate; anonymised rows are never re-identified | TC-ADM-298 |
| ADMIN-Q15 | Admin routes 60/min/user, manual retention run 2/min; 429 `RATE_LIMITED`, not audited | TC-ADM-115, 279, 317 |
| Other modules | GATE-Q10 (device mismatch 401, CSRF 403 `details.reason:"csrf"`), REALTIME-Q2 (`endOfDayTime` public, no `idleLockMinutes`), JOBS-Q3/COORD-Q12 (passes-full clock = last change of any pass, "Alerts & operations" tab), JOBS-Q4/Q13 (settings cache <= 60 s), COORD-Q17/JOBS-Q9 (Late only on office days, today), JOBS-Q10 (retention skips non-terminal visits), JOBS-Q11/Q12 (actor = clicking Admin; one `retention.run` row per run, even with zero counts), INVITES-Q11 (From-header name), AUDIT-Q1, AUDIT-Q13 (reason masking) | TC-ADM-001, 011, 012, 158, 165, 166, 167, 253, 260, 267, 277, 278 |
