# coordination — Module Specification

Conforms to `backend/SPEC.md` (root). Rule IDs `C-n`, acceptance IDs `AC-C-n`.

## 1. Purpose

**Layer L4.** `coordination` is the TA-side workflow between the schedule and the gate:

* Ready to admit flag (F-T1), automatic Late flag (F-T2, job `late-check`).
* No-show confirm and undo (F-T3), pull-forward suggestions and apply (F-T4), contact notes (F-T5).
* Resolution of unscheduled arrivals: add to today / link to an existing visit / turn away (F-T6, D13, D25).
* **Alerts** (F-T7, D27): `AlertsService` is the only writer of `Alert`; creation, dedupe, shared acknowledgement, summary, passes-full threshold (D34), reconcile jobs.

Visit changes are executed through `scheduling.VisitsService.transition(tx, visitId, op, ctx)` (root rule 3, R4); coordination only holds the rules, endpoints and alerts. `transition()` publishes no events and never writes `Pass`: coordination appends its domain events to the after-commit event queue in the same transaction. It reads gate data via `PassQueryService` and writes to gate data only via `UnscheduledService.markResolved` (root §1.3). It never calls gate's arrive/admit services; T1 for linked arrivals is executed by the state machine directly.

## 2. Requirements traced

| ID | Covered by |
|---|---|
| F-T1, D5, D22 | C-1..C-4 |
| F-T2, D6, S6 | C-5..C-8 |
| F-T3, E9 | C-9..C-12 |
| F-T4, D7, O6, E13, W6.5 | C-13..C-17 |
| F-T5, W6.3 | C-18..C-20 |
| F-T6, D13, D25, W7, S1; root T11–T13, §5.3 | C-21..C-29 |
| F-T7, D27, D34, O21, S9, S14 | C-30..C-45 |
| N1, N7 (audit), N3-adjacent races | C-46..C-50, §8, §9 |
| E5, E9, E13, E14-adjacent | §8 |

## 3. Planned files

| File | Role |
|---|---|
| `coordination.module.ts` | Wiring; exports `AlertsService` (and `AlertsQueryService`) |
| `controllers/ready.controller.ts` | `POST/DELETE /visits/:id/ready` |
| `controllers/no-show.controller.ts` | `POST /visits/:id/no-show`, `/no-show/undo` |
| `controllers/pull-forward.controller.ts` | suggestions + apply |
| `controllers/contact-notes.controller.ts` | `GET/POST /visits/:id/contact-notes` |
| `controllers/unscheduled-resolution.controller.ts` | `GET …/matches`, `POST …/resolve` |
| `controllers/alerts.controller.ts` | `GET /alerts`, `/alerts/summary`, `POST /alerts/:id/ack`, `/alerts/ack` |
| `services/ready.service.ts`, `no-show.service.ts`, `pull-forward.service.ts`, `contact-notes.service.ts` | Use cases; each opens one tx and calls `VisitsService.transition/appendEvent` |
| `services/unscheduled-resolution.service.ts` | Orchestrates T11/T12/T13 and `UnscheduledService.markResolved` |
| `services/unscheduled-match.service.ts` | Match query (phone / email text / name trigram) |
| `services/alerts.service.ts` | `raise`, `resolve`, `acknowledge`, `acknowledgeMany`, `list`, `summary`, `listForSnapshot` |
| `services/alert-dedupe.ts` | Pure dedupe-key builders (§4.3) |
| `listeners/alert.listeners.ts` | Domain events → raise/resolve alerts |
| `jobs/late-check.job.ts`, `passes-full-check.job.ts`, `alerts-reconcile.job.ts` | Registered via `JobsService.register` |
| `events/*.event.ts` | `VisitLateFlagged`, `VisitReadyChanged`, `VisitNoShowConfirmed/Undone`, `VisitPulledForward`, `UnscheduledResolved`, `AlertCreated`, `AlertUpdated`, `VisitContactNoted` |
| `dto/*.dto.ts` | Zod schemas |

## 4. Data / API contracts

### 4.1 Models

| Model | Access |
|---|---|
| `Alert` | **Write (exclusive)** via `AlertsService` |
| `ContactNote` | **Write (exclusive)**; read |
| `Visit` | Read; changed only via `VisitsService.transition` with keys below |
| `UnscheduledArrival` | Read; write only through `UnscheduledService.markResolved` |
| `Candidate`, `JobRequirement` | Read; creation of Candidate/Visit for add-to-today through scheduling service (C-23) |
| `Pass`, `Settings` | Read (`PassQueryService`, `SettingsService`) |
| `AuditLog` | `alert.acknowledged`, `unscheduled.resolved`, `visit.pulled_forward` via `AuditService` (one row per mutating request, AUDIT-Q8); other visit-scoped facts as `VisitEvent` |

Transition ops coordination passes to `VisitsService.transition(tx, visitId, op, ctx)` (sanctioned op names, R4; implemented in scheduling's `visit-state-machine.ts`, root §5.1 rows): `ready_mark`, `ready_clear`, `late_flag` (batch form `flagLateBatch(tx, visitIds, at)`, L7), `no_show` (T7), `no_show_undo` (T8), `pull_forward`, `unscheduled_add` (T11), `unscheduled_link` (T12; `ctx.mode` selects arrive-in-place vs reschedule-to-today), plus T1 `arrive` for linked arrivals. T11's new Candidate/Visit goes through `createVisitTx(tx, …)`. Coordination also calls `appendEvent(tx, visitId, 'contact_noted', data, {bumpVersion:true})` for contact notes (L7). No other scheduling write API is used.

### 4.2 Endpoints (root §6.6; detail added). Roles T,A. Optional `Idempotency-Key` on every POST. `If-Match` per S8 and global rule R3. Check order, validation, rate limits: C-47.

| Endpoint | Request | Success | Errors |
|---|---|---|---|
| `POST /visits/:id/ready` | `{}`; `If-Match` optional | 200 `VisitDTO` (200 unchanged if already ready) | 404; 409 `VISIT_NOT_TODAY`, `INVALID_TRANSITION{status}`; 412; 422 (malformed `If-Match`, unknown body key) |
| `DELETE /visits/:id/ready` | — | 200 `VisitDTO` (200 unchanged if the visit is not Ready: idempotent, no version bump, no event; COORD-Q2) | same |
| `POST /visits/:id/no-show` | `{note?(≤500, trimmed; whitespace-only ⇒ 422)}` | 200 `VisitDTO` | 404; 409 `VISIT_NOT_TODAY`, then `INVALID_TRANSITION{status}`, then `INVALID_TRANSITION{reason:"not_late"}` (C-47); 422 |
| `POST /visits/:id/no-show/undo` | `{reason(5–500 after trim)}` | 200 `VisitDTO` | 404; 409 `VISIT_NOT_TODAY`, `INVALID_TRANSITION{status}`; 422 |
| `GET /visits/:id/pull-forward-suggestions` | `limit` (1–50, default 10; outside range or non-numeric ⇒ 422) | 200 `[{visit: VisitDTO, lastContactOutcome}]` | 404; 409 `VISIT_NOT_TODAY`; 422 |
| `POST /visits/:id/pull-forward` | `{slotStart, slotEnd?, replacesVisitId?, notifyCandidate?=false}`; `If-Match` **required** | 200 `VisitDTO` | 404; 409 `VISIT_NOT_TODAY`, `INVALID_TRANSITION{status}`, `INVALID_TRANSITION{reason:"READY"}` (target is Ready); 412; 422 `SLOT_NOT_EARLIER`, `VALIDATION_ERROR` (incl. `slotEnd < slotStart`, `slotStart` before now); 428 |
| `GET /visits/:id/contact-notes` | — | 200 `ContactNoteDTO[]` newest first: `{id,outcome,etaMinutes,note,author{id,displayName},createdAt}`; for an anonymised candidate's visit the list is still returned and every `note` reads `"[removed]"` (COORD-Q6) | 404 |
| `POST /visits/:id/contact-notes` | `{outcome, etaMinutes?(1–480, server-validated), note?(≤500)}` | 201 `ContactNoteDTO`; also bumps `Visit.version` and causes `visit.upsert` (R1) | 404; 409 `INVALID_TRANSITION{reason:"ANONYMISED"}`; 422 |
| `GET /unscheduled-arrivals/:id/matches` | — | 200 `[{visit: VisitDTO, matchedOn:["phone"\|"email"\|"name"]}]` | 404 |
| `POST /unscheduled-arrivals/:id/resolve` | `{action, requirementId?, slotStart?, panelText?, linkVisitId?, reason?}`; `If-Match` required | 200 `{unscheduled, visit?}`; for `link_visit` to an other-date visit, `visit` is the resulting **today** visit (R11) | 404 (arrival, unknown `requirementId`, unknown `linkVisitId`); 409 `INVALID_TRANSITION`, `DUPLICATE_VISIT{existingVisitId}`, `REQUIREMENT_ARCHIVED`, `VISIT_NOT_TODAY`; 412; 422 (missing required field, field not allowed for the action, unknown key; C-50); 428 |
| `GET /alerts` | `state=unacked(default)\|open\|all`, `type`, `dateFrom`, `dateTo`, `page` (≥1), `pageSize` (1–50, default 20) | 200 `AlertDTO[]` newest first, `meta` pagination; page past the last ⇒ 200 empty list | 422 (bad `state`/`type`, `dateFrom > dateTo`, bad date format, `page`/`pageSize` out of range or non-numeric) |
| `GET /alerts/summary` | — | 200 `{unacked:n, byType:{<all 6 types>:n}}` (zero-filled) | — |
| `POST /alerts/:id/ack` | `{}` | 200 `AlertDTO` (idempotent) | 404 |
| `POST /alerts/ack` | exactly one of `{ids:[uuid] (1–100)}` or `{all:true, type?}` (COORD-Q14, C-36) | 200 `{acknowledged:n}` | 422 (both or neither of `ids`/`all`, bad `type`) |

Security role has no access to any route in this file (403), except that Security's unscheduled create/list live in `gate`.

### 4.3 Alert catalogue

| Type | Severity | `requiresAck` | Raised on | `dedupeKey` (≤120 chars) | Auto-resolved when |
|---|---|---|---|---|---|
| `visit_arrived` | info | **false** (S9) | `visit.arrived` | `visit_arrived:{visitId}:{epoch(arrivedAt)}` (re-entry ⇒ new episode) | visit leaves `arrived_waiting` (admitted/stepped_out/exited/left/corrected) |
| `visit_late` | warning | true | `visit.late_flagged` | `visit_late:{visitId}:{epoch(lateAt)}` | arrived, no-show, cancelled, rescheduled, slot moved so `late=false`, corrected |
| `unscheduled_arrival` | warning | true | `unscheduled.recorded` | `unscheduled_arrival:{unscheduledId}` | `unscheduled.resolved` |
| `passes_full` | critical | true | job `passes-full-check`, only when **no unresolved `passes_full` alert exists** (plan decision 1; an acknowledged but unresolved alert still blocks a new one, JOBS-Q3) | `passes_full:{epoch(episode start)}` where episode start = `max(Pass.stateChangedAt)` at the moment of raising (S14); later runs and later pass changes while still full never mint a new key | `passesFree>0` |
| `pass_not_returned` | warning | true | pass → `blocked(not_returned)` **only as an exit/step-out/close-open outcome of `not_returned`** (gate G-21); a manual block of a free pass from the Passes sheet never raises it (COORD-Q7) | `pass_not_returned:{number}:{epoch(stateChangedAt)}` | pass leaves `blocked` |
| `eod_open_items` | warning | true | `eod-report`, `morning-carryover` (reporting calls `AlertsService.raise`) | `eod_open_items:{date}` / `eod_open_items:carryover:{date}` | never auto-resolved (ack only) |

`AlertDTO` per root §6.2; `visit.candidateName` is joined at read time via `VisitsQueryService` (anonymised ⇒ "Anonymised"). `AlertDTO.payload` per type (R11):

| Type | `payload` |
|---|---|
| `unscheduled_arrival` | `{unscheduledId, name, phoneLast4}` |
| `passes_full` | `{since, inUse, total}` |
| `pass_not_returned` | `{passNumber, visitId}` |
| `eod_open_items` | `{date, count, kind: 'eod' \| 'carryover'}` (L8) |
| `visit_late`, `visit_arrived` | `{visitId, candidateName, slotStart}` |

**Alert titles (COORD-Q8).** `eod_open_items` kind `eod`: "End of day: N open items". Kind `carryover`: "Carried over: N open items from earlier days". Same type, different `kind` and title (reporting builds the payload; the titles are derived from `kind` and `count`). Other titles are unchanged. A blocked pass is counted in the EOD alert of the day it was blocked and in the carry-over alert on later mornings until unblocked, never twice in the same alert (REPORTING-Q16, reporting's rule).

The stored `Alert.payload` holds ids and non-PII values only (L8); the name/phone fields above (`candidateName`, `name`, `phoneLast4`) are projected at read time from the live rows, so anonymisation applies and no PII is persisted (S3).

## 5. Business rules

**Ready (F-T1)**

* **C-1.** Allowed iff `status ∈ {scheduled, arrived_waiting}` and `visitDate = today`. Else 409 `VISIT_NOT_TODAY` (checked first) / `INVALID_TRANSITION{status}` (C-47). Pre-marking a not-yet-arrived candidate is allowed (W4.1).
* **C-2.** Mark = conditional `UPDATE … SET ready=true, readyAt=now(), readyById=actor WHERE id AND ready=false AND status IN (…)`. Already ready ⇒ 200 with current state, **no** version bump, no event, `readyAt` preserved (queue position kept). Unmark: `ready=false`; `readyAt`/`readyById` are kept as "last marked" (queue order only applies while `ready=true`). Unmark on a visit that is not Ready ⇒ 200 with current state, no version bump, no event (idempotent, COORD-Q2, R5). Re-marking after an unmark sets a new `readyAt` (goes to the back of the queue).
* **C-3.** Events: `VisitEvent ready_marked|ready_cleared`; domain `visit.ready_changed{visitId,visitDate,ready}`.
* **C-4.** Ready is cleared automatically by gate (admit, step-out, left-before-admit) and by T7/T9/T10; coordination does not need to listen (D22).

**Late (F-T2, S6)**

* **C-5.** Job `late-check` runs every minute (`* * * * *`, tz IST) and does nothing on a non-office day (C-8). A flagged visit is visible on screens within 2 minutes of `slotStart + grace` (R12). It selects the due visit ids (`"visitDate"=$today AND status='scheduled' AND late=false AND "slotStart" + graceMinutes·1min <= $at`) and calls `VisitsService.flagLateBatch(tx, visitIds, at)` (batch form of op `late_flag`, actor `system`, L7): sets `late=true`, `lateAt=$at`, bumps `version`, writes `VisitEvent late_flagged` per row, in one tx per run (explicit `at`, no SQL `now()`). `graceMinutes` and `officeDays` from `SettingsService.get()`, read fresh at each run (settings cache ≤60 s, fresh after `settings.updated`; JOBS-Q4).
* **C-6.** After commit, emit `visit.late_flagged{visitId,visitDate}` per flagged visit. The job is idempotent (predicate `late=false`) and retries nothing; the next minute re-evaluates.
* **C-7.** `late` stays true after arrival and after undo of a no-show (reporting). Raising or lowering grace affects only visits not yet flagged; raising grace never clears a flag already set (JOBS-Q6). Moving a slot later by edit (PATCH), pull-forward or reschedule (a reschedule creates a new visit that is evaluated fresh) recomputes: `now < newSlotStart + grace` ⇒ `late=false`, `lateAt=null` (implemented in the transition; coordination resolves the `visit_late` alert, C-34).
* **C-8.** Late is evaluated **only on office days** (`officeDays`) and **only for visits dated today (IST date at `$at`)** (COORD-Q17, JOBS-Q9). No `late` for other dates or non-office days. A threshold (`slotStart + grace`) that falls after midnight never flags: nothing is evaluated across midnight, and a visit still unresolved is handled by end-of-day (reporting).

**No-show (F-T3, T7/T8)**

* **C-9.** Confirm requires `status='scheduled' ∧ late=true ∧ visitDate=today`. Precedence (COORD-Q3, C-47): 404 → `VISIT_NOT_TODAY` → `INVALID_TRANSITION{status}` → `INVALID_TRANSITION{reason:"not_late"}`; so a not-late visit of another date gets `VISIT_NOT_TODAY`, and a non-`scheduled` visit gets `{status}` even if `late=false`. Not late ⇒ 409 `INVALID_TRANSITION{reason:"not_late"}` (S6); other status ⇒ `{status}`. `note` is trimmed, ≤500; whitespace-only ⇒ 422 (C-47). Effect: `status=no_show`, `noShowAt=now`, `ready=false`; event `no_show_confirmed` with `reason=note`; QR stays valid but gate refuses arrive.
* **C-10.** Race with gate arrive: both use `WHERE status='scheduled'`; exactly one wins; loser gets 409 (never both).
* **C-11.** Undo requires `status='no_show' ∧ visitDate=today`, `reason` 5–500 chars after trim (whitespace-only ⇒ 422). Effect: `status=scheduled`, `noShowAt=null`, `late` unchanged (true); event `no_show_undone` with reason. After the undo the visit keeps its Late chip but **no new `visit_late` alert is raised** (the dedupe key is unchanged and the candidate is present; intended, COORD-Q9). Earlier day ⇒ 409 `VISIT_NOT_TODAY` (Admin correction); precedence per C-47.
* **C-12.** After confirm the UI calls suggestions; coordination does not auto-pull.

**Pull-forward (F-T4, D7, O6, E13)**

* **C-13.** Suggestions for visit `:id` (must be `visitDate=today`; else 409 `VISIT_NOT_TODAY`): `requirementId` equal, `visitDate=today`, `status='scheduled'`, `slotStart > :id.slotStart`, `ready=false`, `id ≠ :id`, candidate not anonymised; ordered `slotStart asc, id`; `limit` default 10. `lastContactOutcome` = outcome of the newest `ContactNote` of that visit (null if none). The query is one isolated function `findPullForwardCandidates()` (widening to "same panel" later = one function, root O6).
* **C-14.** Late-flagged later-slot visits are included (not arrived is guaranteed by status). Declined candidates (E13) are not excluded; the UI sorts by `lastContactOutcome`.
* **C-15.** Apply (`POST /visits/:id/pull-forward`): target `status='scheduled'`, `visitDate=today`, `If-Match` required (428 if missing). A **Ready** target is rejected: 409 `INVALID_TRANSITION{reason:"READY"}` (COORD-Q4; TA un-readies first). New `slotStart` must be on the same IST date, `≥` current time truncated to the minute (else 422 `VALIDATION_ERROR` on `slotStart`) and strictly earlier than the current `slotStart` (else 422 `SLOT_NOT_EARLIER`). `slotEnd`, when sent, must be `≥ slotStart` (else 422 `VALIDATION_ERROR` on `slotEnd`); it defaults to `newSlotStart + (oldSlotEnd − oldSlotStart)` when the old one exists. A slot (start or end) outside office hours is **allowed** (the UI shows a warning; no server check). The proposal contract for clients is C-49.
* **C-16.** `replacesVisitId` (optional) must reference a visit with the same `requirementId`, `visitDate`, status `no_show`; else 422. It is recorded only in the event (`data.replacesVisitId`), no schema change.
* **C-17.** Effects: `slotStart/slotEnd` updated, `late` recomputed (C-7), `version+1`, `VisitEvent pulled_forward{oldSlotStart,newSlotStart,replacesVisitId,changedFields}` plus **one** `AuditLog visit.pulled_forward` row per request (AUDIT-Q8); emit `visit.pulled_forward{…,notifyCandidate}` (invites sends the updated email only when `notifyCandidate`). Candidate's agreement is logged separately as a contact note (C-18); declining = TA simply does not call apply (E13).

**Contact notes (F-T5)**

* **C-18.** Any visit that exists, any date/status. A visit whose candidate is **anonymised** ⇒ 409 `INVALID_TRANSITION{reason:"ANONYMISED"}` on POST (COORD-Q6); `GET` still returns the list with every `note` shown as `"[removed]"`. `etaMinutes` allowed only with `outcome=running_late` (else 422); `note` is trimmed (≤500), required when `outcome=other` (422); a whitespace-only `note` is rejected (422, COORD-Q5). Author = actor.
* **C-19.** In one tx: insert `ContactNote`, `VisitsService.appendEvent(tx, visitId, 'contact_noted', {outcome, etaMinutes}, {bumpVersion:true})`, which also bumps `Visit.version` (R1, L7; note text is never copied into `VisitEvent.data`, S3). `etaMinutes` is validated 1–480 server-side (R11).
* **C-20.** Emit `visit.contact_noted{visitId,visitDate,version}` after commit (R1); realtime turns it into `visit.upsert` so `lastContactOutcome` and the bumped `version` reach dashboards. Notes are immutable (no edit/delete).

**Unscheduled resolution (F-T6, D13, D25)**

* **C-21.** `GET …/matches`: Candidates with a visit of any date whose status ∈ {`scheduled`,`no_show`,`arrived_waiting`,`stepped_out`,`inside`,`exited`}. `matchedOn`: `phone` = normalised phone equal (E.164, R9); `name` = `similarity(lower(name), lower(candidate.name)) ≥ 0.4` (pg_trgm) or all tokens (≥3 chars) contained; `email` = a candidate email appears (case-insensitive) in the arrival's `note`/`name` text. Order: phone matches first, then today first, then nearest date, then similarity; max 20. Anonymised candidates excluded.
* **C-22.** Resolve is one tx. Order: do the visit work, then `UnscheduledService.markResolved(tx, {…, expectedVersion})`; if that returns 0 rows the whole tx rolls back (no orphan Visit). Row not `pending_ta` ⇒ 409 `INVALID_TRANSITION`; stale version ⇒ 412. Two TAs resolving simultaneously ⇒ exactly one succeeds.
* **C-23 (`add_to_today`, T11).** Requires `UnscheduledArrival.visitDate = today` (else 409 `VISIT_NOT_TODAY`), `requirementId` (422) of an active requirement (409 `REQUIREMENT_ARCHIVED`). Candidate: reuse the single **non-anonymised** candidate with the same normalised phone, else create `Candidate{name, phone, email=null}` (an anonymised row is never re-identified: a walk-in with the same phone or email creates a new candidate, ADMIN-Q14); if that candidate already has an active visit today ⇒ 409 `DUPLICATE_VISIT{existingVisitId}` (D21). The same 409 is returned when scheduling's unique index on (visit date, normalised phone) for non-cancelled visits rejects a parallel create (SCHED-Q6), so two parallel resolves cannot both create. `requirementId` unknown ⇒ 404; `slotStart` on another IST date than the arrival ⇒ 422 `VALIDATION_ERROR`. Creates `Visit{source=unscheduled, status=arrived_waiting, arrivedAt=firstArrivedAt=recordedAt, slotStart = body.slotStart ?? recordedAt truncated to the minute (same IST date), inviteStatus=not_applicable, qrToken=null, ready=false, backEntered=false}`. Sets status `added`.
* **C-24 (`link_visit`, T12).** `linkVisitId` required (unknown id ⇒ 404; C-50). Cases: (a) today `scheduled` ⇒ T1 arrive with `arrivedAt=recordedAt`; (b) today `no_show` ⇒ `no_show_undo` (reason fixed: "linked from unscheduled arrival") then T1; (c) other-date `scheduled`/`no_show` ⇒ T10 reschedule to today producing a new visit that is created already `arrived_waiting` (duplicate check on today ⇒ 409 `DUPLICATE_VISIT`); old visit → `rescheduled`; the response `visit` and `resolvedVisitId` are that resulting **today** visit (R11). All three cases use op `unscheduled_link` (R4), (b) preceded by `no_show_undo`. Other statuses ⇒ 409 `INVALID_TRANSITION{status}`. Requires arrival `visitDate = today` (else `VISIT_NOT_TODAY`). Writes `VisitEvent unscheduled_linked` on the resulting visit; `resolvedVisitId` = that visit; status `linked`.
* **C-25 (`turn_away`, T13).** No Visit; `reason` ≤300 → `resolutionReason`; any arrival date allowed (stale pending rows from earlier days can be turned away); status `turned_away`.
* **C-26.** Resulting visits have `ready=false`: Security can never admit an unscheduled person until TA marks ready (anti-goal 1.4, §5.3).
* **C-27.** **One** `AuditLog unscheduled.resolved` row per resolve request, including T12(c) (before `{status:pending_ta}`, after `{status, resolvedVisitId}`; the visit effects are recorded as `VisitEvent`s on each visit, AUDIT-Q8); emits `unscheduled.resolved{unscheduledId,status,visitId?}` and (T11/T12) `visit.arrived{reEntry:false, backEntered:false, source}`; T12(c) also `visit.rescheduled`; T12(b) also `visit.no_show_undone`.
* **C-28.** Matching candidate on another date does not block `add_to_today`; the warning is TA-facing via `matches` (W7.3). Only a same-day active visit blocks (C-23).
* **C-29.** Linked arrival timestamps use `recordedAt`, not now; it is not flagged `backEntered`.

**Alerts (F-T7, D27, D34, S9, S14)**

* **C-30.** `AlertsService.raise(input, tx?)` = `INSERT … ON CONFLICT ("dedupeKey") DO NOTHING RETURNING *`; only when a row is returned emit `alert.created{alertId}`. Therefore one alert per episode, no repeat (D27); concurrent raises create one row. Raw SQL omits `id` (DB default `gen_random_uuid()`, R6), still sets `"updatedAt"` where the model has one, and quotes camelCase columns.
* **C-31.** Severity by type per root §4; `requiresAck=false` only for `visit_arrived`.
* **C-32.** Alerts are shared by all T/A (no recipient). Security has no alert access.
* **C-33.** `AlertsService.resolve(match, reason, tx?)`: `UPDATE … SET resolvedAt=now(), resolvedReason, version+1 WHERE <match> AND resolvedAt IS NULL`; emits `alert.updated` per row. A resolved alert with `requiresAck=true` stays in `unacked` until acknowledged (root §3.2 comment); a resolved `visit_arrived` (no ack) drops out of `open`.
* **C-34.** Listener map (all idempotent, run after commit in their own tx):

| Consumed event | Action |
|---|---|
| `visit.arrived` | raise `visit_arrived`; resolve `visit_late` of visit (`arrived`) |
| `visit.admitted`, `visit.stepped_out`, `visit.exited`, `visit.left_before_admit` | resolve `visit_arrived` (reason = event) |
| `visit.late_flagged` | raise `visit_late` |
| `visit.no_show_confirmed` | resolve `visit_late` (`no_show`) |
| `visit.cancelled`, `visit.rescheduled` (old id) | resolve all alerts of the visit (`cancelled`/`rescheduled`) |
| `visit.corrected` | re-evaluate: resolve `visit_arrived` if status≠`arrived_waiting`; `visit_late` if status≠`scheduled` or `late=false` (`corrected`) |
| `visit.updated`, `visit.pulled_forward` | resolve `visit_late` if `late=false` now (`condition_cleared`); these two are consumed by coordination per R1 |
| `pass.state_changed` | to `blocked(not_returned)` **caused by an exit/step-out/close-open outcome of `not_returned`** (event carries the holder `visitId`; gate G-21) ⇒ raise `pass_not_returned`; a manual block of a free pass (no visit) never raises it (COORD-Q7); from `blocked` to `free` ⇒ resolve (`pass_unblocked`) |
| `pass.pool_changed` | `summary.free>0` ⇒ resolve open `passes_full` (`pass_freed`) |
| `unscheduled.recorded` | raise `unscheduled_arrival`; `unscheduled.resolved` ⇒ resolve (`resolved_unscheduled`) |
| `settings.updated` | run the passes-full evaluation immediately (consumed per R1) |

* **C-35 (ack, D27).** `POST /alerts/:id/ack`: `UPDATE "Alert" SET acknowledgedAt=now(), acknowledgedById, acknowledgedDeviceId, version=version+1 WHERE id AND "acknowledgedAt" IS NULL`. 1 row ⇒ `AuditLog alert.acknowledged` + `alert.updated` event. 0 rows ⇒ re-read: exists ⇒ 200 with current state (first ack wins, no audit, no event); missing ⇒ 404. Acking an info alert is allowed (dismisses it); the UI offers Acknowledge on `visit_arrived` too, and `visit_arrived` is also auto-resolved when the visit is admitted or exits (C-34; COORD-Q16).
* **C-36.** `POST /alerts/ack`: body is exactly one of `{ids}` (1–100 uuids) or `{all:true, type?}` (both or neither ⇒ 422). `ids` form: dedupe ids, unknown ids ignored. `all` form ("Acknowledge all", COORD-Q14): acknowledges **every unacked alert (`requiresAck ∧ acknowledgedAt IS NULL`) matching the `type` filter**, ignoring pagination and any 100-id limit; the count shown in the confirm dialog comes from `GET /alerts/summary` (`unacked`, or `byType[type]` when filtered). Both forms: one tx, same per-row rules, returns count newly acknowledged, one audit row per acked alert (`meta.bulk=true`, allow-listed) and one `alert.updated` per row.
* **C-37 (list).** `state=unacked`: `requiresAck ∧ acknowledgedAt IS NULL`. `state=open`: unacked ∪ (`requiresAck=false ∧ resolvedAt IS NULL ∧ acknowledgedAt IS NULL`). `state=all`: no filter. `dateFrom/dateTo` filter `createdAt` by IST date (inclusive; `dateFrom > dateTo`, a bad date format, a bad `state`/`type` enum, or `page`/`pageSize` < 1, non-numeric or `pageSize` > 50 ⇒ 422; default `pageSize` 20; a page past the last ⇒ 200 empty; COORD-Q11, R4). Default order `createdAt desc`. Uses `idx_alert_open`.
* **C-38 (summary).** `unacked` = count with `requiresAck ∧ acknowledgedAt IS NULL`; `byType` counts the same set, all six keys present.
* **C-39 (snapshot feed).** `AlertsService.listForSnapshot()` returns unacked ∪ alerts created on today's IST date (used by reporting).
* **C-40 (`passes-full-check`).** Every minute: if office day ∧ now within `[officeOpenTime, endOfDayTime]` (JOBS-Q3) ∧ `passesFree=0` (formula root §5.2) ∧ `now − max(Pass.stateChangedAt) ≥ passesFullAlertMinutes` ⇒ `raise(passes_full, critical, payload{since,inUse,total})` (R11) with key `passes_full:{epoch(max stateChangedAt)}` **only if no unresolved `passes_full` alert exists** (check `resolvedAt IS NULL` first; an **acknowledged but unresolved** alert still counts as unresolved and blocks a new one until a pass becomes free; the key is then the episode-start key and is never re-minted while that alert is unresolved, even if another pass changes state while the pool stays full; plan decision 1, D27 "no repeat"). If `passesFree>0` ⇒ resolve any unresolved `passes_full`. Idempotent (S14). **Threshold (COORD-Q12):** `passesFullAlertMinutes` is an integer 1–240, default 15, editable by Admin in Settings → "Alerts & operations" (admin module owns the setting and its validation); the job reads it fresh at each run (JOBS-Q4). The clock is `max(Pass.stateChangedAt)` over **any** pass change (exit, block, unblock, pool change), so a later change of any pass restarts the countdown while no alert exists. The alert is visible within 2 minutes of the threshold (R12).
* **C-41 (`alerts-reconcile`).** Every minute: (a) raise missing `unscheduled_arrival` for every `pending_ta` row (any date); (b) raise missing `pass_not_returned` for every blocked(not_returned) pass whose block came from an exit/step-out/close-open outcome (manual blocks of a free pass are excluded, C-34, COORD-Q7); (c) raise missing `visit_late` for today's `scheduled ∧ late` visits and `visit_arrived` for today's `arrived_waiting` visits; (d) resolve unresolved alerts whose condition has cleared (per §4.3 "auto-resolved when"). All via dedupe keys, `retryLimit 0`.
* **C-42.** No alert is ever re-raised for the same episode; the client plays sound once on `alert.created` (D27). Repeats are impossible server-side.
* **C-43.** `AlertsService.raise` is also called by `reporting` for `eod_open_items`; it must accept `{type,severity,requiresAck,payload,dedupeKey}` without visit.
* **C-44.** Alert rows are kept until retention; they hold no PII.
* **C-45.** `PassQueryService` is used only for reads (`summary`, `lastStateChangeAt`).
* **C-46 (audit).** Every mutating route writes exactly one `VisitEvent` or `AuditLog` row per changed entity with actor/device/old→new (N7); ready/no-show/undo/contact-note via `VisitEvent`, pull-forward via `VisitEvent` plus one `AuditLog visit.pulled_forward`, ack/resolve via `AuditLog` (one row per mutating request, AUDIT-Q8; bulk ack: one row per acked alert, C-36). No-op saves (already ready, not ready, already acked) write nothing (R5).
* **C-47 (request handling, global rules).** Every route in this file follows: check order 401 → 403 → 404 (unknown or malformed id in the path, `NOT_FOUND`) → 428 (missing required `If-Match`) → 422 (body/query validation) → 412 (stale version) → 409 (business rule) (R1). Within the 409 group for visit actions (ready, no-show, undo, suggestions, pull-forward): `VISIT_NOT_TODAY` → `INVALID_TRANSITION{status}` → `INVALID_TRANSITION{reason}` (e.g. `not_late`, `READY`) (COORD-Q3). Unknown keys in a body ⇒ 422 `VALIDATION_ERROR`; unknown query params are ignored, a known param with a bad value ⇒ 422; a missing body on a `{}`-bodied route is treated as `{}` (R2). `If-Match` must be `"<n>"` or `W/"<n>"`; `*`, unquoted, empty or non-numeric ⇒ 422; stale ⇒ 412 with `current` (R3). Text fields (`note`, `reason`, `panelText`) are trimmed; whitespace-only counts as empty and is rejected (422) where a value is sent or required (COORD-Q5, R2). Default rate limit 300 requests/min/user ⇒ 429, not audited (R6, R7). Failed requests (403/409/412/422/429) write no audit row (R7).
* **C-48 (masking in audit).** Free-text `reason`/`note` values that the module copies into `VisitEvent.data` or `AuditLog` (no-show `note`, undo `reason`, turn-away `reason`) are masked server-side: email-like and phone-like substrings are replaced before the row is written (AUDIT-Q13). The UI shows "Don't enter phone numbers or emails" under each such field. `ContactNote.note` is never copied into events or audit (C-19).
* **C-49 (pull-forward proposal contract, COORD-Q1).** The server accepts any `slotStart` that is today, `≥ now` (minute-truncated) and strictly earlier than the target's current slot. The vacated visit's old slot is by definition in the past (a no-show needs `slot + grace` elapsed), so it is **never** a valid proposal. Clients propose **now rounded up to the next 5 minutes** (never earlier than now; e.g. 10:32 ⇒ 10:35, 10:35:00 ⇒ 10:35); if that value is not strictly earlier than the candidate's current `slotStart`, the client disables Pull forward for that candidate with the reason (the server would answer 422 `SLOT_NOT_EARLIER`). The server rule (new slot `≥` now) is unchanged.
* **C-50 (resolve body validation, COORD-Q15).** Allowed fields per `action`: `add_to_today` ⇒ `requirementId` (required), `slotStart?`, `panelText?`; `link_visit` ⇒ `linkVisitId` (required); `turn_away` ⇒ `reason?` (≤300). A field not allowed for the chosen action (e.g. `requirementId` or `linkVisitId` with `turn_away`, `reason` with `add_to_today`) or an unknown key ⇒ 422 `VALIDATION_ERROR` (schema validation first). A well-formed but unknown `requirementId` or `linkVisitId` ⇒ 404 `NOT_FOUND`. The arrival id in the path unknown/malformed ⇒ 404.

## 6. Events

| Direction | Event | Notes |
|---|---|---|
| Emits | `visit.ready_changed`, `visit.late_flagged`, `visit.no_show_confirmed`, `visit.no_show_undone`, `visit.pulled_forward` | root §9 payloads |
| Emits | `visit.arrived`, `visit.rescheduled`, `visit.no_show_undone` (T11/T12 side effects) | root §9: "gate, coordination (T11/T12)" |
| Emits | `unscheduled.resolved` | C-27 |
| Emits | `alert.created`, `alert.updated` | after commit; realtime fans out |
| Emits | `visit.contact_noted{visitId,visitDate,version}` | R1; `POST /visits/:id/contact-notes` bumps `Visit.version` and realtime emits `visit.upsert` |
| Consumes | see C-34 table (`visit.*` including `visit.updated` and `visit.pulled_forward`, `pass.*`, `unscheduled.recorded`, `settings.updated`; root §9 listener list per R1) | listeners idempotent; errors logged, never thrown |
| Jobs | `late-check`, `passes-full-check`, `alerts-reconcile` | root §8 |
| Socket effects | `visit.upsert`, `counters.updated`, `alert.created`, `alert.updated`, `unscheduled.upsert` | via realtime |

## 7. Dependencies

Allowed: `common`, `config`, `database`, `audit`, `auth` (decorators/context), `users` (names), `jobs` (`JobsService`), `scheduling` (`VisitsService.transition/appendEvent`, `VisitsQueryService`, requirement/candidate creation service for T11), `gate` (**only** `PassQueryService` and `UnscheduledService`). Forbidden: `gate` write services (`PassService`, `GateService`), `invites`, `reporting`, `admin`, `realtime`. Enforced by dependency-cruiser. Gate never imports coordination.

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| E5 | All passes full, many ready | `passes_full` after 15 min, critical, resolves when a pass frees; ack still needed |
| E9 | No-show arrives later | Undo (C-11) with reason; or TA links via unscheduled flow (C-24b) |
| E13 | Pulled-forward candidate declines | Contact note `declined_earlier_slot`; no slot change; next suggestion |
| E14 | Invite bounced | Visible in `VisitDTO.inviteStatus`; contact note outcomes available; no coordination logic |
| — | Candidate arrives at same moment TA confirms no-show | C-10: one wins |
| — | Visit pre-marked ready, then arrives | Ready persists through T1 (not cleared) |
| — | Ready on stepped-out visit | 409 `INVALID_TRANSITION` (D22: mark after return) |
| — | Alert event lost on crash | C-41 reconcile within 1 min |
| — | Two TAs acknowledge the same alert | First wins; second 200, no second audit row |
| — | Late-check and slot edit race | Slot edit conditional on status; `late` recompute inside transition; reconcile resolves stale alert |
| — | Grace lowered while visits are waiting to be flagged | Next minute flags them all in one tx; one alert each |
| — | Scheduled visit whose `slot + grace` falls after midnight, or on a non-office day | Never flagged late (C-8, COORD-Q17); TA cannot confirm no-show (S6); appears in EOD `scheduledNoArrival`; Admin correction |
| — | Pull-forward target is Ready | 409 `INVALID_TRANSITION{reason:"READY"}`; TA un-readies first (C-15) |
| — | Pull-forward default proposal equals the vacated (past) slot | Never valid; clients propose now rounded up to 5 min (C-49); server 422 otherwise |
| — | Contact note on an anonymised candidate's visit | POST 409 `INVALID_TRANSITION{reason:"ANONYMISED"}`; GET lists notes as `"[removed]"` (C-18) |
| — | Manual block of a free pass | No `pass_not_returned` alert (C-34, COORD-Q7) |
| — | Undo no-show on a late visit | Chip stays, no new `visit_late` alert (C-11) |
| — | Stale `pending_ta` from an earlier day | `turn_away` only (`add_to_today`/`link` ⇒ `VISIT_NOT_TODAY`); alert stays until acked |
| — | Unscheduled phone matches a candidate already inside | Shown in matches with status; link ⇒ 409 `INVALID_TRANSITION`; TA turns away |
| — | Anonymised candidate in suggestions/matches | Excluded |

## 9. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-C-1 | Given `scheduled` today, When `POST /ready`, Then 200 `ready=true`, `readyAt` set, event `ready_marked`, `visit.ready_changed` emitted; repeating returns 200 unchanged, same `version`, one event only. |
| AC-C-2 | Given ready visit, When `DELETE /ready`, Then `ready=false`, event `ready_cleared`; marking again gives later `readyAt`. |
| AC-C-3 | Given `stepped_out`, `inside`, `exited`, `no_show`, other-date visit, When ready, Then 409 `INVALID_TRANSITION`/`VISIT_NOT_TODAY` (other-date wins: `VISIT_NOT_TODAY` first). Given a visit that is not Ready, When `DELETE /ready`, Then 200 unchanged, same `version`, no event. |
| AC-C-4 | Given `slotStart=10:00`, grace 15, now 10:15:00, When `late-check` runs twice, Then `late=true`, `lateAt` set, exactly one `late_flagged` event and one `visit_late` alert; at 10:14:59 nothing. |
| AC-C-5 | Given Admin lowers grace 15→5 at 10:07 and a 10:00 visit unflagged, When next run, Then it is flagged; given visit already late, grace raised, Then stays late. |
| AC-C-6 | Given late visit that then arrives, Then `late` remains true, `visit_late` resolved (`arrived`) but still unacked, `visit_arrived` raised with `requiresAck=false`. |
| AC-C-7 | Given `scheduled` and `late=false`, When no-show, Then 409 `INVALID_TRANSITION{reason:"not_late"}`; given late, Then `no_show`, `noShowAt` set, `ready=false`, `visit_late` resolved. |
| AC-C-8 (race) | Given late visit, When gate arrive and TA no-show run concurrently (100 iterations), Then exactly one succeeds each time and state is `arrived_waiting` xor `no_show`. |
| AC-C-9 | Given `no_show`, When undo without/with 3-char reason, Then 422; with 5+ chars Then `scheduled`, `noShowAt=null`, `late=true`, event `no_show_undone` carrying reason; yesterday's visit ⇒ 409 `VISIT_NOT_TODAY`. |
| AC-C-10 | Given no-show visit A (Java, 10:00) and today scheduled visits B (Java 10:30), C (Java 11:00, ready), D (QA 10:30), E (Java 09:30), F (Java tomorrow), G (Java 10:30, arrived), H (Java 11:30), Then suggestions = [B, H] in `slotStart` order; C, D, E, F, G excluded; `lastContactOutcome` filled from latest note. |
| AC-C-11 | Given B 10:30, When pull-forward to 10:05 with correct `If-Match`, Then `slotStart=10:05`, `version+1`, event `pulled_forward` with old/new; `notifyCandidate=false` ⇒ no email job. Then 10:45 ⇒ 422 `SLOT_NOT_EARLIER`; missing `If-Match` ⇒ 428; stale ⇒ 412. |
| AC-C-12 | Given late visit pulled to a slot with `now < slot+grace`, Then `late=false`, `lateAt=null`, `visit_late` alert resolved (`condition_cleared`). |
| AC-C-13 | Given contact note `{outcome:running_late, etaMinutes:30}`, Then 201, `VisitEvent contact_noted` (no note text in `data`), `Visit.version` +1, `visit.contact_noted{visitId,visitDate,version}` emitted and a `visit.upsert` reaches `staff:{d}` with `lastContactOutcome=running_late`; `etaMinutes` with `withdrawn` ⇒ 422; `etaMinutes` 0 or 481 ⇒ 422 (1–480 accepted); `other` without note ⇒ 422. |
| AC-C-14 | Given `pending_ta` arrival with phone of a candidate on 14 Dec, When `GET matches`, Then that visit appears with `matchedOn` containing `phone`. |
| AC-C-15 | Given `add_to_today` with `requirementId`, Then new `Visit` `arrived_waiting`, `source=unscheduled`, `inviteStatus=not_applicable`, `ready=false`, `arrivedAt=recordedAt`; arrival `added`; `unscheduled.resolved` + `visit.arrived` emitted. Missing requirement ⇒ 422; archived ⇒ 409; candidate already visiting today ⇒ 409 `DUPLICATE_VISIT`. |
| AC-C-16 | Given link to today `scheduled`, Then that visit `arrived_waiting` with `arrivedAt=recordedAt`, arrival `linked`, event `unscheduled_linked`. Given today `no_show`, Then undo+arrive events both exist. Given 14 Dec `scheduled`, Then old visit `rescheduled`, new visit today `arrived_waiting`, `resolvedVisitId`=new. Given `inside` visit ⇒ 409. Given 14 Dec `scheduled` via `link_visit`, Then the response `visit` is the new **today** visit (R11). |
| AC-C-17 | Given `turn_away` with reason, Then `turned_away`, no Visit, alert resolved. |
| AC-C-18 (race) | Given one `pending_ta` arrival, When two TAs resolve concurrently (add vs turn_away), Then exactly one 200, other 409 `INVALID_TRANSITION`; if add lost, no Visit/Candidate remains (rollback). |
| AC-C-19 | Given a resolved arrival and stale `If-Match`, Then 412 `VERSION_CONFLICT` with `current`. |
| AC-C-20 | Given 20 parallel `raise` calls with the same `dedupeKey`, Then exactly one `Alert` row and one `alert.created`. |
| AC-C-21 | Given an unacked alert, When two TAs ack concurrently, Then both 200, one `AuditLog alert.acknowledged`, `acknowledgedById` of the winner, one `alert.updated`. Unknown id ⇒ 404. |
| AC-C-22 | Given 3 unacked + 1 acked + 1 `visit_arrived`, Then `summary.unacked=3` (info not counted), `state=open` includes the info alert until resolved, `state=all` includes acked. Bulk ack of 101 ids ⇒ 422. |
| AC-C-23 | Given all passes in use since 14 min, Then no alert; at 15 min one critical `passes_full` with `payload{since,inUse,total}`; running the job again creates none; When a pass frees, Then alert `resolvedAt` set but still unacked until ack. |
| AC-C-24 | Given gate exit with `passOutcome=not_returned`, Then `pass_not_returned` alert with `payload{passNumber,visitId}`; after Admin unblock it is resolved; given exit with `passOutcome=lost` (pass `blocked(lost)`), Then no `pass_not_returned` alert is raised (L8). |
| AC-C-27 | Given any alert read, Then `AlertDTO.payload` matches the per-type shape in §4.3 (`unscheduled_arrival{unscheduledId,name,phoneLast4}`, `pass_not_returned{passNumber,visitId}`, `eod_open_items{date,count,kind:'eod'|'carryover'}`, `visit_late`/`visit_arrived{visitId,candidateName,slotStart}`); an anonymised candidate shows `candidateName="Anonymised"` and the stored `Alert.payload` holds ids and non-PII values only (no name/phone; those are read-time projections, L8). |
| AC-C-25 | Given listeners are disabled (simulated lost events), When `alerts-reconcile` runs, Then missing `unscheduled_arrival`, `pass_not_returned`, `visit_late`, `visit_arrived` alerts are created and cleared conditions resolved, with no duplicates. |
| AC-C-26 | Given Security session on any route here, Then 403; given the layering lint, `coordination` imports only `PassQueryService`/`UnscheduledService` from gate. |
| AC-C-28 (COORD-Q1) | Given no-show `A` (slot 10:00, now 10:32) and `B` (10:45), When pull-forward `B` to 10:00 (the vacated slot), Then 422 `VALIDATION_ERROR` on `slotStart`; to 10:35 (now rounded up to 5 min) Then 200. Given `B` at 10:34, Then 10:35 ⇒ 422 `SLOT_NOT_EARLIER` and the client disables Pull forward for `B`. |
| AC-C-29 (COORD-Q3) | Given no-show on a not-late visit of tomorrow, Then 409 `VISIT_NOT_TODAY`; given today `arrived_waiting` and `late=false`, Then `INVALID_TRANSITION{status}`; given today `scheduled` not late, Then `INVALID_TRANSITION{reason:"not_late"}`. Whitespace-only `note`/`reason` ⇒ 422. |
| AC-C-30 (COORD-Q4) | Given a Ready `scheduled` target, When pull-forward, Then 409 `INVALID_TRANSITION{reason:"READY"}`; `slotEnd < slotStart` ⇒ 422; a slot outside office hours ⇒ 200. |
| AC-C-31 (COORD-Q6) | Given a visit whose candidate is anonymised, When `POST contact-notes`, Then 409 `INVALID_TRANSITION{reason:"ANONYMISED"}`; `GET` returns 200 with every `note` = `"[removed]"`. |
| AC-C-32 (COORD-Q7, G-21) | Given a manual block of a free pass (`not_returned` or `lost`), Then no `pass_not_returned` alert; given exit/step-out/close-open with `not_returned`, Then one alert. |
| AC-C-33 (COORD-Q8) | Given EOD and carry-over alerts, Then titles are "End of day: N open items" (`kind=eod`) and "Carried over: N open items from earlier days" (`kind=carryover`). |
| AC-C-34 (COORD-Q11) | Given `GET /alerts` with `pageSize` 51 or 0, `page` 0, `dateFrom > dateTo`, bad `type`/`state`, Then 422; default `pageSize` 20; page past last ⇒ 200 empty; suggestions `limit` 51 ⇒ 422. |
| AC-C-35 (COORD-Q12, JOBS-Q3) | Given `passesFullAlertMinutes` 1–240 (default 15), Then the alert is raised once the pool has been full that long since `max(stateChangedAt)` of any pass change, only on office days within `[officeOpenTime, endOfDayTime]`; an acknowledged but unresolved `passes_full` blocks a new one. |
| AC-C-36 (COORD-Q14) | Given 120 unacked alerts of which 30 are type `visit_late`, When `POST /alerts/ack {all:true, type:"visit_late"}`, Then `{acknowledged:30}` regardless of page; no `type` ⇒ all 120; `ids` plus `all` ⇒ 422; `summary` supplies the dialog count. |
| AC-C-37 (COORD-Q15) | Given resolve with unknown `requirementId` or `linkVisitId` ⇒ 404; `requirementId` with `turn_away` ⇒ 422; unknown body key ⇒ 422. |
| AC-C-38 (COORD-Q16) | Given an unacked `visit_arrived`, When admitted or exited, Then it is resolved automatically; ack via API is allowed at any time. |
| AC-C-39 (COORD-Q17) | Given a non-office day, or a visit whose `slot + grace` is after midnight, When `late-check` runs, Then no `late` flag and no `visit_late` alert. |

## 10. Out of scope

Email composing/sending (invites; coordination only sets `notifyCandidate` on events); Visit CRUD, reschedule/cancel, state-machine table (scheduling); gate actions and pass writes (gate); alert delivery, sound and toast (realtime/frontend); EOD/carry-over alert content (reporting builds payload, calls `AlertsService.raise`); admin corrections and settings; email alerts (D17 excludes).

## 11. Contract gaps

1. Resolved: R1 (`visit.contact_noted{visitId,visitDate,version}`; the contact-note POST bumps `Visit.version` and causes `visit.upsert`).
2. Resolved: R4 (named transition ops incl. `ready_mark/clear`, `late_flag`, `no_show`, `no_show_undo`, `pull_forward`, `unscheduled_add`, `unscheduled_link`; `createVisitTx(tx, …)` for T11). Resolved: L7 (contact notes call `appendEvent(tx, visitId, 'contact_noted', data, {bumpVersion:true})`; `flagLateBatch(tx, visitIds, at)` is the batch form of `late_flag`).
3. Resolved: R1 (coordination also consumes `visit.updated`, `visit.pulled_forward`, `settings.updated`). Still open: `alerts-reconcile` also back-fills `visit_late`/`visit_arrived` (root lists only unscheduled and blocked passes).
4. Decided here: ready unmark keeps `readyAt`; `note` validation rules (`etaMinutes` is 1–480 per R11); pull-forward requires `If-Match` and `slotStart ≥ now`; stale `pending_ta` rows only `turn_away`; `email` match semantics for unscheduled matches (text in note/name); `replacesVisitId` stored only in event data; bulk ack ignores unknown ids; `alert.acknowledged` audit one row per alert.
5. Resolved: L8. `pass_not_returned` is raised only for `blocked(not_returned)`, not for `lost`; and not for a manual block of a free pass (see item 9).
6. Resolved: L8 (R11 vs S3). `Alert.payload` stores only ids and non-PII values; `candidateName`, `name` and `phoneLast4` in `AlertDTO.payload` are read-time projections. `eod_open_items` payload is `{date, count, kind:'eod'|'carryover'}`.
7. Resolved: COORD-Q1 pull-forward default is now rounded up to 5 min, never the vacated slot (C-15, C-49, AC-C-28); the frontend spec fix is tracked separately.
8. Resolved: COORD-Q2 `DELETE /ready` on a non-Ready visit ⇒ 200 unchanged (C-2). Resolved: COORD-Q3 409 precedence (C-9, C-47, AC-C-29). Resolved: COORD-Q4 Ready target 409, `slotEnd < slotStart` 422, off-hours allowed (C-15, AC-C-30). Resolved: COORD-Q5 trim then reject whitespace-only (C-18, C-47).
9. Resolved: COORD-Q6 contact note on anonymised ⇒ 409 `ANONYMISED`, list shows `"[removed]"` (C-18). Resolved: COORD-Q7 no `pass_not_returned` from a manual block (§4.3, C-34, C-41; matches gate G-21). Resolved: COORD-Q8 alert titles (§4.3). Resolved: COORD-Q9 no new Late alert after undo (C-11).
10. Resolved: COORD-Q11 alerts list `pageSize` 1–50 default 20, 422 on bad values (§4.2, C-37; the decision's "limit" is read as the alerts list page size; suggestions `limit` stays 1–50, default 10). Resolved: COORD-Q12 `passesFullAlertMinutes` 1–240 default 15, clock over any pass change (C-40). Resolved: COORD-Q14 ack-all by filter (C-36). Resolved: COORD-Q15 404 for unknown references, 422 for disallowed fields (C-50). Resolved: COORD-Q16 `visit_arrived` ack and auto-resolve (C-34, C-35). Resolved: COORD-Q17 office days and today only (C-8).
11. Resolved: R1 to R7 and R12 applied (C-47). Resolved: JOBS-Q3 (`[officeOpenTime, endOfDayTime]`, acknowledged alert still blocks, C-40), JOBS-Q4, JOBS-Q6, JOBS-Q9 (C-5, C-7, C-8), ADMIN-Q14 (C-23), SCHED-Q6 (C-23), AUDIT-Q8 (C-17, C-27, C-46), AUDIT-Q13 (C-48), REPORTING-Q16 (§4.3). Frontend-only decisions (COORD-Q10, Q13, parts of Q1/Q16) are outside this file.