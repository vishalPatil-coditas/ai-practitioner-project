# audit — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (Admin console `/admin/audit`) and API (`GET /api/v1/admin/audit`), plus the visible effect of every mutating action in the other modules.
**Sources:** `backend/src/modules/audit/SPEC.md` (rules `AUD r1..r15` = its §5, edge cases `E-A n` = its §8, acceptance `AC-A-n` = its §9), `frontend/src/features/admin/SPEC.md` (audit parts only: UX rules `UX n` = its §8, acceptance `AC-F-n` = its §10), `backend/test/SPEC.md` (§4.2, §4.7 audit-completeness, §4.8 R1/R11), root `backend/SPEC.md` (§3.3 `audit_feed`, §6 route catalogue, §10.3, §10.5, §10.6, §10.7) the other module specs for which action writes which row, and `product-decisions.md` (accepted 2026-12-13: global rules R1-R12 and `AUDIT-Q1`..`AUDIT-Q16`; every former open question is now a decided expected result, see section 16).
Developers already cover the same rules with unit and integration tests (the audit-completeness suite over every route, same-transaction rollback, sanitiser, cursor codec, layering lint). This file is what QA does by hand, with real roles, real devices and real mistakes.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/PII, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `AUD r7` = audit rule 7, `AC-A-5` = audit acceptance, `E-A 11` = audit edge case, `UX 15` / `AC-F-12` = admin frontend rule / acceptance, `G-26`, `C-35`, `U-11`, `A-16`, `P-15` = rule numbers of the gate, coordination, users, auth and reporting specs, `§10.6` = root taxonomy, `SRC` = the standard row check in section 6.

---

## 0. How to test audit

### 0.1 What audit is (in tester words)
Audit has **no screen and no API of its own**. Every change made anywhere in the system writes a "who / when / which device / what changed (old to new)" record in the **same database transaction** as the change. There are two stores: `AuditLog` (users, sessions, settings, passes, alerts, requirements, candidates, imports, unscheduled arrivals, exports, retention) and `VisitEvent` (everything that happens to a visit). The Admin page **Audit log** (`/admin/audit?tab=log`, API `GET /admin/audit`) shows both merged, newest first. Each row has `source` = `audit_log` or `visit_event`. Only Admin can read it. Nobody can edit or delete a row. Rows contain **no personal data** (no candidate name, email, phone, notes, panel text, QR token, credential).
What QA verifies: (a) the feed itself behaves (filters, IST dates, paging, display), (b) every action in every module leaves the right row, once, with the right actor/role/device, (c) failed or repeated actions leave nothing extra, (d) no PII or secrets anywhere (feed, errors, logs), (e) rows survive retention and anonymisation, (f) rows cannot be changed.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| Admin **ADM-1** on device **D1** (browser profile 1) and Admin **ADM-2** on device **D2** (profile 2) | two-actor races, attribution, "last Admin" cases |
| **TA-1**, Security guards **SEC-A** (tablet, `X-Device-Id` = `tab-0001-aaaa`) and **SEC-B** (same tablet after shift change) | role matrix, attribution of gate and TA actions |
| **USR-DEACT**: a staff user who performed actions, then is deactivated by Admin | actor display after deactivation (E-A 10) |
| Mailpit (local inbox) | invite emails, credential flows |
| Optional, ask dev: read-only DB or SQL viewer on `AuditLog`/`audit_feed`, application log access | `ip` and `requestId` are stored but **not shown** in the feed; log redaction checks; trigger check (TC-AUD-204) |

### 0.3 Tools
* UI: Chrome/Edge, DevTools Network (watch `GET /admin/audit` params and that no `GET /users` is made to resolve names), browser timezone override (Sensors / system setting).
* API: Postman/Bruno with Admin session cookie. `GET` needs the cookie only. Every **mutating** call used to generate rows needs `Origin`, `X-Requested-With: ivm`, optional `X-Device-Id` (required, 8-64 chars `A-Za-z0-9-`, for Security) and `If-Match`/`Idempotency-Key` where the route uses them. Base path `/api/v1`. Response envelope `{data:[AuditFeedRow...], meta:{nextCursor?}}`.
* Isolating your rows: note the IST time **T0** before each test, then query `from=<today>&actorId=<your user id>` (newest first, so your row is on page 1). Count rows before and after instead of trusting a visual scan.
* Row generators for paging tests (Postman Runner / script): Admin block and unblock a free pass 60 times (`POST /gate/passes/:n/block`, `POST /admin/passes/:n/unblock`) = 120 rows; bulk acknowledge 30 alerts (`POST /alerts/ack`) = 30 rows written in one transaction.

### 0.4 Time and settings (QA cannot freeze the clock)
* IST day boundaries (23:59:59 / 00:00:00, and 00:00-05:30 IST which is the previous UTC day) need rows at those instants. **Ask dev to seed** `AuditLog`/`VisitEvent` rows at `2026-12-12T23:59:59.999+05:30`, `2026-12-13T00:00:00.000+05:30`, `2026-12-13T00:30:00+05:30` (fixture `BOUNDARY`), or run the test around IST midnight.
* Time-driven rows: late flag (`visit.late_flagged`) appears when a slot passes grace (create a visit with slot now-30 min and wait for the job, or ask dev to run `late-check`); gate idle lock needs 10 min idle (wait 11 min, or ask dev to lower `GATE_IDLE_LOCK_MINUTES`); session expiry needs a shortened `SESSION_TTL_STAFF_HOURS`/`SESSION_TTL_GATE_HOURS` on the test environment (sweep runs every 30 s); lockout is 5 failed logins and 15 minutes; retention runs at 02:00 IST or on demand via `POST /admin/retention/run` (async, wait up to a minute); export throttle is 6 per minute per user, shared across the three export routes. On QA staging use the tooling of R11 (`npm run qa:run-job -- <name>`, `qa:reset-job`, `qa:seed -- past-visits`, short-TTL presets, `qa:set-clock`) instead of asking dev for each step.
* Display is always IST (`+05:30`) with seconds, whatever the browser timezone.
* `meta` (export filters and `rowCount`, `retention.run` counts and trigger, `session_revoked` reason, `session_locked` reason, `login_failed`/`locked_out` attempts, bulk-ack flag) **is part of `AuditFeedRow`** for `audit_log` rows (allow-listed, non-personal, AUDIT-Q1) and can be checked in the API JSON. `visit_event` rows have `meta:null`. `ip` and `requestId` remain stored-only: checks on them are **(DB)** and need dev help.

### 0.5 Standard test data
| Code | What | How to get it |
|---|---|---|
| `ROWS-120` | 120+ rows in a known window for paging | generator in 0.3 plus normal use; record the first and last row ids |
| `TIE-30` | 30 rows with the same `at` | bulk ack of 30 open alerts in one call (`POST /alerts/ack`) |
| `BOUNDARY` | rows at IST day edges | dev seed (0.4) |
| `MIX` | visits with both `visit_event` and `audit_log` rows including pass rows, one `visit.corrected` with reason | run one visit through arrive, ready, admit, exit, then Admin correction |
| `V-PII` | visit with unique markers: name `Qamark Zulufive`, email `qamark.zulufive@example.test`, phone `9000011122`, notes `NOTE-MARK-77`, panel text `PANEL-MARK-88` | TA creates it; reuse in every PII case; keep the invite QR token from Mailpit |
| `U-PII` | unscheduled arrival with name `Walkin Zuluseven`, phone `9000033344`, note `WALK-MARK-99` | Security records it |
| `USR-DEACT` | deactivated staff user with earlier actions | Admin deactivates after the user acted |
| `SYS-ROWS` | system-actor rows | `visit.late_flagged`, `auth.session_revoked` (expired), `retention.run` |
| Passes | baseline 1-15 free; one in use, one blocked | admit / block |
| `ALERTS-31` | 31 unacknowledged alerts | arrivals and unscheduled arrivals, or dev seed |

---

## 1. Access and role matrix

The module has one HTTP route, `GET /admin/audit` (Admin only). Everything else is reached through other modules.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-001 | API | P1 | S | Call `GET /admin/audit` as: no session, expired cookie, TA, Security (valid `X-Device-Id`), Admin | No session / expired: 401 `UNAUTHENTICATED`. TA: 403 `FORBIDDEN`. Security: 403 `FORBIDDEN`. Admin: 200 with `data` array and `meta`. 4xx bodies contain no audit data | root §6 `GET /admin/audit`, §10.2 |
| TC-AUD-002 | UI | P1 | S | As TA, then as Security, open `/admin/audit` and `/admin/audit?tab=tools` by typing the URL. Check the nav | Forbidden page (blocked by `RequireRole`); nav item "Admin" is hidden for TA and Security; DevTools shows **no** `/admin/*` request | UX 2, AC-F-17 |
| TC-AUD-003 | API | P1 | S | Try to reach audit data without being Admin through other routes: TA `GET /visits/:id/events` for a visit with pass activity; Security `GET /gate/passes` | Visit timeline shows visit events only (no `pass.*`, no `AuditLog` rows, no `ip`/`requestId`); gate passes show state only, no actor/audit fields | G-24, S2 |
| TC-AUD-004 | API | P2 | S | Probe for other audit routes as Admin: `GET /audit`, `GET /admin/audit/1`, `GET /admin/audit/export`, `GET /admin/audit.csv` | 404 (no such routes; the audit module has no controller). No export of the audit log exists | AUD §1, FE §11 out of scope |
| TC-AUD-005 | UI | P2 | + | Admin session idle past TTL (or cookie deleted) while the audit page is open, then click "Load more" or change a filter | Redirect to login or session-expired state; no stale rows replaced by an error body | UX 1 |
| TC-AUD-006 | API | P2 | S | Admin calls `GET /admin/audit` with no `X-Device-Id`, then with a malformed one (`abc`, 70 chars) | Device id is optional for Admin/TA: 200 for no header. A malformed header is **ignored**, not rejected: 200 (R8, AUDIT-Q16) | root §6.7, G-25, R8 |
| TC-AUD-007 | API | P2 | S | Security session that is **locked** (idle lock or `POST /auth/lock`) calls `GET /admin/audit` | 423 `SESSION_LOCKED` or 403 (never data). Never 200 | A-9, §10.2 |
| TC-AUD-008 | API | P2 | S | Look in every response of the audit endpoint (headers and body) for `ip`, `requestId`, `credentialHash`, `Set-Cookie` of other users (and note that `meta` **is** present, allow-listed) | Only `AuditFeedRow` fields (including the allow-listed `meta`); `ip` and `requestId` never exposed; no `credentialHash`, no cookies of other users | AUD §4.2, r17 |
| TC-AUD-237 | API | P1 | S | Security without `X-Device-Id` calls `GET /admin/audit`; no session and no device id; TA without device id | Security without device id: 400 `DEVICE_ID_REQUIRED` (R1 order: 401, then 400, then 403). No session (with or without device id): 401 `UNAUTHENTICATED`. TA without device id: 403 `FORBIDDEN` (device id optional for TA). No audit data in any body | R1, R8 |

---

## 2. Feed content and Audit page (UI)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-010 | UI | P1 | + | Admin opens `/admin/audit` (default tab Log) | Skeleton while loading, then rows **newest first**, 50 per load. Columns: Time (IST with seconds), Actor, Role, Device (short id), Action, Entity (type + short id), Reason. Tab and filters visible in the URL | UX 15, UX 1, F-A4 |
| TC-AUD-011 | API | P1 | + | Read the first page JSON for `MIX` | Every row has exactly `source` (`audit_log` or `visit_event`), `id`, `at` (ISO with `+05:30`), actor object `{kind,id,displayName,role}`, `actorName`, `deviceId`, `action`, `entityType`, `entityId`, `before`, `after`, `reason`, `meta`. `actorName` equals `actor.displayName`. The nested `actor{kind,id,displayName,role}` plus flat `actorName` is the contract (AUDIT-Q3); there are no flat `actorKind`/`actorId`/`actorRole` fields | AUD §4.2, R11, AUDIT-Q3 |
| TC-AUD-012 | API | P1 | + | `visit_event` rows (`source=visit_event`) | `action` is `visit.<type>` (e.g. `visit.arrived`), `entityType=visit`, `entityId` = the visit id, `at` = when it was recorded, `before/after` = the event's before/after | AUD §4.2, R11 |
| TC-AUD-013 | API | P1 | + | `audit_log` rows for a settings save, a pass block, a user create | Action from the taxonomy; `entityType` in `user, session, settings, pass, alert, requirement, candidate, import, unscheduled, export, invite, system`; `entityId` is a uuid, a pass number (e.g. `"7"`), `"1"` for settings, `null` for system/export | AUD §4.1, §5 r3 |
| TC-AUD-014 | UI | P1 | + | Expand a row with before/after (e.g. `settings.updated` grace 15 to 20) | `AuditDiff` shows key-by-key old and new, changed keys highlighted; no candidate data present | UX, AC-A-6 |
| TC-AUD-015 | UI | P1 | S | Make the audit hold HTML-like text: create a requirement titled `<img src=x onerror=alert(1)>` (title is an allowed audit value) and a user with display name `<b>Bold</b>`; open their rows | Values shown as **plain text**; no alert, no bold; no script runs; table layout intact | FE `AuditDiff` rule |
| TC-AUD-016 | UI | P2 | + | Row whose actor is the system (e.g. `visit.late_flagged`, scheduled `retention.run`) | Actor column "System"; role blank; `actorName` null in API | UX 15, AC-A-10 |
| TC-AUD-017 | UI | P2 | + | Row whose actor has no name (deleted or unknown id, ask dev to seed) | Short actor id shown instead of a name (API `displayName` null) | UX 15, AUD r14 |
| TC-AUD-018 | UI+API | P2 | + | Actor later deactivated (`USR-DEACT`): look at their old rows | Rows keep the actor; `displayName` still resolved (not null, not "System") | AC-A-13, E-A 10 |
| TC-AUD-238 | API | P1 | + | Read `meta` on one row of each kind (`MIX` plus a user lock, a bulk ack, an export, a retention run, a session revoke) | `export.*`: `meta.filters` (no `q`, `hasQuery` instead) and `meta.rowCount`. `retention.run`: `meta.trigger` (`scheduled`/`manual`) and `meta.counts` (integers). `auth.session_revoked`: `meta.reason` in `superseded, deactivated, admin_reset, credential_changed, role_changed, expired` and `meta.sessionId`. `auth.session_locked`: `meta.reason` `manual` or `idle`. `auth.login_failed`: `meta.attempts` 1-4; `auth.locked_out`: `meta.attempts` 5. `alert.acknowledged` via bulk: `meta.bulk=true`. `invite.resent`: `meta.messageId`. Every `visit_event` row has `meta:null` | AUD r17, AC-A-17, AUDIT-Q1 |
| TC-AUD-239 | API | P1 | S | Check that `meta` never holds personal data or non-allow-listed keys: grep all `meta` objects of a full day (use `V-PII`, `U-PII`) for markers, e-mails, phones, `q` text, names; list all distinct `meta` keys | Only the allow-listed keys of AUD r17 appear (`filters, rowCount, trigger, counts, reason, sessionId, attempts, bulk, messageId, changedFields`); zero marker hits; `meta` is returned only on the Admin-only endpoint | AUD r17, N8, AUDIT-Q1 |
| TC-AUD-240 | UI+API | P2 | + | Anonymise a staff user (ask dev: staff anonymisation is run on a test DB) who earlier performed actions; open their old rows | Actor shows "Former user" in the UI; API `actor.displayName` and `actorName` both `"Former user"`; role and `actor.id` unchanged; rows not removed. A merely **deactivated** user still shows the real name (TC-AUD-018). Legal confirmation pending (O17) | AUD r14, AUDIT-Q14 |
| TC-AUD-019 | UI | P2 | + | Open a `visit_event` row, click its entity id | Navigates to `?entityType=visit&entityId=<id>` and the feed shows that visit's rows; "Correct this visit" opens Data tools with `visitId` | UX 16 |
| TC-AUD-020 | UI | P2 | - | Filters match nothing | EmptyState "No audit entries for these filters"; no spinner left running | UX 1 |
| TC-AUD-021 | UI | P2 | - | Block the network (DevTools Offline) and open the page or press Load more | Inline error with Retry; Retry works after reconnect; rows already loaded stay | UX 1 |
| TC-AUD-022 | UI | P2 | + | Apply filters, copy the URL into a new tab, press browser Back/Forward, reload | Same filters and tab restored from the URL; Back/Forward steps through filter changes | UX 15 |
| TC-AUD-023 | UI | P2 | + | Names are not resolved by extra calls | DevTools: while paging, no `GET /users` requests; names come from the feed rows | AC-F-22 |
| TC-AUD-024 | UI | P2 | X | Audit page is not live: keep it open, let another user act, wait | List does **not** auto-update; new rows appear after Refresh/reload/filter change; "Load more" does not inject new rows on top | FE §6 (not live) |
| TC-AUD-025 | UI | P3 | X | Browser at 200 % zoom, a 10 KB-wide `before` value (settings pass list of 200 numbers), a very long reason (500 chars), narrow window | Row text wraps or scrolls inside the row; page remains usable; reason of 500 chars shown in full or expandable | UX |
| TC-AUD-026 | UI | P3 | X | Navigate Admin nav: Settings, Users, Audit, Data tools tab, back and forth with filters set | Tab and filters stay in the URL of the audit page; Data tools tab unaffected by Log filters | FE §3 |

---

## 3. Filters and input abuse

Use `MIX`, `ROWS-120` and rows from several modules. Unless stated, the API call is `GET /admin/audit?...` as Admin.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-030 | API | P1 | + | `source=audit_log`, then `source=visit_event` | Only rows with that `source` (all `visit_event` actions start with `visit.`; none of `pass.*`, `auth.*`) | AC-A-9, R11 |
| TC-AUD-031 | API | P1 | + | `entityType=pass`; then `entityType=pass,alert`; then `entityType=visit` | Only those entity types; comma list is OR; `visit` returns only `visit_event` rows | AUD §4.2 |
| TC-AUD-032 | API | P1 | + | `entityId` exact for: a visit uuid, a pass number (`7`), settings (`1`), a user uuid; also **without** `entityType`; also a partial id (first 8 chars) | Exact matches across all entity types; partial id returns nothing | E-A 12, AUD §4.2 |
| TC-AUD-033 | API | P1 | + | `actorId` of TA-1, then SEC-A, then USR-DEACT | Only that user's rows; roles shown match; SEC rows carry the tablet device id | AUD §4.2 |
| TC-AUD-034 | API | P1 | + | `action=pass.assigned`; `action=pass.assigned,pass.blocked`; `action=pass.*`; `action=visit.*`; `action=auth.*`; `action=visit.corrected` | Exact, comma-list and prefix semantics. `pass.*` returns only `audit_log` pass rows. `visit.*` only `visit_event` | AC-A-9, AUD r12 |
| TC-AUD-035 | API | P1 | + | Combined: `source=visit_event&action=visit.corrected&entityId=<visitId>` | Only that visit's corrections, with before/after and reason; other visits excluded | AC-A-9 |
| TC-AUD-036 | API | P2 | - | Contradicting filters: `source=audit_log&entityType=visit`; `source=visit_event&action=pass.*` | 200 with an empty `data` array and no `nextCursor` | AUD r12 |
| TC-AUD-037 | API | P1 | S | Wildcard and injection in `action`: `%`, `pass.%`, `*`, `.*`, `pass*`, and `_`, `pass._ssigned` | Tokens with `%`, `*` alone, `.*` alone or `pass*` are not well-formed: 422 `VALIDATION_ERROR`. `_` alone and `pass._ssigned` are well-formed and matched literally: 200 with an empty list. Never "match everything", never 500 | AUD §4.2, r12, AUDIT-Q4 |
| TC-AUD-038 | API | P1 | S | SQL/injection strings in each filter (`entityId`, `actorId`, `action`, `entityType`, `source`, `cursor`): `' OR 1=1 --`, `"; DROP TABLE "AuditLog"; --`, `%00`, emoji, 10 000 chars | No 500, no stack trace, no SQL in the error body; table intact afterwards; no extra rows returned | AUD r12 |
| TC-AUD-039 | API | P2 | - | Invalid values: `source=foo`, `entityType=foo`, `actorId=not-a-uuid`, `entityId` 65 chars, `action` 61 chars, upper case `Pass.Assigned` | Each: 422 `VALIDATION_ERROR` (R2, AUDIT-Q4); never 500, never an empty 200. Padded `" pass.assigned "` is trimmed and works (200). Duplicate scalar params are not covered by product-decisions: record the result, no 500 | AUD §4.2, AUDIT-Q4, R2 |
| TC-AUD-241 | API | P2 | + | Unknown query parameters: `GET /admin/audit?foo=1&limit=5`; unknown param with a bad known one: `?foo=1&limit=0`. Then a well-formed unknown action `action=pass.nothing` | Unknown parameter is ignored: 200 with 5 rows. Bad `limit` still 422. Well-formed unknown action: 200, empty `data`, no `nextCursor` | R2, AUD §4.2 |
| TC-AUD-242 | API | P2 | B | Action token format: `pass.assigned`, `pass.*`, `visit.corrected`, `auth.device_mismatch`, `import.discarded`, `invite.resent`, `pass.assigned,pass.blocked` | All accepted (200). The new taxonomy entries are found by exact name and by prefix (`auth.*`, `import.*`, `invite.*`) | AUD §4.2, r3, AUDIT-Q6, AUDIT-Q7 |
| TC-AUD-040 | UI | P2 | B | UI filter limits: type 64 and 65 chars in Entity id; 60 and 61 chars in Action; pick from the action combobox; type a free-text action | Entity id over 64 and action over 60 blocked with a field message and no request; combobox lists the whole taxonomy (including `auth.session_revoked`, `pass.pool_synced`, `export.*`, `retention.run`); free text allowed | FE §7 Audit filters |
| TC-AUD-041 | UI | P2 | + | Change any filter after paging two pages | List resets to page 1 of the new filter; old cursor not reused; URL updated | UX 15 |
| TC-AUD-042 | UI | P2 | + | Source selector and entity-type selector in the UI vs API | Request carries `source`, `entityType` exactly as chosen; results identical to the API call | AC-F-11 |
| TC-AUD-043 | UI | P2 | + | Deep links: from the retention toast ("Retention job queued") and from the correction toast ("View audit trail") | Land on `/admin/audit?tab=log&action=retention.run` and the visit's trail with filters pre-applied | UX 13, UX 18 |

---

## 4. Date range (inclusive IST days)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-050 | API | P1 | + | `from=<today>&to=<today>` after doing an action | Contains the new row; all rows have `at` on today's IST date; newest first | AUD r15, AC-A-11 |
| TC-AUD-051 | API | P1 | B | `BOUNDARY`: `from=to=2026-12-12`, then `from=to=2026-12-13` | 12 Dec includes the 23:59:59.999+05:30 row and excludes the 00:00:00 row of 13 Dec; 13 Dec includes the 00:00:00 and 00:30 rows and excludes the 12 Dec row | AC-A-11, R11 |
| TC-AUD-052 | API+UI | P1 | B | Row at 00:30 IST (previous day in UTC). Filter its IST date; set browser timezone to UTC and US Pacific and repeat in the UI | Found under the IST date, not the previous one; UI shows `00:30:xx` IST in every browser timezone | N10, AUD r15 |
| TC-AUD-053 | API | P2 | + | `from` only; `to` only; neither; range of 3 days | Open-ended ranges work; 3-day range includes both end days fully | AUD §4.2 |
| TC-AUD-054 | API | P1 | - | `to` before `from` | 422 `VALIDATION_ERROR`. UI blocks submit (`from <= to`) with a message and sends no request | AC-A-12, E-A 13 |
| TC-AUD-055 | API | P1 | B | Bad date formats: `2026-12-1`, `12/12/2026`, `2026-13-01`, `2026-02-30`, `2026-12-12T10:00:00+05:30`, empty string, `abc`; leap day `2028-02-29` | All invalid ones: 422 `VALIDATION_ERROR`; `2028-02-29` accepted | AC-A-12 |
| TC-AUD-056 | API | P3 | B | Future range, year 0001, year 9999 | 200 and empty (or a clean 422); no 500, no timeout | AUD §4.2 |
| TC-AUD-057 | UI+API | P1 | + | Back-entered visit action: Security arrives a visit with "set earlier time" 20 min ago | Feed `at` is **now** (when recorded), not 20 min ago. The visit timeline (TA) shows the earlier business time | E-A 6, AC-A-14a, R11 |
| TC-AUD-058 | UI | P3 | X | Perform one action at 23:59 IST and one at 00:01 IST (or dev seed) and filter by each day | Each lands in the correct IST day; sorting stays strictly newest first across midnight | AUD r15 |

---

## 5. Pagination (keyset)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-060 | API | P1 | + | `ROWS-120` window, `limit=50`; follow `meta.nextCursor` | Pages of 50 / 50 / 20; last page has no `nextCursor`; no duplicate and no missing row (compare ids against a full export of the window) | AC-A-10 |
| TC-AUD-061 | API | P1 | B | `limit` omitted, 1, 200, 201, 500, 0, -1, `abc`, `1.5` | Omitted = 50; 1 and 200 accepted; 201, 500, 0, -1, `abc` and `1.5`: all 422 `VALIDATION_ERROR` (AUDIT-Q5) | AC-A-12, AUD r13, AUDIT-Q5 |
| TC-AUD-062 | API | P1 | + | Ordering over `MIX`: read 3 pages and check consecutive rows | `at` never increases going down; equal `at`: `audit_log` before `visit_event`; then `id` descending. `visit_event` and `audit_log` rows interleave correctly | R11, AUD §4.2 |
| TC-AUD-063 | API | P1 | B | `TIE-30` (30 rows with identical `at`), `limit=7`, page to the end | All 30 rows seen exactly once; no skip or repeat at page seams | E-A 11, AC-A-10 |
| TC-AUD-064 | API | P1 | - | Malformed cursor: random text, truncated real cursor, valid base64url of junk, empty `cursor=`, cursor from a different filter set | Malformed (random text, truncated, junk, empty): 422 `VALIDATION_ERROR`. A valid cursor reused with different filters: 422 `INVALID_CURSOR` (AUDIT-Q5); no 500 | AC-A-12, AUD r13, AUDIT-Q5 |
| TC-AUD-243 | API | P1 | B | Take `nextCursor` from page 1 of `entityType=pass`, then call with that cursor and (a) the same filters, (b) `entityType=alert`, (c) no filters, (d) different `limit` only | (a) 200 next page. (b) and (c): 422 `INVALID_CURSOR`. (d): 200 (limit is not part of the filter fingerprint). No 500 | AUD r13, AC-A-12, AUDIT-Q5 |
| TC-AUD-065 | API | P2 | B | A window with exactly 50 rows and `limit=50`; with exactly 51; with 0 | 50 rows: one page, **no** `nextCursor` (it is returned only when more rows exist); 51: first page has `nextCursor`, second page has 1 row and none; 0: empty, no cursor | AUD §4.2, r13, AUDIT-Q5 |
| TC-AUD-066 | UI | P1 | + | Load more repeatedly on `ROWS-120` | Each press appends the next 50 without duplicates; button disappears after the last page | AC-F-12, UX 15 |
| TC-AUD-067 | UI | P3 | X | Page 6+ on a very large feed (ask dev for 5 000+ rows) | Hint to narrow the filters after 5 pages; memory/scroll stay usable; no freeze. Record load time (no target in spec) | FE §9 |
| TC-AUD-068 | API | P3 | X | Time `GET /admin/audit` first page with 5 000+ rows and no filters, and with `from=to=today` | No timeout or 500; record the times and report (spec gives no number) | AUD r12 |

---

## 6. Completeness: action to expected audit entry

Every mutating action in every module must leave audit evidence. Run each action once as the stated role, then open the feed (`from=<today>&actorId=<you>`, newest first).

**Standard row check (SRC)** applied to every row below, in addition to the stated action name:
1. **Count**: exactly the number of rows stated appears (compare before and after). A "VE" row is `source=visit_event`, an "AL" row is `source=audit_log`.
2. **Actor** = the acting user's display name, **role** = their role, **device** = the `X-Device-Id` sent (blank if none was sent), **`at`** within a few seconds of the action, IST.
3. **Entity** type and id as stated.
4. **before/after** show the old and new non-PII values (status, flags, pass numbers, ids); **no** candidate name, email, phone, notes, panel text, QR token, credential.
5. Expected counts come from `AUD r4`: "at least one; exactly one for single-entity routes".

### 6.1 Gate (Security on the tablet, also Admin where allowed)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-100 | UI+API | P1 | + | SEC-A scans then marks `V-SCHED` arrived | One VE `visit.arrived`, entity `visit`/visit id. The **scan itself** adds no row | G-26, AC-A-8 |
| TC-AUD-101 | UI+API | P1 | + | Return from step-out: "Mark returned" (Ready cleared) | One VE `visit.arrived` (re-entry); no pass row | G-26, §5.1 |
| TC-AUD-102 | UI+API | P1 | + | Admit a Ready visit with pass 7 | One VE `visit.admitted` **and** one AL pass row, entity `pass`, entityId `7`, after `state=in_use`, `currentVisitId` = visit id; action name `pass.assigned` | G-26, AC-G-7 |
| TC-AUD-103 | UI+API | P1 | + | Exit with "Pass returned" | One VE `visit.exited` and one AL pass row for the released pass (state `in_use` to `free`); action name `pass.released`. Never a `pass.blocked` row | G-15, G-21, AUDIT-Q2 |
| TC-AUD-104 | UI+API | P1 | + | Exit with "Pass NOT returned", then another visit with "Pass lost" | Each: one VE `visit.exited` and **one** AL `pass.blocked` row (before `state=in_use`, after `state=blocked`, `blockedReason` `not_returned` / `lost`) and **no** `pass.released` row. TA alert is not an audit row | G-15, L8, AUDIT-Q2, GATE-Q12 |
| TC-AUD-105 | UI+API | P1 | + | Step out (with each outcome) | One VE `visit.stepped_out` and one AL pass row: `pass.released` for "returned", one `pass.blocked` (`blockedReason` set) for "not returned" / "lost"; Ready cleared on the visit | G-16, AUDIT-Q2 |
| TC-AUD-106 | UI+API | P1 | + | Left before admit (never admitted); then a re-entry visit that leaves again | First: one VE `visit.left_before_admit`, **no** pass row. Second: one VE `visit.exited` (re-entry abandoned) | G-17, AC-G-17 |
| TC-AUD-107 | UI+API | P1 | + | Close-open (End of day) an Inside visit with outcome; a Stepped-out visit | Inside: one VE `visit.eod_closed` + one AL pass row (`pass.released` for "returned"; one `pass.blocked` for "not returned" / "lost"). Stepped out: one VE `visit.eod_closed`, no pass row; reason (5-500 chars) is shown on the VE row | G-18, AUDIT-Q2 |
| TC-AUD-108 | UI+API | P1 | + | Security blocks a free pass 4 ("lost"), then Admin unblocks it (6.4) | One AL `pass.blocked`, entity `pass`/`4`, after `state=blocked`, `blockedReason=lost`; note text not shown. Blocking an in-use or blocked pass (409) writes nothing | AC-G-20 |
| TC-AUD-109 | UI+API | P1 | + | Record an unscheduled arrival (`U-PII`) | One AL `unscheduled.recorded`, entity `unscheduled`/id; no name, phone or note in the row. Same phone again (200 existing record) and 409 `ALREADY_SCHEDULED_TODAY` write **no** row | G-22, AC-G-21 |

### 6.2 Scheduling and invites (TA)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-110 | UI+API | P1 | + | TA creates a visit (`V-PII`) | One VE `visit.created`, entity `visit`; row has no name/email/phone/notes/panel text. 409 `DUPLICATE_VISIT` / 422 write nothing | AC34, R71 |
| TC-AUD-111 | UI+API | P1 | + | TA edits candidate name, slot, notes and panel text (separately and together) | One VE `visit.updated` per save listing only field names / non-PII values (e.g. new slot time); **never** the new name, notes or panel text. A save with no actual change (same values): 200, **no** row, no event, `Visit.version` unchanged (R5, AUDIT-Q9) | R71, AUD r11, R5 |
| TC-AUD-112 | UI+API | P1 | + | TA cancels a scheduled visit with a reason | One VE `visit.cancelled` with the reason text; a 409 (not scheduled) writes nothing | scheduling R53 |
| TC-AUD-113 | UI+API | P1 | + | TA reschedules a visit to another date | **One** `visit.rescheduled` feed row (on the old visit) whose before/after name both the old and the new visit id, plus one `visit.created` on the new visit; no `AuditLog` duplicate of `visit.rescheduled`. "One row" = one primary row per request (AUDIT-Q8). None contains name/phone/email | §6 reschedule, AUDIT-Q8 |
| TC-AUD-114 | UI+API | P2 | + | Invite email is sent by the system after create; and TA presses "Resend invite" | Send by the job: VE `visit.invite_sent`, actor System. Resend click (queues a new message): one AL `invite.resent`, entityType `invite`, entityId = visit id, `meta.messageId`, actor TA (AUDIT-Q7). Failure after retries: VE `visit.invite_failed` (ask dev to break SMTP). No `toEmail`/subject in any row | invites §audit note, AUD r7, r22, AUDIT-Q7 |
| TC-AUD-115 | UI+API | P1 | + | TA creates a requirement, edits its title, archives, unarchives | AL `requirement.created`, `requirement.updated`, `requirement.archived`, `requirement.unarchived` (one each), entity `requirement`/uuid; values only for `code`, `title`, `active`; no panel text or hiring manager. Archiving an already archived requirement: no new row | R4, AUD r8 |
| TC-AUD-116 | UI+API | P1 | + | Import: upload a valid file (preview), then commit | One AL `import.previewed` (counts: totalRows, validRows, errorRows; no row data), one AL `import.committed` plus one VE `visit.created` per created visit. Commit blocked with `IMPORT_HAS_ERRORS` writes nothing | R44, R45 |
| TC-AUD-117 | UI+API | P2 | + | Discard a previewed import (`DELETE /imports/visits/:batchId`) | 204/200 as the import route defines; one AL `import.discarded`, entityType `import`, entityId = batch id, actor TA; the action is in the audit taxonomy and found by `action=import.discarded` | §10.6, AUD r22, AUDIT-Q6 |
| TC-AUD-244 | API | P1 | - | Resend invite within 60 s of the last resend; after 60 s while a message is still queued; after 60 s with no message queued | Within 60 s: 429, **no** row. After 60 s with an existing queued message: 202 with that existing message id, no duplicate message and **no** `invite.resent` row. After 60 s, nothing queued: 202, new message, exactly one `invite.resent` | AUD r22, INVITES-Q1, AUDIT-Q7 |
| TC-AUD-245 | API | P2 | - | Discard a committed batch; discard an expired, already discarded or unknown batch; discard racing a commit of the same batch (two actors) | Committed: 409 `INVALID_TRANSITION{status:"committed"}`, no row. Expired / already discarded / unknown: 404, no row. Race: the winner writes its row (`import.discarded` or `import.committed`), the loser gets 409 and writes none | AUD r22, SCHED-Q9, AUDIT-Q6 |
| TC-AUD-246 | API | P2 | - | Invite delivery webhooks: a Delivered notification for a sent message; a Delivered/Bounce/Complaint for a message already `failed` (use the signed-SNS tool, R11) | Delivered: no audit row of any kind (only a `visit.upsert` socket refresh). Notification for a `failed` message: ignored (logged), no row | INVITES-Q9, INVITES-Q7, AUD r22 |
| TC-AUD-118 | UI+API | P2 | - | Non-mutating TA actions: duplicate-check, invite template preview, list visits/day, `GET /visits/:id/invites` | No row for any of them | AUD r4, invites §route note |

### 6.3 Coordination (TA)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-120 | UI+API | P1 | + | TA marks Ready, then removes Ready | One VE `visit.ready_marked`, then one VE `visit.ready_cleared`; `DELETE /ready` on a visit that is not Ready: 200, unchanged, **no** row (COORD-Q2, R5); a rejected request (409/422) writes nothing | C-46, COORD-Q2, R5 |
| TC-AUD-121 | UI+API | P1 | + | TA marks a late visit No-show, then undoes with a reason | One VE `visit.no_show_confirmed`; one VE `visit.no_show_undone` with the reason. Note text of the no-show not shown | C-46, AUD r5 |
| TC-AUD-122 | UI+API | P1 | + | TA pulls a visit forward | Exactly **one** `visit.pulled_forward` feed row (a VE with before/after slot), no `AuditLog` duplicate (AUDIT-Q8); 422 `SLOT_NOT_EARLIER` and 409 `INVALID_TRANSITION` write nothing | C-46, AUDIT-Q8 |
| TC-AUD-123 | UI+API | P1 | + | TA adds a contact note (outcome, ETA, note text containing `NOTE-MARK-77`) | One VE `visit.contact_noted` showing no note text; the visit version bumps | R1, AUD r7 |
| TC-AUD-124 | UI+API | P1 | + | Two TAs acknowledge the same alert (one after the other) | One AL `alert.acknowledged` (entity `alert`/id, after `acknowledgedAt`, `acknowledgedById`) from the winner; second ack: 200, **no** second row | C-35, AC-C-21 |
| TC-AUD-125 | UI+API | P1 | + | Bulk acknowledge 5 alerts (2 already acked, plus 1 unknown id) | One AL `alert.acknowledged` per **newly** acknowledged alert (3 rows), each with `meta.bulk=true` (a single ack has no `bulk`); unknown ids ignored; already acked add none | C-36, AUD r24 |
| TC-AUD-247 | UI+API | P1 | + | Alerts panel filtered by one type (e.g. `visit_arrived`) with more open alerts than one page; press "Acknowledge all" | The dialog count comes from the server; the action covers **all** open alerts matching the active type filter regardless of pagination; one `alert.acknowledged` row (`meta.bulk=true`) per newly acknowledged alert, none for other types | AUD r24, COORD-Q14 |
| TC-AUD-248 | API | P2 | - | Add a contact note to a visit of an anonymised candidate | 409 `INVALID_TRANSITION{reason:"ANONYMISED"}`, no row, no version bump | COORD-Q6, AUD r19 |
| TC-AUD-126 | UI+API | P1 | + | TA resolves a pending unscheduled arrival with each of: `add_to_today`, `link_visit`, `turn_away` | One AL `unscheduled.resolved` each (before status `pending_ta`, after the new status and `resolvedVisitId`), plus the visit rows that action creates (`visit.created`/`visit.arrived`, `visit.no_show_undone` where a no-show is linked). Resolving a non-pending row (409) writes nothing | C-27, C-46 |

### 6.4 Admin

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-130 | UI+API | P1 | + | Admin saves settings: grace 15 to 20 and a changed invite body | One AL `settings.updated`, entity `settings`/`1`; before/after carry `graceMinutes` 15 and 20; the invite body **text** appears nowhere (only that the field changed, in meta) | AC-A-6, admin rule 5 |
| TC-AUD-131 | UI+API | P1 | + | Admin changes the pass pool 1-15 to 1-10 (with passes 12 and 14 in use) | One AL `settings.updated` **and** one AL `pass.pool_synced`; `passNumbers` visible as values; both rows share the same time | admin rule 3, AC-A-8 |
| TC-AUD-132 | UI+API | P1 | + | Admin unblocks a blocked pass 4 | One AL `pass.unblocked`, entity `pass`/`4`, state `blocked` to `free`. Unblocking a free pass (409) writes nothing | AC-G-20 |
| TC-AUD-133 | UI+API | P1 | + | Admin corrects a visit (status/time) with a reason of 10+ chars | One VE `visit.corrected` with before/after of the changed fields and the reason; if a pass is allocated or released by the correction, a pass AL row too; the visit is **not** flagged back-entered. A correction to the value already stored is a no-op: 200, no row, no version bump (R5). 422/409 write nothing | R13, AC-F-13, R5 |
| TC-AUD-249 | API | P1 | - | Admin correction attempts: target a `rescheduled` visit; body with an unknown key (`foo`); `passOutcome` when no pass is released; correction to the stored value | `rescheduled`: 422 `CORRECTION_INVALID`, no row. Unknown body key: 422 `VALIDATION_ERROR`, no row. `passOutcome` with no pass released: 422, no row. Stored value: 200, no row, no version bump | ADMIN-Q1, ADMIN-Q6, R2, R5 |
| TC-AUD-134 | UI+API | P1 | + | Admin anonymises a candidate (no live visits) with a reason | One AL `candidate.anonymised`, entity `candidate`/uuid, reason shown; `after` only `anonymisedAt`; no name/email/phone. Second call: 204, no new row. With live or future visits: 409 `INVALID_TRANSITION` (`ACTIVE_VISITS`), no row | admin rule 19, AC-A-8 |
| TC-AUD-135 | UI+API | P1 | + | Admin runs retention now (`POST /admin/retention/run`) | 202 `{queued:true, jobId}`; within about a minute one AL `retention.run`, entity `system`, entityId `null`, actor = the **Admin who clicked** (not System); `meta.trigger=manual` and `meta.counts` visible in the API row. Extra body on the request: 422, no row | admin rule 17, AUD r23, JOBS-Q11 |
| TC-AUD-136 | API | P2 | - | Settings save with a stale `If-Match` (412), without `If-Match` (428), with invalid values (pass number 10000, 201 entries, retention 121, close later than end of day), with an unknown body key, and a settings PUT that changes nothing | No row for any failure; the unknown key is 422; the unchanged PUT is 200 with current data, no row, no version bump (R5) | AC-A-8, AUD r4, R5 |

### 6.5 Auth

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-140 | UI+API | P1 | + | Successful login (TA, Admin, Security) | One AL `auth.login_succeeded`, entity `session`/session id, actor = that user, device sent | A-16 |
| TC-AUD-141 | UI+API | P1 | + | Log in again on the **same device** with the same user (supersede) | New `auth.login_succeeded`; the old session gets one `auth.session_revoked` (never `auth.logout`). Old session is rejected | A-16, AC-A-14a, R1 |
| TC-AUD-142 | UI+API | P1 | S | Failed login: known user with wrong secret; unknown username `qa.nobody.9z` | Known: one AL `auth.login_failed`, actor **System**, entityType `user`, entityId = that user's id. Unknown: entityId `null`; the typed username appears **nowhere** in any row | A-16, AUD r2, AC-A-3 |
| TC-AUD-143 | UI+API | P1 | + | Fail 5 times to trigger lockout (then try a 6th) | `auth.login_failed` rows for the failures and an `auth.locked_out` (System, entityId = user id); exactly four `auth.login_failed` rows (`meta.attempts` 1-4) and, on the 5th failure, **only** `auth.locked_out` (`meta.attempts=5`), no fifth `login_failed`. The 6th attempt (423) adds no row | A-16, AUD r18, AUDIT-Q10 |
| TC-AUD-144 | UI+API | P1 | + | User clicks Logout | One AL `auth.logout` (user-initiated). It is the only action that uses `auth.logout` | A-13, AC-A-14a |
| TC-AUD-145 | UI+API | P1 | + | Security taps Lock, then unlocks with PIN; later leave the tablet idle 11 min and unlock | `auth.session_locked` with `meta.reason` `manual` (tap) or `idle` (timeout) and `auth.session_unlocked`; wrong-PIN unlock writes `auth.login_failed` (counted like a login failure, `meta.attempts`). `POST /auth/lock` on an already locked session: 200, no change, no new row | A-9, A-10, A-16, AUTH-Q9 |
| TC-AUD-146 | UI+API | P1 | + | TA changes own password (with another session of the same user open) | One AL `auth.credential_changed`, plus one `auth.session_revoked` (`meta.reason=credential_changed`) for **each other** session of that user; the current session stays (UI: "Other devices were signed out"). No password text anywhere | A-12, AUTH-Q2 |
| TC-AUD-250 | API | P1 | S | Stolen cookie: use a Security session cookie with a different well-formed `X-Device-Id`; repeat within 1 minute; repeat after 1 minute | 401 `UNAUTHENTICATED` each time; the real session is **not** revoked (the guard keeps working). One AL `auth.device_mismatch` (actor System, entityType `session`, entityId = session id, `deviceId` = the presented one); the repeat within the minute adds no second row; the one after the minute adds one. The rejected request itself writes no business row | AUTH-Q10, GATE-Q10, AUD r21 |
| TC-AUD-251 | API | P1 | - | Login attempts that must not be audited: login while the account is locked (423); 21 logins in a minute from one IP (429); a mutation with a missing/wrong `Origin` (CSRF 403 `FORBIDDEN`, `details.reason:"csrf"`); a request on a locked Security session (423) | None of them adds an audit row and none counts as a failed login | R7, AUTH-Q4, AUTH-Q5, AUTH-Q13, AUDIT-Q12 |
| TC-AUD-147 | API | P2 | + | Session expiry (ask dev to shorten TTL, wait for the 30 s sweep) | One AL `auth.session_revoked`, actor System, meta reason `expired`; never `auth.logout` | A-17, E-A 15 |

### 6.6 Users (Admin)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-150 | UI+API | P1 | + | Admin creates a TA and a Security user | One AL `user.created` each, entity `user`/uuid, after `{username, role, active:true}`; the one-time credential appears nowhere | U-11, AC-A-8 |
| TC-AUD-151 | UI+API | P1 | + | Admin changes display name, then role (TA to Admin) | One AL `user.updated` each with before/after of **only** changed fields (`displayName`, `role`). PATCH with no change: 200, no row, no version bump (R5). PATCH on a deactivated user (name fix) is allowed and writes `user.updated`. The role change additionally writes one `auth.session_revoked` (`meta.reason=role_changed`) per session of that user (see TC-AUD-253) | U-11, AC-A-14, AUDIT-Q9 |
| TC-AUD-252 | API | P1 | - | Admin acts on **own** row: reset own credential, deactivate self, change own role | Each: 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`, no row, no version bump, no session revoked | USERS-Q5, R7 |
| TC-AUD-253 | UI+API | P1 | + | Admin changes TA-2's role to Admin while TA-2 is signed in on two devices | One `user.updated` (role before/after) and two `auth.session_revoked` rows with `meta.reason=role_changed`; TA-2's next request is 401; after login again the new role applies. (`user.role_changed` is an internal event, not an audit action) | AUTH-Q14, USERS-Q10 |
| TC-AUD-152 | UI+API | P1 | + | Admin deactivates a signed-in user, then activates again | `user.deactivated` plus one `auth.session_revoked` per active session; `user.activated` (active false to true). Deactivating an already inactive user: 200, no row. Last Admin (409 `LAST_ADMIN`): no row | U-5, U-11 |
| TC-AUD-153 | UI+API | P1 | + | Admin resets a user's credential (user is signed in) | One AL `user.credential_reset` and `auth.session_revoked` for the user's sessions. **No** `auth.logout`; no credential text | U-8, AC-A-14a, R1 |
| TC-AUD-154 | UI+API | P1 | + | Admin unlocks a locked user; and "unlocks" a user who is not locked | Locked: one AL `user.unlocked` with `before.lockedUntil` and `before.failedAttempts` (a count, allow-listed). Not locked: 200 with current data, no row, no version bump (R5) | U-9, U-11, AUDIT-Q11 |
| TC-AUD-155 | API | P3 | + | Fresh environment: seed admin created (ask dev to run on an empty DB) | One `user.created` with actor System; running the seed twice adds none | U-15 |

### 6.7 System and jobs

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-160 | UI+API | P1 | + | Create a visit whose slot is past grace; wait for (or ask dev to run) `late-check` | One VE `visit.late_flagged`, actor **System** (name null, role blank, device blank); one per visit, not repeated on the next run | AC-A-3, §9 jobs |
| TC-AUD-161 | UI+API | P2 | + | Look at all System rows (`SYS-ROWS`) | Actor System; entity ids present where relevant; request id of the form `job:<name>:<jobId>` is **not** shown in the feed (DB only) | AC-A-3, AUD r2 |
| TC-AUD-254 | API | P1 | + | Run retention when nothing qualifies (empty window); run twice in a row; run when old visits exist that are not terminal (`inside`, `stepped_out`, waiting) or hold a pass (`qa:seed -- past-visits`) | Every executed run writes its own `retention.run` row, **including zero counts** (`meta.counts` all 0). Non-terminal or pass-holding visits are skipped and counted in `meta.counts.skipped`; they stay un-anonymised. Zero-count runs never leave out the row | AUD r23, AUDIT-Q1, JOBS-Q10, JOBS-Q12 |
| TC-AUD-255 | API | P2 | X | Retry of a retention run after a crash (ask dev: kill the worker mid-run on QA staging, let it retry) | Exactly one `retention.run` row for that run (idempotent on the run marker); no second row after the retry | AUD r23, JOBS-Q12 |
| TC-AUD-162 | API | P2 | + | Scheduled retention (02:00 IST; ask dev to trigger the job) | `retention.run` with `meta.trigger=scheduled`, actor System (name null), no requesting user | admin rule 17, AUD r23, JOBS-Q11 |
| TC-AUD-163 | API | P2 | - | Jobs that must **not** audit: alerts reconcile, passes-full check, EOD report, housekeeping | They add no AuditLog rows (alerts they raise are not audit rows) | jobs §7, plan decision 4 |

---

## 7. Failed, repeated and read-only calls leave nothing

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-170 | API | P1 | - | Gate failures: admit with `PASS_BLOCKED`, `PASS_IN_USE`, `NOT_READY_TO_ADMIT`, `POOL_FULL`, `INVALID_TRANSITION`, `VISIT_NOT_TODAY`, invalid pass number. Compare row counts, visit version and pass state before/after | All rejected; **zero** new rows (no VE, no pass row); state unchanged | AC-G-12, AUD r1 |
| TC-AUD-171 | API | P1 | - | Validation and conflict failures across modules (422 invalid body, 409 duplicate visit, 409 `USERNAME_TAKEN`, 404 unknown id) | No row written for any | AUD r4 |
| TC-AUD-172 | API | P1 | - | Stale `If-Match` (412 `VERSION_CONFLICT`) and missing `If-Match` where required (428) on settings, visit edit, user edit, correction | No row; data unchanged | AUD r1 |
| TC-AUD-173 | API | P1 | S | Forbidden and unauthenticated mutations (Security calls `PUT /admin/settings`; TA calls unblock; no session POST) | 403/401 and **no row**: denied attempts are deliberately not audited (they are logged), nor are 409/412/422/429 on business routes (R7, AUDIT-Q12) | §10.2, R7, AUDIT-Q12 |
| TC-AUD-174 | API | P1 | + | Replay a gate arrive/admit with the same `Idempotency-Key` | Second response `Idempotent-Replay`; still exactly one set of rows | AUD r4, G-20 |
| TC-AUD-175 | API | P1 | + | Repeat idempotent actions: deactivate an inactive user, archive an archived requirement, acknowledge an acknowledged alert, anonymise an anonymised candidate, unlock an unlocked user, save settings with no change | No additional row, no event and no version bump for each; settings no-change is 200 with current data (R5, AUDIT-Q9) | AUD r4, r11, E-A 8, R5 |
| TC-AUD-176 | API | P1 | + | Read-only calls: every `GET` (visits, schedule, reports, snapshot, passes, alerts), gate scan/search/match, template preview, **and `GET /admin/audit` itself** | No new row of any kind. Viewing the audit log is not audited | AUD r4, §10 out of scope |
| TC-AUD-177 | UI+API | P2 | + | Pair integrity: after a successful admit, compare the `visit.admitted` row and the `pass.assigned` row | Same entity relationship (pass `currentVisitId` = visit id) and the same time to the second; never one without the other | AUD r1, G-26 |

---

## 8. Actor, role, device, time stamping

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-180 | API | P1 | S | Perform one action each as TA-1 (D1), ADM-1 (D1), SEC-A (tablet): check `actor`, `role`, `deviceId` per row | `actor.kind=user`, displayName and role of the real caller, `deviceId` = the header sent | AC-A-2 |
| TC-AUD-181 | API | P1 | + | Same Admin on two devices: action with `X-Device-Id: dev-aaaa-0001`, then with `dev-bbbb-0002` (two browser profiles) | The two rows carry different `deviceId`; Time and actor identical | AC-A-2 |
| TC-AUD-182 | API | P1 | S | Tamper: add `actorId`, `actorRole`, `deviceId`, `at`, `ip`, `requestId`, `actorKind:"system"` to mutation bodies (settings, requirement, pass block) | Rejected with 422 `VALIDATION_ERROR` (unknown body keys are strict, R2) and **no** row is written. A caller cannot name another user as actor; unknown **query** params are ignored instead | AC-A-2, AUD r2, R2 |
| TC-AUD-183 | API | P1 | S | Security session started on tablet device 1, then call a mutation with another valid `X-Device-Id` | 401 `UNAUTHENTICATED` (not 403); the mutation writes **no** row and no row carries the wrong device for a business action. The one exception is a single throttled `auth.device_mismatch` row (see TC-AUD-250); the real session stays valid | R12, §10.2, GATE-Q10, AUTH-Q10 |
| TC-AUD-184 | API | P2 | + | TA/Admin mutation sent **without** `X-Device-Id` | Row exists; `deviceId` null (blank in UI); actor and role still present. Same result with a malformed `X-Device-Id` (ignored, R8) | AC-A-2, root §6.7, R8 |
| TC-AUD-185 | UI | P1 | + | Shift change: SEC-A locks, SEC-B logs in on the same tablet and acts | SEC-B's actions attributed to SEC-B with the same device id; SEC-A rows unchanged (cross-check TC-G-177) | E15 gate |
| TC-AUD-186 | API | P2 | + | Admin renames a user (display name) who has old rows | Old rows show the **current** name (names are joined at read time); id is stable. This is accepted (staff names are business contact data); an anonymised staff user shows "Former user" (TC-AUD-240) | AUD r14, AUDIT-Q14 |
| TC-AUD-187 | API | P2 | S | Look in all rows of a day for `ip` and `requestId` | Never in JSON or UI (stored, not exposed); `X-Request-Id` response header exists on API calls | AUD §4.2, §10.5 |

---

## 9. PII, secrets and redaction

Use `V-PII`, `U-PII`. To search "the whole feed" for a marker, page the full day range with `limit=200` via script and search the JSON text (grep).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-190 | API | P1 | S | Full lifecycle of `V-PII`: create, edit name/email/phone/notes/panel text, reschedule, cancel (reason without PII), ready, no-show/undo, contact note, arrive, admit, exit, correct; export CSV with `q=Zulufive`; import a file containing the marker; then grep the feed | **Zero** occurrences of `Qamark`, `Zulufive`, `qamark.zulufive@example.test`, `9000011122` (and `+919000011122`, `90000 11122`), `NOTE-MARK-77`, `PANEL-MARK-88` in any row, field or `reason` | AC-A-5, S3, N8 |
| TC-AUD-191 | API | P1 | S | `U-PII` recorded and resolved (each of the 3 actions) | No `Walkin`, `Zuluseven`, `9000033344`, `WALK-MARK-99` in any row; rows hold only status and ids | AUD r8 |
| TC-AUD-192 | API | P1 | S | Search the feed for secrets: initial credentials shown at user create/reset, passwords and PINs used in logins, the `ivm_sid` cookie value, `credentialHash`, an invite QR token (`IVM1.` or the 43-char token), `secret`, `currentSecret`, `newSecret` | Zero hits anywhere | AUD r7, A-16, U-10 |
| TC-AUD-193 | API | P1 | S | Settings: change `inviteBody`, `inviteSubject`, `privacyNotice`, `officeName`, `officeAddress` text; change `graceMinutes` and `passNumbers` | Text fields: their content appears in no row (only the fact of change). Scalar fields: old and new values visible | AUD r8, AC-A-6 |
| TC-AUD-194 | API | P1 | S | Check allow-lists by entity: user rows only `role, active, displayName, username, mustChangeCredential, lockedUntil, failedAttempts` values; pass rows `state, blockedReason, currentVisitId, active`; alert `acknowledgedAt, acknowledgedById`; candidate `anonymisedAt`; unscheduled `status, resolvedVisitId`; import counts; requirement `code, title, active` | No key outside the list shows a real value (absent or `"[redacted]"`). `failedAttempts` (a count) is allowed and appears in `before` of `user.unlocked` (AUDIT-Q11) | AUD r7, r8, AUDIT-Q11 |
| TC-AUD-195 | API | P1 | S | Cancel/correct/undo no-show/anonymise/close-open with a **free-text reason** that contains a phone number and an email | The server **masks** email- and phone-like values: the stored and returned `reason` shows `[masked]` in their place (e.g. `call [masked] or [masked]`) in both `audit_log` and `visit_event` rows; the request still succeeds; the rest of the text is kept | AUD r5, r16, AUDIT-Q13 |
| TC-AUD-256 | UI | P2 | + | Open every form with a free-text reason (cancel visit, correction, undo no-show, anonymise, close-open, block pass note, resolve unscheduled, unblock) | A hint "Don't enter phone numbers or emails" is visible under each free-text reason field; the hint does not block typing | AUDIT-Q13 |
| TC-AUD-196 | API | P2 | B | `reason` at 500 and 501 chars (cancel / correction / unblock note); empty reason | 500 stored in full; 501 rejected by the owning route (422); empty reason shown as blank/null | AUD r5 |
| TC-AUD-197 | API | P2 | B | Settings save with 200 pass numbers (max) | Row written in full (not `truncated`); `passNumbers` visible as full before/after lists (array settings, ADMIN-Q12; text fields only as changed-field names); response never errors because of audit size (8 KB limit is developer-only) | AUD r9 |
| TC-AUD-198 | API | P1 | S | Search error bodies and 4xx/5xx of the audit endpoint and of failed mutations for names, emails, phones, markers | No PII in any error body (including `details`) | S3, N8 |
| TC-AUD-199 | API | P1 | S | **Logs** (ask dev for log access): after the lifecycle in TC-AUD-190 grep the application log for the markers, the cookie, passwords, `Authorization`, QR token | No hits; 4xx lines have no body; 5xx lines have a stack but no PII; actor id/role/deviceId and `requestId` present per request | §10.5, N8, backend/test log-redaction |

---

## 10. Immutability

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-200 | API | P1 | S | As Admin send `PUT`, `PATCH`, `DELETE`, `POST` to `/admin/audit` and `/admin/audit/<id>` | No edit or delete route exists: **404** `NOT_FOUND` (not 405) for every method on `/admin/audit` and `/admin/audit/<id>`; feed unchanged afterwards | AUD r6, AUDIT-Q15 |
| TC-AUD-201 | UI | P1 | S | Look at the Audit log page and each row | No edit, delete, clear or export control for audit rows | AUD r6, FE out of scope |
| TC-AUD-202 | API | P1 | + | Snapshot a page of old rows (JSON). Then: rename the actor, deactivate the actor, anonymise a candidate, change settings, run retention. Re-read the same rows | Identical rows (except the resolved actor name, which follows a rename, AUDIT-Q14); none removed; counts unchanged | AUD r6, E-A 7, 10 |
| TC-AUD-203 | API | P2 | + | Run `retention-purge` and housekeeping with a short `retentionMonths`; ask dev to seed audit rows older than the retention window | Old audit rows are still returned by the feed (audit is never purged) | AUD r6, §10 out of scope |
| TC-AUD-204 | API | P1 | S | Ask dev to run SQL `UPDATE` and `DELETE` on `AuditLog` on the QA/test database (and on staging) | The database trigger rejects both with an error in **every** environment, including test; row count and content unchanged | AUD r6, AUDIT-Q15 |

---

## 11. Export audit

The export routes belong to `reporting` (TA and Admin); QA checks the audit side. Visible in the feed: row exists, action, actor, `entityType=export`, `entityId=null`. Filters and `rowCount` are in `meta`, which the feed row now exposes (AUDIT-Q1). An export row is written only when streaming actually starts: 422 and 429 write none (REPORTING-Q7).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-210 | UI+API | P1 | + | TA exports visits CSV with filters `q=sharma`, `status=exited`, a date range | Exactly one AL `export.visits_csv`, entity `export`, entityId `null`, actor TA. `meta.filters` (visible in the API row) has dates, status, `hasQuery:true` and **no** `q`; `meta.rowCount` equals the CSV data rows | AC-A-7, P-15, P-16, AUDIT-Q1 |
| TC-AUD-211 | UI+API | P1 | + | Export metrics CSV and EOD CSV as Admin and as TA | One AL row each: `export.metrics_csv`, `export.eod_csv`; correct actor and role | D26, §10.6 |
| TC-AUD-212 | API | P1 | + | Start an export and abort the download immediately | The audit row is already there (written before streaming) and stays | P-15, reporting edge |
| TC-AUD-213 | API | P2 | B | Export that matches 0 rows | Still audited; `meta.rowCount=0` visible in the API row | E-A 14, AUDIT-Q1 |
| TC-AUD-214 | API | P1 | - | Security calls the three export routes; TA/Admin send invalid dates (422) | 403 / 422 and **no** export row | §10.2, P-15 |
| TC-AUD-215 | API | P2 | - | 7 exports within a minute by one user; 3 concurrent exports | 7th: 429 `RATE_LIMITED` and **no** audit row (the limit of 6/min is shared across the three export routes, R6; a 429 is logged, not audited). Each successful export has exactly one row | P-14, R6, R7, AUDIT-Q12 |
| TC-AUD-216 | API | P1 | S | Filter the feed with `action=export.*` and `entityType=export` after exports with `q` text containing `Qamark` | Rows listed; the search text appears nowhere in the row | AUD r10, N8 |
| TC-AUD-217 | API | P3 | X | Export while another user changes data | Row count in audit is the pre-count; CSV may differ slightly; one row only | reporting edge |

---

## 12. Retention and anonymisation interplay

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-220 | UI+API | P1 | + | Admin "Run retention now" (typed `ANONYMISE`) | 202 with `jobId`; toast "Retention job queued" with a link to `/admin/audit?tab=log&action=retention.run`; the `retention.run` row appears there once the job finishes (System actor). Button disabled while settings form is dirty ("Save your settings first") | UX 13, AC-F-16 |
| TC-AUD-221 | UI+API | P1 | + | Retention anonymises an old visit (ask dev to age one past `retentionMonths`) | That visit's earlier rows stay in the feed (same row count); `visit_event` `reason` and before/after details that held data are null/scrubbed; audit rows untouched; the candidate name in the app now reads "Anonymised" | E-A 7, §10.7 |
| TC-AUD-222 | UI+API | P1 | + | After on-request anonymisation, grep the whole feed for the person's former name, email, phone | Zero hits (the feed never held them); the earlier rows still render and filter by that visit id | AC-A-5, AUD r7 |
| TC-AUD-223 | API | P2 | + | Run retention twice in a row; and with nothing to anonymise | Each run writes its own `retention.run` row (`meta.counts` visible in the API row); a zero-count run **also** writes its row (AUDIT-Q1); no duplicate anonymisation rows elsewhere | admin rule 17, AUD r23, AUDIT-Q1 |
| TC-AUD-224 | API | P1 | + | Metrics/report numbers before and after anonymisation or retention | Unchanged (aggregates kept); audit row counts unchanged | §10.7 |
| TC-AUD-225 | API | P2 | S | Retention months changed (`settings.updated`), then run | Settings row shows old/new months; the run uses the **saved** value; `retentionMonths` 121 rejected, no row | R14, UX 13 |
| TC-AUD-226 | API | P3 | X | Staff data: the feed shows staff display names (joined at read time) | Accepted (staff names are business contact data); not scrubbed by candidate retention; an anonymised staff user shows "Former user" (TC-AUD-240). Legal confirmation under O17 is pending | O17, AUDIT-Q14 |

---

## 13. Concurrency and stale data (two actors)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUD-230 | API | P1 | C | ADM-1 fetches page 1 (`limit=50`) of `ROWS-120`; ADM-2 creates 10 new rows; ADM-1 follows `nextCursor` for pages 2 and 3 | Pages 2-3 have no duplicate and no gap relative to page 1; the 10 new rows appear only on a **fresh** first page | AC-A-10, AUD r13 |
| TC-AUD-231 | API | P1 | C | `TIE-30` with `limit=7`, while another Admin adds rows between page requests | All 30 appear exactly once; ties stay ordered | E-A 11 |
| TC-AUD-232 | API | P1 | C | Two TAs acknowledge the same alert at the same instant (Postman Runner); two admins ack bulk lists that overlap | Exactly one `alert.acknowledged` per alert; both calls 200 | AC-C-21 |
| TC-AUD-233 | API | P1 | C | Two Admins `PUT /admin/settings` with the same `If-Match` | One 200 and one 412; exactly one `settings.updated` | admin rule 2, AC-A-8 |
| TC-AUD-234 | UI+API | P1 | C | Two guards admit the same visit with different passes; two guards block the same free pass at once | One success: one `visit.admitted` + one `pass.assigned` (or one `pass.blocked`); the loser adds **no** row and no pass is left half-assigned | AC-G-9, AC-G-10 |
| TC-AUD-235 | API | P2 | C | Two Admins deactivate the same user; two Admins anonymise the same candidate | One `user.deactivated` / one `candidate.anonymised`; the second call returns success without a new row | U-5, admin rule 19 |
| TC-AUD-257 | API | P2 | C | Two Admins reset the credential of the same user at the same instant (Postman Runner) | Last write wins and only the later credential works; **both** resets are audited: two `user.credential_reset` rows (plus `auth.session_revoked` rows for the user's sessions); no credential text anywhere | USERS-Q2, AUD r4 |
| TC-AUD-236 | UI | P2 | C | Admin A has the audit page open on page 1 and clicked Load more; Admin B generates rows; A presses Load more again | New rows are not injected into A's list; after A reloads, they appear on top | FE §6 |

---

## 14. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Paper trail day."** Run one full candidate day (create, invite, arrive, ready, admit, exit, correction, export) then reconstruct the story only from the audit feed. Anything missing, ambiguous or out of order is a bug or a question.
2. **"No gaps sweep."** Take the route catalogue (root §6) and trigger every mutating route once; tick it against the feed. Any route with zero rows, or with two rows where one was expected, goes in the report.
3. **"Name hunt."** Use marker names, emails, phones and notes everywhere in the product (forms, reasons, imports, contact notes, templates) and grep the feed, errors and logs.
4. **"Who did that?"** Use two admins, two TAs, two guards on three devices, swap devices, renew sessions, deactivate and rename people; check that the actor and device on every row are right.
5. **"Midnight and timezones."** Work around IST midnight and in a browser set to UTC/US; check day filters, displayed times and ordering.
6. **"Tamper."** Fuzz `GET /admin/audit` (filters, cursor, limit) and mutation bodies (extra audit-like fields); watch for 500s, leaks and wrong rows.
7. **"Failure leaves no mark."** Cause every kind of failure (409, 412, 422, 403, offline, double-tap, race) and check that nothing was recorded for the failed part.
8. **"Retention weekend."** Age data, run retention and anonymise, then check what the feed, reports and visit timelines show afterwards.

---

## 15. Traceability (spec acceptance to test cases)

| Spec | Test cases |
|---|---|
| AC-A-1 (rollback, audit failure aborts mutation) | developer-only (same-transaction rollback, forced insert failure); QA sees the visible effect in TC-AUD-170..172, 177 |
| AC-A-2 (actor, role, device, ip, requestId; no override) | TC-AUD-180..184, 187 |
| AC-A-3 (system actor, `job:` request id) | TC-AUD-016, 142, 147, 160..163 |
| AC-A-4 (closed taxonomy, `visit.*` never in AuditLog) | developer-only (`record` rejects unknown action/entityType); QA sees taxonomy in TC-AUD-013, 030, 034, 040 |
| AC-A-5 (PII guard, no PII after full day) | TC-AUD-190..199, 222 (dev/test throw and production strip are developer-only) |
| AC-A-6 (settings values vs changed-field names) | TC-AUD-014, 130, 193 |
| AC-A-7 (export meta; 422/429 write no row) | TC-AUD-210..217, 238, 239 (`meta` is exposed in the API row, AUDIT-Q1) |
| AC-A-8 (audit completeness over every mutating route) | TC-AUD-100..163, 170..177 |
| AC-A-9 (filters: source, action, entityId) | TC-AUD-030..037, 241, 242 |
| AC-A-10 (120 rows, pages 50/50/20, concurrent inserts, ordering, actorName) | TC-AUD-060..063, 230, 231 |
| AC-A-11 (inclusive IST days) | TC-AUD-050..052, 058 |
| AC-A-12 (422 for bad cursor, limit, range, date format, filter values; `INVALID_CURSOR`) | TC-AUD-039, 054, 055, 061, 064, 065, 243 |
| AC-A-13 (deactivated actor name; system null; "Former user") | TC-AUD-016, 017, 018, 240 |
| AC-A-14 (diff helper, empty diff writes no row) | helper itself developer-only; QA sees no phantom rows in TC-AUD-111, 151, 175 |
| AC-A-14a (`auth.session_revoked` vs `auth.logout`; `source`, `at=recordedAt`) | TC-AUD-012, 057, 141, 144, 147, 153 |
| AC-A-15 (layering lint, single writer) | developer-only (dependency-cruiser); QA sees only the feed |
| AC-A-16 (free-text masking) | TC-AUD-195, 256 |
| AC-A-17 (`meta` allow-list and exposure) | TC-AUD-011, 238, 239 |
| AC-A-18 (login failures 1-4, 5th is `locked_out` only) | TC-AUD-143, 251 |
| AC-A-19 (`pass.released` vs one `pass.blocked`) | TC-AUD-103, 104, 105, 107 |
| AC-A-20 (`auth.device_mismatch`, throttled, session kept) | TC-AUD-183, 250 |
| AC-A-21 (`import.discarded`, `invite.resent`, `retention.run` zero counts and manual actor) | TC-AUD-117, 114, 244, 245, 135, 162, 254, 255 |
| AC-A-22 (404 on write routes, DB trigger) | TC-AUD-200, 204 |
| AC-A-23 (no-op saves write nothing, no version bump) | TC-AUD-111, 133, 136, 151, 154, 175 |
| Rules r1..r24 | r1 TC-AUD-170..177; r2 TC-AUD-142, 182; r3 TC-AUD-013, 034; r4 TC-AUD-100..176; r5 TC-AUD-195, 196; r6 TC-AUD-200..204; r7, r8 TC-AUD-190..199; r9 TC-AUD-197 (truncation itself developer-only); r10 TC-AUD-210, 216; r11 TC-AUD-111, 151, 175; r12 TC-AUD-030..039, 241, 242; r13 TC-AUD-060..065, 243; r14 TC-AUD-016..018, 186, 240; r15 TC-AUD-050..052; r16 TC-AUD-195, 256; r17 TC-AUD-011, 238, 239; r18 TC-AUD-143, 251; r19 TC-AUD-173, 215, 251; r20 TC-AUD-103..105, 107; r21 TC-AUD-183, 250; r22 TC-AUD-114, 117, 244..246; r23 TC-AUD-135, 162, 254, 255; r24 TC-AUD-125, 247 |
| Edge cases E-A 1..23 (16 TC-AUD-243; 17 TC-AUD-065; 18 TC-AUD-195; 19 TC-AUD-254; 20 TC-AUD-250; 21 TC-AUD-143; 22 TC-AUD-244; 23 TC-AUD-200) | 1 TC-AUD-190, 195 (dev/prod split developer-only); 2 TC-AUD-142; 3, 4 developer-only; 5 TC-AUD-160, 161; 6 TC-AUD-057; 7 TC-AUD-221, 202; 8 TC-AUD-175; 9 TC-AUD-193; 10 TC-AUD-018; 11 TC-AUD-063, 231; 12 TC-AUD-032; 13 TC-AUD-054; 14 TC-AUD-213; 15 TC-AUD-147 |
| Frontend AC-F-11, 12, 16, 17, 22, 23 | 11 TC-AUD-042; 12 TC-AUD-066; 16 TC-AUD-220; 17 TC-AUD-002; 22 TC-AUD-023; 23 TC-AUD-043 (Data tools reach: TC-AUD-019) |
| Frontend UX 1, 2, 13, 15, 16, 18 | TC-AUD-020, 021; 002; 043, 220; 010, 022, 041; 019; 043 |
| N7 / N8 / D26 / D27 / F-A4 | N7 section 6 and 8; N8 section 9 and 12; D26 section 11; D27 TC-AUD-124, 125; F-A4 sections 1-5 |
| Out of scope (spec §10) | audit of read access (TC-AUD-176 confirms none), tamper-evident hashing, log shipping, audit retention/deletion (TC-AUD-203) |

---

## 16. Resolved decisions

All former open questions are answered in `product-decisions.md` (accepted 2026-12-13). The expected results in the cases above already use these outcomes.

| ID | Decision | Affected cases |
|---|---|---|
| AUDIT-Q1 | The feed row exposes an allow-listed, non-personal `meta` (Admin only); a `retention.run` row is written even with zero counts | TC-AUD-011, 135, 210, 213, 223, 238, 239, 254 |
| AUDIT-Q2 | Exit/step-out/close-open: `returned` writes `pass.released`; `not_returned`/`lost` writes one `pass.blocked` (reason in the row) plus the visit event (GATE-Q12) | TC-AUD-103, 104, 105, 107 |
| AUDIT-Q3 | Row shape: nested `actor{kind,id,displayName,role}` plus flat `actorName` | TC-AUD-011, 180 |
| AUDIT-Q4 | Invalid filter values are 422 `VALIDATION_ERROR` (R2); a well-formed unknown action gives an empty list | TC-AUD-037, 039, 241, 242 |
| AUDIT-Q5 | `limit` 1-200 (default 50), 0/negative/non-numeric 422; cursor reused with other filters 422 `INVALID_CURSOR`; `nextCursor` only when more rows exist | TC-AUD-061, 064, 065, 243 |
| AUDIT-Q6 | `import.discarded` is audited and in the taxonomy | TC-AUD-117, 242, 245 |
| AUDIT-Q7 | A resend that queues a message writes `invite.resent` (entityType `invite`) | TC-AUD-114, 244 |
| AUDIT-Q8 | One primary row per mutating request; reschedule: one `visit.rescheduled` naming both visits plus `visit.created` on the new visit; pull-forward: one `visit.pulled_forward` | TC-AUD-113, 122 |
| AUDIT-Q9 | A save that changes nothing writes no row, no event and no version bump (R5), for visits, settings and users | TC-AUD-111, 133, 136, 151, 154, 175 |
| AUDIT-Q10 | Attempts 1-4 write `auth.login_failed`; the 5th writes only `auth.locked_out` (attempts = 5) | TC-AUD-143, 238, 251 |
| AUDIT-Q11 | `failedAttempts` is a count, allow-listed and recorded in `before` on `user.unlocked` | TC-AUD-154, 194 |
| AUDIT-Q12 | Denied, failed, locked, CSRF-rejected and throttled requests are not audited (R7) | TC-AUD-173, 215, 251 |
| AUDIT-Q13 | UI hint under every free-text reason, plus server-side masking (`[masked]`) of email- and phone-like values | TC-AUD-195, 256 |
| AUDIT-Q14 | Names are read at read time (accepted); anonymised staff show "Former user"; Legal confirmation under O17 pending | TC-AUD-018, 186, 202, 226, 240 |
| AUDIT-Q15 | Audit write routes are 404 (not 405); the UPDATE/DELETE trigger exists in every environment including test | TC-AUD-200, 204 |
| AUDIT-Q16 | A malformed `X-Device-Id` on TA/Admin requests is ignored (R8) | TC-AUD-006, 184, 237 |

Related decisions of other modules applied here: R1/R8 (order of checks, device id), R2 (strict bodies), R7 (what is audited), GATE-Q10 and AUTH-Q10 (device mismatch is 401 plus a throttled `auth.device_mismatch` row; TC-AUD-183, 250), AUTH-Q2/Q9/Q14 and USERS-Q5/Q10 (TC-AUD-145, 146, 252, 253), COORD-Q2/Q6/Q14 (TC-AUD-120, 247, 248), SCHED-Q9 and INVITES-Q1/Q7/Q9 (TC-AUD-244, 245, 246), ADMIN-Q1/Q6/Q12 (TC-AUD-197, 249), JOBS-Q10/Q11/Q12 (TC-AUD-135, 162, 254, 255), USERS-Q2 (TC-AUD-257).