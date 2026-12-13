# realtime — QA Test Cases

**Audience:** QA. **Level:** black-box, through the UI (TA/Admin dashboard, Security gate tablet) and through a Socket.IO client plus REST in Postman.
**Sources:** `backend/src/modules/realtime/SPEC.md` (rules `R-n`, acceptance `AC-R-n`), `backend/SPEC.md` §7 (wire contract), `backend/test/SPEC.md` (§4.6 `realtime.e2e`, §4.8, A7/A8), `frontend/src/services/SPEC.md` and `frontend/src/hooks/SPEC.md` (hooks `AC-H-n` = its acceptance list, `RT1..RT7`, `OF1..OF5`), live-update parts of `frontend/src/features/{dashboard,gate,coordination}/SPEC.md`, `requirement.md` N1, N4, N5, D17, D27, D28, D32, and `product-decisions.md` (accepted answers `REALTIME-Q1..Q13` and global rules R5, R8, R11, R12, which are applied below).
Developers already cover ordering rules, debounce timers, the 60-socket load run and the layering lint with unit/e2e/k6 tests (frozen clock, injected listener errors). This file is what QA does by hand with real browsers, real roles and deliberate mistakes.

Legend: **Lvl** UI / API / UI+API. Here "API" means a Socket.IO client (Postman "Socket.IO" request or a small `socket.io-client` script) and/or REST calls. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/data scope, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `R-12` = backend rule, `AC-R-7` = backend acceptance, `AC-H-3` = hooks acceptance, `RT4`/`OF3` = frontend rule, `N1` = requirement, `REALTIME-Q3` = decision in section 16 (`product-decisions.md`).

---

## 0. How to test realtime

### 0.1 What realtime is (in tester words)
Realtime is the "live wire" between the server and every open screen. There is **no screen of its own and no REST endpoint**. When anyone changes something (Security arrives a candidate, TA marks Ready, Admin changes the pass pool), the server pushes a small message (a "socket event") to the screens that are allowed to see it, so rows, counters, the passes pill, alerts and the Ready queue change **within 3 seconds (N1) without refresh**. If the live connection drops, the screen must catch up by itself (fetch a fresh "snapshot", poll every 3 s) and must **never show older data over newer data**. The most important promise: a **Security tablet never receives staff-only data** (email, notes, invite status, full phone, alerts, other dates).

Events you will see: `server.hello`, `server.tick` (every 10 s), `server.day_changed`, `visit.upsert`, `counters.updated`, `passes.updated`, `alert.created`, `alert.updated`, `unscheduled.upsert`, `settings.updated`, `session.locked`, `session.revoked`.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **TA-1** and **TA-2** (two recruiters), **Admin** | staff rooms, two-actor races, settings changes, deactivate/reset users |
| **SEC-A** on **Device 1** (tablet or browser profile 1), **SEC-B** on **Device 2** (profile 2) | gate rooms; `X-Device-Id` is per browser profile (`localStorage`), so a second profile = a second device |
| Browsers: Chrome (main), Edge/Firefox (second session), one real Android tablet / iPad | multi-session, sleep/wake |
| Mailpit | invite emails (to trigger invite status events) |
| A second origin for a hijack page (any static page on a different port) | TC-RT-214 |

### 0.3 Tools and how to watch live frames
* **Chrome DevTools > Network > filter `WS`** (reload the page after opening DevTools). Click the request `/socket.io/?EIO=4&transport=websocket`, tab **Messages**. Each row has a **Time** column (hh:mm:ss.mmm) and a direction arrow (green up = sent, red down = received). Reading the frames (Socket.IO v4 on the `/live` namespace):
  * `0{"sid":...,"pingInterval":5000,"pingTimeout":5000}` engine open; `2` / `3` = ping/pong every ~5 s (not events).
  * `40/live,{"deviceId":"..."}` = **client connect packet** with the handshake `auth` payload (`deviceId` only; no token). `40/live,{"sid":"..."}` = connected.
  * `44/live,{"message":"UNAUTHENTICATED"}` = **connect_error** (also `ORIGIN_NOT_ALLOWED`, `TOO_MANY_CONNECTIONS`).
  * `42/live,["visit.upsert",{...}]` = a server event. `42/live,17["subscribe",{"date":"..."}]` = client message with ack id 17; the ack comes back as `43/live,17[{"ok":true,...}]`.
  * The first event after connect must be `server.hello`.
* **Postman Socket.IO request** (or Node script): URL `http://<host>/live`, path `/socket.io`, header `Cookie: ivm_sid=<value>` (copy from Postman's cookie jar after `POST /api/v1/auth/login`), optional `Origin`, handshake auth `{"deviceId":"<id>"}`. Add listeners for all event names listed above, and use the message box to emit `subscribe`/`unsubscribe` with acks. Used for everything a browser cannot do (extra dates, bad Origin, bad deviceId, quota, abuse, watching what a Security socket receives).
* **Network > Request blocking** (DevTools drawer): block pattern `*socket.io*` to kill the live connection while REST keeps working; pattern `*transport=websocket*` to kill only the WebSocket transport; **Network > Offline** for a full outage; throttling presets (Fast/Slow 3G).
* REST (Postman/Bruno), base `/api/v1`. Every call: session cookie, `Origin`, `X-Requested-With: ivm`; Security calls also `X-Device-Id` (8-64 chars `A-Za-z0-9-`).
* Observer trick: keep a **Postman Socket.IO "SEC" observer** and a **"TA" observer** connected the whole test day. Every action you do in the UI is then visible as frames with exact times.

### 0.4 Measuring the 3 s latency (N1) with two screens side by side
1. Put **Screen A** (actor, e.g. gate tablet or Postman REST) and **Screen B** (observer, e.g. TA dashboard) side by side, both visible; open DevTools > WS on Screen B.
2. Record the desktop at 30-60 fps (Win+G / OBS / phone camera on the tablet) with a visible wall clock. Latency = time Screen B visibly changes (row, counter, pill, badge) minus the time the action finished on Screen A (button released / Postman response shown).
3. Cross-check: the frame's **Time** in DevTools minus the REST response time. Frames should arrive well below 1 s; the visible change must be **<= 3 s**.
4. Repeat 10 times, note the worst case. Pass = every repetition <= 3 s. Do the check once on Wi-Fi and once on the real tablet.

### 0.5 Time and settings (QA tooling on staging, R11)
* Build visits with slots **relative to now**; re-create daily. All times are IST.
* QA tooling exists on **QA/staging only, never production** (`product-decisions.md` R11): `npm run qa:run-job -- <name>` / `qa:reset-job` run a job now, `qa:seed -- past-visits` creates old visits, **env presets** give idle lock 1 min and a short session TTL, `qa:set-clock` moves IST time forward. Job-driven results (late flag, passes-full, end-of-day) must show on screen within **2 minutes** of their threshold (R12).
* Time-based behaviour QA triggers: **tick** (wait 10 s), **poll fallback** (3 s), **watchdog 25 s**, **session expiry sweep 30 s**, **idle lock** (use the staging preset with idle lock 1 min; `idleLockMinutes` is environment-only and is **not** editable by Admin, ADMIN-Q11), **late flag** (visit slot already past grace; `qa:run-job` or wait up to 2 min), **day change** (`qa:set-clock` to just before IST midnight, or stay on screens across midnight), **session TTL** (staff 8 h / Security 12 h absolute: use the short-TTL preset).
* Items that still need a developer: server restart/SIGTERM, tick suppression.

### 0.6 Standard test data (create before each run)
| Code | What | How |
|---|---|---|
| `TA-1`, `TA-2`, `ADM`, `SEC-A`, `SEC-B` | accounts above, each logged in on its own browser profile | |
| `SOCK-TA`, `SOCK-ADM`, `SOCK-SEC` | Postman Socket.IO clients with each role's cookie (and `deviceId` for Security) | login via REST first |
| `V-SCHED` | `scheduled` today, slot in next 60 min | TA creates |
| `V-WAIT-R` / `V-WAIT-NR` | `arrived_waiting` Ready / not Ready | arrive, TA marks Ready |
| `V-INSIDE` | `inside` with a pass | admit |
| `V-TOMORROW`, `V-D5` | `scheduled` tomorrow / in 5 days | TA creates |
| `V-YDAY` | a visit dated yesterday (seed data or previous day) | |
| `V-LATE` | today, slot past grace, not arrived | create with a past slot |
| `V-CANARY` | name "Canary Seven", email `canary7731@example.test`, phone `9000007731`, notes `CANARY-NOTE-7731`, panel text `CANARY-PANEL-7731` | TA creates; use for leak searches |
| `IMPORT-100`, `IMPORT-500` | valid import files of 100 / 500 visits | for bulk tests |
| Passes | baseline 1-15 `free` (N=15); a way to make 0 free | admit / Admin lowers N |

### 0.7 Boundary values used in this file
| Item | Values |
|---|---|
| Sockets per session | 1, 5 (ok), 6 (rejected) |
| Extra subscribed dates per socket | 0, 1, 3 (ok), 4 (rejected) |
| `subscribe` date | `YYYY-MM-DD` valid; `2026-13-01`, `2026-02-30`, `2026-12-13T00:00:00`, `13-12-2026`, empty, null, number, object, missing |
| Messages per socket | 19 / 20 / 21 in 10 s |
| Message size | 100,000 bytes (limit) / 100,001 bytes |
| `deviceId` | 7, 8, 64, 65 chars; with `_` or space |
| Timers | tick 10 s; watchdog 25 s; poll 3 s (+/-100 ms); counters debounce 200 ms, max wait 500 ms; expiry sweep 30 s; ping 5 s + timeout 5 s |
| Burst | 10 changes within 100 ms; import of 100 and 500 visits |

### 0.8 Who may do what (role matrix to verify; there are no REST routes in this module)
| Capability | No session | Admin | TA | Security |
|---|---|---|---|---|
| Connect to `/live` | `UNAUTHENTICATED` | yes | yes | yes (deviceId must match) |
| Auto rooms | none | `staff:{today}`, `staff:all`, `user:{id}` | same as Admin | `gate:{today}`, `gate:all`, `user:{id}` |
| `subscribe` / `unsubscribe` | n/a | allowed (max 3 extra dates; today is free) | allowed | `subscribe` -> `{ok:false, code:"FORBIDDEN"}` |
| Lock (`session.locked`, `locked:true`) | n/a | never (no lock) | never (no lock) | yes (lock is Security-only) |
| `visit.upsert` | no | `VisitDTO` | `VisitDTO` | `GateVisitDTO` only (today) |
| `counters.updated`, `alert.created/updated` | no | yes | yes | **never** |
| `passes.updated`, `settings.updated` | no | yes | yes | yes (`PassSummary/PassDTO`, `PublicSettings`) |
| `unscheduled.upsert` | no | full | full | Security scope, today |
| `session.locked` / `session.revoked` | no | own sessions | own sessions | own sessions |
| `server.hello` / `tick` / `day_changed` | no | yes | yes | yes |

---

## 1. Handshake and authentication

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-001 | UI+API | P1 | + | Given valid logins. Log in as TA, then Admin (dashboard) and Security (`/gate`); on each open DevTools WS and reload. Repeat with `SOCK-TA/ADM/SEC` | One `/live` connection per tab. First server event is `server.hello` with `user.role` = `ta` / `admin` / `security`, `today` = IST date, `serverTime`, `locked:false`, and `ts` with `+05:30`. Security connect packet carries only `{"deviceId":...}` (no token/cookie value in frames or URL). Screen shows "Live" | AC-R-2, R-6, §4.1 |
| TC-RT-002 | API | P1 | - | Connect `SOCK-TA` with: no cookie; random `ivm_sid`; empty `ivm_sid`; a valid cookie after that session was logged out (reuse old value); the cookie of a user an Admin has since deactivated | Each: `connect_error` message exactly `UNAUTHENTICATED`; no `server.hello`; no events | AC-R-1, R-3 |
| TC-RT-003 | API | P1 | S | Valid TA cookie with `Origin: https://evil.example`; then with the real app origin; then with no `Origin` header (Postman) | Foreign origin -> `ORIGIN_NOT_ALLOWED` (also on polling transport). Real origin and absent Origin -> connected | AC-R-1, R-2 |
| TC-RT-004 | API | P1 | S | Security cookie: connect with no `deviceId`; with another device's id; with the correct id. Then 7, 8, 64, 65 chars, with `_` and with a space (login with the same id where the format allows) | Missing/wrong/invalid -> `UNAUTHENTICATED`. Correct (8-64 `A-Za-z0-9-`, a 36-char UUID is valid) -> connected. For TA/Admin a missing id is fine and a malformed id (7 chars, 65 chars, `_`, space) is **ignored**: the socket still connects (R8) | AC-R-1, AC-R-26, R-3, REALTIME-Q7 |
| TC-RT-005 | API | P1 | S | No cookie, but put a real session id in the handshake `auth` (`{"token":"<sid>"}`, `{"ivm_sid":"<sid>"}`) and in the query string (`?ivm_sid=<sid>`) | `UNAUTHENTICATED`: the server accepts the cookie only | §4.1 |
| TC-RT-006 | API | P2 | S | Force `transports:["polling"]` (or `curl` the polling URL `/socket.io/?EIO=4&transport=polling&...`) with no cookie, bad cookie, evil Origin, valid cookie. Also read the CORS headers for allowed vs evil `Origin` | Same results as TC-RT-002/003. Allowed origin: `Access-Control-Allow-Origin` echoed and `Access-Control-Allow-Credentials: true`; evil origin: no allow header / rejected | R-1, R-2 |
| TC-RT-007 | API | P3 | S | Connect to wrong namespaces/paths: `/`, `/admin`, `/live/`, `/socket.io-test`. Read every `connect_error` text you can provoke | No data events on any of them. Error text is only one of `UNAUTHENTICATED`, `ORIGIN_NOT_ALLOWED`, `TOO_MANY_CONNECTIONS` (or a generic Socket.IO "Invalid namespace"); never a stack trace, SQL, path, user name or version | §4.1, §8 |

---

## 2. Rooms, hello and subscribe

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-020 | UI+API | P1 | S | `SOCK-TA` and `SOCK-ADM` connected (today room only). TA edits `V-SCHED` (today), `V-TOMORROW`, and `V-YDAY` (notes via `PATCH`, allowed any status) | Both receive `visit.upsert` for **today's** visit only. Nothing for tomorrow's or yesterday's visit. Also receive `counters.updated`, `passes.updated`, `alert.*`, `settings.updated` as in section 4 | AC-R-2, R-11, §4.2 |
| TC-RT-021 | API | P1 | S | `SOCK-SEC` connected. Do in turn: edit today's visit; edit tomorrow's visit; admit someone; mark a pass lost; Admin changes settings; Security records a walk-in; raise an alert (arrive someone) | Security receives: `visit.upsert` (today only, `GateVisitDTO`), `passes.updated`, `settings.updated`, `unscheduled.upsert`, `server.hello/tick`. **Never** `counters.updated`, `alert.created/updated`, nor any event for another date | AC-R-2, AC-R-6, R-9 |
| TC-RT-022 | API | P1 | S | Two Security sockets (`SEC-A`, `SEC-B`) and `SOCK-TA`. `SEC-A` locks (`POST /auth/lock`) or logs out | Only `SEC-A`'s sockets get `session.locked`/`session.revoked`. `SEC-B` and TA receive none of it | AC-R-12, R-23, `user:{id}` room |
| TC-RT-023 | UI+API | P1 | + | `SOCK-TA`: emit `subscribe {"date":"<D+5>"}`, then edit `V-D5` | Ack `{ok:true, date, serverTime}` (`serverTime` is `+05:30`). The edit now arrives as `visit.upsert` and a `counters.updated` for that date. Emit `unsubscribe {"date":"<D+5>"}` -> ack `{ok:true}`; further edits to `V-D5` no longer arrive. Today's events unaffected throughout | AC-R-4, R-7 |
| TC-RT-024 | API | P1 | S | `SOCK-SEC` emits `subscribe {"date":"<tomorrow>"}`; then TA edits `V-TOMORROW` | Ack `{ok:false, code:"FORBIDDEN"}`; no event for tomorrow ever arrives | AC-R-4, R-7 |
| TC-RT-025 | API | P2 | B | `SOCK-TA` `subscribe` with: `2026-13-01`, `2026-02-30`, `2026-12-13T00:00:00`, `13-12-2026`, `""`, `null`, `20261213`, a number, `{}`, no `date`, an array, `"2026-12-13; DROP TABLE"` | Each ack `{ok:false, code:"VALIDATION_ERROR"}` (or ignored if not an object); no room joined (verify with a visit edit on that date); socket stays connected | AC-R-4, R-7 |
| TC-RT-029 | API | P2 | B | `SOCK-TA` `subscribe` with well-formed dates at the range edges: today +366 days, today +367 days, today -366 days, today -367 days, `2099-01-01`, `2000-01-01` | Within today ± 366 days: `ok:true` (counts toward the 3). Outside: `{ok:false, code:"INVALID_DATE"}`, no room joined, nothing counted, socket stays connected | AC-R-4, R-7, REALTIME-Q3 |
| TC-RT-026 | API | P1 | B | `SOCK-TA` subscribes 3 different non-today dates, then a 4th; unsubscribe one; subscribe the 4th again | Dates 1-3 `ok:true`. 4th `{ok:false, code:"SUBSCRIPTION_LIMIT"}` and **no** events for it. After one `unsubscribe`, the 4th succeeds. Today's room unaffected and not counted | AC-R-4, R-7, REALTIME-Q3 |
| TC-RT-027 | API | P3 | X | Subscribe the same date twice; subscribe **today**; subscribe a past date and a date far in the future (`2099-01-01`); `unsubscribe` a date never subscribed; `unsubscribe` today | Never a crash or lost connection. Duplicate subscribe: no-op `ok:true`, no second copy of events. Subscribe today: `ok:true`, does not use one of the 3 slots (3 other dates still accepted afterwards). Past date within 366 days: `ok:true`. `2099-01-01`: `{ok:false, code:"INVALID_DATE"}`. `unsubscribe` of a never-subscribed date or of today: `ok:true`, no-op; today's events keep arriving | R-7, AC-R-4, REALTIME-Q3 |
| TC-RT-028 | UI | P2 | + | TA on `/dashboard`, DevTools WS open. Move the date switcher: today -> tomorrow -> yesterday -> today | Tomorrow: a `subscribe` frame is sent (viewed future date); leaving it sends `unsubscribe`. Yesterday: **no** subscribe frame and no polling. Back to today: none needed | dashboard §6, AC-R-4 |

---

## 3. Visit events (`visit.upsert`)

Keep `SOCK-TA` and `SOCK-SEC` connected and watch both streams for every case. `cause` is in the payload next to `visit`.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-040 | UI+API | P1 | + | TA creates a today visit, edits its slot/panel text, then cancels another scheduled visit | `visit.upsert` with `cause` `created`, `updated`, `cancelled` to TA (`VisitDTO`) and to Security (`GateVisitDTO`, same `id`/`version`). Dashboard row appears/changes <= 3 s; the cancelled row's status becomes Cancelled (or leaves the table when the status filter is not `all`; `all` hides it). Security row for the cancelled visit is **removed from every gate tab** (the `cancelled` upsert is still delivered) | R-11, AC-R-5, AC-R-25, REALTIME-Q6 |
| TC-RT-041 | UI+API | P1 | + | SEC-A on the gate does, in order: arrive `V-SCHED`; (TA marks Ready); admit with a pass; step out; mark returned (re-entry); (TA Ready); admit; exit. Another visit: arrive then Left before admit | `cause`: `arrived`, `ready_marked`, `admitted`, `stepped_out`, `arrived` (re-entry), `ready_marked`, `admitted`, `exited`; other visit `arrived`, `left_before_admit`. Each upsert has a **higher** `version` than the previous for that visit. TA gets `VisitDTO`, Security `GateVisitDTO`. `ready` is false after admit and after step-out | R-11, R-22 |
| TC-RT-042 | UI+API | P1 | + | TA: mark Ready, un-ready, mark a late visit No-show, undo no-show, pull a visit forward | `ready_marked`, `ready_cleared`, `no_show_confirmed`, `no_show_undone`, `pulled_forward`. Gate Ready queue and Expected tab follow <= 3 s | R-11 |
| TC-RT-043 | UI+API | P1 | + | Run the late-check job with `npm run qa:run-job -- late-check` on staging (or wait for its tick) for `V-LATE` | `visit.upsert{cause:"late_flagged"}` with `late:true` to TA and Security; Dashboard/gate show the LATE chip and the alert within 2 min of slot + grace (R12), the socket leg <= 3 s; `alert.created` (late) only to TA/Admin | R-11, R-16, R-29 |
| TC-RT-044 | UI+API | P1 | + | TA logs a contact note / call outcome on a visit. Then `GET /visits/:id` | `visit.upsert{cause:"contact_noted"}` to staff; `visit.version` in the frame equals the version returned by `GET` (version was bumped). Security's frame (if any) has no note text and no call outcome | AC-R-20, R-11 |
| TC-RT-045 | UI+API | P2 | + | Send an invite (Mailpit gets the mail) and resend; with dev help force a failure/bounce | Sent -> `cause:"invite_sent"`; delivered -> `cause:"invite_delivered"` (open screens refresh; no history row is written); failed/bounced/complaint -> `invite_failed`; TA row's invite chip changes live. Security's `GateVisitDTO` never contains invite status | R-11, R-9, AC-R-23, INVITES-Q9 |
| TC-RT-046 | UI+API | P2 | + | Admin corrects a visit's status/time (Admin correction screen) | `visit.upsert{cause:"corrected"}`, dashboard row and timings change live | R-11 |
| TC-RT-047 | UI+API | P1 | + | TA reschedules `V-SCHED` (today) to another date (D+2); watch `SOCK-TA` (today + subscribed D+2) and `SOCK-SEC` | Old visit: upsert `cause:"rescheduled"` on today's rooms (status rescheduled). New visit: upsert `cause:"created"` on D+2 room (TA subscribed only). Dashboard: old row shows Rescheduled today; viewing D+2 shows the new row. Security gets nothing about D+2 | AC-R-16, R-12 |
| TC-RT-048 | UI+API | P2 | + | Reschedule a today visit to a **later time today** | Two upserts on today's rooms: old `rescheduled`, new `created`; both visible on dashboard (the `rescheduled` row follows the status filter; `all` hides it); gate shows only the new one in Expected (the `rescheduled` row is removed from every gate tab) | R-12, AC-R-25, REALTIME-Q6 |
| TC-RT-049 | API | P2 | + | Look at `asOf` and `version` over many frames: waiting and inside visits (`waitSeconds`, inside time) and others | Visits with live durations carry `asOf` (server time, +05:30, close to the frame `ts`). For one visit, `version` never decreases across frames; `GET /visits/:id` version equals the latest frame | AC-R-20, R-22, R11 |
| TC-RT-050 | API | P1 | - | Make requests that fail: arrive with invalid status (409), PATCH with stale `If-Match` (412), validation error (422), unauthorised (403) | **No** `visit.upsert`, `counters.updated`, alert or pass event for failed requests (events come only after commit); data unchanged | R-10, §1 |
| TC-RT-051 | UI+API | P2 | C | Import `IMPORT-100`, then `IMPORT-500` (commit); `SOCK-TA` subscribed to the imported date; dashboard open | Every visit gets one `visit.upsert` (`created`); counters frames are debounced (count `counters.updated` per second: about 2 or fewer; ~1 per 500 ms); final counters equal `GET /dashboard/snapshot`; dashboard renders smoothly (rows appear in batches, UI not frozen); no duplicate rows | R-10, R-13, RT6, §8 |

---

## 4. Counters, passes, alerts, unscheduled, settings

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-060 | API | P1 | B | With `SOCK-TA` listening, fire 10 changes in about 100 ms (script/Postman Runner: Ready toggles on 10 different today visits) | At most 2 `counters.updated` for the date; the last one has the final counts (equal to `GET /dashboard/snapshot` counters) and `computedAt` strictly increasing across frames | AC-R-7, R-13 |
| TC-RT-061 | API | P1 | + | Change one visit: look at frames. Then create a visit for tomorrow (`SOCK-TA` not subscribed, then subscribed) | `counters.updated` carries `date`, `counters`, `passes` and arrives within about 700 ms of the REST commit. Counters for tomorrow are sent only to a socket subscribed to tomorrow; today's counters are not recomputed for a tomorrow change. Dashboard tiles never computed in the browser from rows (they match the API) | AC-R-5, R-13 |
| TC-RT-062 | UI+API | P1 | + | Admit a visit with pass 5; then exit with Pass returned; then exit another with Pass NOT returned | Each: `passes.updated` to **TA and Security** sockets with `passes.inUse`/`free`/`blocked` moved by the right amount and `changed` listing pass 5 (and the blocked one) with a `version`. Dashboard pill and gate "Passes free X of N" change <= 3 s. Holder shows only `visitId` + `candidateName` | AC-R-8, R-14 |
| TC-RT-063 | UI+API | P1 | + | Admin adds 3 pass numbers (Settings > Passes), removes one free pass, blocks then unblocks a pass | Add: one `passes.updated` with `changed` of 3 entries and `total` +3 (plus `counters.updated`). Block/unblock: `changed` shows state `blocked`/`free`. Gate picker and counter update live; Admin audit shows the actions | AC-R-8, R-14 |
| TC-RT-064 | UI | P1 | C | Gate has a Ready waiting visit open (Admit enabled). Make free passes 0 (admit others, or Admin lowers N), then free one again | Admit becomes disabled with "0 of N passes free" and the counter turns red as soon as `passes.updated` arrives (no `visit.upsert` is sent for the waiting visit, R-15); enabled again when a pass frees. Tapping Admit never succeeds while full (`POOL_FULL`) | R-15, hooks table, gate UX 13 |
| TC-RT-065 | UI+API | P2 | B | Admin lowers `passTotal` from 15 to 3 while 5 are inside, then back to 15 (E8) | `passes.updated` + `counters.updated` (+ `settings.updated`) on every change; dashboard pill reads in-use/total correctly (e.g. 5/3 handled without crash), gate derives pool full locally; after raising N, free count recovers | §8 (E8), R-15 |
| TC-RT-066 | UI+API | P1 | + | Security arrives a visit; TA-1 and TA-2 dashboards, `SOCK-TA`, `SOCK-SEC` all connected | `alert.created` (`visit_arrived`) reaches TA and Admin sockets **exactly once** each; `SOCK-SEC` gets no `alert.*`; badge unchanged for `visit_arrived` (no ack needed), toast + one sound. Same checks for walk-in (`unscheduled_arrival`) and exit with Pass NOT returned (`pass_not_returned`, not for `lost`) | AC-R-9, R-16 |
| TC-RT-067 | UI+API | P1 | C | An open ack-required alert is on both TA screens. TA-1 acknowledges; at the same moment TA-2 acknowledges | Every TA/Admin socket gets `alert.updated` with `acknowledgedAt`/`acknowledgedBy`; **no** second `alert.created`; both TA screens show the same state and badge count <= 3 s; no new toast or sound for the update. Both REST acks succeed, first ack wins | AC-R-9, R-16, D27 |
| TC-RT-068 | UI+API | P1 | + | Security records a walk-in (new phone). TA resolves it (link to visit / add as new visit / reject) | `unscheduled.upsert` (`pending_ta`) to `staff:{today}` (full) and `gate:{today}` (Security scope); TA strip and alert appear; Security's pending badge +1. After resolve: another `unscheduled.upsert` with a status **other than** `pending_ta` reaches Security and the row drops from the guard's pending list; counters refresh | AC-R-10, R-17 |
| TC-RT-069 | UI+API | P1 | + | Admin changes `graceMinutes` and `passTotal` in Settings; later an unrelated setting | Every TA/Admin **and** Security socket gets `settings.updated` carrying `PublicSettings` with the new `passTotal` and `graceMinutes`; gate counter shows the new N; dashboard re-reads grace values. The `settings` object has exactly `passTotal, graceMinutes, officeOpenTime, officeCloseTime, endOfDayTime, officeDays`: **no** `idleLockMinutes`, no retention/email/template/admin-only fields (Security sockets get the same object) | AC-R-11, R-18, REALTIME-Q2 |
| TC-RT-070 | UI+API | P2 | B | Admin saves Settings with no change (same values), then changes one value | The unchanged save: `200`, no `settings.updated`, no `counters.updated` on `SOCK-TA`/`SOCK-SEC`, no audit row, no version bump. The real change: one `settings.updated` | R-33, AC-R-11, R5 |

---

## 5. Latency (N1: visible within 3 s)

Method in 0.4. Record each of the 10 repetitions in a table (action time, frame time, visible time).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-080 | UI | P1 | + | Gate tablet (SEC-A) arrives a candidate; TA dashboard side by side. 10 times (use 10 scheduled visits) | Row to Waiting, Arrived/Waiting counters and alert badge/toast all visible **<= 3 s**; WS `visit.upsert` frame arrives <= 1 s after the REST response and `counters.updated` <= about 700 ms | N1, AC-R-5, R-29 |
| TC-RT-081 | UI | P1 | + | TA marks Ready / No-show / pull-forward; gate tablet watches. 10 times | Gate Ready queue, READY chip, tab counts update <= 3 s | N1, AC-R-5 |
| TC-RT-082 | UI | P1 | + | Admit on gate; watch TA pill (e.g. 11/15 -> 12/15) and a second guard's counter. Then fill to 15/15 | Pill, tiles and second tablet update <= 3 s; at 15/15 pill red "FULL" | N1, dashboard AC-5 |
| TC-RT-083 | UI | P2 | C | Realistic load: 8-10 TA/Admin tabs and 3 gate profiles open (about 13 sockets), 3 people performing actions continuously for 10 min | Every action visible on every screen <= 3 s; no screen stuck on "Reconnecting"; no duplicate or missing rows (compare a screen to `GET /dashboard/snapshot` at the end). The full 60-socket replay is developer-only (k6) | N1, N4, AC-R-19 |
| TC-RT-084 | UI | P3 | X | Throttle the **receiving** tab to Slow 3G, repeat TC-RT-080 | Record the times. Even if the socket is slow, staleness must stay near the 3 s cap thanks to polling; no error banner just for slowness; no broken layout | R-29, RT4 |

---

## 6. Ordering, stale data and resync

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-090 | UI+API | P1 | + | TA dashboard open. DevTools Network > Offline for 20 s. Meanwhile Security arrives 2 visits, admits 1, TA marks Ready on another. Go online | Reconnect, then `server.hello` is the first frame, then **one** `GET /dashboard/snapshot` starts within about 100 ms; table, counters and pass pill equal `GET /dashboard/snapshot`; chip returns to "Live"; no manual refresh | AC-R-15, AC-H-2, RT3, A8 |
| TC-RT-091 | UI+API | P1 | C | Block `*socket.io*`. Script changes one visit 5 times via REST (Ready on/off, notes, contact note) so `version` rises. Remove the block **while the script keeps changing** the visit every ~300 ms for 20 s; throttle Slow 3G for the first run | After the script stops, the row equals the server (`GET /visits/:id`: status, ready, version). During recovery the row never shows an older state replacing a newer one (watch for flicker back). Repeat on the gate tablet with a GateVisitDTO | AC-H-1, R-22, RT2, A8 |
| TC-RT-092 | UI | P1 | + | Make 10 offline/online cycles (2-5 s each) while someone changes data; then compare each list with counters | Every visit appears **once** (no duplicate rows, no ghost rows); tab/tile counts equal row counts and API counts; no repeated toasts | R-22, RT2, §8 |
| TC-RT-093 | UI+API | P2 | + | Over three reconnects (offline toggle, restart tab, block/unblock) read the frame order | On every connect the first event is `server.hello`, always before any data event; `locked:false` for a normal session | AC-R-2, R-26 |
| TC-RT-094 | UI+API | P1 | + | Ask dev to restart the backend (once with SIGTERM/graceful, once hard) while TA dashboard and gate are open and an action is typed but not sent | Chips show "Reconnecting..." after 3 s (staff offline banner, if REST also fails: "You are offline. Data may be out of date."; gate: "Offline: use paper log."); clients retry about every <= 3 s; after the server is back: `server.hello`, snapshot, correct state; **no logout**, session still valid; gate actions stay blocked until snapshot is refreshed, nothing is auto-replayed | AC-R-15, R-27, E11, gate AC-11 |
| TC-RT-095 | UI+API | P2 | - | While the socket is blocked, create an ack-required alert (e.g. Security walk-in). Unblock, then reload the page | Badge count is correct after resync (summary refetch). If alerts were raised while offline, the client shows **one** summary toast "N new alerts" and plays the sound **once** (never one toast/sound per missed alert). A page reload shows the badge only, no toast and no sound for alerts found in the snapshot | AC-H-3, coordination UX 19, REALTIME-Q13 |

---

## 7. Polling fallback, connectivity, sleep and wake

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-100 | UI | P1 | + | TA dashboard. Block `*socket.io*` (REST works). Security changes a visit. Watch the chip and Network (filter `snapshot`) | After 3 s chip "Reconnecting...", then "Updating every 3 s". Requests to `/dashboard/snapshot` every 3 s (+/-100 ms) with `If-None-Match`; `304` when nothing changed. The change appears <= about 3 s later without any blocking banner; row actions stay enabled | RT4, N1, dashboard AC-9/11, OF1 |
| TC-RT-101 | UI | P2 | + | Continue TC-RT-100: after a change the next poll returns 200 with a new ETag. Remove the block | Polling stops <= 1 s after reconnect; exactly one extra snapshot after `server.hello`; chip "Live"; changes after reconnect arrive via frames | RT4, AC-H-2 |
| TC-RT-102 | UI | P1 | + | SEC-A on `/gate`. Block `*socket.io*`, TA marks someone Ready, a second guard arrives someone | Gate chip amber "Reconnecting..." (non-blocking); `/gate/snapshot` polled every 3 s with `If-None-Match`; data <= 3 s old; Scan/search/actions still enabled and working | gate UX 20, RT4, TC-G-191 |
| TC-RT-103 | UI | P1 | - | Network > Offline for 10 s on (a) TA dashboard, (b) gate tablet. Then online | (a) Chip "Offline", banner "You are offline. Data may be out of date.", row actions disabled, last data still visible with "Last updated HH:mm:ss IST". (b) After 3 s banner "Offline: use paper log", Scan/search/all actions disabled. On recovery banner clears, snapshot is refetched **before** actions re-enable, gate shows the "Back online" info bar, **nothing typed offline is sent automatically** | OF1-OF4, gate AC-11, R-26, D32 |
| TC-RT-104 | UI | P2 | B | Toggle offline for 1 s, 2 s, 4 s, 10 s (gate and dashboard) | Under about 3 s: no blocking banner/flash on the gate; data catches up at reconnect. From 3 s: chip changes to "Reconnecting...". Banner only when REST also fails (staff) or offline >= 3 s (gate) | OF1, gate UX 20 |
| TC-RT-105 | UI | P3 | X | Block only `*transport=websocket*` (polling transport allowed) on dashboard and gate | Spec allows the polling transport as fallback (§7.1): data keeps arriving <= 3 s either way (socket on polling or snapshot poll), no error toast. Note which chip text appears | §7.1, RT4 |
| TC-RT-106 | UI | P1 | + | (a) Open dashboard, switch to another tab for 3 min while Security acts, return. (b) Real tablet: gate open, lock screen/sleep for 5 min, wake. (c) Airplane mode on then off | On return/wake/online: an **immediate** snapshot refetch (no wait for the poll), `server.hello` after reconnect, state correct, no replayed toasts/sounds. If the tablet slept longer than idle-lock minutes, LockScreen/PIN first (section 8), then current data | N1, §7.4 item 4, hooks edge cases |
| TC-RT-107 | UI | P3 | X | Ask a developer to stop `server.tick` for the client (keep the socket open) or drop frames with a proxy | After more than 25 s without `server.tick` the client forces a reconnect and resyncs (new `40/live` connect, `server.hello`); screen shows live again | RT5, AC-H-2 (services AC 6) |

---

## 8. Lock, revoke and session end

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-120 | UI+API | P1 | + | SEC-A on gate with a card and camera open; also connect `SOCK-SEC` with the **same session** (second socket). SEC-A taps Lock | Both sockets receive `session.locked{reason:"manual"}`, stay connected on `user:{id}` only (still `ping`/`tick`, **no** data frame afterwards). Gate: camera off, sheets closed, LockScreen. REST while locked: `423 SESSION_LOCKED` | AC-R-12, AC-R-21, R-23, hooks AC-7, REALTIME-Q1 |
| TC-RT-121 | UI | P1 | + | On the staging preset with idle lock 1 min (R11; `idleLockMinutes` is environment-only and not editable by Admin), SEC-A leaves the gate idle for 1 min (no touch). Also check Admin > Settings has no idle-lock field | LockScreen after the idle window; socket gets `session.locked` (reason `idle` if the server sweep locks, `manual` if the client idle timer calls lock) and stays connected on `user:{id}` only. `idleLockMinutes` is read from `GET /auth/me`; it never appears in a `settings.updated` frame | AC-R-12, R-23, R-18, hooks rule 7, REALTIME-Q2, ADMIN-Q11 |
| TC-RT-122 | API | P1 | C | `SOCK-SEC` connected; TA fires a burst of edits (script, every 100 ms for 30 s) while `POST /auth/lock` is called mid-burst | After the `session.locked` frame **no** `visit.upsert`, `passes.updated`, `settings.updated` or `unscheduled.upsert` ever arrives on that session (the socket stays connected, only `tick`/`day_changed` may arrive) | R-25, AC-R-12 |
| TC-RT-123 | UI | P1 | + | SEC-A locked. TA makes changes (arrive/Ready/pass changes) during the lock. SEC-A unlocks with PIN | After unlock the client re-opens its socket once, `server.hello{locked:false}`, snapshot shows all changes made during lock; no earlier action replayed; no toasts for them; chip "Live" | AC-R-12, hooks AC-7, gate AC-14 |
| TC-RT-124 | API | P2 | - | Lock the session (REST). Connect `SOCK-SEC` with that locked session's cookie + deviceId. Make data changes. Then unlock via `POST /auth/unlock` and re-open the socket | Locked connect: `server.hello{locked:true}`, joins `user:{id}` only; **no** data event for any change; REST data calls 423. The socket **stays connected** (no server disconnect, no reconnect loop; the chip does not flap). After unlock + re-open: `locked:false` and data events flow | AC-R-12, AC-R-21, R-4, REALTIME-Q1 |
| TC-RT-133 | API | P1 | S | TA and Admin sessions: call `POST /auth/lock` with each cookie; watch their sockets; leave a TA tab idle for 15 min on the idle-lock preset | TA/Admin never receive `session.locked`, never see `server.hello.locked:true`, and their screens never show a LockScreen (lock is Security-only); the REST lock call is rejected by auth, not honoured | R-32, AC-R-21, REALTIME-Q11 |
| TC-RT-134 | UI+API | P1 | S | Admin changes TA-1's role to Admin (and another user Admin -> TA) while their dashboards are open and their sockets connected | Each affected user's sockets get `session.revoked` with `reason:"role_changed"` and are disconnected within about 1 s; reconnect with the old cookie -> `UNAUTHENTICATED`; after logging in again the UI shows the new role's screens; other users' sockets are unaffected | AC-R-13, R-24, AUTH-Q14, USERS-Q10 |
| TC-RT-125 | UI | P1 | + | Guard A locks on Device 1; Guard B and TA stay on their screens | B's gate and TA dashboard keep receiving live data without interruption or toast | AC-R-12, R-23 |
| TC-RT-126 | UI | P2 | + | Same Security session in two tabs (same browser profile). Lock in tab 1; then unlock in tab 2. Repeat with Logout | The other tab shows LockScreen / login within about 1 s (cross-tab sync). Lock: both sockets stay connected on `user:{id}` only (no data frames); after unlock each tab re-opens one live socket (never more than 2 for the session). Logout: both sockets are revoked and disconnected | RT1, AU9, hooks AC-7 |
| TC-RT-127 | UI+API | P1 | + | TA is logged in on two tabs of one browser (one session). Log out in tab 1 | `session.revoked` to both sockets, both disconnected, both tabs go to the login screen with a message; **no** reconnect loop (one rejected handshake at most, `UNAUTHENTICATED`) | R-24, RT1, services connect_error rule |
| TC-RT-128 | UI+API | P1 | S | Admin deactivates TA-1 while TA-1's dashboard is open and `SOCK-TA` connected with TA-1's cookie | `session.revoked` then disconnect within about 1 s; dashboard returns to login with a clear message; old cookie reconnect -> `UNAUTHENTICATED` | AC-R-13, §8 |
| TC-RT-129 | UI+API | P1 | S | Admin resets TA-1's password and a guard's PIN while they have live screens | Same as TC-RT-128 for each user; `session.revoked.reason` = `admin_reset`; other users unaffected; audit shows `auth.session_revoked` (not logout) | AC-R-13, R1, R-24 |
| TC-RT-130 | UI+API | P1 | + | Shift change: Guard B logs in on Device 1 (the tablet SEC-A used), SEC-A's tab still open; also a `SOCK-SEC` with SEC-A's cookie | SEC-A's sockets get `session.revoked{reason:"superseded"}` and disconnect; the old tab shows a "signed out" message; B's socket works and shows no data of A's session; old cookie -> `UNAUTHENTICATED` | AC-R-13, E15, S10 |
| TC-RT-131 | UI | P3 | X | Use the staging short-session-TTL preset (R11) (or reach 8 h/12 h): keep a TA and a gate screen open | `session.revoked{reason:"expired"}` within the 30 s sweep after expiry (observer frame), disconnect, login screen; reconnect -> `UNAUTHENTICATED` | R-8, R-24 |
| TC-RT-132 | UI | P1 | S | After lock/revoke on the gate: press browser Back, reopen `/gate`, switch the guard | No names, phone digits or visit rows from the previous session flash or stay (caches purged before the overlay paints); next login starts with a clean screen. DevTools > Application: no visit data in localStorage/sessionStorage; the service worker never serves API or `/socket.io` responses | rules 6-7 (services), OF5, N6 |

---

## 9. Socket quota, multi-tab and multi-device

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-140 | UI | P1 | B | One TA login; open the dashboard in 5 tabs (same browser, one session). Make one change from another user | All 5 tabs show "Live" and update <= 3 s; DevTools shows one WS per tab | AC-R-3, R-5, RT1 |
| TC-RT-141 | API | P1 | B | Using one TA cookie: connect 5 sockets in Postman (counts all), then a 6th (or 4 Postman + 1 browser tab + 1 more) | 6th -> `connect_error` exactly `TOO_MANY_CONNECTIONS`; the first 5 keep receiving events. Open as the 6th browser tab: the client stops retrying and shows "Too many open tabs. Close others." (no reconnect loop); the other 5 tabs are unaffected | AC-R-3, R-5, REALTIME-Q4 |
| TC-RT-146 | UI+API | P2 | B | Rejected handshakes and polling transport: with 4 live sockets, make 10 rejected handshakes (bad Origin, bad cookie, 6th-socket attempts); then connect a 5th with `transports:["polling"]` and try a 6th | The rejected handshakes never consumed a slot: the 5th connects. The polling-transport socket counts: the 6th attempt -> `TOO_MANY_CONNECTIONS` | AC-R-24, R-5, REALTIME-Q9 |
| TC-RT-147 | UI | P2 | S | As TA open the app from a page whose Origin is not allowed (or Postman with bad Origin); separately make a subscribe fail (4th extra date) from the dashboard date switcher | `ORIGIN_NOT_ALLOWED`: a blocking error screen, no retry loop. Subscribe `ok:false`: a generic toast only; the dashboard stays usable and the current screen is not replaced | REALTIME-Q4, R-2, R-7 |
| TC-RT-142 | UI+API | P2 | B | Close one of the 5 sockets (close a tab, or kill network for more than about 10 s so ping times out); wait; connect a new one. Also reload one tab 10 times quickly, then check you can still reach 5 live tabs | A slot is released within **15 s** of the tab closing or the network dying (ping 5 s + timeout 5 s); the new connection then succeeds. Reloads do not leak sockets (still 5 possible) | R-5, AC-R-24, REALTIME-Q9 |
| TC-RT-143 | UI | P2 | + | Same TA user on Chrome and Edge (two sessions), 5 tabs in each | Each session has its own quota of 5; events reach all tabs of both sessions; logging out one browser does not disconnect the other | R-5, R-24 |
| TC-RT-144 | UI+API | P2 | + | Tab 1 on the dashboard of tomorrow (subscribed), tab 2 on today (same session) | Tab 1 gets tomorrow's and today's events as designed; tab 2 gets only today's; subscribe in tab 1 does not change tab 2's rooms; closing tab 1 sends `unsubscribe` and drops that room | R-7, RT1, dashboard §6 |
| TC-RT-145 | UI | P1 | C | Two gate tablets (SEC-A, SEC-B) and two TAs. Each acts in turn: arrive, Ready, admit, exit | Everyone sees everyone's changes <= 3 s, with identical rows, counters and pass counters; each action appears once with the right actor in history/audit | N1, R-11 |

---

## 10. Tick and day change

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-160 | API | P2 | B | Watch a connected socket for 35 s | At least 2 (in 25 s) and normally 3 `server.tick` frames at about 10 s spacing, each with `serverTime`; ticks continue during idle; ticks also for a socket of every role | AC-R-14, R-28 |
| TC-RT-161 | UI+API | P1 | + | Leave open across IST midnight (or use `qa:set-clock` on staging to move IST time to just before midnight, R11): TA dashboard with no `date` param, a dashboard **pinned** to an explicit date, the gate, and `SOCK-TA`/`SOCK-SEC`. Afterwards create a visit for the new day | Within about 10 s after midnight every socket gets `server.day_changed{today}`. Unpinned dashboard refetches the new day, resubscribes and shows a "New day" toast; pinned dashboard shows the "past day" banner; gate closes sheets/overlays and refetches with no yesterday data; the new day's visit events arrive **without** resubscribing or reload | AC-R-14, R-28, RT7, dashboard §6 |
| TC-RT-162 | API | P3 | X | `SOCK-TA` explicitly subscribed to yesterday before midnight, then midnight passes | After the change the auto room moved to the new day (today's events arrive); yesterday's explicit subscription still delivers events for yesterday's visits | R-28, §8 |

---

## 11. What the screens do with live events

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-170 | UI | P1 | + | Dashboard (today) open. Security arrives, admits, exits and steps out different candidates | Each row updates in place and briefly highlights (about 1.5 s) for arrive/admit/exit/step-out; Waiting and Inside timers start/stop; tiles and passes pill follow; no page refresh, no scroll jump | N1, dashboard AC-2/10 |
| TC-RT-171 | UI | P2 | + | Dashboard with a status filter and search active (e.g. status Waiting, search "sharma"), drawer open on one visit. Live changes move a row out of/into the filter; the open visit changes | Rows leave/enter according to the filter live; filters, scroll and focus keep their place; open drawer refreshes its data without closing | dashboard §6, RT2 |
| TC-RT-172 | UI+API | P2 | + | Dashboard on a **past** day, then a **future** day, watch WS and Network | Past: banner "Read-only: past day", no subscribe, no polling, no Actions column, Live chip hidden. Future: read-only, `subscribe` sent and live updates, `unsubscribe` on leaving | dashboard AC-10/13, R-7 |
| TC-RT-173 | UI | P2 | X | Set the tablet/PC clock 5 minutes wrong (or a different timezone) and open gate and dashboard; reconnect | Wait/inside timers are right (server `asOf` plus offset from `server.tick`), tick once per second; after a reconnect they stay right; IST date unaffected by device timezone | R-15, R11, AC-H-6 |
| TC-RT-174 | UI | P1 | + | Gate Ready queue: TA marks 3 visits Ready in a known order, un-readies one, pulls one forward, cancels one | Queue order and position numbers (Ready time, then slot) and tab counts update <= 3 s; cancelled/rescheduled rows disappear from every tab (REALTIME-Q6); a card open on that visit refreshes and its action is gone | N1, gate §6, TC-G-050/100/103 |
| TC-RT-175 | UI | P1 | C | SEC-A and SEC-B on gate. SEC-A records a walk-in; TA-1 resolves it; meanwhile a second walk-in is recorded by SEC-B | Both guards' pending badge/list update live (+1 each, resolved rows drop); TA strip "waiting Nm" shows both; no duplicates | AC-R-10, gate AC-13 |
| TC-RT-176 | UI | P1 | + | TA dashboard with bell. Generate alerts: Security arrive (`visit_arrived`), walk-in, late flag, pass not returned, two alerts within 1 s; later all passes in use for 15 min (`npm run qa:run-job -- passes-full` on staging; the alert must show within 2 min of the 15-minute threshold, R12) | Each `alert.created` gives one toast (auto-hide 6 s, critical 10 s), **one** sound (two alerts within 1 s share one), badge +1 **only** for ack-required alerts (`visit_arrived` does not change it). The pinned `passes_full` alert stays until acknowledged. No repeats | D17, D27, R-16, coordination AC-10/13/14, AC-H-3 |
| TC-RT-177 | UI | P2 | + | Sound edge cases: first load with no click (autoplay blocked); mute in the alerts panel; reload page; block audio file; disconnect/reconnect with open alerts | Hint "Sound off until you click" until the first click; mute persists after reload and never hides toast or badge; missing audio file: toast still shown; no sound for alerts found in the snapshot of a plain page load; after a reconnect with alerts missed while offline: one summary toast "N new alerts" and one sound (muted: toast only) | coordination UX 20, hooks rule 5, REALTIME-Q13 |
| TC-RT-178 | UI | P1 | C | Open alerts panel on TA-1 and TA-2. TA-1 acknowledges one alert, then "Acknowledge all". TA-2 also has the resolution dialog open for a walk-in that TA-1 resolves | TA-2's badge, list and "Acknowledged by TA-1, HH:mm" update <= 3 s with no new toast/sound; the open resolution dialog on TA-2 closes with "Already resolved by <TA-1 name>" | AC-R-9, coordination UX 18/21 |
| TC-RT-179 | UI | P2 | + | Admin changes grace minutes and pass total with a dashboard and a gate open | Dashboard tooltips use the new grace value; gate counter "of N" and picker follow; no reload needed | AC-R-11, dashboard §6 |
| TC-RT-180 | UI+API | P2 | + | Security arrives a visit so a `visit_arrived` alert appears on two TA screens; then Security admits that visit (repeat with another visit that exits / leaves) | `alert.updated` reaches every T/A socket when the visit is admitted or exits, and the `visit_arrived` alert is resolved on both screens <= 3 s with no new toast or sound; `SOCK-SEC` never receives it | R-16, AC-R-9, COORD-Q16 |

---

## 12. PII and data scope in live payloads (P1 area)

Use `SOCK-SEC` plus the real gate tablet. The listener must capture **every** frame for a full day scenario.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-190 | API | P1 | S | `SOCK-SEC` logs all events. Run a full-day scenario: create/edit/cancel/reschedule visits, send invites, arrive, Ready, admit, step-out, re-entry, exit, pass blocked/lost, walk-in + resolve, contact notes, Admin correction, settings change, alerts. Search the log (text search) for `@`, `email`, `notes`, `panelText`, `inviteStatus`, `alert`, `counters`, any 10-digit number, the key `phone` (not `phoneLast4`) | **No match** for any of them in any frame. Only event names in the Security column of 0.8 appear | AC-R-6, R-9, N6 |
| TC-RT-191 | API | P1 | S | For every `visit` object on `SOCK-SEC` compare its keys with the allowed list | Exactly: `id, version, visitDate, slotStart, status, source, late, ready, readyAt, candidateName, phoneLast4, requirementTitle, passNumber, arrivedAt, admittedAt, steppedOutAt, backEntered, waitSeconds, asOf, actions, admitBlockedReason` (plus `cause`, `ts` beside it). Any extra key (email, notes, invite, history, candidate id...) = bug | R-9, backend §6 GateVisitDTO |
| TC-RT-192 | API | P1 | S | Canary test with `V-CANARY` (email, phone, notes, panel text, contact-note text from 0.6): create, edit each field, send invite, log a call, arrive, admit, cancel. Search `SOCK-SEC` frames **and** the gate UI (all tabs, search, cards, sheets, passes holder) for `7731` and the canary email | Canary email/notes/panel/contact text appear **nowhere** for Security. Name "Canary Seven" and `phoneLast4` `7731` may appear (allowed). Full number `9000007731` never appears. `SOCK-TA` does show the staff fields (by design) | AC-R-6, R-9, N6 |
| TC-RT-193 | API | P1 | S | Security walk-in with phone `9000007731`: capture `unscheduled.upsert` on `SOCK-SEC`, `SOCK-TA`, and `passes.updated` holder objects | Staff frame has the full record; Security frame is Security scope only: the walk-in **name and phone exactly as the guard entered them** (the guard typed them), but no `email`/notes, no staff fields, no other dates, only `pending_ta`-relevant data. The no-full-phone rule applies to scheduled candidates only (`GateVisitDTO` shows `phoneLast4`). `holder` has only `visitId` and `candidateName` | AC-R-6, R-9, R-17, REALTIME-Q5 |
| TC-RT-194 | API | P1 | S | Cross-date: create a canary visit for tomorrow and yesterday; edit and cancel them; reschedule a today visit to tomorrow; `SOCK-SEC` tries `subscribe` for those dates (TC-RT-024) | Security receives **no** frame for those visits/dates. For the reschedule only the old today visit (status rescheduled, old date) may arrive, never the new date's content | R-9, R-12, §4.2 |
| TC-RT-195 | API | P1 | S | Inspect **every** `connect_error`, `ok:false` ack and `session.*` payload received in this file | Only fixed codes/reasons: `UNAUTHENTICATED`, `ORIGIN_NOT_ALLOWED`, `TOO_MANY_CONNECTIONS`, `FORBIDDEN`, `VALIDATION_ERROR`, `INVALID_DATE`, `SUBSCRIPTION_LIMIT`, `RATE_LIMITED`; session reasons from the list (`idle`, `manual`, `logout`, `deactivated`, `expired`, `superseded`, `admin_reset`, `role_changed`). No user ids of other users, no stack, no PII | N6, §4.1 |

---

## 13. Abuse and robustness

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-RT-210 | API | P1 | S | From `SOCK-SEC` and `SOCK-TA` emit unknown events and fake mutations: `arrive`, `admit`, `visit.update`, `join` (`staff:<today>`), `subscribe` with extra fields, `alert.ack`. Then `GET` the visits and passes via REST | All ignored: no ack error, no state change (REST data identical), no new room (Security gets no staff events after trying to `join`), connection stays up, no error text leaks | R-7, §4.1, §8 |
| TC-RT-211 | API | P2 | B | Send 19, then 20, then 21 and 30 `subscribe` messages within 10 s on one socket | Messages 1-20 in the window are handled (acks). Message 21 and beyond get an error ack `{ok:false, code:"RATE_LIMITED"}` (no room joined by them). Connection is not dropped; after the window passes messages work again | R-31, AC-R-22, REALTIME-Q12 |
| TC-RT-212 | API | P3 | B | Send a message of about 100,000 bytes and then 100,001+ bytes (large JSON string in `subscribe`) | The 100,001-byte message **closes that connection**; the client reconnects normally (`server.hello`, snapshot) and the 100,000-byte message is handled. Other users' sockets and the REST API are unaffected (`/api/health` 200) | §4.1, R-31, AC-R-22, REALTIME-Q12 |
| TC-RT-213 | API | P2 | S | As Security try to become staff: handshake `auth` with `{"role":"admin","deviceId":...}`, and a `subscribe` carrying `role` fields | Role always comes from the session: still receives only gate events; `FORBIDDEN` on subscribe | R-3, R-7 |
| TC-RT-214 | UI | P1 | S | Cross-site hijack: while logged in as TA, open a page served from another origin (different port/host) that runs `io("<app>/live", {withCredentials:true})` and logs events | Handshake rejected `ORIGIN_NOT_ALLOWED`; the foreign page receives no data | R-2, AC-R-1 |
| TC-RT-215 | API | P3 | X | Script 20 connect/disconnect cycles in 10 s with a valid cookie, then run normal UI actions | Server stays healthy (`/api/health` 200), normal screens keep updating <= 3 s; excess sockets beyond quota rejected cleanly | R-5, R-30 |

---

## 14. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Flaky tablet Wi-Fi."** Toggle offline/online in random 1-15 s intervals while two guards and two TAs act. Hunt for stale rows, duplicate rows, rows jumping back, counters that disagree with rows, stuck "Reconnecting".
2. **"Race with the lock."** Lock/unlock/log out/switch guard while others hammer the system. Look for any data arriving after lock, a wrong user's data after a switch, or a lost unlock.
3. **"Spy on the wire."** As Security, watch every frame during a whole simulated day with Postman and the tablet. Look for any field or event a guard must not see (email, notes, other days, alerts, full phone).
4. **"Date room games."** As TA subscribe/unsubscribe dates, reschedule across dates, work around midnight, change the dashboard date rapidly. Look for events for the wrong date, missing events after a date switch, leaked subscriptions.
5. **"Many tabs, many sessions."** Open tabs and browsers beyond the quota, close/reload in odd orders, log in from two places. Look for stuck quota, reconnect loops, wrong "signed out" messages.
6. **"Burst."** Imports, scripted Ready toggles, five people clicking at once. Watch the UI for freezes, duplicates, counter flicker, and final consistency with the API.
7. **"Time travel."** Sleep/wake a tablet, change the device clock and timezone, leave screens open overnight. Watch timers, day change, snapshot refresh, lock behaviour.
8. **"Alert fatigue."** Produce alerts in bursts, with muted/unmuted sound, across two TA screens and reconnects. Look for repeated sounds/toasts, wrong badge counts, acks that do not sync.

---

## 15. Traceability (backend acceptance -> test cases)

| Spec | Test cases |
|---|---|
| AC-R-1 | TC-RT-002..006, 214 |
| AC-R-2 | TC-RT-001, 020, 021, 093 |
| AC-R-3 | TC-RT-140..142 |
| AC-R-4 | TC-RT-023..029 |
| AC-R-5 | TC-RT-040, 061, 080, 081 |
| AC-R-6 | TC-RT-021, 190..193 |
| AC-R-7 | TC-RT-060, 051 |
| AC-R-8 | TC-RT-062, 063 |
| AC-R-9 | TC-RT-066, 067, 178 |
| AC-R-10 | TC-RT-068, 175 |
| AC-R-11 | TC-RT-069, 070, 179 |
| AC-R-12 | TC-RT-022, 120..126 |
| AC-R-13 | TC-RT-127..130, 134 |
| AC-R-14 | TC-RT-160..162 |
| AC-R-15 | TC-RT-090, 094 |
| AC-R-16 | TC-RT-047 |
| AC-R-17 | developer-only (injected listener error); QA sees only "failed requests emit nothing" in TC-RT-050 |
| AC-R-18 | developer-only (layering lint) |
| AC-R-19 | developer-only (k6, 60 sockets, CPU < 50 %); QA approximation TC-RT-083 |
| AC-R-20 | TC-RT-044, 049 |
| AC-R-21 | TC-RT-124, 133 (also 120, 126) |
| AC-R-22 | TC-RT-211, 212 |
| AC-R-23 | TC-RT-045 |
| AC-R-24 | TC-RT-142, 146 |
| AC-R-25 | TC-RT-040, 048, 174 |
| AC-R-26 | TC-RT-004 |
| Rules R-1..R-33 | R-1/2/3 TC-RT-001..007; R-4 TC-RT-124; R-5 TC-RT-140..143, 146; R-6 TC-RT-001; R-7 TC-RT-023..029, 147; R-8 TC-RT-131; R-9 TC-RT-190..195; R-10 TC-RT-050; R-11/12 TC-RT-040..048; R-13 TC-RT-060..061; R-14 TC-RT-062..063; R-15 TC-RT-064..065; R-16 TC-RT-066..067, 176, 180; R-17 TC-RT-068; R-18 TC-RT-069..070; R-19 no socket output (nothing to test); R-20 developer-only; R-21/22 TC-RT-049, 090..092; R-23/24/25 TC-RT-120..134; R-26 TC-RT-090, 093; R-31 TC-RT-211..212; R-32 TC-RT-133; R-33 TC-RT-070; R-27 TC-RT-094; R-28 TC-RT-160..162; R-29 TC-RT-080..084; R-30 developer-only (capacity), see TC-RT-083 |
| Test SPEC A7, A8, N1 | A7 TC-RT-080..081; A8 TC-RT-090..092; N1 section 5 |
| Frontend (hooks AC 1-8, services AC 6/10, RT1..RT7, OF1..OF4) | AC-H-1 TC-RT-091 (client unit tests also cover out-of-order); AC-H-2 TC-RT-090, 100..101; AC-H-3 TC-RT-095, 176..177; AC-H-4 TC-RT-121; AC-H-5 TC-RT-103..104; AC-H-6 TC-RT-173; AC-H-7 TC-RT-120, 123; AC-H-8 developer-only; RT1 TC-RT-126..127, 140; RT2 TC-RT-091..092; RT3 TC-RT-090; RT4 TC-RT-100..102; RT5 TC-RT-107; RT6 TC-RT-051; RT7 TC-RT-161; OF1-OF4 TC-RT-103..104 |
| Dashboard AC 2, 5, 9, 10, 11, 13, 16 | TC-RT-170, 082, 100, 172; AC 16 (patch via `patchVisitCaches`) developer-only |
| Gate AC 11, 14 | TC-RT-103, 123 |
| Coordination AC 10, 13, 14, 18-21 | TC-RT-176..178 |
| Edge cases | E11 TC-RT-094, 103; E15 TC-RT-130; server restart TC-RT-094; bulk import TC-RT-051; reschedule across dates TC-RT-047; midnight TC-RT-161..162; deactivated user TC-RT-128; admin lowers N TC-RT-065; clock skew TC-RT-173; empty rooms/unknown event TC-RT-210 |

---

## 16. Resolved decisions

All open questions of this module are answered in `product-decisions.md` section 12 (and global rules R5, R8, R11, R12 in section 1). The decisions are final; the cases above already use them.

| ID | Decision | Affected cases |
|---|---|---|
| REALTIME-Q1 | A locked session that reconnects gets `server.hello{locked:true}`, joins only `user:{id}` and **stays connected** (realtime R-4/R-23 win; root §7.1 is corrected). The server does not disconnect a locked session | TC-RT-120, 122, 124, 126 |
| REALTIME-Q2 | Public settings carry `passTotal`, `graceMinutes`, office open/close/EOD times and `officeDays`. **Not** `idleLockMinutes` (only from `GET /auth/me`); Security gets the same payload | TC-RT-069, 070, 121 |
| REALTIME-Q3 | Today's room is automatic and free; up to 3 extra distinct dates; duplicate subscribe is a no-op `ok:true`; date outside today ± 366 days -> `INVALID_DATE`; 4th extra date -> `SUBSCRIPTION_LIMIT`; unsubscribing today is a no-op | TC-RT-026, 027, 029 |
| REALTIME-Q4 | `TOO_MANY_CONNECTIONS` -> "Too many open tabs. Close others." and stop retrying; `ORIGIN_NOT_ALLOWED` -> blocking error screen; subscribe `ok:false` -> generic toast, screen stays | TC-RT-141, 147 |
| REALTIME-Q5 | Security walk-in view shows the name and phone as entered; the no-full-phone rule covers scheduled candidates only (AC-R-6 reworded) | TC-RT-193, 190, 192 |
| REALTIME-Q6 | A `visit.upsert` with status `cancelled`/`rescheduled` removes the row from every gate tab; on the dashboard it follows the status filter (`all` hides it) | TC-RT-040, 048, 174 |
| REALTIME-Q7 | Per R8: `X-Device-Id` / handshake `deviceId` format `^[A-Za-z0-9-]{8,64}$` (UUID fits); required for Security; malformed is ignored for TA/Admin | TC-RT-004 |
| REALTIME-Q8 | One copy set: chip **Live** / **Reconnecting...** / **Updating every 3 s** / **Offline**; staff banner "You are offline. Data may be out of date."; gate banner "Offline: use paper log." | TC-RT-094, 100, 102, 103, 104 |
| REALTIME-Q9 | A slot is freed within 15 s of a tab closing or the network dying; rejected handshakes do not count; a connected polling socket counts | TC-RT-141, 142, 146 |
| REALTIME-Q10 | Per R11: QA staging tooling (`qa:run-job`, `qa:seed`, idle-lock 1 min and short-TTL presets, `qa:set-clock`), never production | TC-RT-043, 107, 121, 131, 161, 176 |
| REALTIME-Q11 | Lock is Security-only; TA/Admin sessions have no lock | TC-RT-133, 122, 125 |
| REALTIME-Q12 | A message over 20 per 10 s gets error ack `{ok:false, code:"RATE_LIMITED"}`; an oversized message closes the connection and the client reconnects normally | TC-RT-211, 212 |
| REALTIME-Q13 | On resync, if alerts were raised while offline: one summary toast ("N new alerts") and the sound once | TC-RT-095, 177 |

Related decisions from other modules applied here: INVITES-Q9 (`invite_delivered` cause, TC-RT-045), AUTH-Q14 / USERS-Q10 (role change revokes sessions, reason `role_changed`, TC-RT-134), R5 (no-op save emits nothing, TC-RT-070), COORD-Q16 (`visit_arrived` auto-resolve, TC-RT-180), R12 (job-driven results within 2 minutes, TC-RT-043, 176).

---

## 17. Not covered here (belongs to other files)

Gate actions and rules (`gate/test-cases.md`), alert content and ack rules (`coordination`), idle-lock/login rules themselves (`auth`), counters arithmetic (`reporting`), jobs that raise alerts (`jobs`). This file only checks that their results arrive live, to the right people, in the right shape and order.
