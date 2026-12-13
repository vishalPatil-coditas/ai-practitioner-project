# Product decisions — answers to the QA open questions

**Status:** accepted by the product owner on 2026-12-13, including the four outside-product items: audit rows show "Former user" for anonymised staff (AUDIT-Q14), reasons get a UI hint plus server-side masking (AUDIT-Q13), India-only mobile numbers (R9), and strict 422 on unknown body keys (R2). Specs and `test-cases.md` files are being updated to match.
**Covers:** all 162 open questions in the eleven `backend/src/modules/*/test-cases.md` files (IDs below are `<MODULE>-Q<n>`).
**Built on:** `requirement.md` (D1–D35 and the O-list). Where an answer overrides spec text, the right-hand column says which spec changes.

Tags in the "Change" column: **[spec]** a SPEC.md must be edited · **[build]** new engineering work · **[none]** the spec already says this and QA just gets a firm expected result.

---

## 1. Global rules (settle many questions at once)

| # | Rule | Settles |
|---|---|---|
| R1 | **Order of checks on every request:** 401 session → 400 `DEVICE_ID_REQUIRED` (Security only) → 403 role → 404 unknown/malformed id → 428 missing `If-Match` → 422 body/query validation → 412 stale version → 409 business rule. | GATE-Q10, USERS-Q6, ADMIN-Q4 |
| R2 | **Validation.** Unknown keys in a **body** → 422 `VALIDATION_ERROR` (strict). Unknown **query** params are ignored; a known param with a bad value → 422. A malformed id in the path (not a UUID, not an integer) → 404 `NOT_FOUND`. Text fields are trimmed; whitespace-only counts as empty. A missing body on `{}`-bodied routes is treated as `{}`. | USERS-Q4, Q9, Q13; ADMIN-Q6, Q8, Q10; COORD-Q5, Q15; REPORTING-Q4; SCHED-Q12 |
| R3 | **`If-Match`** must be `"<n>"` or `W/"<n>"`. Missing where required → 428. `*`, unquoted, empty, `abc` → 422. Stale → 412 with `current`. | USERS-Q3, SCHED-Q10, ADMIN-Q4 |
| R4 | **Lists.** Default `pageSize` 25, max 100 (audit/export-style feeds: default 50, max 200). `page`/`limit` < 1 or non-numeric → 422; page past the last → 200 with empty list. Sort `field` = asc, `-field` = desc. **NULLs sort last in both directions.** | USERS-Q1, SCHED-Q8, COORD-Q11, REPORTING-Q4, Q5, AUDIT-Q5 |
| R5 | **A save that changes nothing** (PATCH with same values, settings PUT, unlock a not-locked user, correction to the stored value) → 200 with current data, **no version bump, no audit row, no event**. | USERS-Q2, ADMIN-Q6, AUDIT-Q9 |
| R6 | **Rate limits (429).** Default 300/min/user. Login 20/min/IP. Gate scan+search 120/min/user. Sensitive writes (user create/reset/unlock, change-credential, unlock-screen) 10/min/user. Exports 6/min/user **shared** across the three export routes. Admin routes 60/min/user; manual retention run 2/min. A 429 is **not** a failed login and is **not** audited (it is logged). | GATE-Q2, AUTH-Q5, USERS-Q14, REPORTING-Q7, ADMIN-Q15 |
| R7 | **What is audited.** Successful mutations, plus security events: failed login (attempts 1–4), lockout (5th), unlock, device mismatch, session revoked/locked. **Not audited:** 403/409/412/422/429 on business routes, requests rejected while locked, CSRF rejections. | AUTH-Q4, Q13; AUDIT-Q12 |
| R8 | **`X-Device-Id`.** Format `^[A-Za-z0-9-]{8,64}$` (a 36-char UUID fits). Required for Security. For TA/Admin it is optional and a malformed value is **ignored**, not rejected. | AUTH-Q1, REALTIME-Q7, AUDIT-Q16 |
| R9 | **Phone numbers (MVP: India only).** Accept a 10-digit mobile starting 6–9, optionally prefixed `+91`, `0091` or `0`; spaces and dashes are stripped. Stored as E.164 (`+91…`). Anything else → 422. Same rule in UI and API. | GATE-Q6, SCHED-Q11 |
| R10 | **Duration display.** Round to the nearest minute: 2175 s → `36m`; 3 600 s+ → `1h 12m`; under 60 s → `<1m`. Never show seconds. **Scope:** this applies to finished and averaged durations (reports, tiles, history, CSV). Live running timers (waiting and time-inside clocks on the dashboard and gate) keep `mm:ss` / `h:mm:ss` because they tick. No zero-padding of minutes in `1h 12m` style (`1h 5m`). *(Clarified 2026-12-13.)* | REPORTING-Q14 |
| R11 | **QA tooling (new build item).** On QA/staging only, never production: (a) `npm run qa:run-job -- <name>` runs any job now and `npm run qa:reset-job -- <name> <date>` clears the run marker; (b) `npm run qa:seed -- past-visits` creates old/past-dated visits and stale states; (c) env presets with idle lock 1 min and short session TTL; (d) mail fault-injection: recipient domains `fail-temp.example.test` (retryable) and `fail-perm.example.test` (permanent); (e) a QA tool that sends validly signed SNS notifications; (f) a `qa:set-clock` switch to move IST time forward on staging. | GATE-Q11, JOBS-Q1, ADMIN-Q9, REPORTING-Q15, REALTIME-Q10, INVITES-Q2 |
| R12 | **Response time.** Anything driven by a job appears on screen within **2 minutes** of its threshold (cron tick ≤60 s + processing + socket ≤3 s). First invite email within 2 min of save; a 100-row import fully sent within 10 min. | JOBS-Q2, Q15; SCHED-Q16 |

---

## 2. Gate (`gate/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| GATE-Q1 | The ready queue is a **recommendation, not a rule**. The first person is highlighted "Next", but the guard may admit any Ready candidate (the first one may not be at the gate). No extra confirmation, to keep ≤2 taps. | [none] |
| GATE-Q2 | Per R6. | [spec] |
| GATE-Q3 | An anonymised visit's QR has no token, so the scan returns `QR_UNKNOWN` ("QR not recognised"). Remove the unreachable `QR_INVALIDATED{reason:"anonymised"}`. | [spec] gate + root |
| GATE-Q4 | Missing or empty `token` field → 422 `VALIDATION_ERROR`. A present but badly formed token → 404 `QR_UNKNOWN`. | [none] |
| GATE-Q5 | Security asking `GET /gate/visits` or `GET /unscheduled-arrivals` for any date other than today → 403 `FORBIDDEN`, same as the snapshot. | [spec] |
| GATE-Q6 | Per R9 (India-only mobiles in MVP). | [spec] |
| GATE-Q7 | Intended. A candidate who steps out and never returns is closed by Security at end of day through close-open (today only). | [none] |
| GATE-Q8 | Dashboard **Left** = Exited + left-before-admit (shown as a sub-count, D24). A re-entry candidate who leaves again before re-admit counts as **Exited**, not in the left-before-admit sub-count. | [none] |
| GATE-Q9 | close-open is **Security and Admin only** (D23). TA gets 403. | [none] |
| GATE-Q10 | Device mismatch → **401 `UNAUTHENTICATED`**. CSRF rejection → 403 `FORBIDDEN` with `details.reason:"csrf"`. | [spec] root §10 |
| GATE-Q11 | Per R11. | [build] |
| GATE-Q12 | Exit/step-out/close-open with `returned` → `pass.released`. With `not_returned` or `lost` → **one** `pass.blocked` row (reason in the row), plus the visit event. | [spec] gate + audit |

## 3. Auth (`auth/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| AUTH-Q1 | Device mismatch → 401 `UNAUTHENTICATED` (see GATE-Q10). Format per R8. | [spec] |
| AUTH-Q2 | Changing a credential **revokes all other sessions** of that user and keeps the current one. The UI says "Other devices were signed out". Frontend gap 6 is corrected. | [spec] frontend |
| AUTH-Q3 | Server rule `^[a-z0-9._-]{3,32}$`, lookup case-insensitive. A wrongly formatted username at **login** → the same 401 `INVALID_CREDENTIALS` shape as any wrong login (no format oracle). At **user creation** → 422. | [spec] auth |
| AUTH-Q4 | CSRF rejection → 403 `FORBIDDEN`; not counted as a failed login; not audited (R7). | [none] |
| AUTH-Q5 | Per R6. A 429 never counts as a failed attempt. | [spec] |
| AUTH-Q6 | Unknown and known usernames must have median response times within **20 %** over 30 attempts. | [none] |
| AUTH-Q7 | Unlock with a malformed secret → 401 `INVALID_CREDENTIALS`, counted as a failed attempt (no format oracle). | [none] |
| AUTH-Q8 | When the lockout countdown ends, the keypad **re-enables by itself**. | [spec] frontend |
| AUTH-Q9 | `POST /auth/lock` on an already locked session → 200, no change (idempotent). Audit `meta.reason` is `manual` or `idle`. | [spec] |
| AUTH-Q10 | A stolen cookie with a different device id: that request gets 401, the real session is **not** revoked (otherwise anyone could log the guard out), but an `auth.device_mismatch` audit row is written (throttled to 1/min/session). | [spec] + [build] |
| AUTH-Q11 | Logout while offline: the client clears local state and **retries the server logout** once online. The server session still ends by TTL, and Security's auto-lock after 10 min idle covers a shared tablet. Accepted risk. | [spec] frontend |
| AUTH-Q12 | Secrets are **not trimmed**. A new password is 10–128 chars and must contain at least one non-space character. The frontend gets the 128 maximum. | [spec] frontend |
| AUTH-Q13 | Attempts while the account is locked (423) are not counted and **not audited** (R7). | [none] |
| AUTH-Q14 | A role change (TA ↔ Admin) **revokes that user's sessions**. They log in again and the UI is right. | [spec] users + auth |

## 4. Users (`users/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| USERS-Q1 | Per R4 (25/100, `-field` for desc, null `lastLoginAt` last). | [spec] |
| USERS-Q2 | Per R5 for unchanged PATCH and unlock on a not-locked user. PATCH on a deactivated user is allowed (Admin may fix a name). Two resets racing: the last write wins; both are audited, and only the later credential works. | [spec] |
| USERS-Q3 | Per R3. | [none] |
| USERS-Q4 | Per R2 → 404. | [none] |
| USERS-Q5 | **Self-actions are blocked.** The Reset button is disabled on your own row and the API rejects reset, deactivate and role change on yourself with 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`. Own password is changed through change-credential. | [spec] + [build] |
| USERS-Q6 | Per R1: Security without `X-Device-Id` → 400 `DEVICE_ID_REQUIRED`; with a device id → 403 `FORBIDDEN`. A TA with a wrong/missing device id is fine (R8). | [none] |
| USERS-Q7 | Not intended. Superseded by USERS-Q5: self-actions are blocked server-side. The last-active-Admin protection stays. | [spec] |
| USERS-Q8 | Users page has: role filter (All/Security/TA/Admin), status filter (Active default, Deactivated, All), search box, 25 per page with a pager. No Refresh button (refetch on window focus and every 60 s). **Active row menu:** Edit, Reset credential, Unlock (only when locked), Deactivate. **Deactivated row menu:** Activate only. | [spec] frontend |
| USERS-Q9 | Empty `q` = no filter. `q` is trimmed. `%` and `_` are literal characters. | [none] |
| USERS-Q10 | Role change ends the user's sessions (see AUTH-Q14). | [spec] |
| USERS-Q11 | Activate does **not** change a lock; the lock expires or Admin unlocks. "Locked until" updates on refetch (focus or every 60 s), not live. | [none] |
| USERS-Q12 | The credential reveal dialog **cannot be dismissed** with Esc or a click outside. Only "I have noted it" closes it. A Copy button is added. | [spec] frontend |
| USERS-Q13 | Per R2: extra properties → 422; missing body is treated as `{}`. | [none] |
| USERS-Q14 | Per R6: 300/min default, 10/min for create and reset. | [spec] |

## 5. Scheduling (`scheduling/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| SCHED-Q1 | Requirement code is `^[A-Z0-9._-]{2,40}$` everywhere (frontend fixed from 1–40). PATCH containing `code` → 422 `VALIDATION_ERROR` (immutable). | [spec] frontend |
| SCHED-Q2 | Server order wins: groups by earliest slot, then title. Frontend UX 2 is changed to follow the server order. | [spec] frontend |
| SCHED-Q3 | Keep the backend rule. The day view stays read-only for past dates; **clean-up of old unresolved visits is done from the End-of-day / carry-over screen**, where TA/Admin can cancel a past `scheduled` visit (W8.3). | [spec] frontend |
| SCHED-Q4 | **Import rules:** extra columns ignored with a warning; header-only file → 422 (`reason: empty_file`); only comma-separated CSV and `.xlsx` (a `;` delimiter fails the header check); Excel time cells and `HH:mm` text both accepted; blank rows skipped and **not** counted in `totalRows`; row numbers are spreadsheet rows (header = 1, first data row = 2); `errors[].code` ∈ `REQUIRED`, `INVALID_FORMAT`, `DUPLICATE_IN_FILE`, `DUPLICATE_VISIT`, `UNKNOWN_REQUIREMENT`, `PAST_DATE`. | [spec] |
| SCHED-Q5 | The QR token is generated once per visit. Editing slot or email **keeps the same token**, the updated invite carries the same QR, and the old QR still scans (same visit). The token is invalidated only by cancel, reschedule (new visit, new QR) or anonymise. | [none] |
| SCHED-Q6 | Not accepted (D21). Add a unique index on (visit date, normalised phone) for non-cancelled visits, so parallel creates with the same phone cannot both succeed. | [build] |
| SCHED-Q7 | Name and phone belong to the **candidate**, so a PATCH changes them on all of that candidate's visits (same person, same email). The UI warns "This differs from the saved record for this email. Update?" before saving. | [spec] frontend |
| SCHED-Q8 | Server enforces: `panelText` 200, `notes` 1000, `hiringManager` 150, email 254. List defaults per R4. | [spec] |
| SCHED-Q9 | DELETE on a committed batch → 409 `INVALID_TRANSITION{status:"committed"}`; on an expired, already discarded or unknown batch → 404. GET on a committed batch → 200 read-only summary. Discard racing commit: whichever takes the batch lock first wins; the other gets 409. | [spec] |
| SCHED-Q10 | `Idempotency-Key` is optional on **every** mutating route. `If-Match` per R3. | [spec] |
| SCHED-Q11 | Per R9. | [spec] |
| SCHED-Q12 | Invalid `sort`/`status`/date → 422. `dateFrom` without `dateTo` is allowed (open-ended). In the UI an invalid `?date=` silently falls back to today. | [spec] |
| SCHED-Q13 | "Show archived" **off** = active only; **on** = active **and** archived. API gets `active=all`. | [spec] |
| SCHED-Q14 | `slotEnd` is not checked against office hours; the UI shows a warning when a slot is outside them. | [none] |
| SCHED-Q15 | PATCH of `slotStart` onto another date → 422 `VALIDATION_ERROR` ("use Reschedule to change the date"). | [spec] |
| SCHED-Q16 | Per R12: Late appears within 2 minutes of slot + grace, or within 2 minutes of creating an already-late visit. | [none] |

## 6. Invites (`invites/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| INVITES-Q1 | The **429 throttle wins**. Within 60 s of the last resend → 429. After 60 s, if a queued message already exists → 202 with that existing message id (no duplicate). | [spec] |
| INVITES-Q2 | Per R11: fail-temp / fail-perm test domains and a signed-SNS tool. | [build] |
| INVITES-Q3 | `SNS_VERIFY_SIGNATURE=false` skips only the RSA signature check. Topic ARN, cert-URL and SubscribeURL checks always run. The server refuses to boot with it off in production. | [spec] |
| INVITES-Q4 | Missing or unrecognised `x-amz-sns-message-type` → 400 `VALIDATION_ERROR`. | [spec] |
| INVITES-Q5 | Preview uses the same limits as the Settings PUT. Invalid `kind` → 422. Empty string field → 422. | [spec] |
| INVITES-Q6 | Placeholders are case-sensitive, spaces inside the braces are tolerated (`{{ date }}` = `{{date}}`), and `{{{x}}}`, unclosed `{{` or unknown names → 422. | [spec] |
| INVITES-Q7 | A Delivery/Bounce/Complaint arriving for a message already `failed` is **ignored and logged** (we gave up sending, so it cannot be ours). | [spec] |
| INVITES-Q8 | Email is required whenever a visit is created (A5). `no_email` is reachable only after anonymisation. | [none] |
| INVITES-Q9 | Delivered emits `visit.upsert` (cause `invite_delivered`) so open screens refresh, but writes no VisitEvent row. | [spec] |
| INVITES-Q10 | T12 (reschedule of an already-arrived visit) is **not reachable** in the MVP, because only `scheduled` (and `no_show`) can be rescheduled. It is a defensive branch, so it is out of QA scope. | [none] |
| INVITES-Q11 | `officeName` is sanitised for the From header: CR/LF, quotes, angle brackets and commas removed, max 100 chars, encoded per RFC 2047. | [spec] |
| INVITES-Q12 | **Complaint outranks Bounce** (rank 5 vs 4). A Bounce after a Complaint is ignored; a Complaint after a Bounce upgrades the status. | [spec] |
| INVITES-Q13 | 12-hour time without a leading zero: `9:30 AM`, `2:00 PM`, `10:00 AM`. | [spec] |
| INVITES-Q14 | TA sees a generic message ("Send failed. Will retry." / "Send failed permanently."). Provider error text is visible to **Admin only** and in logs. | [spec] |

## 7. Coordination (`coordination/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| COORD-Q1 | The pull-forward form defaults to **now rounded up to the next 5 minutes** (never earlier than now), not the vacated slot. If that is not earlier than the candidate's current slot, the Pull-forward button is disabled with the reason. The server rule (new slot ≥ now) stays. This is a real defect in the current frontend spec. | [spec] frontend (UX 9, §5.2) |
| COORD-Q2 | `DELETE /ready` on a visit that is not Ready → 200, unchanged (idempotent). | [spec] |
| COORD-Q3 | Precedence: 404 → `VISIT_NOT_TODAY` → `INVALID_TRANSITION{status}` → `INVALID_TRANSITION{not_late}`. | [spec] |
| COORD-Q4 | A **Ready** target is rejected (409 `INVALID_TRANSITION`). `slotEnd` < `slotStart` → 422. A slot outside office hours is allowed with a UI warning. | [spec] |
| COORD-Q5 | Whitespace-only reason/note is rejected (R2: trim, then 5–500). | [none] |
| COORD-Q6 | Contact note on an anonymised candidate → 409 `INVALID_TRANSITION{reason:"ANONYMISED"}`. Existing notes are listed as "[removed]". | [spec] |
| COORD-Q7 | Manually blocking a **free** pass raises **no** `pass_not_returned` alert (the guard did it deliberately). That alert comes only from an exit/step-out outcome of `not_returned`. | [spec] |
| COORD-Q8 | EOD alert: "End of day: N open items". Carry-over alert: "Carried over: N open items from earlier days". Same type `eod_open_items`, different `kind` and title. | [spec] |
| COORD-Q9 | Intended. After undoing a no-show, the visit keeps its Late chip but no new Late alert is raised (the candidate is present). | [none] |
| COORD-Q10 | On `INVALID_TRANSITION` in the pull-forward drawer: toast "This candidate's status changed" and the suggestion list refreshes. | [spec] frontend |
| COORD-Q11 | Alerts `limit` 1–50 (default 20); other lists per R4; an inverted date range or bad enum → 422. | [spec] |
| COORD-Q12 | Yes: Admin → Settings → "Alerts & operations", integer 1–240, default 15. The clock is `max(stateChangedAt)` over **any** pass change (exit, block, unblock, pool change). | [spec] |
| COORD-Q13 | Hint text: "Mark ready again after they return". | [spec] frontend |
| COORD-Q14 | "Acknowledge all" acts on **all open alerts that match the active type filter**, ignoring pagination. The dialog shows that count from the server. | [spec] |
| COORD-Q15 | Unknown `requirementId` or `linkVisitId` → 404. A field not allowed for the chosen action (for example `requirementId` with `turn_away`) → 422. | [spec] |
| COORD-Q16 | Add an Acknowledge button to `visit_arrived` alerts, and auto-resolve them when that visit is admitted or exits. | [spec] frontend |
| COORD-Q17 | Late is evaluated **only on office days**, for visits dated today (IST). A threshold that falls after midnight never flags. A visit still unresolved is handled by end-of-day. | [spec] |

## 8. Reporting (`reporting/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| REPORTING-Q1 | `peakPassesInUse` with no admits = `0`. | [spec] |
| REPORTING-Q2 | **Future date:** allowed for the day view (shows scheduled visits); `carriedOver` and `passesBlocked` are `[]`. **Past date:** `passesBlocked` and passes are current-state data, so they are included **only for today** and `[]` otherwise; visit-based sections come from stored data. Date range accepted: 2000-01-01 to today + 366 days; outside → 422. | [spec] |
| REPORTING-Q3 | In `q`, `%` and `_` are literal. The phone clause applies only when `q` has ≥2 digits. `q` of 1 char → 422; max 64. | [spec] |
| REPORTING-Q4 | Per R2/R4 (`page=0` → 422, past-last → empty, `pageSize` 1–200 default 50, unknown params ignored). The 366-day limit counts **inclusive** days. A bad `?date=` in the dashboard falls back to today. | [spec] |
| REPORTING-Q5 | NULLs last (R4). | [none] |
| REPORTING-Q6 | Running intervals are measured **to the request time**. CSV rows include the status, so readers can tell a visit was still open. | [spec] |
| REPORTING-Q7 | Per R6: 6/min shared across all three exports. A 429 or 422 writes no audit row; an audit row is written only when streaming actually starts. | [none] |
| REPORTING-Q8 | In the EOD CSV a pass appears **once** per number, with reasons joined (`blocked;not_returned`). Carried-over pass rows fill `passNumber`, `reason`, `since`; the visit columns stay empty. | [spec] |
| REPORTING-Q9 | The filename uses the actual IST date: `eod_2026-12-14.csv`, never `eod_today.csv`. | [spec] |
| REPORTING-Q10 | Past-day views are read-only history: the pass pill and the alerts panel are **hidden** (shown as "—") for any date other than today. | [spec] frontend |
| REPORTING-Q11 | "Showing x of y": y = all visits of that date (excluding cancelled/rescheduled under `all`); x = rows after filters. The `all` filter hides cancelled/rescheduled on every date. **Walk-ins are never rows in the visit table** (they have their own Unscheduled section), so the Scheduled tile and its list agree (12 and 12). | [spec] frontend |
| REPORTING-Q12 | In "never arrived", a Late visit offers **Mark no-show**; a not-late one offers **Cancel visit** (clean-up). | [spec] frontend |
| REPORTING-Q13 | Requirement or candidate edits must bump `Visit.version` for the affected visits so the ETag changes. Past-day metric caches are invalidated by an Admin correction or anonymisation. Otherwise a 1-hour cache is fine. | [build] |
| REPORTING-Q14 | Per R10 (2175 s → `36m`). | [none] |
| REPORTING-Q15 | Per R11 and R12. | [build] |
| REPORTING-Q16 | Alert titles per COORD-Q8. A blocked pass is counted in the EOD alert of the day it was blocked, and in the carry-over alert on later mornings until unblocked; never twice in the same alert. | [spec] |

## 9. Admin (`admin/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| ADMIN-Q1 | Correcting a `rescheduled` visit → **422 `CORRECTION_INVALID`** (admin spec wins). | [spec] root §6.6 |
| ADMIN-Q2 | `passesFullAlertMinutes` is an integer **1–240** in both UI and API (frontend gets the maximum). | [spec] frontend |
| ADMIN-Q3 | `privacyNotice` is **required** (1–2000) in UI and API (D26). `reportingInstructions` is optional (0–2000). | [spec] backend |
| ADMIN-Q4 | Per R1/R3: 428 → 422 → 412. | [none] |
| ADMIN-Q5 | A corrected `slotStart` must be on the visit date, and **may be later than now** (it is a plan, not an event). Event timestamps (arrived, admitted, exited…) must be ≤ now and on the visit date. `visitDate` cannot be changed by a correction (use Reschedule). After a slot correction the Late flag is recomputed. | [spec] |
| ADMIN-Q6 | Per R2/R5: unknown keys → 422; correcting to the stored value is a no-op; `passOutcome` when no pass is released → 422; extra body on `retention/run` → 422. | [spec] |
| ADMIN-Q7 | Rules for the from→to table that the admin spec must publish: moving **to `inside`** needs a free `passNumber` (else 422 `CORRECTION_INVALID`) and clears `exitedAt`; moving **away from `inside`** needs `passOutcome` and releases or blocks the pass; moving **to `exited`** needs `exitedAt`; `rescheduled` is never a source or target. Engineering to list every invariant cell. | [spec] |
| ADMIN-Q8 | Malformed id/number in the path → 404 (R2). | [none] |
| ADMIN-Q9 | Per R11. | [build] |
| ADMIN-Q10 | Whitespace-only text rejected after trim. Placeholders per INVITES-Q6. | [spec] |
| ADMIN-Q11 | `idleLockMinutes` stays **environment-only** (10 min, D28). It is not Admin-editable in the MVP, so remove it from admin scope. | [spec] |
| ADMIN-Q12 | Array settings (`passNumbers`, `officeDays`) appear in audit as full before/after lists (max 200 numbers). Text fields appear as `changedFields` only. | [spec] |
| ADMIN-Q13 | Re-adding a removed number that still exists reactivates the same pass row and keeps its state and holder. | [spec] |
| ADMIN-Q14 | After anonymise-on-request, a new visit with the same email or phone creates a **new** candidate. An anonymised row is never re-identified. | [spec] |
| ADMIN-Q15 | Per R6 (60/min). | [spec] |

## 10. Audit (`audit/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| AUDIT-Q1 | The feed row exposes an allow-listed, non-personal `meta` for Admin (export filters and row count, retention counts and trigger, revoke reason, bulk-ack flag). A retention run **writes one audit row even with zero counts**. | [spec] |
| AUDIT-Q2 | Per GATE-Q12. | [spec] |
| AUDIT-Q3 | The audit spec's shape wins: nested `actor{kind,id,displayName,role}` plus a flat `actorName` convenience field. Root is updated. | [spec] root |
| AUDIT-Q4 | Invalid filter values → 422 (R2). | [spec] |
| AUDIT-Q5 | `limit` 1–200 default 50; 0, negative or non-numeric → 422. A cursor reused with different filters → 422 `INVALID_CURSOR`. `nextCursor` is present only when more rows actually exist. | [spec] |
| AUDIT-Q6 | `import.discarded` is audited and added to the audit taxonomy. | [spec] |
| AUDIT-Q7 | A resend writes `invite.resent` (new taxonomy entry). | [spec] |
| AUDIT-Q8 | "One row" means **one entry in the audit feed per mutating request**. Reschedule: one `visit.rescheduled` **VisitEvent** naming both visits (not a second AuditLog row, because `visit.*` actions live in VisitEvent and the feed merges both sources, so a double write would show twice). Pull-forward: one `visit.pulled_forward` VisitEvent. *(Clarified 2026-12-13 while applying.)* | [spec] |
| AUDIT-Q9 | Per R5: no row, no version bump, for visits, settings and users alike. | [spec] |
| AUDIT-Q10 | Attempts 1–4 write `auth.login_failed`; the **5th writes `auth.locked_out` only** (with attempts = 5). | [spec] |
| AUDIT-Q11 | `failedAttempts` is a count, not personal data. It is recorded in `before` on `user.unlocked` and allow-listed. The users spec's exclusion is removed. | [spec] users |
| AUDIT-Q12 | Per R7: denied and failed attempts are not audited, throttled exports are not audited. | [none] |
| AUDIT-Q13 | The UI shows "Don't enter phone numbers or emails" under every free-text reason, and the server **masks** email- and phone-like values when writing audit rows. | [spec] + [build] |
| AUDIT-Q14 | Reading names at read time is accepted: staff names are business contact data. When a staff user is anonymised, old rows show "Former user". **Needs Legal confirmation** under O17. | [spec], Legal |
| AUDIT-Q15 | Audit write routes do not exist → 404 (not 405). The database trigger that rejects UPDATE/DELETE on audit tables **exists in every environment, including test**. | [build] |
| AUDIT-Q16 | A malformed device id on staff GET requests is ignored (R8). | [none] |

## 11. Jobs (`jobs/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| JOBS-Q1 | Per R11: `qa:run-job` and `qa:reset-job` on QA staging. | [build] |
| JOBS-Q2 | Per R12: within 2 minutes; the end-of-day result is visible by 19:32. | [spec] |
| JOBS-Q3 | Passes-full runs on office days between `officeOpenTime` and `endOfDayTime`. An **acknowledged but unresolved** alert still blocks a new one (dedupe until a pass becomes free). The 15 minutes run from the last change of **any** pass (COORD-Q12). | [spec] |
| JOBS-Q4 | Every job reads settings fresh at each run (settings cache ≤60 s). | [spec] |
| JOBS-Q5 | MVP: job failures are visible in logs and in `/api/health/ready` as `jobs.queueLagSeconds` and `jobs.deadLetterCount`. No UI for jobs in the MVP. | [spec] |
| JOBS-Q6 | Moving a slot later (edit, pull-forward, reschedule) **recomputes** Late, so it clears if the visit is no longer late. Raising grace does **not** clear flags already set (COORD C-7). | [none] |
| JOBS-Q7 | EOD with zero open items → no alert, the run marker is still written. Items that become open after the EOD time the same day are picked up by the next morning's carry-over (intended); Security can still close them until midnight. | [none] |
| JOBS-Q8 | Per COORD-Q8. | [spec] |
| JOBS-Q9 | Per COORD-Q17: office days only, today's IST date only, nothing flags across midnight. | [spec] |
| JOBS-Q10 | The retention job **skips visits that are not in a terminal state** (`inside`, `stepped_out`, waiting) or that hold a pass, and lists them in the run summary. | [spec] |
| JOBS-Q11 | Manual run: the actor is the Admin who clicked (`requestedById`). Cron run: System. | [spec] |
| JOBS-Q12 | One `retention.run` audit row per executed run, even with zero counts. A retry after a crash does not write a second row (idempotent on the run marker). | [spec] |
| JOBS-Q13 | Settings cache TTL ≤60 s; an EOD-time change takes effect within a minute. The MVP is single-instance. | [none] |
| JOBS-Q14 | Admin → Settings → "Alerts & operations" (COORD-Q12). | [spec] frontend |
| JOBS-Q15 | Per R12. | [none] |

## 12. Realtime (`realtime/test-cases.md`)

| ID | Decision | Change |
|---|---|---|
| REALTIME-Q1 | A locked session that reconnects gets `server.hello{locked:true}`, joins **only** its `user:{id}` room and **stays connected** (realtime R-4/R-23 wins). Root §7.1 is corrected. | [spec] root |
| REALTIME-Q2 | Public settings carry `passTotal`, `graceMinutes`, office open/close/EOD times and `officeDays`. **Not** `idleLockMinutes`, which comes only from `GET /auth/me`. R-18 is corrected. | [spec] realtime |
| REALTIME-Q3 | Today's room is automatic and does not count against the limit. Up to **3 extra distinct dates**. A duplicate subscribe is a no-op `ok:true`. A date outside today ± 366 days → `ok:false, code:"INVALID_DATE"`. A 4th extra date → `ok:false, code:"SUBSCRIPTION_LIMIT"`. Unsubscribing today is a no-op. | [spec] |
| REALTIME-Q4 | `TOO_MANY_CONNECTIONS` → message "Too many open tabs. Close others." and stop retrying. `ORIGIN_NOT_ALLOWED` → blocking error screen. A subscribe `ok:false` → a generic toast; the screen stays. | [spec] frontend |
| REALTIME-Q5 | The Security view of a walk-in shows the **name and the phone as entered** (the guard typed it). The rule in AC-R-6 is reworded: Security payloads never contain the full phone of **scheduled candidates**. | [spec] |
| REALTIME-Q6 | A `visit.upsert` with status `cancelled` or `rescheduled` **removes the row** from every gate tab. On the dashboard it follows the status filter (`all` hides it). | [spec] frontend |
| REALTIME-Q7 | Per R8. | [none] |
| REALTIME-Q8 | One copy set. Chip: **Live** / **Reconnecting…** / **Updating every 3 s** (degraded, polling) / **Offline**. Staff offline banner: "You are offline. Data may be out of date." Gate offline banner stays "Offline: use paper log." | [spec] frontend |
| REALTIME-Q9 | A slot is freed within 15 s of a tab closing or the network dying. Rejected handshakes do not count. A connected polling-transport socket does count. | [spec] |
| REALTIME-Q10 | Per R11 (QA staging presets and `qa:set-clock`). | [build] |
| REALTIME-Q11 | Lock is **Security-only** (the shared gate device). TA/Admin sessions have no lock. | [spec] |
| REALTIME-Q12 | A message over the 20-per-10-s limit gets an error ack `{ok:false, code:"RATE_LIMITED"}`. An oversized message closes the connection; the client reconnects normally. | [spec] |
| REALTIME-Q13 | Not acceptable as is. On resync, if alerts were raised while offline, show **one summary toast** ("N new alerts") and play the sound **once**. | [spec] frontend |

---

## 3. What this changes in practice

**New engineering work [build]**
1. QA staging tooling, R11: run/reset job, past-visit seed, short-TTL presets, mail fault injection, signed-SNS tool, `qa:set-clock`.
2. Unique index on (visit date, normalised phone) for non-cancelled visits (SCHED-Q6).
3. Block self-reset/deactivate/role change on the server (USERS-Q5); revoke sessions on role change (AUTH-Q14).
4. `auth.device_mismatch` audit row (AUTH-Q10); mask email/phone-like text in audit `reason` (AUDIT-Q13).
5. Bump `Visit.version` on requirement/candidate edits; invalidate past-day metric cache on correction (REPORTING-Q13).
6. The audit UPDATE/DELETE-blocking trigger in all environments (AUDIT-Q15).

**Spec conflicts now resolved** (edit the loser): device mismatch 401 (root §10), rescheduled correction 422 (root §6.6), audit row shape (root), locked-socket behaviour (root §7.1), `idleLockMinutes` not in public settings, privacy notice required, change-credential revokes other sessions (frontend), requirement code 2–40 (frontend), day-view order (frontend).

**One defect to fix before build:** the pull-forward drawer defaults to a slot the server will always reject (COORD-Q1).

**Needs a person outside product:**
- **Legal:** staff names in audit rows after a staff user is anonymised, and masking of free-text reasons (AUDIT-Q14, Q13; links to O17).
- **TA lead:** India-only phone numbers in the MVP (R9).
- **Engineering:** confirm the R2 strict-body rule does not break existing client code before it is switched on.

---

## 4. Applied (2026-12-13) and rulings made while applying

The decisions above have been written into every module `SPEC.md`, the root `backend/SPEC.md`, `requirement.md` (D36–D58), the common/config/database/test specs, `plan.md` and `task.md`, the frontend specs, and each module's `test-cases.md` (its "Open questions" table is now "Resolved decisions").

**Rulings and interpretations accepted while applying**

| Topic | Ruling |
|---|---|
| Duration display vs live timers | R10 is for finished/averaged durations only; running timers keep `mm:ss`. No zero-padding (`1h 5m`). |
| Reschedule/pull-forward audit | One `visit.*` VisitEvent each (see AUDIT-Q8); not a second AuditLog row. |
| Login username format | The UI keeps the format check; a server 401 for a bad username shows the same generic message as a wrong password (AUTH-Q3). |
| Phone column | `Visit.phoneE164 varchar(16)`, unique index `uq_visit_date_phone`; null on anonymisation. |
| Public settings | Exactly `passTotal, graceMinutes, officeOpenTime, officeCloseTime, endOfDayTime, officeDays` (no `officeName`, no `idleLockMinutes`). |
| Pass event | `pass.state_changed` carries `visitId` and `cause` so coordination can tell an outcome-block from a manual block. |
| Masking | One helper (`maskContactText`) writes `[masked]` in audit rows and event reasons. |
| New names chosen by the agents | Event `user.role_changed {userId, from, to}`; session revoke reason `role_changed`; `INVALID_TRANSITION{reason:"SELF_ACTION"}`; `INVALID_CURSOR`; `SUBSCRIPTION_LIMIT`; `INVALID_DATE`; `RATE_LIMITED`. |

**Still open (genuinely engineering or later product calls)**
1. **Admin correction from→to table:** five cells are marked "TBD engineering" in `admin/SPEC.md` rule 24: moves back to `scheduled`; `stepped_out` without a step-out time; `no_show`/`cancelled` from progressed states; leaving `cancelled`; whether `exitedAt` is cleared. They need an engineering proposal against invariants I1–I6, then a PM sign-off.
2. **Acknowledge-all request shape and `eod_open_items` `kind` values:** modelled in the root spec as `POST /alerts/ack {all:true, type?}` and `kind` = `eod | carryover`; the coordination spec should mirror it exactly when implemented.
3. **SCHED-Q7 on the create form:** no endpoint returns the saved candidate record before submit, so the "differs from the saved record" warning works in edit mode only until such an endpoint exists.
4. **Legal:** staff names after anonymisation ("Former user") and the masking approach, under O17.
5. **Client compatibility check** before switching on strict body validation (R2).
