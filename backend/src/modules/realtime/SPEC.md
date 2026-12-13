# realtime — Module Specification

Conforms to `backend/SPEC.md` (root §7 is the wire contract; this file specifies how the server honours it). Rule IDs `R-n`, acceptance IDs `AC-R-n`.

## 1. Purpose

**Layer L6, leaf module.** `realtime` hosts the Socket.IO gateway (namespace `/live`, path `/socket.io`) and is the **only** place that talks to Socket.IO. It:

* authenticates sockets from the `ivm_sid` session cookie and assigns rooms by role/date,
* translates after-commit **domain events** (root §9) into **socket events** (root §7.2) with role-appropriate payloads,
* keeps clients correct through version-ordered payloads and a REST-snapshot resync (S13),
* emits `server.hello`, `server.tick`, `server.day_changed`, `session.locked`, `session.revoked`,
* meets N1 (≤ 3 s visible latency).

It never mutates domain data, never emits domain events, and has no REST endpoints. Single instance (D29); room naming is Redis-adapter-ready.

## 2. Requirements traced

| ID | Covered by |
|---|---|
| N1 (≤3 s), §7.1–7.4 of root | R-1..R-30 |
| D17 (live dashboard, in-app alerts), F-T7 | R-14..R-17 |
| D27 (alert state shared, sound once) | R-16 |
| D28 (cookie auth, 10 min auto-lock), S10, S11 | R-3..R-8, R-23..R-25 |
| D29 (Socket.IO single instance), S13 | R-1, R-26..R-29 |
| D32 (offline banner is client side), N5 | R-27 |
| N6 (server-side RBAC; no PII leak to gate rooms) | R-9, R-10 |
| N4 (30 users) | R-30 |
| §7.1 of requirements (dashboard/gate live) | §5 |

## 3. Planned files

| File | Role |
|---|---|
| `realtime.module.ts` | Wiring; imports `ReportingModule` (live read facade, counters), `AuthModule` (session validation) |
| `gateway/live.gateway.ts` | `@WebSocketGateway({namespace:'/live', path:'/socket.io', cors})`; connection, rooms, `subscribe/unsubscribe` |
| `gateway/socket-auth.middleware.ts` | Cookie parse, origin check, session validation, socket quota |
| `gateway/room-names.ts` | `staffRoom(date)`, `gateRoom(date)`, `STAFF_ALL`, `GATE_ALL`, `userRoom(id)` |
| `services/session-cache.service.ts` | In-memory `sessionId → {userId, role, expiresAt, lockedAt}`; invalidated by `session.*` events |
| `services/emitter.service.ts` | Typed `emitTo(room, event, data)` adding `ts`; skips empty rooms |
| `services/counters-debouncer.service.ts` | Per-date trailing debounce → `counters.updated` |
| `services/clock-ticker.service.ts` | `server.tick` every 10 s and day-change detection |
| `listeners/visit.listener.ts` | `visit.*`, `invite.status_changed` → `visit.upsert` |
| `listeners/pass.listener.ts` | `pass.*` → `passes.updated` |
| `listeners/alert.listener.ts` | `alert.*` → `alert.created/updated` |
| `listeners/unscheduled.listener.ts` | `unscheduled.*` → `unscheduled.upsert` |
| `listeners/settings.listener.ts`, `session.listener.ts` | `settings.updated`, `session.locked/revoked` |
| `dto/live-events.ts` | Zod/TS types of every payload (shared with frontend contract tests) |
| `*.spec.ts` | Unit; e2e in `backend/test/realtime/` with `socket.io-client` |

## 4. Data / API contracts

No tables. No REST. Reads only through `reporting.LiveReadService` (the sanctioned DTO facade, R4; it composes `VisitsQueryService`, `PassQueryService`, the pure `toGateVisitDto` mapper, `AlertsService` mappers and `DashboardQueryService.counters`; gate's `GateQueryService` is internal to gate and never used here, L9) and `SettingsService.get()`. Never reads Prisma directly.

### 4.1 Connection contract

| Item | Value |
|---|---|
| URL | same origin, path `/socket.io`, namespace `/live`; transports `["websocket","polling"]` |
| Server options | `pingInterval=5000`, `pingTimeout=5000`, `connectionStateRecovery` **disabled**, `maxHttpBufferSize=100_000`, `cors.origin = CORS_ORIGINS`, `credentials=true` |
| Auth | Session cookie `ivm_sid` in the handshake `Cookie` header; no credential or token in query/auth payload. The only handshake `auth` payload field is `deviceId` (browsers cannot set custom headers on a WebSocket) |
| Handshake errors (`connect_error.message`) | `UNAUTHENTICATED` (missing/invalid/expired/revoked), `ORIGIN_NOT_ALLOWED`, `TOO_MANY_CONNECTIONS` |
| Client→server messages | `subscribe {date}` (T/A) → ack `{ok:true, date, serverTime}` or `{ok:false, code}`; `unsubscribe {date}` → ack `{ok:true}`. Anything else is ignored (no mutations over sockets) |

### 4.2 Rooms (root §7.1)

| Room | Members | Joined |
|---|---|---|
| `staff:{YYYY-MM-DD}` | T, A | auto: today's date; extra dates via `subscribe` |
| `gate:{YYYY-MM-DD}` | S | auto: today only |
| `staff:all` / `gate:all` | T,A / S | auto |
| `user:{userId}` | that user | auto, all roles, even when locked |

### 4.3 Server → client events (payloads are flat: `{ts, …data}`, `ts` = ISO with `+05:30`)

| Event | Rooms | Fields | Entity ordering key |
|---|---|---|---|
| `server.hello` | the socket | `serverTime, user{id,role}, today, locked: boolean` (R12) | — |
| `server.tick` | namespace | `serverTime` | — |
| `server.day_changed` | namespace | `today` | — |
| `visit.upsert` | `staff:{d}` ← `VisitDTO`; `gate:{d}` ← `GateVisitDTO` | `visit, cause: VisitEventType`. DTOs carrying live durations include `asOf` (server time, R11) | `visit.version` (apply iff `≥`) |
| `counters.updated` | `staff:{d}` | `date, counters, passes` | `counters.computedAt` |
| `passes.updated` | `staff:all`, `gate:all` | `passes: PassSummary, changed: PassDTO[]` | `changed[].version` per pass; summary by `ts` |
| `alert.created` / `alert.updated` | `staff:all` | `alert: AlertDTO` | `alert.version` |
| `unscheduled.upsert` | `staff:{d}` (full), `gate:{d}` (S scope) | `unscheduled: UnscheduledArrivalDTO` | `unscheduled.version` |
| `settings.updated` | `staff:all`, `gate:all` | `settings: PublicSettings` (shape of `GET /settings/public`) | `ts` |
| `session.locked` | sockets of that session (found via `user:{id}`); the server then disconnects them (R12) | `reason: "idle"\|"manual"` | — |
| `session.revoked` | sockets of that session | `reason` | — |

## 5. Business rules

**Connection and auth**

* **R-1.** Namespace/path/options exactly as §4.1. One gateway instance; no sticky-session or adapter logic.
* **R-2 (origin).** `allowRequest` rejects handshakes whose `Origin` is present and not in `CORS_ORIGINS` (cross-site WebSocket hijacking) with `ORIGIN_NOT_ALLOWED`.
* **R-3 (cookie auth).** Parse `ivm_sid` (name from `COOKIE_NAME`), call `SessionService.validate(rawToken)`; invalid, expired, revoked, or user deactivated ⇒ `UNAUTHENTICATED` and no socket. `socket.data` = `{sessionId, userId, role, deviceId, expiresAt}` (`deviceId` from the Socket.IO handshake `auth` payload `{deviceId}`, same format as `X-Device-Id`: 8–64 chars `[A-Za-z0-9-]`; browsers cannot set custom headers on a WebSocket, plan decision 2). A Security session must match that `deviceId` (as it must match `X-Device-Id` on every REST request, R12): missing or mismatching device ⇒ `UNAUTHENTICATED`; optional for T/A.
* **R-4 (locked session).** A session with `lockedAt` set connects but joins **only** `user:{id}` (root §10.1: locked sessions are not in data rooms); `server.hello.locked=true`. After `POST /auth/unlock` the client reconnects the socket (R12), which re-evaluates the handshake and joins the data rooms. (No server-side "unlocked" event exists in root §9.) `server.hello.locked` is `true` only on such a locked connection.
* **R-5 (quota).** Max 5 concurrent sockets per `sessionId` (R12); the 6th is rejected `TOO_MANY_CONNECTIONS`.
* **R-6.** On connect: join rooms by role (§4.2), then emit `server.hello` with `today` = IST date from `Clock`.
* **R-7 (subscribe).** Role T/A only; `date` valid `YYYY-MM-DD`; at most 3 extra subscribed dates per socket (R12); ack contains `serverTime` as the snapshot cursor (client then fetches `GET /dashboard/snapshot?date=`). Security ⇒ ack `{ok:false, code:"FORBIDDEN"}`, no room joined. Invalid date ⇒ `{ok:false, code:"VALIDATION_ERROR"}`. Per-socket rate limit 20 messages / 10 s, excess ignored.
* **R-8 (expiry).** A 30 s sweep disconnects sockets whose `expiresAt` has passed after emitting `session.revoked{reason:"expired"}`. Session cache entries are invalidated on `session.locked/revoked`; no per-event DB lookup.

**Payload scope**

* **R-9 (no PII to gate).** Gate rooms receive only `GateVisitDTO` (name, `phoneLast4`, no email/notes/invite status), `UnscheduledArrivalDTO` in Security scope, `PassSummary/PassDTO`, `PublicSettings`. `staff:*` and alert events never reach Security sockets. The two DTO families are built by separate mappers; an e2e test walks every event received by a Security socket and asserts the absence of `email`, `notes`, `phone` (full), `inviteStatus`, `alert`.
* **R-10.** DTOs are built **after commit** by re-reading the entity by id (events carry ids, root §9), so payloads always show latest committed state. A micro-batch window of 25 ms loads all ids of pending events in one `findMany`; emission order equals event order.

**Domain event → socket event mapping**

* **R-11 (visit events).** For each of `visit.created`, `visit.updated`, `visit.arrived`, `visit.admitted`, `visit.stepped_out`, `visit.exited`, `visit.left_before_admit`, `visit.ready_changed`, `visit.late_flagged`, `visit.no_show_confirmed`, `visit.no_show_undone`, `visit.pulled_forward`, `visit.cancelled`, `visit.corrected`, `visit.contact_noted{visitId,visitDate,version}` (R1; the contact-note POST bumps `Visit.version`), `invite.status_changed`: emit `visit.upsert` to `staff:{visitDate}` and `gate:{visitDate}` (only if the room has members). `cause`: `created`, `updated`, `arrived`, `admitted`, `stepped_out`, `exited`, `left_before_admit`, `late_flagged`, `no_show_confirmed`, `no_show_undone`, `pulled_forward`, `cancelled`, `corrected`, `contact_noted`; `ready_changed` ⇒ `ready_marked` or `ready_cleared` by the `ready` value; `invite.status_changed` ⇒ `invite_sent` (sent/delivered) or `invite_failed` (failed/bounced/complaint), else `updated`.
* **R-12 (reschedule).** `visit.rescheduled{oldVisitId,newVisitId,oldDate,newDate}` ⇒ two upserts: old visit to `staff:{oldDate}`/`gate:{oldDate}` (cause `rescheduled`), new visit to `staff:{newDate}`/`gate:{newDate}` (cause `created`).
* **R-13 (counters).** Any visit event, `pass.pool_changed`, `unscheduled.recorded/resolved`, `settings.updated` marks date `d` dirty (visit date; for pool/settings: today). `counters.updated` is emitted to `staff:{d}` with trailing debounce 200 ms and max wait 500 ms (root §7.3), computed at flush via `DashboardQueryService.counters(d)`; only when the room has members; `passes` = current `PassSummary`.
* **R-14 (passes).** `pass.state_changed` events of one flush are collected into `changed: PassDTO[]` (current DTOs, de-duplicated by number); `pass.pool_changed{summary}` triggers one `passes.updated{passes, changed}` to `staff:all` and `gate:all`. Admin `syncPassNumbers` produces the same pair of events.
* **R-15 (gate-side derived state).** `admitBlockedReason` inside a `visit.upsert` is a snapshot at emit time. The server does **not** re-emit all waiting visits when the pool frees or fills; clients derive `pool_full` from the latest `passes.updated` (`passes.free==0`) and render live durations from the DTO's `asOf` plus a local clock offset taken from `server.tick` (R11).
* **R-16 (alerts).** `alert.created` ⇒ `alert.created{alert}` to `staff:all` (client: sound once, toast auto-hide, badge by `requiresAck ∧ unacked`); `alert.updated` ⇒ `alert.updated{alert}` (ack by anyone or system resolve). Never repeated by the server (D27).
* **R-17 (unscheduled).** `unscheduled.recorded` and `unscheduled.resolved` ⇒ `unscheduled.upsert` to `staff:{d}` and `gate:{d}`. The gate room also receives the upsert when status leaves `pending_ta`, so Security's pending list drops it (clients display `pending_ta` only).
* **R-18 (settings).** `settings.updated` ⇒ `settings.updated{settings: PublicSettings}` (built from `SettingsService.get()`; includes `passTotal`, `graceMinutes`, hours, `idleLockMinutes`).
* **R-19 (events with no socket output).** `visit.arrived` also drives the alert listener in `coordination`, not realtime; `retention.completed`, `user.deactivated` and `user.credential_reset` (auth turns them into `session.revoked`, R1) produce nothing here.
* **R-20.** Listener errors are caught and logged with `eventId`; a failed emit never propagates to the emitter (root §1.4). Delivery is at-most-once; recovery is by resync (R-26).

**Ordering and idempotency**

* **R-21.** Events are processed FIFO per process; each upsert contains the latest committed row at emit time, so a later-emitted payload is never older than an earlier one for the same entity.
* **R-22.** Clients apply `visit.upsert` iff `incoming.version ≥ cached.version` (`≥` so that derived changes without a row write, e.g. `waitSeconds` via a fresh `asOf`, still apply; `lastContactOutcome` changes now bump `version`, R1); `alert.*` iff `version ≥`; `counters.updated` iff `computedAt` newer; `passes.updated` per pass iff `version ≥` and the summary iff `ts ≥` last applied; `unscheduled.upsert` iff `version ≥`. These rules are mirrored in the shared `dto/live-events.ts` docs.

**Sessions**

* **R-23 (`session.locked`).** On domain `session.locked{userId,sessionId,reason}`: find sockets with that `sessionId` (via `user:{id}`), emit `session.locked{reason}` (`idle` from the auth sweep, `manual` from `POST /auth/lock`, which the client idle timer calls), then remove them from every `staff:*`, `gate:*`, `*:all` room and **disconnect them** (R12); the client reconnects after unlock (a reconnect while still locked connects to `user:{id}` only, `server.hello.locked=true`). Other sessions of the same user are untouched.
* **R-24 (`session.revoked`).** On `session.revoked{userId,sessionId,reason}` (logout, deactivated, superseded S10, admin_reset, expired; `admin_reset` is the reason when auth revokes on `user.credential_reset`, R1): emit `session.revoked{reason}` to those sockets, wait for flush (≤ 100 ms), `disconnect(true)`. Reconnect attempts then fail with `UNAUTHENTICATED`.
* **R-25.** Cache invalidation for R-23/R-24 occurs **before** emitting, so no data event can be sent to a locked/revoked session after the notification.

**Liveness, day change, resync (S13)**

* **R-26 (resync contract).** Server provides: `server.hello` first on every connect; the REST snapshots (`/dashboard/snapshot`, `/gate/snapshot`) as the state source; per-entity versions (R-22). No replay buffer, no `connectionStateRecovery`. Client behaviour that the server relies on: snapshot fetch on every (re)connect (buffer events during fetch, apply newer), 3 s `If-None-Match` polling while disconnected, refetch on tab visibility/online, forced reconnect if no `server.tick` for > 25 s (root §7.4).
* **R-27.** Server shutdown (SIGTERM, graceful) closes the gateway after draining; clients reconnect within ≤ 3 s (`reconnectionDelayMax=3000`) and resync. The offline/paper banner is client-side (D32).
* **R-28 (tick, day change).** `server.tick{serverTime}` every 10 s via one interval. The same timer compares IST date with the last seen date; on change emit `server.day_changed{today}` and move each socket's **auto-joined** date room (`staff:{old}`→`staff:{new}`, `gate:{old}`→`gate:{new}`); explicit `subscribe` dates are left alone. Maximum delay ≤ 10 s after IST midnight.
* **R-29 (latency, N1).** Budget: commit → socket emit ≤ 1 s p99 (target < 100 ms), network ≤ 1 s, margin ≥ 1 s. Counters debounce ≤ 500 ms. Each emit logs `fanout_ms = now − event.occurredAt`; p99 > 1 s raises a log warning. Combined with R-26 the maximum staleness is ≈ 3 s even with the socket down.
* **R-30 (capacity).** Designed for 30 concurrent users ≈ 60 sockets: `fetchSockets()` is avoided on hot paths; room size is read from the adapter map to skip empty rooms; DTO builds are shared between rooms of the same event.

## 6. Events

| Direction | Event | Output |
|---|---|---|
| Consumes | `visit.created/updated/rescheduled/cancelled/late_flagged/arrived/ready_changed/admitted/stepped_out/exited/left_before_admit/no_show_*/pulled_forward/corrected`, `visit.contact_noted{visitId,visitDate,version}`, `invite.status_changed` | `visit.upsert`, `counters.updated` |
| Consumes | `pass.state_changed`, `pass.pool_changed` | `passes.updated`, `counters.updated` |
| Consumes | `alert.created`, `alert.updated` | `alert.created`, `alert.updated` |
| Consumes | `unscheduled.recorded`, `unscheduled.resolved` | `unscheduled.upsert`, `counters.updated` |
| Consumes | `settings.updated` | `settings.updated`, `counters.updated` |
| Consumes | `session.locked`, `session.revoked` | same-named socket events + disconnect (both; R12), room removal |
| Emits (domain) | none | leaf module |
| Emits (socket) | table §4.3 | |

## 7. Dependencies

Allowed: `common` (`Clock`, `EventBus` listeners, `RequestContext` not used), `config` (`SettingsService`, env), `auth` (`SessionService.validate`, event classes), `reporting` (`DashboardQueryService.counters`, `LiveReadService`). Forbidden: direct imports of `scheduling`, `gate`, `coordination`, `invites`, `admin`, `database`/Prisma. Nothing imports `realtime`.

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| E11 | Gate network drops | Client resync (R-26); stale gate screens show offline banner (client) |
| E15 | Shift change on shared device | Login supersedes previous session on the device (S10) ⇒ `session.revoked{superseded}` to the old socket, which disconnects |
| — | Server restart mid-day | Clients reconnect, snapshot replaces state; no event lost matters |
| — | Event emitted before client's snapshot response arrives | Client buffers and applies by version (R-22) |
| — | Two events for one visit in the same ms | Both upserts carry the latest row; second is a no-op for clients (`version ≥`) |
| — | Reschedule across dates | Two upserts (R-12); old date shows `rescheduled` |
| — | TA subscribed to yesterday while midnight passes | Auto today-room moves; explicit yesterday subscription stays |
| — | Locked Security socket | Receives `session.locked` and is disconnected (R-23, R12); a reconnect while locked gets only `user:{id}` (R-4); client reconnects after unlock |
| — | Deactivated user with open sockets | `user.deactivated` ⇒ auth revokes ⇒ `session.revoked` ⇒ disconnect ≤ 1 s |
| — | Bulk import of 500 visits | 500 `visit.created` ⇒ batched DTO build (R-10), ≤ 1 debounced `counters.updated` per 500 ms |
| — | Admin lowers N (E8) | `passes.updated` + `counters.updated`; gate clients derive `pool_full` locally (R-15) |
| — | Empty room | Emit skipped, DTO not built |
| — | Clock skew in a client | `server.tick.serverTime` and DTO `asOf` let the client compute the offset for live durations |
| — | Frontend calls an unknown socket event | Ignored, no error leaked |

## 9. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-R-1 | Given no cookie / expired / revoked cookie, When connecting to `/live`, Then `connect_error` message `UNAUTHENTICATED`; with a foreign `Origin` ⇒ `ORIGIN_NOT_ALLOWED`; a Security session with a missing or different handshake `auth.deviceId` ⇒ `UNAUTHENTICATED`. |
| AC-R-2 | Given TA, Admin, Security valid sessions, When connected, Then each receives `server.hello` first with correct `user.role` and `today`; rooms are `staff:{today}`+`staff:all` for T/A and `gate:{today}`+`gate:all` for S, plus `user:{id}`. |
| AC-R-3 | Given 6 sockets with one session, Then the 6th is rejected `TOO_MANY_CONNECTIONS`. |
| AC-R-4 | Given TA `subscribe {date:"2026-12-13"}`, Then ack `ok:true` with `serverTime` and the socket receives that date's visit upserts; a 4th extra date ⇒ `ok:false`; Security subscribe ⇒ `ok:false, FORBIDDEN` and no room joined. |
| AC-R-5 | Given a Security arrive via REST, When commit completes, Then a TA socket receives `visit.upsert{cause:"arrived"}` with `VisitDTO`, a Security socket receives `GateVisitDTO`, and both arrive within 1 s (p99 over 100 runs), plus a `counters.updated` within 700 ms. |
| AC-R-6 | Given a Security socket subscribed, When any event stream of a full-day scenario runs, Then no received payload contains `email`, `notes`, full `phone`, `inviteStatus`, or any `alert.*` event. |
| AC-R-7 | Given 10 visit changes within 100 ms, Then at most 2 `counters.updated` are emitted for that date, the last with the final counts and increasing `computedAt`. |
| AC-R-8 | Given an admit, Then `passes.updated` reaches `staff:all` and `gate:all` with `passes.inUse` +1 and `changed` containing the pass with its `version`; given admin pass sync of 3 new numbers, Then `changed` has 3 entries. |
| AC-R-9 | Given an alert is raised, Then `alert.created` reaches only T/A sockets once; When one TA acks, Then every T/A socket receives `alert.updated` with `acknowledgedAt`/`acknowledgedBy`; no second `alert.created` ever for that alert. |
| AC-R-10 | Given a pending unscheduled arrival recorded by Security, Then `unscheduled.upsert` reaches `staff:{d}` and `gate:{d}`; after TA resolves it, the gate room receives an upsert with a status other than `pending_ta`. |
| AC-R-11 | Given `PUT /admin/settings`, Then all T/A and S sockets receive `settings.updated` with the new `passTotal` and `graceMinutes`. |
| AC-R-12 | Given an idle Security session, When the auth idle sweep locks it, Then that session's socket gets `session.locked{reason:"idle"}`, is disconnected and receives no further `visit.upsert`; a second session of another user is unaffected; after unlock and client reconnect (`server.hello.locked=false`) it receives data events again; a reconnect before unlock gets `server.hello.locked=true` and no data events. |
| AC-R-13 | Given an Admin deactivates a TA or resets a credential (`user.credential_reset`), Then that user's sockets get `session.revoked` and are disconnected; reconnect ⇒ `UNAUTHENTICATED`. Given S10 supersede, Then the old device socket gets `session.revoked{reason:"superseded"}`. |
| AC-R-14 | Given a connected client for 25 s, Then ≥ 2 `server.tick` events are received (every 10 s); When IST date changes (fake clock), Then `server.day_changed` is emitted within 10 s and the auto-joined room is moved, so the next day's visit events arrive without resubscribing. |
| AC-R-15 | Given the server restarts, When the client reconnects, Then `server.hello` is received first and REST snapshot returns current state; an event buffered during the snapshot fetch with older `version` is not applied (contract test of `dto/live-events.ts` ordering rules). |
| AC-R-16 | Given a reschedule from 12 Dec to 14 Dec, Then a socket on `staff:2026-12-12` gets the old visit (`rescheduled`) and a socket on `staff:2026-12-14` gets the new visit (`created`). |
| AC-R-17 | Given a listener throws (injected), Then the REST request that caused the event still succeeds and the next event is delivered. |
| AC-R-18 | Given the layering lint, Then `realtime` has no imports from `scheduling`, `gate`, `coordination`, `database`, and no module imports `realtime`. |
| AC-R-19 | Given k6 with 60 sockets and 300 visits/day replay, Then p99 of `fanout_ms` < 1000 and CPU stays < 50 % on the target container. |
| AC-R-20 | Given a `visit.contact_noted{visitId,visitDate,version}` event, Then `staff:{d}` receives `visit.upsert{cause:"contact_noted"}` whose `visit.version` equals the event `version`; every `visit.upsert` for a visit with live durations carries `asOf`. |

## 10. Out of scope

Redis adapter / multi-instance (D29: later, no contract change); event replay or persistence; socket-driven mutations; push notifications, email alerts (D17); the client's sound/toast/offline UI (frontend); computing counters (reporting) and DTO mapping rules (owning modules); session lifecycle itself (auth).

## 11. Contract gaps

1. Resolved: R4, L9 (realtime reads only through `reporting.LiveReadService`, the DTO facade; `GateQueryService` is internal to gate).
2. Root §7.4 has no ordering rule for `passes.updated` and `unscheduled.upsert`: decided per-pass `version`, summary by `ts`, `unscheduled.version`.
3. Resolved: R12 (on lock the server emits `session.locked` and disconnects; the client reconnects after unlock; `server.hello` includes `locked:boolean`).
4. `admitBlockedReason` staleness (R-15): server does not re-emit waiting visits on pool changes; clients derive `pool_full` from `passes.updated`.
5. Partly resolved: R12 (max 5 sockets per session, 3 extra subscribed dates). Still open: `unscheduled.upsert` to the gate room is also sent on resolution (root says "pending only") so Security lists drop resolved rows; `ORIGIN_NOT_ALLOWED` / `TOO_MANY_CONNECTIONS` handshake errors and `server.day_changed` moving auto-joined rooms are decided here.
6. Resolved: R1 (`visit.contact_noted{visitId,visitDate,version}` added; causes `visit.upsert`).
