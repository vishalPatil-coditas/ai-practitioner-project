# scheduling — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (TA/Admin pages `/schedule`, `/schedule/import`, `/requirements`) and API (Postman).
**Sources:** `backend/src/modules/scheduling/SPEC.md` (rules `R1`..`R88`, acceptance `AC1`..`AC43`, edge cases), `frontend/src/features/scheduling/SPEC.md` (UX rules `UX n`, acceptance `AC-F-n` = its §10 numbered list), `backend/test/SPEC.md` (§4.2, §4.8), root `backend/SPEC.md` (T1-T15, error codes, endpoints), `product-decisions.md` (accepted answers `SCHED-Q1`..`Q16` and global rules R1-R12; scheduling SPEC rules `R80`..`R88`).
Developers already cover the same rules with unit and integration tests (frozen clock, state-machine cell matrix, 50-200 iteration races, SQL checks). This file is what QA does by hand, with real roles, real files, real mistakes and two people clicking at once.
Gate-side transitions (arrive, admit, exit, step-out, left-before-admit, close-open) are in `backend/src/modules/gate/test-cases.md`. They are **referenced, not repeated**, here. Ready/no-show/pull-forward (coordination) and e-mail delivery (invites) are only checked where scheduling triggers them.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/data scope, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `R12` = scheduling backend rule (not to be confused with `res. R7` = binding resolution), `AC12` = backend acceptance, `AC-F-5` = frontend acceptance, `UX 12` = frontend UX rule, `E10`/`D21`/`D24` = requirement/decision IDs, `SCHED-Q4` = decision in `product-decisions.md` (section 18), `PD R4` = global rule there.

---

## 0. How to test scheduling

### 0.1 What scheduling is (in tester words)
The TA (recruiter) plans the interview day here. They keep a list of **job requirements** (code + title + default panel text), then add **visits** (one candidate, one date, one time slot, one requirement). Saving a visit sends the candidate an **invite e-mail with a QR code**. A visit can be edited, **rescheduled** (creates a *new* visit on another date and kills the old QR), or **cancelled** (only while it is still `scheduled`). A candidate may have **only one active visit per day** (same e-mail OR same phone is blocked). A whole day can be loaded from a **CSV/Excel file** with a preview first (row errors are shown, nothing is created until commit). The **day view** shows the day grouped by requirement.
This module owns the visit **status machine**, but the gate and the TA dashboard drive most status changes. From the schedule screen TA can only create, edit, reschedule, cancel (and resend invites); status/flags (arrived, ready, late, no-show) are read-only badges here.
There is **no UI** for the QR token (nothing returns it). The QR reaches you only through the invite e-mail in Mailpit and is checked at the gate screen or via the gate scan API.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **TA 1** and **TA 2** (two browser profiles) | edit conflicts, parallel create, live updates, "any TA can commit any batch" |
| **Admin** account | settings (office days/hours, grace minutes), audit feed, anonymise, same screens as TA |
| **Security guard** (PIN, tablet or second profile with `X-Device-Id`) | 403 checks, arrive a visit while TA cancels/reschedules, scan old/new QR |
| Mailpit | invite, updated invite, cancellation e-mails; copy the QR image from each |
| Browser with DevTools (Network, Application, WS tab), Chrome and Edge | request bodies, `If-Match`, `Idempotency-Key`, storage checks, offline and slow-3G |
| Excel / LibreOffice + a text editor | to build and break CSV and XLSX files (BOM, delimiters, text-formatted columns) |

### 0.3 Tools
* UI: Chrome / Edge desktop. Pages: `/schedule?date=YYYY-MM-DD`, `/schedule/import?batch=<id>`, `/requirements`.
* API: Postman/Bruno. Base path `/api/v1`. Every call needs a valid session cookie. State-changing calls need `Origin` and `X-Requested-With: ivm`. `If-Match: "<version>"` is required on PATCH visit, reschedule, cancel and PATCH requirement (428 without it, 412 `VERSION_CONFLICT` with `current` if stale). Optional `Idempotency-Key` on creates and import commit. Responses carry `ETag`. Error envelope: `{error:{code,message,details}}`.
* Races: Postman Runner with parallel requests or two real browser profiles clicking together.
* The **QR token is never returned by any endpoint**. Get it from the e-mail; ask dev for the SQL helper only for forged/unknown-token tests.

### 0.4 Time and settings (QA cannot freeze the clock)
* Build today's visits with slots **relative to now** (now+20 min, now+3 h) inside office hours, and re-create them each day. Today's slot may also be in the past (allowed) but must still lie inside office hours.
* **Office days / office hours / grace minutes** come from Admin → Settings. Read the real values first (examples below assume office days Mon-Sat and hours 09:00-19:00; adapt). To see the **Late** chip quickly, Admin sets grace to 1-2 min, QA creates a visit with slot now+2 min and waits up to 2 minutes for Late to appear (PD R12, SCHED-Q16; use `qa:run-job` on staging, PD R11). To test a closed day, Admin removes a weekday from office days; restore afterwards.
* **No-show** needs a late visit and the TA dashboard action (coordination); use it only to create the `no_show` test state.
* **IST midnight, import 24 h expiry**: ask dev to run the day-change job or back-date `ImportBatch.expiresAt` in the test DB; otherwise wait.
* Resend button lock is 60 s (invites). Session/browser timezone can be changed on the laptop (TC-SCH-045).
* All times are IST (N10). `visitDate` is the IST date of `slotStart`.

### 0.5 Standard test data (create before each run)
**Requirements**
| Code | State | Notes |
|---|---|---|
| `REQ-A` | active, panelText "Panel A" | main requirement |
| `REQ-B` | active, panelText empty | second group on the day view |
| `REQ-C` | active, panelText "Panel C" | third group, ordering tests |
| `REQ-ARCH` | archived (after creating 1 future visit under it) | archived rules |

**Visits and candidates** (use fresh e-mails/phones per run; keep note of QR images from Mailpit)
| Code | State | How to get it |
|---|---|---|
| `V-TODAY` | `scheduled`, slot now+30 min, REQ-A | TA creates |
| `V-FUTURE` | `scheduled`, tomorrow 11:00 (an office day) and +5 days | TA creates |
| `V-PAST-SCHED` | `scheduled` with a past date (yesterday) | ask dev to seed |
| `V-LATE` | `scheduled`, slot passed beyond grace, `late=true` | wait/grace trick |
| `V-NOSHOW` | `no_show` today | `V-LATE` + TA no-show on dashboard |
| `V-WAIT` / `V-INSIDE` / `V-STEP` / `V-EXITED` | arrived_waiting / inside / stepped_out / exited | gate actions (gate file §0.5) |
| `V-CANCEL` | `cancelled` | TA cancels `V-TODAY` copy |
| `V-RESCHED-OLD` / `V-RESCHED-NEW` | the pair created by a reschedule | TA reschedules |
| `V-UNSCH` | `source=unscheduled` visit added at gate | gate walk-in + TA "add to today" |
| `V-ANON` | anonymised candidate | Admin anonymise (needs no active visits) |
| `CAND-1` | one e-mail + one phone used across several visits/dates | for duplicate tests |

**Import files** (build in advance, keep in a folder)
| File | Content |
|---|---|
| `F-OK-120.csv` | 120 valid rows, mixed requirement codes and dates |
| `F-OK-500.csv` / `F-501.csv` | exactly 500 / 501 data rows |
| `F-MIX.csv` | 10 valid + one row per error type (unknown code, archived code, bad date, past date, non-office day, ISO date-time slot, outside hours, slotEnd before slotStart, bad phone, bad e-mail, blank name, 121-char name, missing e-mail) + one row repeating an earlier row + one row duplicating an existing visit |
| `F-BOM.csv`, `F-NOBOM.csv`, `F-SEMI.csv` | UTF-8 with/without BOM, `;` separated |
| `F-OK.xlsx`, `F-XLSX-2SHEET.xlsx`, `F-XLSX-DATECELLS.xlsx` | text-formatted phone column; second sheet with extra rows; Excel date/time cells |
| `F-BADHDR.csv`, `F-EXTRACOL.csv`, `F-EMPTY.csv`, `F-HDRONLY.csv`, `F-3MB.csv`, `F-2MiB.csv`, `F-FAKE.csv` (a PDF renamed), `F-CORRUPT.xlsx` | invalid files |
| `F-FORMULA.csv` | name/notes like `=SUM(A1)`, `+cmd`, `@x`, `-1+1` |
| `F-DUPSELF.csv` | same e-mail twice; same phone with different e-mail twice; same e-mail on two different dates |
| `sample.pdf`, `sample.txt`, `sample.xls` | client-side rejection |

**Boundary values**
| Field | Min / valid | Max / valid | Invalid |
|---|---|---|---|
| requirement `code` | 2 chars (`AB`) | 40 chars | 1 char, 41, space, `/`, `#`, emoji, empty; lowercase is accepted and upper-cased |
| requirement `title` | 1 | 150 | 0, whitespace only, 151 |
| `hiringManager` / `panelText` (requirement) | empty | 150 / 200 (UI) | 151 / 201 (enforced by the API, R84) |
| `candidate.name` | 1 | 120 | 0, whitespace only, 121 |
| `candidate.email` | `a@b.co` | 254 chars total (API and UI) | 255, no `@`, spaces, `a@b`, `a@@b.com` |
| `candidate.phone` (India-only mobile, R85) | `9876543210`, `+919876543210`, `09876543210`, `0091 9876543210`, `98765-43210` | 10 digits starting 6-9 after the optional `+91`/`0091`/`0` prefix | 9 digits, 11 digits without a valid prefix, `919876543210` (no `+`), first digit 0-5, letters, `+14155552671` or any non-Indian number |
| `notes` / visit `panelText` | empty | 1000 / 200 (API and UI) | 1001 / 201 |
| `slotStart` | office open (inclusive) | one minute before office close | open - 1 min, exactly close (exclusive), other date |
| `slotEnd` | omitted | later than `slotStart`, same date (office hours not enforced, UI warns) | equal, earlier, other date |
| `visitDate` | today (office day) | any future office day | yesterday, non-office day |
| cancel `reason` | omitted / empty | 300 | 301 |
| events `limit` | 1 | 200 | 0, 201 |
| `GET /visits` date span | 1 day | 366 days | 367 days |
| import | 1 data row, 2 MiB (2,097,152 bytes), 500 rows | | 501 rows, 2 MiB + 1 byte, 0 rows, wrong header |

**Gate reference**: `Security` can scan only **today's** QR (gate file TC-G-004..006). Use it to verify QR invalidation.

---

## 1. Job requirements (F-S1)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-001 | UI+API | P1 | + | Given TA on `/requirements`. Create code `java-sr` (typed lowercase), title "Java Senior", manager "R. Rao", panel "Panel J" | Field uppercases as typed. API 201 `RequirementDTO` code `JAVA-SR`, `version=1`, active, `ETag`. Row appears, code monospaced, status Active | R1, AC37, AC-F-26, UX 14 |
| TC-SCH-002 | UI+API | P1 | - | Create `JAVA-SR` again, then `java-sr` again | 409 `CODE_TAKEN` both times; UI error is under the code field; nothing created | R1, AC-F-19 |
| TC-SCH-003 | API | P2 | B | Create with code lengths 2, 40, 41, 1; chars `A_B`, `A.B-1`, `a b`, `A/B`, `A#`, emoji, empty; missing `code`/`title` | 2 and 40 accepted; 41, bad chars, empty, missing field: 422 `VALIDATION_ERROR` with `details[].path`; 1 char also 422 (API and UI both 2-40) | R1, SCHED-Q1 |
| TC-SCH-004 | API | P2 | B | Create with title 0/1/150/151 chars and whitespace only; manager 150/151; panelText 200/201 | 1/150 accepted; 0, whitespace, 151 → 422. Manager 151 and panelText 201 → 422 (server enforces 150 / 200) | R1, R84, UX 7 (§7), SCHED-Q8 |
| TC-SCH-005 | UI | P1 | + | Open Edit on a requirement, change title/manager/panel, Save | `code` is read-only. Row updates; `version` +1; success without reload; no other requirement changes | AC-F-26, R4 |
| TC-SCH-006 | API | P1 | - | `PATCH /requirements/:id` with `{code:"NEW"}` (and with code + title) | 422 `VALIDATION_ERROR` (path `code`; code immutable) in both cases, even when the value is unchanged; requirement and version unchanged | R1, AC37, SCHED-Q1 |
| TC-SCH-007 | API | P1 | - | PATCH without `If-Match`; with stale version; with correct version | 428 `PRECONDITION_REQUIRED`; 412 `VERSION_CONFLICT` with `details.current`; 200 with `ETag` +1 | R4, R19 |
| TC-SCH-008 | UI | P2 | C | TA 1 and TA 2 open Edit on the same requirement; TA 2 saves; TA 1 saves | TA 1 gets ConflictBanner "This visit was changed by someone else." with Load latest / Reapply my changes; no silent retry | UX 12 |
| TC-SCH-009 | UI+API | P1 | + | Archive a requirement that has future visits (ConfirmDialog text), then check list, dropdown, existing visits | Dialog "Archived requirements can't get new visits. Existing visits are unchanged." Gone from default list and from the visit-form dropdown; shown greyed with Unarchive under the toggle; existing visits still on the day view; API `active=false`, `archivedAt` set | R2, UX 14, AC-F-18 |
| TC-SCH-010 | API | P2 | - | Archive twice; unarchive twice | Second call each time: 200, state unchanged (`archivedAt` not rewritten) | R2 |
| TC-SCH-011 | UI+API | P1 | - | Archived requirement: create visit via API; open an existing visit form whose requirement was archived meanwhile and Save | 409 `REQUIREMENT_ARCHIVED`; UI field error on the requirement; visit not created | R3, AC6, UX 9 |
| TC-SCH-012 | API | P1 | - | Archived requirement: PATCH an existing visit `requirementId` to it; PATCH notes of a visit already under it; reschedule a visit under it | PATCH to it → 409 `REQUIREMENT_ARCHIVED`; notes PATCH 200; reschedule 201 | R3, AC6 |
| TC-SCH-013 | API | P2 | + | `GET /requirements`: default, `active=false`, `active=all`, `q=ja`, `q=j`, `page`/`pageSize` (default, 100, 101, 0, `abc`, past the last page), unknown query param, unknown id, malformed id | Default = active only (R5); `active=false` = archived only; `active=all` = both; `q` min 2 (1 char → 422), case-insensitive on code/title; default sort by title; `meta` present (default `pageSize` 25); `pageSize` 101, `page=0`/`pageSize=0`, non-numeric → 422; page past the last → 200 empty list; unknown query param ignored; unknown id 404 `NOT_FOUND`; malformed id 404 `NOT_FOUND`, never 500 | R5, R81, R83, SCHED-Q8, SCHED-Q13 |
| TC-SCH-014 | UI | P3 | + | "Show archived" toggle on/off | Off: only active requirements (`active=true`). On: active **and** archived (`active=all`), archived rows greyed with Unarchive | UX 14, R5, SCHED-Q13 |
| TC-SCH-015 | UI+API | P2 | S | Title/manager/panel `<script>alert(1)</script>`, `'; DROP TABLE`, emoji, Hindi text | Stored and shown as plain text; no script runs; no 500 | R1 |
| TC-SCH-016 | UI | P2 | C | TA 2 archives a requirement while TA 1 has the Add-visit form open for it; TA 1 saves | `REQUIREMENT_ARCHIVED` field error; no visit created | UX 9, §9 |
| TC-SCH-017 | API | P2 | - | Requirement writes with an unknown body key (`{"title":"X","foo":1}`), whitespace-only title, empty body on archive/unarchive, `Idempotency-Key` on create and PATCH | Unknown key → 422 `VALIDATION_ERROR`, nothing changed; whitespace-only title → 422 (trim, then empty); archive/unarchive with no body → 200 (treated as `{}`); `Idempotency-Key` accepted on create and PATCH (same key + same body replays) | R81, R82, SCHED-Q10, PD R2 |

---

## 2. Create a visit

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-020 | UI+API | P1 | + | TA: **Add visit**: name, e-mail, phone `9876543210`, REQ-A, today, slot now+30, notes. Save | 201 `VisitDTO`: `status=scheduled`, `inviteStatus=pending`, `source=manual`, `version=1`, `Location` header, `ETag`. Toast "Visit added. Invite queued."; row appears in REQ-A group and flashes. Request body had `slotStart` with `+05:30` and phone `+919876543210`. Invite e-mail appears in Mailpit with a QR. Event `created` with actor | AC1, R6, UX 8, AC-F-2 |
| TC-SCH-021 | UI | P2 | + | Click **Add visit for this requirement** in a group header | Form opens with requirement preselected and date = shown date | DayGroup |
| TC-SCH-022 | API | P2 | + | Create with `panelText` omitted (REQ-A has "Panel A"), then with own text, then with REQ-B (empty panel) | Omitted → copies requirement panel text; given → kept; REQ-B → empty | R9 |
| TC-SCH-023 | UI | P2 | + | In the form change requirement before and after typing own panel text | Panel text is prefilled from the requirement until the user edits it; after editing it is not overwritten | §7 `panelText` |
| TC-SCH-024 | API | P1 | S | Look for the QR token: all create/read/list/day/event/import responses and error bodies | No `qrToken` / token anywhere. Scan the QR from the e-mail at the gate (today's visit) → valid card | R9 |
| TC-SCH-025 | API | P1 | + | Create with e-mail `Foo@Bar.COM` and later another visit (other date) for `foo@bar.com` | Stored lower-case; same candidate re-used; second visit allowed (different dates) | R8, D21 |
| TC-SCH-026 | API | P2 | + | Same e-mail, new date, **different name and phone** | Created; candidate updated (latest wins), `changedFields` records field names. Look at the **older** visits of the same e-mail: name/phone are changed there too (name and phone belong to the candidate) and their versions bumped | R8, R86, SCHED-Q7 |
| TC-SCH-027 | API | P2 | + | Candidate with same e-mail as `V-ANON`'s old e-mail | A fresh candidate is created (anonymised candidates never match); `V-ANON` unchanged | R8, R70 |
| TC-SCH-028 | API | P1 | - | Omit each required field in turn: `candidate.name`, `email`, `phone`, `requirementId`, `visitDate`, `slotStart`; empty body; wrong types | 422 `VALIDATION_ERROR` with `details[].path` for the field; no visit, no e-mail. Whitespace-only values count as empty. Order check: a request with a bad body **and** a stale/absent `If-Match` on PATCH gives 428 first, then 422 before 412 | R6, R80, R81, §4.1, A4/A5 |
| TC-SCH-029 | API | P2 | B | Name 1/120/121 chars, whitespace-only, with leading/trailing spaces; e-mail 254/255 chars, no `@`, spaces, `a@b`, two `@`; notes 1000/1001; panelText 200/201 | Boundaries per the standard table: valid accepted (trimmed), invalid → 422 with path. Server enforces notes 1000, panelText 200, e-mail 254 (not only the UI) | R6, R84, §7, SCHED-Q8 |
| TC-SCH-030 | UI | P1 | - | Submit the empty form; then fill only some fields | Inline messages on every required field; Save blocked or request not sent; no request in DevTools for invalid data | UX 8, §7 |
| TC-SCH-031 | UI | P1 | + | Open the requirement dropdown | Only active requirements; archived not offered | AC-F-18 |
| TC-SCH-032 | UI | P1 | - | Slot outside office hours (open - 1 min, exactly close) | "Outside office hours (09:00-19:00)" under `slotStart` (hours from settings); Save blocked; API gives 422 `VALIDATION_ERROR` path `slotStart` | R7, §9 |
| TC-SCH-033 | UI+API | P2 | + | Create **today** with a slot already past (inside office hours) and grace exceeded | Accepted; later (after the late job) a Late chip appears without refresh. Late chip appears within 2 minutes of creation (visit already past slot + grace) or of slot + grace | R7, R61, §9, SCHED-Q16, PD R12 |
| TC-SCH-034 | API | P2 | B | `slotEnd` omitted / later / equal / earlier / on another date / after office close | Omitted and later OK; equal, earlier, other date → 422. After office close: **accepted** (`slotEnd` is not checked against office hours); the UI shows a warning that the slot is outside office hours but still saves | R7, SCHED-Q14 |
| TC-SCH-035 | UI | P1 | C | Press Save twice quickly (and press Enter twice) on a slow connection (throttle 3G) | Button disabled while pending; exactly one request; one visit; one e-mail | UX 8, AC-F-25 |
| TC-SCH-036 | API | P2 | X | Send forbidden extras on create: `status:"inside"`, `late:true`, `ready:true`, `version:9`, `source:"import"`, `qrToken`, `inviteStatus:"sent"`, `id`, `rescheduledFromId` | 422 `VALIDATION_ERROR` (unknown body keys are rejected, strict); no visit created. Re-send without the extras: visit is `scheduled`, `late=false`, `ready=false`, `version=1`, `source=manual`, `inviteStatus=pending` | R6, R62, R81, PD R2 |

---

## 3. Date, slot, IST and phone normalisation

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-040 | UI+API | P1 | B | Create for yesterday; today; tomorrow (office day) | Yesterday → 422 `VISIT_DATE_INVALID`, UI "Not an office day or in the past"; today and tomorrow 201 | R7, AC5, UX 9 |
| TC-SCH-041 | UI+API | P1 | - | Create on a non-office day (Sunday). Then Admin adds Sunday to office days and retry | 422 `VISIT_DATE_INVALID` first; day view of Sunday shows "Closed day" note; after the Admin change 201 | R7, AC5, DayToolbar |
| TC-SCH-042 | API | P1 | B | `slotStart` = open (accepted), open - 1 min, close - 1 min (accepted), exactly close | Open and close-1 → 201. Open-1 and close → 422 `VALIDATION_ERROR` path `slotStart` (open inclusive, close exclusive) | R7, AC5 |
| TC-SCH-043 | API | P2 | - | `visitDate` = D but `slotStart` on D+1 or D-1 | 422 `VALIDATION_ERROR` path `slotStart` | R7 |
| TC-SCH-044 | API | P1 | B | Same instant sent as `2026-12-15T10:00:00+05:30`, `2026-12-15T10:00:00` (no offset), `2026-12-15T04:30:00Z`, `2026-12-14T20:30:00-08:00` | All store the same slot; offset-less is read as IST; UI shows `10:00`; `visitDate` is the IST date | N10, R7 |
| TC-SCH-045 | UI | P2 | X | Set the laptop timezone to US Pacific / UTC; open `/schedule` in the late IST evening and early IST morning; create a visit | "Today" = IST date; times shown in IST; request carries `+05:30`; slots near midnight IST do not jump day | N10, AC-F-2 |
| TC-SCH-046 | API | P2 | - | Malformed dates: `2026-13-40`, `12/12/2026`, empty, number, `slotStart` date only | 422 `VALIDATION_ERROR`; no 500 | R7 |
| TC-SCH-047 | API | P1 | + | Phone `9876543210` and `+919876543210` on two different candidates' visits, then read both | Both stored as E.164 `+919876543210` | R8, AC18, §7 |
| TC-SCH-048 | API | P2 | B | Phone variants: `+14155552671`, 15-digit E.164, 16 digits, 9 digits, 11 digits no `+`, `98765 43210`, `098765-43210`, `+91 98765 43210`, letters, `+` only, starts with 5 | Accepted, stored as `+91XXXXXXXXXX`: `98765 43210`, `098765-43210`, `+91 98765 43210`, `0091 9876543210`, `9876543210`. Rejected 422 `VALIDATION_ERROR` (path `candidate.phone`): `+14155552671`, 15- and 16-digit numbers, 9 digits, 11 digits without a valid prefix, letters, `+` only, first digit 5 (mobiles start 6-9). India only in the MVP | R85, §7, SCHED-Q11, PD R9 |
| TC-SCH-049 | UI | P2 | + | Type the phone with spaces and dashes in the form (`98765 43-210`, `+91 98765-43210`); then a non-Indian number (`+1 415 555 2671`) and a number starting 5 | Spaces and dashes are stripped; request body shows E.164 `+91...`; saved. The non-Indian and first-digit-5 numbers show a field error before any request (same rule as the API) | AC-F-2, §7, R85, SCHED-Q11 |
| TC-SCH-051 | API | P2 | - | PATCH `candidate.phone` of a visit to `+14155552671`, to `12345`, and to `9876543210` (valid) | First two → 422 `VALIDATION_ERROR` path `candidate.phone`, nothing changed; valid → 200, stored `+919876543210` | R14, R85, SCHED-Q11 |
| TC-SCH-050 | UI | P2 | S | Check phone display: day list row vs detail drawer | List shows masked phone (last 4 digits only); drawer shows full phone with Copy button and a `tel:` link; names never reduced to initials | UX 4 |

---

## 4. Duplicate check (one visit per candidate per day, D21)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-060 | API | P1 | - | `V-TODAY` exists for `CAND-1` e-mail. `POST /visits` same e-mail, same date, other slot/requirement; also with `Foo@x.com` casing and spaces | 409 `DUPLICATE_VISIT`, `details.existingVisitId` = that visit; no new visit, no e-mail | AC2, R10-R11 |
| TC-SCH-061 | API | P1 | - | Same **phone**, **different** e-mail, same date; phone in other format (`+91...` vs 10 digits) | 409 `DUPLICATE_VISIT` | AC3, R10 |
| TC-SCH-062 | API | P1 | + | Existing visit in each status for the same candidate/date: `scheduled`, `arrived_waiting`, `inside`, `stepped_out`, `exited`, `no_show`, unscheduled-source; then `cancelled`, `rescheduled` | Blocked with 409 for the first seven (no_show, exited, unscheduled count). Allowed (201) when existing is `cancelled` or `rescheduled` | AC2, R10, E10 |
| TC-SCH-063 | API | P2 | + | Same candidate, **different** date | 201 (the rule is per day) | D21 |
| TC-SCH-064 | UI | P1 | - | Form: type an e-mail already booked that day, tab out | Red `DuplicateNotice` "A visit for this email/phone already exists on 14 Dec at 10:30 (Scheduled)" with **Open it**; Save disabled. **Open it** jumps to that date and opens the visit drawer | AC-F-3, UX 7 |
| TC-SCH-065 | UI | P2 | + | Same with phone only; then change the date to a free day; then change back | Notice appears for phone; clears when the date changes (check re-runs); one debounced request (~400 ms) per change in DevTools | UX 7 |
| TC-SCH-066 | UI+API | P1 | + | Edit `V-TODAY` (own e-mail/phone unchanged), open the form, blur the e-mail | `POST /visits/duplicate-check` body carries `excludeVisitId` = this visit; no notice; Save works | AC-F-21, AC22b, UX 7 |
| TC-SCH-067 | API | P2 | - | `POST /visits/duplicate-check`: neither e-mail nor phone; missing `visitDate`; bad date; unknown `excludeVisitId`; with a match | Missing e-mail+phone or date → 422; unknown exclude id → still 200; with a match 200 `{duplicates:[{visitId,status,slotStart}]}` - **never blocks** and never contains name/e-mail/phone | R10, §4.1 |
| TC-SCH-068 | API | P2 | + | Duplicate check for a day where the only match is `cancelled`; or `rescheduled`; or `no_show`; or `exited` | `cancelled`/`rescheduled` → `duplicates: []`; `no_show`/`exited` listed | R10 |
| TC-SCH-069 | UI | P1 | - | Another TA books the same candidate after your check passed; you click Save | Server 409 `DUPLICATE_VISIT` shows the same notice with a link to the existing visit | AC-F-4, UX 7 |
| TC-SCH-070 | UI | P2 | + | E10: second interview for the same candidate the same day | Blocked; TA adds the extra interview text to `notes`/`panelText` of the existing visit and that Save works | E10, D21 |
| TC-SCH-071 | API | P1 | - | Candidate booked then marked **no-show** today. TA tries `POST /visits` again for today | 409 `DUPLICATE_VISIT`. Reschedule to another date works (TC-SCH-122) | R10, §8 |
| TC-SCH-072 | UI | P2 | + | Spaces/case: same e-mail typed `  CAND@X.COM `, phone `98765 43210` vs stored `+919876543210` | Normalised before the check; still matches | §9 |
| TC-SCH-073 | API | P2 | C | Race: two parallel creates for the same candidate/date | Exactly one 201, one 409 `DUPLICATE_VISIT`; one visit and one e-mail | AC4, R12 |
| TC-SCH-074 | API | P2 | C | Race: two parallel creates, same phone, **different** e-mails, same date | Exactly one 201 and one 409 `DUPLICATE_VISIT` (unique index on visit date + normalised phone backs up the check); one visit and one e-mail. Repeat 10x | AC38, R12, SCHED-Q6 |

---

## 5. Edit a visit (PATCH)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-080 | UI+API | P1 | + | Edit `V-TODAY`: new slot, notes, panelText, name, phone; Save | 200, `version` +1, `ETag` updated; toast "Visit updated"; day view row moves/updates. Event `updated` has `changedFields` (names only), `slotChanged=true` | AC7, R14, R17, UX 8 |
| TC-SCH-081 | API | P1 | - | PATCH without `If-Match`; with stale version; with correct version | 428 `PRECONDITION_REQUIRED`; 412 `VERSION_CONFLICT` with `details.current` (full current visit); 200 and version +1 | AC7, R19 |
| TC-SCH-082 | API | P1 | B | PATCH slot: outside hours (open-1, close), `slotEnd` ≤ `slotStart`, slot on another date | Outside hours and bad `slotEnd` → 422 `VALIDATION_ERROR`. Other date: 422 `VALIDATION_ERROR` path `slotStart` ("use Reschedule to change the date"), also when the visit is not `scheduled` (422 is checked before the 409 status rule). Visit unchanged | R7, R14, R80, AC39, SCHED-Q15 |
| TC-SCH-083 | API | P1 | - | PATCH `slotStart`, `slotEnd`, `requirementId`, `candidate.email` on a visit in each status: `arrived_waiting`, `inside`, `stepped_out`, `exited`, `no_show`, `cancelled`, `rescheduled` | 409 `INVALID_TRANSITION` with `details.status`; nothing changes | AC9, R14 |
| TC-SCH-084 | API | P1 | + | Same statuses: PATCH `notes`, `panelText`, `candidate.name`, `candidate.phone` | 200 in every status (including `inside`, `exited`, `cancelled`) | AC9, R14 |
| TC-SCH-085 | UI | P2 | + | Open Edit on a non-`scheduled` visit | Date always read-only; slot, e-mail, requirement read-only/disabled; notes and panel editable | §7 edit constraints |
| TC-SCH-086 | API | P1 | - | PATCH e-mail to one owned by a **different** candidate | 422 `VALIDATION_ERROR` path `candidate.email`; version and data unchanged | AC10, R15 |
| TC-SCH-087 | UI+API | P1 | + | Change the e-mail to a new, unused one | UI "notify candidate" is forced on and disabled; event `emailChanged=true`; Mailpit: updated invite goes to the **new** address and nothing new to the old one | R17, §7 |
| TC-SCH-088 | API | P2 | - | PATCH phone (or e-mail) to one that another visit already uses on this date | 409 `DUPLICATE_VISIT` with `existingVisitId`; unchanged | R11 |
| TC-SCH-089 | API | P2 | + | PATCH with no effective change (same values; also `{}`) | 200 with current resource; `version`/`ETag` unchanged; no new event in `GET /visits/:id/events`; no audit row; no e-mail; no `visit.upsert` socket event | PD R5, R18 |
| TC-SCH-090 | UI+API | P2 | + | Slot change with notify unchecked (default) vs checked | Unchecked: no e-mail in Mailpit. Checked: toast "Updated invite queued" and one updated invite. Event carries `notifyCandidate` | R17, UX 8 |
| TC-SCH-091 | UI+API | P1 | + | `V-LATE` shows Late. Edit its slot to later than now + grace | `late=false`, Late chip disappears; `changedFields` contains `late`. Move slot earlier instead: `late` never turns on from an edit (only the job sets it) | AC8, R16 |
| TC-SCH-092 | API | P2 | X | PATCH `{late:true}`, `{ready:true}`, `{status:"cancelled"}`, `{version:1}`, `{source:"import"}` | 422 `VALIDATION_ERROR` (unknown/forbidden body keys are rejected); none of those fields change, version unchanged | R62, R81, PD R2 |
| TC-SCH-093 | API | P2 | - | PATCH PII fields (name, phone, notes, panelText) of `V-ANON` | 409 `INVALID_TRANSITION`; data still anonymised | R14, §8 |
| TC-SCH-094 | UI | P1 | - | Open `/schedule` for **yesterday** (and `V-PAST-SCHED`) | Past date read-only: no Add, Reschedule, Cancel, slot edits; notes/panel edits still available. Old unresolved `scheduled` visits are cleaned up from the End-of-day / carry-over screen (TA/Admin can cancel there), not from this page | UX 3, R20, SCHED-Q3 |
| TC-SCH-095 | UI | P1 | + | Open the row menu for each status and date (matrix in section 9, TC-SCH-168) | Edit always; Cancel only for `scheduled`; Reschedule only `scheduled`/`no_show` today or later; hidden, not disabled | UX 6, AC-F-6 |
| TC-SCH-096 | UI+API | P1 | + | Candidate `CAND-1` has visits on two dates. Edit the name (and then the phone) on one visit and Save | UI first warns "This differs from the saved record for this email. Update?"; after confirming, 200; **both** visits show the new name/phone; both `version`s +1 (ETag changes on the day views of both dates) | R14, R86, AC42, SCHED-Q7 |
| TC-SCH-097 | UI+API | P1 | + | Note the QR image from the invite. PATCH the slot, then change the e-mail to a new one. Scan the **old** QR at the gate (today's visit); open the updated invite and compare the QR | Token is unchanged: the updated invite carries the same QR and the old QR still scans as the same visit (valid card). After cancel or reschedule the old QR no longer works (TC-SCH-106, 130) | R9, AC43, SCHED-Q5 |
| TC-SCH-098 | API | P2 | - | PATCH with a bad body (422), a stale `If-Match` (412) and a non-`scheduled` visit changing `slotStart` (409), in combinations: (a) stale + bad body, (b) stale + non-`scheduled` slot change, (c) no `If-Match` + bad body, (d) unknown id + anything, (e) malformed id | Order 404 → 428 → 422 → 412 → 409: (a) 422, (b) 412, (c) 428, (d) 404 `NOT_FOUND`, (e) 404 `NOT_FOUND` | R80, PD R1, SCHED-Q10 |
| TC-SCH-099 | API | P2 | + | Edit a requirement's title/panelText that has visits on a day; re-read `GET /schedule/day` with the old `If-None-Match` and one of the visits | Visits' `version` +1; day view returns 200 with a new ETag (not 304); a requirement PATCH with no effective change leaves versions and ETags unchanged | R86, R18, REPORTING-Q13 |

---

## 6. Cancel a visit (T9)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-100 | UI+API | P1 | + | Cancel `V-TODAY` with reason "Role closed" in the ReasonDialog | Dialog text "The candidate will receive a cancellation email." Request has `If-Match`. 200 `status=cancelled`, `cancelledAt`, `cancelReason` set, `ready=false`, `version` +1. Row leaves the day list and appears under **Show cancelled**. Cancellation e-mail in Mailpit. Event `cancelled` | AC11, R20, AC-F-5, UX 10 |
| TC-SCH-101 | API | P2 | B | Cancel with reason omitted, empty, 300, 301 chars; ready visit; late visit | Omitted/empty/300 OK; 301 → 422. `ready` cleared; `late` left as it was | R20, §4.1 |
| TC-SCH-102 | API | P1 | - | Cancel without `If-Match`; with stale version | 428; 412 with `current`; visit still `scheduled` | R19 |
| TC-SCH-103 | API | P1 | - | Cancel from `arrived_waiting`, `inside`, `stepped_out`, `exited`, `no_show`, `cancelled` (again), `rescheduled` | 409 `INVALID_TRANSITION` with `details.status` each time (second cancel is an error, not a silent success); no event, no e-mail | AC11, R20, D24 |
| TC-SCH-104 | UI | P1 | - | Row menu for visits in the statuses above | **No Cancel item** (hidden, not disabled) | AC-F-6, UX 6 |
| TC-SCH-105 | UI | P1 | C | TA opens Cancel on `V-TODAY` and waits; Security guard arrives the visit on the gate; TA confirms | "Candidate has already arrived. Cancel is no longer possible."; visit refetched; row shows Arrived; no cancellation e-mail | UX 10, §9, R52 |
| TC-SCH-106 | UI+API | P1 | + | After cancel scan the old QR at the gate (today's visit) and search the name | `QR_CANCELLED` ("Invite cancelled") + unscheduled option; search shows the visit with no actions (gate file TC-G-005, TC-G-024). Cancelled visit gone from gate Expected tab | R63, AC11 |
| TC-SCH-107 | API | P2 | + | Cancel `V-PAST-SCHED` (date passed) via API | 200 (clean-up allowed); no cancellation e-mail sent for a past date. UI: the schedule page offers no Cancel for past dates; the same cancel is available from the End-of-day / carry-over screen | §8, R20, SCHED-Q3 |
| TC-SCH-108 | UI+API | P2 | + | Cancel `V-TODAY`, then re-create a visit for the same candidate/date | Allowed (201); new QR works, old QR still `QR_CANCELLED` | AC2, §8 |
| TC-SCH-109 | UI | P2 | + | Make `V-TODAY` Ready on the TA dashboard (Ready is allowed on a `scheduled` visit today), then cancel | Cancel works; Ready chip gone; dashboard counters Ready/Expected each -1 within 3 s | R20, R55 |
| TC-SCH-110 | UI+API | P2 | S | Cancel with reason `call me on 9876543210 or a@b.com`; read the event and the audit feed | UI shows "Don't enter phone numbers or emails" under the reason field. The stored `VisitEvent.reason` / audit text has the e-mail-like and phone-like values masked; the cancel succeeds | R88, SCHED-Q8, AUDIT-Q13 |

---

## 7. Reschedule (T10)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-120 | UI+API | P1 | + | Reschedule `V-TODAY` to tomorrow (office day) 11:00 | Dialog text: "A new visit is created for the new date, a new invite is sent and the old QR code stops working." 201 `{old,new}`. Toast with "Go to 14 Dec" works. Old row becomes `rescheduled` (under Show cancelled). New row on tomorrow's view. Mailpit: new invite with a **different** QR. Admin audit feed shows one `visit.rescheduled` row naming both visits | AC12, AC-F-7, UX 11, R21, AUDIT-Q8 |
| TC-SCH-121 | API | P1 | + | Inspect the 201 body and events | `old.status=rescheduled`, `ready=false`; `new`: `scheduled`, `version=1`, `rescheduledFromId=old.id`, same candidate/requirement/panelText/notes, `late=false`, `ready=false`, `inviteStatus=pending`, `source=manual`. Events: `rescheduled` on old, `created` on new with `data.rescheduledFromId`. One live event per side | R21, AC12 |
| TC-SCH-122 | API | P1 | + | Reschedule `V-NOSHOW` to tomorrow | 201; old `rescheduled`; old `noShowAt` unchanged (check old visit in drawer/API) | AC13, R21 |
| TC-SCH-123 | UI+API | P1 | - | Reschedule to the **same** date (UI blocks it; API) | UI blocks Save client-side. API 422 `VALIDATION_ERROR` path `visitDate`; "use Edit for a time change" | §8, §9 |
| TC-SCH-124 | UI+API | P1 | - | Reschedule to yesterday; to a non-office day; slot outside office hours on the new date; slot not on the new date | Past/non-office: 422 `VISIT_DATE_INVALID`. Outside hours/other date: 422 `VALIDATION_ERROR` path `slotStart`. Old visit untouched | §8, R21 |
| TC-SCH-125 | UI+API | P1 | - | Reschedule to a date on which the candidate already has an active visit | 409 `DUPLICATE_VISIT` with `existingVisitId`; UI shows `DuplicateNotice` with **Open it**; old visit unchanged (still `scheduled`, same version, old QR still valid) | AC14, R21, §9 |
| TC-SCH-126 | UI | P2 | + | Reschedule dialog duplicate check | Check carries `excludeVisitId`; old visit never matches itself; changing date re-runs the check | UX 7, AC-F-21 |
| TC-SCH-127 | API | P1 | - | Reschedule from `arrived_waiting`, `inside`, `stepped_out`, `exited`, `cancelled`; reschedule `V-RESCHED-OLD` again | 409 `INVALID_TRANSITION` with `details.status`; second reschedule of the same old visit 409 | R21, R22, §8 |
| TC-SCH-128 | API | P1 | - | Reschedule without `If-Match`; stale; missing `slotStart`; missing `visitDate` | 428; 412 with `current`; 422 `VALIDATION_ERROR` | R19, §4.1 |
| TC-SCH-129 | API | P2 | + | Reschedule a future visit to **today**; reschedule `V-RESCHED-NEW` again (chain) | Both 201. New visit today may be late after the job. In the chain every earlier QR is invalidated; all old rows `rescheduled` | R21, R22 |
| TC-SCH-130 | UI+API | P1 | + | After reschedule scan the **old** QR on the gate (if old date is today) and then the **new** QR | Old: `QR_INVALIDATED{reason:"rescheduled"}` ("Invite replaced", not "wrong date"); new QR valid only on the new date (`QR_WRONG_DATE` today). Gate file TC-G-006 | R63, AC12 |
| TC-SCH-131 | UI | P2 | + | Ready `V-TODAY` on dashboard, then reschedule | Old row `ready=false`; dashboard Ready/Expected counts -1 | R55 |
| TC-SCH-132 | API | P2 | + | Reschedule an `REQ-ARCH` visit | 201 (archived requirement does not block reschedule) | R3, AC6 |

---

## 8. State machine as seen from scheduling

Allowed actions from the **schedule side** per status (from spec; anything else must be 409 `INVALID_TRANSITION` with `details.status`):

| Status | PATCH slot/e-mail/requirement | PATCH notes/panel/name/phone | Cancel | Reschedule |
|---|---|---|---|---|
| `scheduled` | yes | yes | yes | yes |
| `arrived_waiting`, `inside`, `stepped_out`, `exited` | 409 | yes | 409 | 409 |
| `no_show` | 409 | yes | 409 | yes |
| `cancelled` | 409 | yes | 409 | 409 |
| `rescheduled` | 409 | yes | 409 | 409 |

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-140 | API | P1 | - | Run the whole matrix above against one visit per status (`V-TODAY`, `V-WAIT`, `V-INSIDE`, `V-STEP`, `V-EXITED`, `V-NOSHOW`, `V-CANCEL`, `V-RESCHED-OLD`) with correct `If-Match` | Every cell matches. After every 409: status, `version`, flags, events, passes unchanged. The 409 is returned even with a correct `If-Match` | R14, R20, R21, R51-R52, AC11 |
| TC-SCH-141 | UI | P2 | + | Schedule page: try to change a status/flag (Ready, Late, arrived, no-show) | No control exists; badges are read-only; only gate/dashboard change them | UX 5 |
| TC-SCH-142 | API | P2 | + | Walk one visit through create → edit → reschedule; read `GET /visits/:id/events` for old and new | Events ascending by id, each with type, from/to status, actor, role, time, `deviceId` when sent; matches what you did, one per action | R53, §4.1 |
| TC-SCH-143 | API | P3 | B | Events paging: `limit=1`, `limit=200`, `limit=201`, `limit=0`, `cursor` from `meta.nextCursor`, invalid cursor | Paging walks all events with no gaps/duplicates; 0/201/invalid → 422 | §4.1 |
| TC-SCH-144 | API | P2 | S | Read events/audit data for a visit with name, e-mail, phone, notes "SECRET-NOTE-123" | None of these strings appear in any event `data`/`reason` or audit row; only field names and ids | R71, AC34 |
| TC-SCH-145 | UI+API | P2 | + | `V-UNSCH` (added at gate): look in day view; try Cancel, Resend; edit | Chip "Added at gate"; invite status n/a; Resend hidden; Cancel hidden if arrived; notes editable | UX 5, UX 6, R65 |
| TC-SCH-146 | API | P2 | + | Anonymised visit (`V-ANON`): read, list, day view; try cancel/reschedule while still `scheduled` | Reads show "Anonymised", null e-mail/phone; status transitions still follow the matrix | §8 |
| TC-SCH-147 | UI+API | P1 | + | Gate/coordination actions (arrive, admit, exit, ready, no-show, undo) on a visit, then reopen it on `/schedule` | Status badge and chips updated live; allowed/hidden row actions follow the matrix; transitions themselves are tested in gate file | R51, UX 5 |

---

## 9. Day view and visit list

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-160 | UI+API | P1 | + | Visits in three requirements, mixed slots, two with the same slot (names Zed, Abe). Open `/schedule` | Skeleton while loading, then one `GET /schedule/day?date=<today IST>`. Groups with header: code, title, visit count. Rows inside a group by slot, then name. Group order: earliest slot in the group, then requirement title; the UI shows the groups in exactly the order the API returns (server order wins, no re-sort by title). Create REQ-A (10:00) / REQ-B (09:00) / REQ-C (09:00) to see slot order beat title order | AC15, AC-F-1, R30-R31, UX 2, SCHED-Q2 |
| TC-SCH-161 | UI+API | P1 | + | Day with a cancelled and a rescheduled visit | API returns them with their statuses; UI hides them until **Show cancelled** is on; toggle shows them with status | R30, UX 2 |
| TC-SCH-162 | UI+API | P2 | - | Empty day; `date` missing; `date=abc`; far past/future dates | Empty day: 200 `groups:[]`; UI "No visits on Sat 12 Dec" + Add visit button. Missing/invalid `date` → 422. UI deep link `/schedule?date=abc` silently falls back to today (no error screen) | §4.1, UX 1, SCHED-Q12 |
| TC-SCH-163 | API | P2 | + | `GET /schedule/day` with `If-None-Match` of the previous ETag; change one visit; repeat | Unchanged → 304; after any change in that day (also invite status) → 200 with a new ETag | R32 |
| TC-SCH-164 | UI | P2 | + | Prev/next day, **Today**, date picker, filters (status, requirement, search); reload the page | URL always shows `?date`, `?q`, `?status`, `?requirementId`; reload restores them; Today = IST today | §3, DayToolbar |
| TC-SCH-165 | UI | P2 | + | Search name fragment, phone fragment, upper/lower case; filters that hide everything | Case-insensitive match on name/phone; nothing found → "No visits match these filters" with Clear | UX 1, DayToolbar |
| TC-SCH-166 | UI | P2 | + | Open a non-office day | "Closed day" note; adding a visit there gives the `VISIT_DATE_INVALID` field error | DayToolbar, R7 |
| TC-SCH-167 | UI | P2 | + | Inspect a row | Slot `HH:mm` or `HH:mm-HH:mm` (IST), full name, masked phone, panel text, status badge, chips (Late, Ready, Back-entered, Added at gate) with text/icon (not colour only), invite status, row menu; click opens drawer | VisitRow, UX 5 |
| TC-SCH-168 | UI | P1 | + | Row-menu matrix: for each status × (past, today, future) record which items show | Edit always; Reschedule: `scheduled`/`no_show` and date ≥ today; Cancel: `scheduled` only; Resend: `scheduled` and invite not n/a; disallowed items are hidden, not greyed | UX 6, UX 21 |
| TC-SCH-169 | UI | P2 | + | Open the detail drawer | Full phone (Copy works, `tel:` link), e-mail, notes, requirement, timings, invite history, event timeline with **Load more** (cursor) | VisitDetailDrawer, UX 4 |
| TC-SCH-170 | API | P1 | + | `GET /visits` with `date`, `dateFrom`+`dateTo`, `requirementId`, `status`, `late`, `ready`, `inviteStatus`, `q`, combinations; default call | Default = today; each filter narrows correctly; `meta{page,pageSize,total}`. `q` partial, case-insensitive, min 2 chars, matches name, phone, e-mail | R33, §4.1 |
| TC-SCH-171 | API | P2 | B | Date span 366 vs 367 days; `dateFrom` without `dateTo`; `sort` each allowed value, unknown `sort`, unknown `status`; page 0, pageSize 0/101/1000 | 366 OK, 367 → 422. `dateFrom` alone → 200 (open-ended). Sorts `slotStart,-slotStart,candidateName,status,createdAt` work, default `slotStart`; unknown `sort`, unknown `status`, bad date → 422 `VALIDATION_ERROR`. Default `pageSize` 25; `pageSize` 100 OK, 101/0 → 422; `page=0` or `abc` → 422; page past the last → 200 with empty list; unknown query param ignored | §4.1, R81, R83, SCHED-Q8, SCHED-Q12 |
| TC-SCH-172 | UI | P3 | B | Day with ~400 visits | Page stays responsive, groups render fully; API p95 < 300 ms; no flicker on live updates | R32, N4 |
| TC-SCH-173 | UI | P2 | X | Keep `/schedule` open across IST midnight (ask dev to trigger the day change) | If the date was "today" it resets to the new today and refetches | `server.day_changed` |

---

## 10. Bulk import (F-S3)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-180 | UI+API | P1 | + | Download template CSV and XLSX (buttons and `GET /imports/visits/template`, `format` missing/csv/xlsx/other) | Header exactly `name,email,phone,requirementCode,visitDate,slotStart,slotEnd,panelText,notes` plus one example row; XLSX columns text-formatted (phone `+` and zeros kept when opened in Excel); other `format` → 422. Format hint (HH:mm, IST `YYYY-MM-DD`, Indian 10-digit mobile with optional +91) shown next to buttons | R40, R50, UX 15 |
| TC-SCH-181 | UI | P2 | + | Stepper "Download template, Upload, Review, Import" | Steps reflect the stage; going back does not lose a previewed batch | UX 15 |
| TC-SCH-182 | UI+API | P1 | + | Upload `F-OK-120.csv` | 201 `{batchId,totalRows:120,validRows:120,errorRows:0,rows[]}`; table lists all rows with status chips; `?batch=<id>` in URL. **Day view and `GET /visits` show no new visits**; no e-mails | AC16, R44, AC-F-14 |
| TC-SCH-183 | UI | P2 | + | Reload with `?batch=` set; open it from a second tab as TA 2 | Preview comes back from `GET /imports/visits/:batchId`; any TA can read it | R49, UX 15 |
| TC-SCH-184 | UI | P1 | - | Drop `sample.pdf`, `sample.txt`, `sample.xls`, `F-3MB.csv`, a 2 MiB + 1 byte file | Rejected with a message **before any request** (DevTools shows no upload) | AC-F-13, §7 |
| TC-SCH-185 | API | P1 | - | Post to preview: `F-BADHDR`, a file missing one header, `F-501`, `F-3MB`, `F-EMPTY`, `F-HDRONLY`, `F-FAKE`, `F-CORRUPT.xlsx`, a request with no `file` part | 422 `IMPORT_INVALID` each (no-file may be `VALIDATION_ERROR`); no batch created; body has no file content. Header-only file: 422 `IMPORT_INVALID` with `details.reason:"empty_file"` | AC17, R40, SCHED-Q4 |
| TC-SCH-186 | API | P2 | B | Preview `F-OK-500` and `F-2MiB`; header in other case/order; blank lines in the middle | 500 rows and exactly 2 MiB accepted; header case-insensitive and order-free; blank rows skipped and **not** counted in `totalRows`; `rowNumber` = spreadsheet row (header is row 1, first data row is 2; a blank row still uses up its number) | R40, AC17, SCHED-Q4 |
| TC-SCH-187 | API | P2 | + | `F-BOM`, `F-NOBOM`, `F-SEMI`, `F-EXTRACOL`, CRLF vs LF, Hindi/accented names | BOM and no-BOM both parsed, accents kept. `F-SEMI` (`;` delimiter) → 422 `IMPORT_INVALID` (header check fails; UI shows the message). `F-EXTRACOL` → 201, extra columns ignored, response `warnings` lists them (UI shows a warning) | R40, §9, SCHED-Q4 |
| TC-SCH-188 | API | P2 | + | `F-XLSX-2SHEET` and `F-XLSX-DATECELLS` (Excel date cells; Excel time cells) | Only the first sheet is read; Excel date cells accepted for `visitDate`; Excel time cells **and** `HH:mm` text both accepted for `slotStart`/`slotEnd` | R40, R41, SCHED-Q4 |
| TC-SCH-189 | UI+API | P1 | - | Upload `F-MIX` (one row per error type) | Each bad row has its own status `invalid` with `errors[{field,code,message}]` naming the right field: unknown/archived `requirementCode`, bad date, past date, non-office day, ISO date-time in `slotStart`, slot outside hours, `slotEnd` ≤ `slotStart`, bad phone, bad e-mail, blank name, 121-char name, missing e-mail. UI shows each message next to its field. `errors[].code` is one of `REQUIRED` (blank name, missing e-mail), `INVALID_FORMAT` (bad date/e-mail/phone, ISO date-time, 121-char name, non-office day, slot outside hours, `slotEnd` ≤ `slotStart`), `UNKNOWN_REQUIREMENT` (unknown and archived code), `PAST_DATE` (past date). Lower-case `requirementCode` is accepted. A non-Indian phone (`+14155552671`) is `INVALID_FORMAT` | AC18, R41-R42, R85, AC-F-22, UX 16, SCHED-Q4 |
| TC-SCH-190 | API | P1 | + | Rows with phone `9876543210`, `+919876543210`, `09876543210`, `0091 98765 43210`, mixed-case e-mail, padded spaces | `data.phone` = `+919876543210` for all, e-mail lower-case, values trimmed | AC18, AC41, R41, R85 |
| TC-SCH-191 | UI+API | P1 | - | `F-DUPSELF` + a row duplicating an existing visit | Row matching an existing visit (e-mail or phone, same date) = `duplicate`. Same e-mail twice in file: first stays `valid`, second `duplicate`. Same phone, different e-mail: `duplicate`. Same e-mail on two different dates: both `valid`. `errorRows` counts the duplicates. Error codes: `DUPLICATE_IN_FILE` for a repeat inside the file, `DUPLICATE_VISIT` for a clash with an existing visit | AC18, R43, UX 16, SCHED-Q4 |
| TC-SCH-192 | UI | P1 | + | Preview with problems | Chips total / valid / errors (duplicates included). Default filter **Problems only** with a toggle to all; Import button disabled until "Skip N problem rows" ticked; then reads "Import N valid visits, skip M" | UX 16-17, AC-F-15 |
| TC-SCH-193 | UI+API | P1 | + | Clean file, click "Import N visits" and confirm | ConfirmDialog states invites will be queued (sent in background, throttled). Request body `{skipInvalid:false}`. 200 `{created,skipped:0,visitIds[]}`. Result panel: created, skipped, per-date counts with links to `/schedule?date=...`; `?batch` removed; visits visible; Mailpit receives one invite per visit over time (count = created, no duplicates) | AC-F-16, UX 17-18, R45 |
| TC-SCH-194 | API | P1 | - | Commit a batch with problem rows and `skipInvalid=false` | 409 `IMPORT_HAS_ERRORS` with `details:{invalidRows,validRows}`; **zero** visits created. UI refreshes preview and shows "The file still has problem rows. Fix it or skip them." | AC19, R46, AC-F-23 |
| TC-SCH-195 | API | P1 | + | Commit the same batch with `skipInvalid=true` | 200 `created` = valid rows, `skipped` = problem rows; each created visit has `source=import`, `importBatchId`, a `created` event; live update per visit; batch cannot be committed again | AC19, R45-R46 |
| TC-SCH-196 | API | P2 | + | Upload the same file twice, commit the second with `skipInvalid=true` | Second preview shows all rows `duplicate`; commit returns `created:0`, `skipped:N`; no new visits | §8, R43 |
| TC-SCH-197 | API | P1 | - | Commit an already committed batch, once without and once with the **same** `Idempotency-Key` as the first commit | Without key (or new key): 409 `INVALID_TRANSITION` with `details.status=committed`. With the same key: first response replayed (`Idempotent-Replay` header), no extra visits | AC21, R47 |
| TC-SCH-198 | UI+API | P1 | C | After preview, TA 2 creates a visit for a candidate that is in the file. TA 1 commits (a) `skipInvalid=false` (b) `skipInvalid=true` | Commit re-validates: (a) 409 `IMPORT_HAS_ERRORS`, nothing created; (b) that row skipped, others created | AC20, R45 |
| TC-SCH-199 | API | P1 | C | TA 1 and TA 2 commit the same batch at the same time | One 200, the other 409 `INVALID_TRANSITION`; created visits are not doubled | R47 |
| TC-SCH-200 | API | P1 | - | Fetch and commit a batch older than 24 h (ask dev to back-date `expiresAt`) | 410 `IMPORT_EXPIRED` both for GET and commit. UI "This preview expired. Upload the file again." and returns to step 2; stale `?batch` in the URL behaves the same | AC22, R48, UX 19, AC-F-17 |
| TC-SCH-201 | UI+API | P1 | + | Click **Discard import** (and `DELETE /imports/visits/:batchId`) | 204; `?batch` cleared; upload step returns; later GET and commit → 410; no visits created; audit row `import.discarded` (counts only). Edge states: see TC-SCH-210 | AC22a, R49, AC-F-24, SCHED-Q9, AUDIT-Q6 |
| TC-SCH-202 | UI | P2 | + | Upload file A, then file B on the same page | Preview shows B; batch A becomes discarded (GET A → 410) | UX 16 |
| TC-SCH-203 | API | P2 | S | Unknown batch id, malformed id; TA 2 reads/commits/discards TA 1's batch; Security calls any import route | Unknown or malformed id → 404 `NOT_FOUND` (no 500); any TA/Admin may act on any batch; Security 403 | R49, AC35 |
| TC-SCH-204 | UI | P1 | S | After a preview: DevTools → Application: localStorage, sessionStorage, IndexedDB, cache; Console; navigate away and back | Imported rows (PII) are in none of them; leaving the import page and returning without `?batch` shows step 1 (data dropped) | UX 20, D26 |
| TC-SCH-205 | API | P2 | S | `F-FORMULA` (`=SUM(A1)`, `+cmd`, `@x`, `-1+1` in name/notes) preview, commit, view on day view/drawer | Stored and displayed as literal text; nothing evaluated. (Export escaping is checked in reporting test cases) | §8 |
| TC-SCH-206 | UI | P3 | B | Preview with 500 rows | Table paginates or virtualises (50 per page); page stays responsive | §9 |
| TC-SCH-207 | UI | P2 | - | Session expires (log out in another tab) during upload | Redirect to login; no batch created; start again | §9 |
| TC-SCH-208 | UI+API | P2 | + | Admin audit feed after preview, commit | `import.previewed`, `import.committed` (and `import.discarded` after a discard) rows with counts only (no names, e-mails, phones); actor and device shown | R44-R45, R49, AC34, AUDIT-Q6 |
| TC-SCH-209 | API | P2 | + | Preview a file where all rows are in an archived/unknown requirement, then fix the requirement (unarchive) and commit the **same** batch | Commit re-validates against current state: rows now valid or not accordingly; result consistent with `created`/`skipped` | R45 |
| TC-SCH-210 | API | P2 | - | Batch edge states: DELETE on (a) a committed batch, (b) an expired batch, (c) an already discarded batch, (d) an unknown id; GET on (e) a committed batch, (f) a discarded batch | (a) 409 `INVALID_TRANSITION` `details.status=committed`; (b), (c), (d) 404 `NOT_FOUND`; (e) 200 read-only summary (status, counts; no `rows`/PII); (f) 410 `IMPORT_EXPIRED`. No visit changes in any case | R49, AC22a, SCHED-Q9 |
| TC-SCH-211 | API | P2 | C | Parallel: commit and discard (DELETE) of the same previewed batch; repeat 10x | Whichever takes the batch lock first wins; the loser gets 409 `INVALID_TRANSITION` with `details.status` = the winner's status. Commit won: visits created once, DELETE 409. Discard won: zero visits, commit 409 | R49, SCHED-Q9 |
| TC-SCH-212 | API | P2 | + | Preview `F-EXTRACOL`; and a file with an empty row between data rows and a final blank row | `warnings` contains `EXTRA_COLUMNS` listing the extra column names; file still previews. `totalRows` counts data rows only (blank rows excluded); error `rowNumber`s match the spreadsheet (first data row = 2) | R40, SCHED-Q4 |

---

## 11. Optimistic locking and idempotency

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-220 | API | P1 | - | Missing `If-Match` on: PATCH visit, reschedule, cancel, PATCH requirement | 428 `PRECONDITION_REQUIRED` on all four; no change | R19, R4 |
| TC-SCH-221 | API | P2 | B | `If-Match` formats: `"3"`, `3`, `W/"3"`, `"abc"`, `*`, empty | `"3"` and `W/"3"` work; `3` (unquoted), `*`, empty and `"abc"` → 422 `VALIDATION_ERROR` (never 500); missing header → 428; stale `"2"` → 412 `VERSION_CONFLICT` with `current` | R19, R82, SCHED-Q10, PD R3 |
| TC-SCH-222 | UI | P1 | C | TA 1 and TA 2 edit the same visit. TA 2 saves. TA 1 saves | ConflictBanner "This visit was changed by someone else." **Load latest** resets form to the current visit and version. **Reapply my changes** keeps only fields TA 1 edited, takes the rest from current, needs a second Save, then succeeds. No silent retry | UX 12, AC-F-8, O22 |
| TC-SCH-223 | UI | P2 | C | Same conflict in the Reschedule dialog, the Cancel dialog and the requirement Edit dialog | Same banner and behaviour; nothing is changed until user acts | UX 12 |
| TC-SCH-224 | UI | P2 | C | Open Edit on a visit whose invite is `pending`; wait until the invite e-mail is sent (status Sent), then Save | May get 412 because invite status changes bump `version`; ConflictBanner works and the user can reapply; no data lost | G1, UX 12 |
| TC-SCH-225 | API | P1 | + | Create twice with the same `Idempotency-Key` and same body | Second call returns the **same** 201 body with `Idempotent-Replay`; only one visit (day view) and one e-mail | AC1, S8, O22 |
| TC-SCH-226 | API | P2 | - | Same `Idempotency-Key` with a different body; new key with the same body | Different body → 422 `IDEMPOTENCY_KEY_REUSED`. New key + same body → 409 `DUPLICATE_VISIT` | S8, R11 |
| TC-SCH-227 | API | P2 | C | Two parallel requests, same key | One execution; the other replays or gets `IDEMPOTENCY_IN_PROGRESS`; one visit | S8 |
| TC-SCH-228 | UI | P1 | X | Click Save on Add visit, then cut the network (DevTools Offline) before the response; reconnect, reload day view; try again | Either one visit exists or none, never two; a retry shows "already exists" notice or a replay; request headers show an `Idempotency-Key` | AC-F-25, UX 8 |
| TC-SCH-229 | API | P3 | - | Idempotency-Key on PATCH, cancel, reschedule | `Idempotency-Key` is accepted on every mutating route: same key + same body replays the first response (`Idempotent-Replay`, no second change, no second e-mail); same key + different body → 422 `IDEMPOTENCY_KEY_REUSED`; omitting the key is always fine | R82, SCHED-Q10 |

---

## 12. Roles, security and data scope

Role matrix (expected for **every** route of this module):

| Route | No session | Security | TA | Admin |
|---|---|---|---|---|
| `GET/POST /requirements`, `GET/PATCH /requirements/:id`, `POST .../archive`, `.../unarchive` | 401 | 403 `FORBIDDEN` | allowed | allowed |
| `GET/POST /visits`, `POST /visits/duplicate-check`, `GET/PATCH /visits/:id`, `GET .../events`, `POST .../reschedule`, `POST .../cancel` | 401 | 403 | allowed | allowed |
| `GET /schedule/day` | 401 | 403 | allowed | allowed |
| `GET /imports/visits/template`, `POST .../preview`, `GET/DELETE .../:batchId`, `POST .../commit` | 401 | 403 | allowed | allowed |

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-260 | API | P1 | S | Call every route of the matrix with no session | 401 `UNAUTHENTICATED` everywhere; no data in body | §4.1 |
| TC-SCH-261 | API | P1 | S | Call every route as Security (with valid `X-Device-Id`) | 403 `FORBIDDEN` everywhere; body carries no visit/requirement data. Same call from Security **without** `X-Device-Id` → 400 `DEVICE_ID_REQUIRED` (checked before the role). A TA or Admin with a missing or malformed `X-Device-Id` is not rejected (ignored) | AC35, R80, PD R1, PD R8 |
| TC-SCH-262 | API | P1 | S | Call every route as TA and as Admin | Same results for both (Admin implies TA); one TA can read/commit/discard another TA's batch | §4.1, R49 |
| TC-SCH-263 | UI | P1 | S | Security opens `/schedule`, `/schedule/import`, `/requirements`; TA/Admin open them; logged-out user opens them | Security: denied/redirected, **no** scheduling request in DevTools; TA/Admin: pages open; logged out: login | AC-F-20, UX 21 |
| TC-SCH-264 | API | P1 | S | State-changing calls without `X-Requested-With`; with a foreign `Origin`; GET with a foreign origin | Mutations 403 (no change); normal GETs unaffected | §4.1, N6 |
| TC-SCH-265 | API | P2 | S | Hostile text in name, notes, panelText, reason, search `q`, requirement title: `<script>`, `<img onerror>`, `'; DROP TABLE`, `%`, `_`, emoji, RTL text, 10 000 chars | Rejected by limits or stored as plain text; day view, drawer and Mailpit e-mail show it escaped; `%`/`_` in `q` match literally; no 500 | R33, S |
| TC-SCH-266 | API | P1 | S | Inspect all success **and** error bodies (create, duplicate 409, 412, 422, 404, 403) | No `qrToken`, stack trace, SQL, file paths; 409 `DUPLICATE_VISIT` exposes only `existingVisitId` (no other candidate's name/e-mail); 412 `current` only for the visit you were editing | R9, S3 |
| TC-SCH-267 | API | P2 | S | Unknown / malformed ids on `GET/PATCH /visits/:id`, events, cancel, reschedule, requirements, batch | 404 `NOT_FOUND` for both unknown and malformed (non-UUID) ids; never 500; no existence hints beyond that. A malformed id with a missing `If-Match` is still 404 (404 is checked before 428) | §4.1, R80, R81, PD R2 |
| TC-SCH-268 | API | P2 | S | Wrong content-type, array body, 10 MB JSON, unknown fields, huge multipart | Clean 4xx; no 500; unknown body keys → 422 `VALIDATION_ERROR`; no field set outside spec | R81, S |
| TC-SCH-269 | API | P2 | S | Hammer duplicate-check / day view / create (~400 calls a minute) | Eventually 429 `RATE_LIMITED` with `Retry-After` after 300 requests in a minute for one user; normal use never throttled; the 429 is not written to the audit feed | R87, PD R6, PD R7 |

---

## 13. Audit trail and cross-module effects

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-290 | UI+API | P1 | S | Perform each action once: create visit, edit, cancel, reschedule, create/edit/archive/unarchive requirement, import preview, import commit. Open the Admin audit feed and `GET /visits/:id/events` | Exactly **one** audit row or visit event per action. Reschedule: one `visit.rescheduled` audit row naming both visits plus a `rescheduled` VisitEvent on the old and a `created` VisitEvent on the new. Actor + role + time (+ device when sent), no PII. Repeat each action as a no-op (same values) and as a rejected call (409/412/422/429): **no** new row | AC34, R4, R21, R53, AUDIT-Q8, PD R5, PD R7 |
| TC-SCH-291 | UI+API | P1 | S | Search the audit feed and event JSON for the strings you typed (name, e-mail, phone, notes, requirement title) | Not found; only field names (`changedFields`), ids, enums, timestamps | R71, R4 |
| TC-SCH-292 | UI | P1 | + | Dashboard open next to the schedule: create, cancel, reschedule (today→tomorrow) visits | Expected/Scheduled counters move once per action within ~3 s; rescheduled visit leaves today's counts and appears on tomorrow's; no double counting | R20, R21 |
| TC-SCH-293 | UI | P2 | + | DevTools WS tab while creating/editing/cancelling/rescheduling | `visit.upsert` (and `counters.updated`) on the staff room for the visit's date; reschedule sends updates for **both** dates | §6 |
| TC-SCH-294 | UI+API | P1 | + | Mailpit for create, edit with notify, edit without notify, no-op edit, e-mail change, cancel, reschedule, cancel of past-dated visit | Invite / updated invite / cancellation as described in each case; **none** for no-op edit, edit without notify, or past-date cancel; each e-mail carries the right candidate, date, time (IST), requirement | R17, R18, §8 |
| TC-SCH-295 | UI+API | P1 | + | Gate screen after TA actions on today's visit: create, change slot, cancel, reschedule away | Gate search/Expected tab follow: new visit found; slot change moves it between windows; cancelled/rescheduled visit has no actions and is out of the tabs | R20, R21, gate §2 |
| TC-SCH-296 | UI+API | P1 | S | Admin anonymises a candidate (no active visits) and read `V-ANON`, day view, search by old name/e-mail, reports counters before/after | Name "Anonymised", e-mail/phone/notes/panelText empty, QR dead (the old QR scans as `QR_UNKNOWN` "QR not recognised", not "invalidated"); status, times, durations, counts identical before and after; old name not searchable; same e-mail can be booked again | AC33, R70 |
| TC-SCH-297 | UI | P2 | + | Admin removes a weekday from office days while future visits exist on it; then TA creates for that weekday | Existing visits unaffected and editable (notes/panel); new create/reschedule onto that day → `VISIT_DATE_INVALID` | §8 |
| TC-SCH-298 | UI | P3 | + | Unscheduled walk-in "add to today" by TA (coordination) | New visit appears on the day view with "Added at gate" chip, invite n/a, no QR e-mail; duplicate rule still applies | R65 |

---

## 14. Live updates and connectivity

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-310 | UI | P1 | C | TA 1 on `/schedule` today; TA 2 adds a visit, edits, cancels one | Changes appear on TA 1's screen without refresh in about 1-2 s (new row in its requirement group) | AC-F-9, §6 |
| TC-SCH-311 | UI | P2 | C | TA 1 views tomorrow's date; TA 2 adds a visit for tomorrow; also test the 4th non-today date | Update arrives for a viewed non-today date (today is automatic; up to 3 extra distinct dates). Opening a 4th extra date: subscribe is refused (`SUBSCRIPTION_LIMIT`), the screen shows a generic toast and stays usable (data refreshes by refetch) | §6, F1, REALTIME-Q3, REALTIME-Q4 |
| TC-SCH-312 | UI | P1 | - | Go offline in DevTools, then Save a visit, Cancel, Reschedule, Upload a file | Clear error; nothing queued; form data kept; after reconnect nothing is replayed on its own; user re-submits manually | §6 (`networkMode`, `retry:0`) |
| TC-SCH-313 | UI | P2 | X | Throttle to slow 3G during Save, Commit, Reschedule | Spinner/disabled buttons; one request each; no duplicates | UX 8 |
| TC-SCH-314 | UI | P2 | X | Block only the websocket | No blocking error; day view still gets fresh data (refetch on focus/polling, interval per root spec, ask dev) | §6 |
| TC-SCH-315 | UI | P3 | X | Browser Back/Forward with dialog open; refresh with a dialog open; open `/schedule?date=` in two tabs | No stale dialog state; URL drives the date; no crash | §3 |

---

## 15. Concurrency, two actors (repeat 10x)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-SCH-330 | UI+API | P1 | C | Parallel PATCH of the same visit with the same `If-Match` | One 200, one 412 `VERSION_CONFLICT`; version +1 only | AC7, R19 |
| TC-SCH-331 | API | P1 | C | Parallel cancel and reschedule of the same `scheduled` visit | Exactly one succeeds; the other 409 `INVALID_TRANSITION` or 412; never a cancelled visit that also has a new rescheduled visit; no orphan new visit | R20-R21, R52 |
| TC-SCH-332 | UI | P1 | C | TA reschedules `V-TODAY` while Security taps **Mark arrived** | Either arrive wins (reschedule 409 `INVALID_TRANSITION`) or reschedule wins (arrive refused, old QR `QR_INVALIDATED`). Never both | R52, gate TC-G-050 |
| TC-SCH-333 | UI | P1 | C | TA confirms Cancel while Security arrives the same visit | See TC-SCH-105; either result consistent, no cancelled+arrived visit | R52 |
| TC-SCH-334 | API | P1 | C | Parallel: reschedule A (to day Z) and create a new visit for the same candidate on Z | One succeeds; other 409 `DUPLICATE_VISIT` | R12, AC14 |
| TC-SCH-335 | API | P2 | C | Parallel: archive requirement and create visit for it | Either visit created before the archive, or 409 `REQUIREMENT_ARCHIVED`; none created after the archive completes | R3 |
| TC-SCH-336 | API | P2 | C | Parallel: discard and commit the same batch | One wins; the loser gets 409 `INVALID_TRANSITION` with `details.status` = winner's status; no partial state (see TC-SCH-211) | R47, R49, SCHED-Q9 |
| TC-SCH-337 | UI+API | P2 | C | Admin changes office days/hours while TA saves a visit on the boundary | Result is consistent with settings at the moment of save (either accepted or `VISIT_DATE_INVALID`/slot error); no half-saved visit | R7 |

---

## 16. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Monday morning load."** Import 120 visits across 3 requirements and 2 dates, fix problem rows by re-uploading, then add 10 manual visits. Compare day view counts, e-mails in Mailpit, and dashboard counters.
2. **"Rescheduling spree."** Reschedule visits (including a no-show and an already-rescheduled one) across days; follow the chain with Open it / Go to links; scan old and new QRs at the gate.
3. **"Two TAs, one candidate."** Both book, edit, cancel and reschedule the same people, with phone/e-mail variations and casing; watch duplicate notices, conflict banners and name changes on shared candidates (name/phone are candidate-level, see TC-SCH-096).
4. **"Hostile spreadsheet."** Excel quirks: leading zeros, `+` phones, dates as numbers/text, merged cells, hidden columns, trailing blank rows, formulas, emoji, 500 rows, a macro-enabled file renamed.
5. **"Time traveller."** Change laptop timezone, Admin office hours/days, grace minutes; book slots at open, close-1, midnight edge; check what the UI and API show.
6. **"Status zoo."** For every status, try every schedule-side action in the UI and API; look for a visible action that the API refuses or the opposite.
7. **"Data leak hunt."** Read every JSON, e-mail, audit row, event, URL and storage entry for PII, tokens, stack traces.
8. **"Stale screen."** Leave dialogs open while others change the data (status, version, requirement archived, office days); see that no write succeeds on old data.

---

## 17. Traceability (backend acceptance → test cases)

| Spec | Test cases |
|---|---|
| AC1 (create) | TC-SCH-020, 225 |
| AC2, AC3 (duplicates) | TC-SCH-060..063, 108 |
| AC4 (race) | TC-SCH-073 |
| AC5 (date/slot) | TC-SCH-040..042 |
| AC6 (archived requirement) | TC-SCH-009, 011, 012, 132 |
| AC7 (If-Match) | TC-SCH-080, 081, 330 |
| AC8 (late recompute) | TC-SCH-091 |
| AC9 (PATCH by status) | TC-SCH-083, 084, 140 |
| AC10 (e-mail owned by another) | TC-SCH-086 |
| AC11 (cancel) | TC-SCH-100, 103, 104, 106 |
| AC12, AC13, AC14 (reschedule) | TC-SCH-120..122, 125, 130 |
| AC15 (day view) | TC-SCH-160, 161 |
| AC16..AC18 (preview) | TC-SCH-182, 185, 189..191 |
| AC19, AC20 (commit) | TC-SCH-194, 195, 198 |
| AC21, AC22, AC22a, AC22b | TC-SCH-197, 200, 201, 210, 066 |
| AC23 (state machine unit matrix) | developer-only (100 % coverage unit suite); QA sees it through TC-SCH-140 |
| AC24, AC25, AC26 (admit race, timing totals, ready clearing) | developer-only / gate file; ready clearing seen in TC-SCH-109, 131 |
| AC27 (back-entry) | gate file TC-G-160..165 |
| AC28 (T15 `correct`) | developer-only primitive; Admin correction screen is covered in admin test cases |
| AC29, AC30 (ready, late ops, `flagLateBatch`) | developer-only (jobs); QA sees Late via TC-SCH-033, 091 |
| AC31 (`resolveQr`) | TC-SCH-024, 106, 130 and gate file TC-G-004..007 |
| AC32 (`setInviteStatus`) | invites test cases; TC-SCH-224 for the version side effect |
| AC33 (anonymise) | TC-SCH-146, 296 |
| AC34 (audit completeness) | TC-SCH-144, 208, 290, 291 |
| AC35 (Security 403) | TC-SCH-203, 260..262 |
| AC36 (`appendEvent` contact_noted) | developer-only; coordination test cases |
| AC37 (requirement code) | TC-SCH-001, 003, 006 |
| AC38 (same-phone race) | TC-SCH-074 |
| AC39 (PATCH other date, strict body, order of checks) | TC-SCH-082, 092, 098 |
| AC40 (`active=all`, list/sort validation) | TC-SCH-013, 014, 171 |
| AC41 (India-only phone) | TC-SCH-048, 049, 051, 190 |
| AC42 (candidate-level name/phone edit) | TC-SCH-026, 096 |
| AC43 (QR token stable on edit) | TC-SCH-097 |
| R80-R88 (request handling) | TC-SCH-017, 098, 099, 221, 229, 261, 267-269, 110 |
| Import rules R40-R43, R49 (SCHED-Q4, SCHED-Q9) | TC-SCH-185..188, 189, 191, 201, 210..212, 336 |
| Frontend AC-F-1..26 | AC-F-1 TC-160; 2 TC-020, 049; 3 TC-064; 4 TC-069; 5 TC-100; 6 TC-104, 168; 7 TC-120; 8 TC-222; 9 TC-310; 10 developer-only (version guard); 11, 12 invites test cases (resend/Failed visuals); 13 TC-184; 14 TC-182; 15 TC-192; 16 TC-193; 17 TC-200; 18 TC-031, 009; 19 TC-002; 20 TC-263; 21 TC-066, 126; 22 TC-189; 23 TC-194; 24 TC-201; 25 TC-035, 225, 228; 26 TC-001, 005 |
| Rules R51-R52, R57, R59, R61, R72, DB constraints I1-I6, layering lint | developer-only (SQL, lint, frozen-clock) |
| Edge cases | E10 TC-062, 070; no-show rebook TC-071; cancelled rebook TC-108; same-date reschedule TC-123; past-date cancel TC-107; slot moved later TC-091; admin lowers office days TC-297; import twice TC-196; formula cell TC-205; two TAs TC-222, 330 |

---

## 18. Resolved decisions

All questions found while writing these cases were answered by the product owner in `product-decisions.md` (accepted 2026-12-13). Global rules R1-R12 there also apply (check order, strict validation, `If-Match` forms, lists, no-op saves, rate limits, India-only phones, response times).

| ID | Decision | Affected cases |
|---|---|---|
| SCHED-Q1 | Requirement code `^[A-Z0-9._-]{2,40}$` everywhere; PATCH containing `code` is 422 `VALIDATION_ERROR` | TC-SCH-003, 006 |
| SCHED-Q2 | Server order wins: groups by earliest slot, then title; the UI follows it | TC-SCH-160 |
| SCHED-Q3 | Backend rule kept; day view stays read-only for past dates; clean-up of old unresolved visits is done from the End-of-day / carry-over screen | TC-SCH-094, 107 |
| SCHED-Q4 | Import: extra columns ignored with a warning; header-only file 422 (`empty_file`); comma CSV and `.xlsx` only; Excel time cells and `HH:mm` accepted; blank rows skipped and not counted; row numbers are spreadsheet rows (header = 1); fixed `errors[].code` set | TC-SCH-185..189, 191, 212 |
| SCHED-Q5 | QR token generated once per visit; slot/e-mail edits keep it; only cancel, reschedule, anonymise invalidate | TC-SCH-097 |
| SCHED-Q6 | Not accepted; unique index on (visit date, normalised phone) for non-cancelled visits | TC-SCH-074 |
| SCHED-Q7 | Name and phone are candidate data: a PATCH changes all of the candidate's visits; UI warns before saving | TC-SCH-026, 096 |
| SCHED-Q8 | Server enforces `panelText` 200, `notes` 1000, `hiringManager` 150, e-mail 254; list defaults 25 / max 100 | TC-SCH-004, 013, 029, 171 |
| SCHED-Q9 | DELETE committed batch 409; expired/discarded/unknown 404; GET committed 200 read-only; discard vs commit race: loser 409 | TC-SCH-201, 210, 211, 336 |
| SCHED-Q10 | `Idempotency-Key` optional on every mutating route; `If-Match` `"n"` or `W/"n"`, others 422 | TC-SCH-221, 229, 098 |
| SCHED-Q11 | India-only mobiles (10 digits, 6-9, optional +91/0091/0), stored `+91...` | TC-SCH-048, 049, 051, 190 |
| SCHED-Q12 | Invalid `sort`/`status`/date 422; `dateFrom` alone allowed; UI falls back to today on a bad `?date=` | TC-SCH-162, 171 |
| SCHED-Q13 | "Show archived" off = active, on = active + archived; API `active=all` | TC-SCH-013, 014 |
| SCHED-Q14 | `slotEnd` not checked against office hours; UI warns | TC-SCH-034 |
| SCHED-Q15 | PATCH `slotStart` onto another date is 422 `VALIDATION_ERROR` | TC-SCH-082, 098 |
| SCHED-Q16 | Late appears within 2 minutes of slot + grace (or of creating an already-late visit) | TC-SCH-033, 091 |
