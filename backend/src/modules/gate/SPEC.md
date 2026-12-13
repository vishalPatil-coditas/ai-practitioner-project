# gate — Module Specification

Conforms to `backend/SPEC.md` (root). Names of models, fields, enums, endpoints, events and jobs are the root's. This file adds detail only. Rule IDs `G-n`, acceptance IDs `AC-G-n`.

## 1. Purpose

**Layer L3.** `gate` owns everything that happens at the physical gate and everything that touches `Pass`:

* QR scan, name/phone search, auto-suggest match (D25).
* The Security-driven visit transitions T1 arrive, T2 re-entry, T3 admit, T4 exit, T5 step-out, T6 left-before-admit, T14 close-open (end-of-day, today).
* **`PassService`, the only writer of `Pass`** (root §1.3 rule 4): allocate, release, block, unblock, sync of pass numbers.
* `UnscheduledArrival` recording (`UnscheduledService.record`) and the resolution hook `markResolved` called by `coordination`.
* Gate snapshot and tab queries, `GateVisitDTO` assembly (`actions[]`, `admitBlockedReason`).
* The `X-Device-Id` requirement for the Security role.

`gate` never changes `Visit.status` itself: it calls `scheduling.VisitsService.transition(tx, visitId, op, ctx)` inside its own open transaction (root §1.3 rule 3, R4) with the named ops `arrive`, `admit{passNumber,occurredAt,backEntered,expectedVersion}`, `exit`, `step_out`, `left_before_admit`. `transition()` publishes no events and never writes `Pass`: gate itself runs `PassService` in the same tx and appends its events to the after-commit event queue. `gate` never imports `coordination`; coordination reacts to gate's domain events.

## 2. Requirements traced

| ID | Where covered |
|---|---|
| F-G1, F-G2, F-G3, F-G4, F-G5, F-G6, F-G7 | G-1..G-27 |
| W3, W4.2–W4.5, W5, W7.1, W8.2 | G-1..G-12, G-20..G-24 |
| N2 (scan→arrived ≤5 s), N3 (atomic allocation), N5/D32 (back-entry), N7 (audit), N12 | G-4, G-13..G-17, G-25 |
| D1, D8, D11, D12, D13, D14, D22, D23, D24, D25, D32 | G-1, G-5, G-12..G-24 |
| E1, E2, E3, E4, E5, E6, E7, E8, E11, E12, E15 | §8 |
| Root T1–T6, T14; §5.2 admit; §5.3 steps 1 | G-9..G-20 |
| S1, S5, S7, S8, S10, S12, S14 | G-8, G-14, G-17, G-22 |

## 3. Planned files

| File | Role |
|---|---|
| `gate.module.ts` | Wiring; exports `PassService`, `PassQueryService`, `UnscheduledService` (and the pure `toGateVisitDto` mapper, no I/O). `GateQueryService` is **internal to gate** (L9) and not exported |
| `controllers/gate.controller.ts` | `/gate/*` endpoints (scan, search, match, snapshot, visits, passes, actions) |
| `controllers/unscheduled.controller.ts` | `POST/GET /unscheduled-arrivals` |
| `services/gate.service.ts` | Orchestrates T1–T6/T14: opens tx, takes pool lock where needed, calls `VisitsService.transition` + `PassService`, collects events |
| `services/pass.service.ts` | Only `Pass` writer: `allocate`, `release`, `block`, `unblock`, `syncPassNumbers`, `withPoolLock`. Every method takes an explicit `at` timestamp (R6); no SQL `now()` |
| `services/pass-query.service.ts` | Read: `summary()`, `list()`, `get(n)`, `holderOf(visitId)`, `lastStateChangeAt()` |
| `services/gate-query.service.ts` | Internal to gate (L9), used by the gate controllers only: assembles `GateVisitDTO`s (via the pure `toGateVisitDto` mapper), tabs, snapshot, search, match, ETag |
| `services/qr-scan.service.ts` | Accept the full decoded `IVM1.<token>` (prefix stripped server-side; a bare token is also accepted), classify unknown / invalidated / wrong date, build error `details` (R3) |
| `services/unscheduled.service.ts` | `record()`, `markResolved(tx, …)`, `get()`, `listPending(date)` |
| `services/back-entry.ts` | Validate/normalise `occurredAt` (S12) |
| `pass-pool-lock.ts` | `PASS_POOL_LOCK = 7301` + helper `SELECT pg_advisory_xact_lock(7301)` |
| `dto/*.dto.ts` | Zod: scan, arrive, admit, exit, step-out, left-before-admit, close-open, block, unscheduled-create, query schemas |
| `events/*.event.ts` | `PassStateChanged`, `PassPoolChanged`, `UnscheduledRecorded` (visit events reuse scheduling's classes) |
| `*.spec.ts` | Unit (QR classification, back-entry, DTO actions) ; integration suites in `backend/test/gate/` |

## 4. Data / API contracts

### 4.1 Models

| Model | Access |
|---|---|
| `Pass` | **Write (exclusive)**; read |
| `UnscheduledArrival` | **Write (exclusive, via `UnscheduledService`)**; `coordination` resolves through `markResolved` only |
| `Visit`, `VisitEvent` | Read; written only through `VisitsService.transition/appendEvent` |
| `Candidate`, `JobRequirement` | Read-only joins (name, phone last 4, requirement title, phone for server-side dedupe) |
| `Settings` | Read via `SettingsService` and inside the admit SQL (`cardinality("passNumbers")`) |
| `AuditLog` | Via `AuditService.record(tx,…)`: `pass.assigned/released/blocked/unblocked/pool_synced`, `unscheduled.recorded` |

### 4.2 Endpoints (root §6.5; detail added)

All Security calls require `X-Device-Id` (G-25). Every state-changing call accepts optional `Idempotency-Key` and optional `If-Match` (S8). Responses carry `ETag: "<version>"`.

| Endpoint | Roles | Request | Success | Errors (beyond 401/403/429) |
|---|---|---|---|---|
| `POST /gate/scan` | S | `{token}`: the full decoded string `IVM1.<qrToken>`; the server strips the prefix, and a bare token is also accepted (R3) | 200 `GateVisitDTO` (no state change) | 404 `QR_UNKNOWN`; 409 `QR_CANCELLED` (the visit was cancelled); 409 `QR_INVALIDATED{reason: rescheduled\|anonymised}`; 409 `QR_WRONG_DATE{visitDate}` (valid, but for another date); all of them include `details.canRecordUnscheduled=true`. `QR_WRONG_DATE`, `QR_INVALIDATED` and `QR_CANCELLED` also carry `details:{visitId, candidateName, visitDate, slotStart, phoneLast4}` so the gate can prefill the unscheduled form with `suspectedVisitId` (R3) |
| `GET /gate/search` | S,T,A | `q` ≥ 2 chars, max 64 | 200 `GateVisitDTO[]` (max 20) | 422 |
| `GET /gate/match` | S | `q` ≥ 2 chars | 200 `[{visitId,candidateName,phoneLast4,visitDate,requirementTitle,status}]` (max 10) | 422 |
| `GET /gate/snapshot` | S,T,A | `date` (`today` default; S: today only) | 200 snapshot (root shape, includes `asOf`, `unscheduledPending: UnscheduledArrivalDTO[]`), `ETag`, supports `If-None-Match` → 304 | 403 (S, other date) |
| `GET /gate/visits` | S,T,A | `tab`, `q`, `date` | 200 `GateVisitDTO[]`. Kept for parity and tests; the gate UI derives its tabs client-side from `GET /gate/snapshot` (R10) | 422 bad tab |
| `POST /gate/visits/:id/arrive` | S | `{occurredAt?}` | 200 `GateVisitDTO` | 404; 409 `INVALID_TRANSITION{status}`, `VISIT_NOT_TODAY`; 422 `BACKDATE_INVALID{reason}` |
| `POST /gate/visits/:id/admit` | S | `{passNumber:int, occurredAt?}` | 200 `{visit, pass, passes}` | 409 `NOT_READY_TO_ADMIT`, `POOL_FULL{free,total}`, `PASS_IN_USE`, `PASS_BLOCKED`, `INVALID_TRANSITION`, `VISIT_NOT_TODAY`; 412; 422 `PASS_INVALID`, `BACKDATE_INVALID`; 503 lock timeout |
| `POST /gate/visits/:id/exit` | S | `{passOutcome: returned\|not_returned\|lost, occurredAt?}` (`PassOutcome` enum, required; replaces `passReturned`, R2) | 200 `GateVisitDTO` | 409, 412, 422 |
| `POST /gate/visits/:id/step-out` | S | same | 200 `GateVisitDTO` | 409, 412, 422 |
| `POST /gate/visits/:id/left-before-admit` | S | `{occurredAt?}` | 200 `GateVisitDTO` | 409, 412, 422 |
| `POST /gate/visits/:id/close-open` | S,A | `{exitedAt, reason(5–500), passOutcome?}` (`passOutcome` required when the visit is `inside`, R2) | 200 `GateVisitDTO` | 409 `INVALID_TRANSITION`, `VISIT_NOT_TODAY` (any other day, for S and A, L9); 422 `BACKDATE_INVALID`, `VALIDATION_ERROR` |
| `GET /gate/passes` | S,T,A | — | 200 `{summary, passes}` (`PassDTO` with `holder{visitId,candidateName}`) | — |
| `POST /gate/passes/:number/block` | S,A | `{reason:"not_returned"\|"lost", note?(≤300)}` | 200 `PassDTO` | 404; 409 `PASS_IN_USE`, `PASS_BLOCKED`; 422 `PASS_INVALID` (inactive) |
| `POST /unscheduled-arrivals` | S | `{name(2–120), phone, note?(≤300), suspectedVisitId?}` | 201 `UnscheduledArrivalDTO` (+`Location`); 200 existing row if same phone already `pending_ta` today (G-22) | 409 `ALREADY_SCHEDULED_TODAY{visitId,status}`; 422 |
| `GET /unscheduled-arrivals` | S (today, `pending_ta`, name+phone), T,A | `date`, `status` | 200 `UnscheduledArrivalDTO[]` | — |

`UnscheduledArrivalDTO` = root fields `id, visitDate, name, phone, note, status, recordedAt, recordedBy{id,displayName}, resolvedVisitId` plus `version`, `suspectedVisitId`, `resolutionReason`. Anonymised rows show `name="Anonymised"`, `phone=null`.

`GateVisitDTO` derivation (G-6, G-7): `phoneLast4` = last 4 digits of `Candidate.phone` (null if none); `passNumber` = current holder only; `waitSeconds = totalWaitSec + (status=arrived_waiting ? asOf − arrivedAt : 0)`; `candidateName="Anonymised"` when anonymised. Every DTO carrying live durations (`GateVisitDTO`, snapshot) includes `asOf` (server time) so clients render durations from `asOf` plus a local clock (R11).

## 5. Business rules

**Lookup**

* **G-1 (QR parse).** The body `token` is the full decoded string `IVM1.<token>`; the server strips the `IVM1.` prefix (a bare token is also accepted, R3). After stripping, the token must match `^[A-Za-z0-9_-]{43}$`; otherwise `QR_UNKNOWN`. Lookup = one indexed query on `Visit.qrToken` (unique). Scan is read-only: it never creates events or changes status (arrive is a separate call, ≤2 taps total, F-G7).
* **G-2 (QR classification, in this order).** (a) token not found → 404 `QR_UNKNOWN`; (b) `qrInvalidatedAt` not null → status `cancelled` ⇒ 409 `QR_CANCELLED`; status `rescheduled` ⇒ 409 `QR_INVALIDATED` with `details.reason="rescheduled"`; visit anonymised ⇒ 409 `QR_INVALIDATED` with `details.reason="anonymised"` (L3); (c) `visitDate ≠ today` → 409 `QR_WRONG_DATE{visitDate}` (valid QR, another date); (d) else 200. Invalidation is checked before date so a rescheduled old QR says "rescheduled", not "wrong date". `QR_WRONG_DATE`, `QR_INVALIDATED` and `QR_CANCELLED` all carry `details:{visitId, candidateName, visitDate, slotStart, phoneLast4}` (R3) so the gate can prefill the unscheduled form with `suspectedVisitId`. A `no_show` visit scans 200 with `actions=[]`; arrive returns 409 (T7).
* **G-3 (search, F-G2/E3/E4).** Today's visits only (all statuses incl. `cancelled`/`rescheduled` so the guard can explain; their `actions=[]`). Match = `lower(name) ILIKE %q%` (trigram index) OR `phone` contains the digits of `q` (digits-only query, ≥2 digits). Order: name-prefix matches, then `slotStart`, then `id`. Limit 20. Anonymised candidates never match.
* **G-4 (performance).** Scan and search use no external calls and a single query with joins (N2).
* **G-5 (match, D25).** Returns candidates for today with status ∈ {`scheduled`,`no_show`,`arrived_waiting`,`stepped_out`,`inside`} and other dates within [today−30 d, today+30 d] with status ∈ {`scheduled`,`no_show`}. Order: today first, then `abs(visitDate−today)`, then similarity; limit 10. Fields exactly as in §4.2 (no email, notes, full phone).

**DTO and snapshot**

* **G-6 (actions).** Per root §5.1 footer: `scheduled`→[`arrive`]; `stepped_out`→[`arrive`]; `arrived_waiting`→[`admit` only if `admitBlockedReason=null`, `left_before_admit`]; `inside`→[`exit`,`step_out`]; others→[]. Visits not dated today → [].
* **G-7 (`admitBlockedReason`).** For `arrived_waiting` only: `not_ready` if `ready=false`; else `pool_full` if `passesFree=0`; else null. `passesFree = max(0, min(count(free∧active), N − count(in_use)))` (root §5.2). Null for all other statuses.
* **G-8 (tabs).** The gate UI derives its tabs client-side from `GET /gate/snapshot` (R10); `GET /gate/visits?tab=` computes the same sets server-side for parity and tests. `ready_queue`: `arrived_waiting ∧ ready`, ordered `readyAt` asc, `slotStart` asc, `id` (W4.2). `waiting`: `arrived_waiting`, `arrivedAt` asc. `inside`: `admittedAt` asc. `stepped_out`: `steppedOutAt` asc. `expected_next_hour`: `scheduled` with `slotStart ∈ [now, now+60 min]`, `slotStart` asc; late, not-yet-arrived visits (slot already passed, still `scheduled`) are included too (R10). `all`: snapshot set, `slotStart` asc. Late flag is carried in the DTO for highlighting. Snapshot `visits` = all of the date's visits except `cancelled`/`rescheduled`.
* **G-9 (snapshot).** Contents as root §6.5; `unscheduledPending` = `pending_ta` of the date (S: name+phone). ETag = weak hash of `(count, sum(version))` over the date's visits, `max(Pass.stateChangedAt)`, `sum(UnscheduledArrival.version)` of the date, `Settings.version`. One round trip of ≤4 queries; ≤ ~400 rows.

**Transitions** (each in one tx; `VisitsService.transition` does the conditional `UPDATE … WHERE id AND status=<from> AND "visitDate"=$today [AND version=$v]`, bumps `version`, writes `VisitEvent`; 0 rows ⇒ re-read and return the precise error)

* **G-10 (arrive T1/T2).** From `scheduled` or `stepped_out`, `visitDate=today`. Sets `arrivedAt`, `firstArrivedAt` if null; `ready` untouched on T1; on T2 `ready` is already false (D22). `late` untouched. Event `arrived` with `data.reEntry=true` on T2. Early arrival (E1) is allowed. Emits `visit.arrived{reEntry,backEntered,source}`.
* **G-11 (error classification on 0 rows).** Visit missing → 404; `visitDate≠today` → 409 `VISIT_NOT_TODAY`; wrong status → 409 `INVALID_TRANSITION` with `details.status`; stale `If-Match` → 412 with `current`. A second scan/arrive on an already-arrived visit therefore creates no second event.
* **G-12 (admit T3, N3).** Exactly the root §5.2 procedure: (1) `BEGIN` READ COMMITTED with `SET LOCAL lock_timeout='3s'`; (2) `pg_advisory_xact_lock(7301)` **before** any read of pool state; (3) `VisitsService.transition(tx, visitId, 'admit', {passNumber, occurredAt, backEntered, expectedVersion})` T3 (conditional UPDATE: status `arrived_waiting`, `ready=true`, `visitDate=today`, optional version; sets `admittedAt`, `firstAdmittedAt`, `passNumber`, `ready=false`, `totalWaitSec += max(0, admittedAt−arrivedAt)`); (4) `PassService.allocate` = conditional `UPDATE "Pass" … WHERE number=$n AND active AND state='free' AND in_use_count < cardinality("passNumbers")`; (5) 0 rows ⇒ **ROLLBACK the whole tx** (visit unchanged, no event, no audit), classify; (6) write `VisitEvent admitted`, `AuditLog pass.assigned`, and append the events to the after-commit queue (`transition()` itself publishes nothing and never writes `Pass`, R4); COMMIT. All `Pass` writes use an explicit `at` (the `occurredAt` or server time captured once per request), never SQL `now()` (R6). Lock timeout ⇒ 503 `SERVICE_UNAVAILABLE`.
* **G-13 (admit classification).** After a failed pass UPDATE: pass not in `Settings.passNumbers` or `active=false` → 422 `PASS_INVALID`; `state=blocked` → 409 `PASS_BLOCKED`; `state=in_use` → 409 `PASS_IN_USE` (never reveals the holder); `state=free` but `in_use ≥ N` → 409 `POOL_FULL{free,total}`. Visit-side failures (not ready → `NOT_READY_TO_ADMIT`, status → `INVALID_TRANSITION`, date → `VISIT_NOT_TODAY`) take precedence over pass-side ones. Capacity rule S7/E8: admission needs a free active pass **and** `in_use < N`; lowering N below current occupancy is legal.
* **G-14 (back-entry, S12).** `occurredAt` optional on arrive/admit/exit/step-out/left-before-admit. Valid iff `occurredAt ≤ now`, `≥ 00:00 IST of visitDate`, `≥` the visit's latest event `occurredAt`; else 422 `BACKDATE_INVALID{reason: future|before_visit_date|before_previous_event}`. If it differs from server now by more than 60 s the event and the visit get `backEntered=true`; otherwise it is treated as "now". Capacity at admit is always checked against **current** pool state, never historical (E11).
* **G-15 (exit T4).** `inside`→`exited`, `visitDate=today`. `passOutcome` ∈ {`returned`,`not_returned`,`lost`} is required (R2; replaces `passReturned`). Sets `exitedAt`, `totalInsideSec += max(0, exitedAt−admittedAt)`, `Visit.passOutcome = passOutcome` (L1; the column replaces the old boolean). `PassService.release(tx,{visitId,outcome,at})`: `returned` → pass `free`; `not_returned` → `blocked(not_returned)`; `lost` → `blocked(lost)`; `blockedById=actor`. `not_returned` and `lost` both block the pass. The release event (`exited`/`stepped_out`/`eod_closed`) records `data.passOutcome`; reporting's EOD `passNotReturned[]` reads the `Visit.passOutcome` column, not the event data (L1). Missing or invalid `passOutcome` → 422 `VALIDATION_ERROR`. `Visit.passNumber` is kept (history). No pool lock (root §5.2). Release affecting 0 rows on an `inside` visit is corruption: tx aborts, 500, error logged.
* **G-16 (step-out T5, D22).** `inside`→`stepped_out`, same `passOutcome` handling as G-15 (required; `not_returned`/`lost` block the pass), writes `Visit.passOutcome` (L1), sets `steppedOutAt` and explicitly `ready=false`. Return of the candidate is T2 via arrive; TA must mark ready again before admit works (`NOT_READY_TO_ADMIT`).
* **G-17 (left before admit T6, E12/D24).** `arrived_waiting`→`exited`: `exitedAt`, `totalWaitSec += max(0, exitedAt−arrivedAt)`, `ready=false`, **`leftBeforeAdmit=true` only if `firstAdmittedAt` is null** (invariant I6); no pass touched. If `firstAdmittedAt` is not null (re-entry that left again before re-admit) the visit becomes `exited` with `leftBeforeAdmit=false`, event type `exited`, `data.reEntryAbandoned=true`. Otherwise event `left_before_admit`.
* **G-18 (close-open T14, W8/D23).** Status `inside` or `stepped_out`, `visitDate=today`. **Today only (L9):** for both S and A a visit of any other day → 409 `VISIT_NOT_TODAY` (not 403); Admin then uses the correction endpoint `/admin/visits/:id/correct` (F-A3). `reason` 5–500 chars mandatory. `exitedAt` validated like G-14 and ≥ `admittedAt`/`steppedOutAt`; result always `backEntered=true`; event `eod_closed`. For `inside`, `passOutcome` ∈ {`returned`,`not_returned`,`lost`} is **required** (returned→free; not_returned→`blocked(not_returned)`; lost→`blocked(lost)`; `Visit.passOutcome = passOutcome`; R2, L1); for `stepped_out` it must be absent (pass already released at step-out, `Visit.passOutcome` keeps that value) else 422. close-open runs through `VisitsService.transition` with op `exit` and VisitEvent type `eod_closed` (L7).
* **G-19 (no cancel).** Gate offers no cancellation; cancel after arrival is impossible (D24).
* **G-20 (idempotent UI semantics).** Repeating a gate action returns 409 `INVALID_TRANSITION{status}`; with the same `Idempotency-Key` the first response is replayed.

**Passes (PassService)**

* **G-21 (single writer).** All `Pass` writes go through `PassService`, always inside a caller-supplied `tx`, each bumping `version` and `stateChangedAt`, each calling `AuditService.record` (`pass.assigned|released|blocked|unblocked|pool_synced`) and queueing `pass.state_changed{number,from,to,reason?,visitId?}` and one `pass.pool_changed{summary}` per tx. Every method takes an explicit `at` timestamp and writes `stateChangedAt`/`updatedAt` from it; no SQL `now()` anywhere in `PassService`, so tests can freeze time (R6). Raw SQL inserts rely on the DB-generated UUID default (`gen_random_uuid()`), must still set `"updatedAt"`, and quote camelCase columns.
  * `allocate(tx,{visitId,number,at})` (admit only; requires pool lock held — asserted).
  * `release(tx,{visitId,outcome:'returned'|'not_returned'|'lost',at})`.
  * `block(tx,{number,reason,note,actor,at})`: `free→blocked` only (conditional on `state='free' AND active`); no pool lock needed. Security and Admin may block; `in_use` passes are blocked by exiting with `passOutcome=not_returned|lost`.
  * `unblock(tx,{number,note,at})`: `blocked→free`, called by `admin` (`POST /admin/passes/:n/unblock`); clears `blockedReason/Note/ById`. `in_use`/`free` → `INVALID_TRANSITION`.
  * `syncPassNumbers(tx,numbers,at)`: called by `admin` under the pool lock (root §5.2). Added number → insert `free`; removed → `active=false`; re-added → `active=true`, state kept. Every row it inserts or flips has `stateChangedAt=at` (needed by S14 passes-full).
* **G-22 (unscheduled create, D13/D25/S1).** Server normalises phone to E.164 (+91 default). Rejects with 409 `ALREADY_SCHEDULED_TODAY{visitId,status}` when the normalised phone, or `suspectedVisitId`, matches a today visit in {`scheduled`,`stepped_out`,`arrived_waiting`,`inside`} (the guard should scan/arrive instead). `no_show`, `exited`, `cancelled`, `rescheduled` today do **not** block (TA decides via link/add). `suspectedVisitId` must exist (422 otherwise) and is informational. If a `pending_ta` row for the same phone and today exists, return it with 200, no new row/event (double-tap protection). Otherwise insert `pending_ta`, `visitDate=today`, `recordedById`, `deviceId`; `AuditLog unscheduled.recorded` (no PII in before/after); queue `unscheduled.recorded`. No Visit is created; Security can never admit this person (anti-goal 1.4).
* **G-23 (`markResolved`).** `UnscheduledService.markResolved(tx,{id,status,resolvedVisitId?,reason?,expectedVersion?})` is a conditional UPDATE `WHERE id AND status='pending_ta' [AND version=?]` setting `status`, `resolvedById/At`, `resolvedVisitId`, `resolutionReason`, `version+1`. 0 rows ⇒ 409 `INVALID_TRANSITION` (not pending) or 412. It is the only write `coordination` may perform on this table, and it passes its own tx.
* **G-24 (security data scope).** Security responses use `GateVisitDTO`/`UnscheduledArrivalDTO(S)`; never email, notes, invite status, full phone of scheduled candidates, history, or other dates (root §10.2).
* **G-25 (X-Device-Id).** Required for role Security on every request (400 `DEVICE_ID_REQUIRED`), format `^[A-Za-z0-9-]{8,64}$`. Enforced by the global guard in `common`; gate services additionally assert `RequestContext.deviceId` non-null and persist it on `VisitEvent`, `AuditLog`, `UnscheduledArrival.deviceId`. Optional for T/A. Session↔device binding (S10) belongs to `auth`.
* **G-26 (audit completeness, N7).** Each mutating route writes exactly one `VisitEvent` or `AuditLog` row (admit/exit/step-out/close-open write a VisitEvent **and** a `pass.*` AuditLog row) with actor, role, device, ip, old→new; no PII (S3).
* **G-27 (E15 shift change).** Attribution is per session user; nothing in gate caches the actor.

## 6. Events

| Direction | Event | Notes |
|---|---|---|
| Emits (after commit) | `visit.arrived{visitId,visitDate,reEntry,backEntered,source}` | T1/T2 |
| | `visit.admitted{…,passNumber}` | T3 |
| | `visit.stepped_out`, `visit.exited`, `visit.left_before_admit` `{…,passOutcome?}` (R2) | T5, T4/T14, T6 |
| | `pass.state_changed{number,from,to,reason?,visitId?}` | every pass state change |
| | `pass.pool_changed{summary}` | once per tx that changed pool counts |
| | `unscheduled.recorded{unscheduledId,visitDate}` | G-22 |
| Consumes | none | gate is a producer only |
| Jobs | none | passes-full / alerts jobs belong to `coordination` |
| Socket effects (via `realtime`) | `visit.upsert`, `counters.updated`, `passes.updated`, `unscheduled.upsert` | gate never talks to Socket.IO |

## 7. Dependencies

Allowed: `common`, `config` (`SettingsService`), `database`, `audit` (`AuditService`), `auth` (`AuthContext`/decorators only), `users` (display names), `scheduling` (`VisitsService.transition/appendEvent`, `VisitsQueryService`, DTO mappers). **Forbidden:** `coordination`, `invites`, `reporting`, `admin`, `realtime`. Exports used upward: `PassService` (admin: unblock, sync), `PassQueryService` (coordination, reporting, admin), `UnscheduledService` (coordination: `markResolved`, `get`), the pure `toGateVisitDto` mapper (reporting's `LiveReadService` and `/reports/eod` build `GateVisitDTO`s with it). `GateQueryService` is **not** exported: realtime reads only through `reporting.LiveReadService` (L9).

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| E1 | Arrives 2 h early | Allowed; waits; `expected_next_hour` hides him until within 60 min but `all`/search show him |
| E2 | QR wrong date / cancelled / rescheduled | G-2 codes with `canRecordUnscheduled`; UI offers unscheduled create |
| E3/E4 | No QR / duplicate names | G-3 search returns `phoneLast4`, requirement, slot |
| E5 | Passes full, several ready | `admitBlockedReason=pool_full`; ready queue order G-8; alert by coordination |
| E6 | Exit not recorded | `close-open` (G-18) by S or A, today only; earlier days via admin correction (409 `VISIT_NOT_TODAY` on close-open) |
| E7 | Pass lost / not returned | Exit with `passOutcome=not_returned\|lost` or `block`; pass `blocked`; only Admin unblocks |
| E8 | N lowered below occupancy | Allowed; admit → `POOL_FULL` until `in_use < N`; test in AC-G-8 |
| E11 | Gate offline, paper log | Back-entry G-14; capacity checked against current state; flagged `backEntered` |
| E12 | Leaves before admit | G-17 |
| E15 | Shift change | G-27 |
| — | Double QR scan / double tap | G-11/G-20: 409 with `details.status`; one event only |
| — | Two guards admit same visit | Lock + conditional UPDATE: one wins, other `INVALID_TRANSITION{status:inside}` |
| — | Lock wait > 3 s | 503, tx rolled back, client retries |
| — | Candidate anonymised mid-day | QR null ⇒ `QR_UNKNOWN`; name `"Anonymised"` |
| — | `no_show` candidate arrives | Scan 200, no actions; guard records unscheduled (not blocked by G-22); TA links (undo + arrive) |

## 9. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-G-1 | Given a valid today QR, When `POST /gate/scan` with the full `IVM1.<token>` string (and again with the bare token), Then 200 `GateVisitDTO` with `actions=["arrive"]` and no `VisitEvent` rows added. |
| AC-G-2 | Given QR tokens that are (unknown, cancelled, rescheduled, other date), When scanned, Then 404 `QR_UNKNOWN`, 409 `QR_CANCELLED`, 409 `QR_INVALIDATED{reason:"rescheduled"}`, 409 `QR_WRONG_DATE{visitDate}` (and 409 `QR_INVALIDATED{reason:"anonymised"}` for an anonymised visit whose token still resolves), each with `canRecordUnscheduled=true`; the three QR error codes (`QR_WRONG_DATE`, `QR_INVALIDATED`, `QR_CANCELLED`) carry `details:{visitId, candidateName, visitDate, slotStart, phoneLast4}`. |
| AC-G-3 | Given two "Rahul" visits, When `GET /gate/search?q=rah`, Then both returned with different `phoneLast4`/requirement/slot, and no email or notes fields exist in any item. |
| AC-G-4 | Given `GET /gate/match?q=` for a candidate scheduled on another day, Then the item has that `visitDate`; picking a today `scheduled` item and calling arrive creates no `UnscheduledArrival`. |
| AC-G-5 | Given `scheduled` today, When arrive twice in parallel, Then one 200 and one 409 `INVALID_TRANSITION{status:"arrived_waiting"}`; exactly one `arrived` event. |
| AC-G-6 | Given `stepped_out` today, When arrive, Then `arrived_waiting`, event `arrived` with `data.reEntry=true`, `ready=false`; admit returns `NOT_READY_TO_ADMIT` until TA marks ready. |
| AC-G-7 | Given waiting+ready visit and free pass 4, When admit `{passNumber:4}`, Then 200, visit `inside`, pass 4 `in_use` with `currentVisitId`, `ready=false`, `totalWaitSec` updated, one `admitted` event, one `pass.assigned` audit row, `passes.inUse` +1. |
| AC-G-8 (concurrency, E8) | Given N=5 with 5 visits inside, then N lowered to 3 by settings sync and 8 ready visits waiting, When 8 admits run in parallel on free passes, Then all 8 get 409 `POOL_FULL`; after 3 exits (in_use=2) and 4 parallel admits, exactly 1 succeeds and 3 get `POOL_FULL`; `count(in_use) ≤ N` at all times. |
| AC-G-9 (concurrency) | Given 2 ready visits and free pass 7, When both admit pass 7 concurrently (200 iterations), Then exactly one 200 and one 409 `PASS_IN_USE`; pass 7 held by one visit. |
| AC-G-10 (concurrency) | Given one ready visit, When it is admitted concurrently with pass 1 and pass 2, Then exactly one 200, other 409 `INVALID_TRANSITION{status:inside}`; exactly one pass `in_use` for that visit; the other pass stays `free`. |
| AC-G-11 (concurrency) | Given 15 passes, 40 ready visits, When 40 admits with random pass numbers run in parallel, Then successes ≤ 15, no pass is held twice, `count(in_use)=count(visits inside) ≤ N`, every `in_use` pass's `currentVisitId` points to an `inside` visit with the same `passNumber`. |
| AC-G-12 (atomicity) | Given an admit that fails at the pass step (`PASS_BLOCKED`), Then the visit is still `arrived_waiting`, `version` unchanged, no `VisitEvent`, no `AuditLog` row. |
| AC-G-13 (concurrency) | Given free pass 3, When admit(pass 3) races `block(3)`, Then exactly one wins; the loser gets `PASS_BLOCKED` or `PASS_IN_USE` and invariants (`chk_pass_state`) hold. |
| AC-G-14 | Given stale `If-Match` on admit, Then 412 `VERSION_CONFLICT` with `current`, state unchanged. |
| AC-G-15 | Given `inside` with pass 4, When exit `{passOutcome:"returned"}`, Then `exited`, pass 4 `free`, `totalInsideSec` incremented, `Visit.passNumber=4` kept. When `{passOutcome:"not_returned"}`, Then pass 4 `blocked(not_returned)` and event `pass.state_changed` emitted; `{passOutcome:"lost"}` ⇒ `blocked(lost)`; missing `passOutcome` ⇒ 422; a legacy `passReturned` field is rejected (422). |
| AC-G-16 | Given `inside`, When step-out with `passOutcome`, Then `stepped_out`, pass released per outcome (`not_returned`/`lost` ⇒ blocked), `ready=false`, `steppedOutAt` set. |
| AC-G-17 | Given `arrived_waiting` never admitted, When left-before-admit, Then `exited`, `leftBeforeAdmit=true`, no pass change; given a previously admitted visit re-waiting, Then `exited` with `leftBeforeAdmit=false`, event `exited`. |
| AC-G-18 | Given `inside` today, When S calls close-open with `exitedAt` earlier than now, `reason`, `passOutcome:"lost"`, Then `exited`, `backEntered=true`, event `eod_closed`, pass `blocked(lost)`. Missing `passOutcome` → 422; S or A on a yesterday visit → 409 `VISIT_NOT_TODAY` (Admin uses `/admin/visits/:id/correct`); `Visit.passOutcome="lost"` is stored. |
| AC-G-19 | Given `occurredAt` in the future / before visit date / before previous event, Then 422 `BACKDATE_INVALID` with matching `reason`; given `occurredAt` 20 min ago, Then event `backEntered=true`. |
| AC-G-20 | Given a free pass, When S blocks it `{reason:"lost"}`, Then `blocked`; blocking an `in_use` pass → 409 `PASS_IN_USE`. Given Admin unblock, Then `free` and `pass.unblocked` audit. |
| AC-G-21 | Given `POST /unscheduled-arrivals` for an unknown phone, Then 201 `pending_ta`, no Visit row, `unscheduled.recorded` emitted; same phone again → 200 same id. For a phone of a today `scheduled` visit → 409 `ALREADY_SCHEDULED_TODAY{visitId}`. |
| AC-G-22 | Given S role request without `X-Device-Id`, Then 400 `DEVICE_ID_REQUIRED` on every `/gate/*` and `/unscheduled-arrivals` route; with header, the id is stored on the resulting `VisitEvent`. |
| AC-G-23 | Given `GateVisitDTO` for waiting visits, Then `admitBlockedReason` is `not_ready` (not ready), `pool_full` (ready, `passesFree=0`), else null, and `actions` includes `admit` only when null. |
| AC-G-24 | Given ready-queue tab, Then order is `readyAt` asc then `slotStart` asc; `expected_next_hour` lists `scheduled` slots in [now, now+60 min] plus late, not-yet-arrived visits; `GET /gate/visits?tab=` and the tabs derived client-side from `GET /gate/snapshot` yield identical sets. |
| AC-G-25 | Given `GET /gate/snapshot` twice with no changes, Then second call with `If-None-Match` → 304; after any visit/pass change the ETag differs. S with `date=yesterday` → 403. |
| AC-G-26 | Given the layering lint, Then `gate` has no import path to `coordination` (CI failure otherwise). |
| AC-G-27 | Given `syncPassNumbers(tx, numbers, at)` adds/removes numbers, Then new rows are `free`, removed become `active=false`, and `stateChangedAt` of every touched row equals `at` (frozen-clock test). |
| AC-G-28 | Given any `PassService` method called with `at=T` under a frozen clock, Then every written `stateChangedAt`/`updatedAt` and audit timestamp equals `T`. A raw INSERT into `"Pass"` without an `id` succeeds (DB default `gen_random_uuid()`). |
| AC-G-29 | Given `GET /gate/snapshot` or a `GateVisitDTO` for an `arrived_waiting` visit, Then the payload includes `asOf` and `waitSeconds` is computed from it. |

## 10. Out of scope

Camera QR decoding and offline banner (frontend, D32); no offline sync; ID verification (O4); ready/late/no-show, alerts, pull-forward, unscheduled resolution (coordination); QR generation and invites (invites); pass unblock endpoint and admin corrections (admin; they call `PassService`); settings write (admin); reports and EOD report (reporting); Socket.IO delivery (realtime).

## 11. Contract gaps

1. Resolved: L9. `GateQueryService` assembles `GateVisitDTO`s and is internal to gate (used by gate controllers only); it is not exported. Realtime reads only through `reporting.LiveReadService`. **Open (follow-up of L9):** reporting's `LiveReadService` and Security `/reports/eod` still need `GateVisitDTO`s; this spec exports only the pure `toGateVisitDto` mapper (no I/O) for them. Root's gate export list should name it.
2. Resolved: R2, L1, L9 (`passOutcome` replaces `passReturned`; written to `Visit.passOutcome`; required on exit/step-out, and on close-open when `inside`). Close-open is today only: a past day returns 409 `VISIT_NOT_TODAY` for S and A, and Admin uses correction (F-A3).
3. T6 on a previously admitted visit (re-entry waiting) conflicts with invariant I6: resolved as plain `exited` without `leftBeforeAdmit` (G-17).
4. `ALREADY_SCHEDULED_TODAY` trigger definition, same-phone `pending_ta` de-duplication (200 instead of 201), and `backEntered` threshold (>60 s) are decided here (G-14, G-22).
5. Resolved: R6 (`PassService` methods take explicit `at`; `syncPassNumbers` sets `stateChangedAt=at` for S14). `block` takes no pool lock (conditional UPDATE is the guard).
6. Resolved: R4 (`VisitsService.transition(tx, visitId, op, ctx)` with op `admit{passNumber,occurredAt,backEntered,expectedVersion}`; transition publishes no events and never writes Pass).
7. Resolved: L7. close-open uses op `exit` (from `inside` or `stepped_out`) and records VisitEvent type `eod_closed` with `backEntered=true`.
8. Resolved: L1. `passOutcome` is required (no default) on exit/step-out/close-open, and written to `Visit.passOutcome`.
9. **Open:** R70 nulls `Visit.qrToken` on anonymisation, so a scan of an anonymised visit's token finds nothing and yields `QR_UNKNOWN`; `QR_INVALIDATED{reason:"anonymised"}` (L3) is only reachable if the token still resolves (for example when the token is retained, or anonymisation is later made token-preserving). Needs a root decision.
