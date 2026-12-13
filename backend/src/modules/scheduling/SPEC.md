# scheduling — Module Specification

**Parent contract:** `backend/SPEC.md` (v1.0) and the binding resolutions R1, R4, R6, R7, R11, R13, R15 (`reconciliation.md`, which win over any conflicting text here). In this file `Rn` inside the rule tables are this module's own rule numbers; binding resolutions are written `res. Rn` or `Resolved: Rn`. This file adds detail and must not contradict them. Names of models, fields, enums, endpoints, events and jobs are the root's.

## 1. Purpose

Layer **L2** (imports L0 and L1 only; never `invites`, `gate`, `coordination`, `reporting`, `admin`, `realtime`).

Owns:
- Tables `JobRequirement`, `Candidate`, `Visit`, `VisitEvent`, `ImportBatch`.
- **The Visit state machine**: `VisitsService.transition()` is the only writer of `Visit.status` (root §1.3 rule 3). The transition table lives in `visit-state-machine.ts`.
- Requirements CRUD, visit CRUD, reschedule, cancel, duplicate check (D21, F-S4), day view (F-S5), bulk CSV/XLSX import with `ImportBatch` preview and commit (F-S3).
- The read model for visits, `VisitsQueryService`. Other modules read visits only through it.
- The sanctioned write API other modules call instead of writing scheduling tables (res. R4, section 4.3): `VisitsService.transition(tx, visitId, op, ctx)` with its named ops, `setInviteStatus`, `appendEvent(tx, visitId, type, data, {bumpVersion?})`, `flagLateBatch(tx, visitIds, at)`, `createVisitTx(tx, …)`, `anonymiseCandidate(tx, {candidateId, visitIds, candidateToo})`, and pure DTO mappers (L7). Invites (L2) may call these write methods.

Does not own: `Pass` writes, `Alert`, `ContactNote`, `EmailMessage`, e-mail sending, QR image rendering, or any Socket.IO emission.

## 2. Requirements traced

| ID | Where it lands |
|---|---|
| F-S1 | 3.1 requirements endpoints, rules R1-R5 |
| F-S2 | 3.1 visit create/edit/reschedule/cancel, R6-R22 |
| F-S3 | 3.1 import endpoints, R40-R50 |
| F-S4, D21 | duplicate check, R10-R13, `uq_visit_candidate_date` backstop |
| F-S5 | `GET /schedule/day`, R30-R32 |
| D24 | R20 cancel only while `scheduled` |
| D13, D25 | `unscheduled_add` / `unscheduled_link` ops (T11-T12), `createVisitTx`, R65 |
| D14, D22 | T2, T5 transitions clear or keep `ready` as the root table says (R60-R62) |
| F-T1, F-T2 (primitives only) | ops `ready_mark`/`ready_clear`/`late_flag` write the flags; the policy and jobs belong to `coordination` |
| F-A3 (primitive only) | T15 op `correct{set, reason}` driven by `admin` (res. R13) |
| F-I1/F-I2 (trigger side) | emits `visit.created/updated/rescheduled/cancelled`; sets `qrToken` / `qrInvalidatedAt` |
| W1, W2.2-W2.3, E1, E9, E10, E12 | state machine and QR validity rules |
| N3 (visit half), N7, N10, O22/S8, S3, S12 | conditional UPDATEs, `VisitEvent` in-tx, IST dates, `If-Match`, PII-free event data, `occurredAt` |
| N8, D16/O17 | `anonymiseCandidate` for scheduling-owned tables, called by admin's `AnonymisationService` (R70, res. R4) |
| D35 | this file |

## 3. Planned files

Layout per root section 2: `controllers/`, `services/`, `dto/`, `events/`, `listeners/`, `jobs/`. Under `backend/src/modules/scheduling/`:

| File | Role |
|---|---|
| `scheduling.module.ts` | Wiring; exports `VisitsService`, `VisitsQueryService`, `SchedulingAnonymiser` (named to avoid clashing with admin's `AnonymisationService`) |
| `visit-state-machine.ts` | The transition table T1-T15 as data (from, to, actor roles, preconditions, side-effect set, emitted event). Pure, no I/O; unit-tested over every from x to cell |
| `controllers/requirements.controller.ts` | `/requirements*` |
| `controllers/visits.controller.ts` | `/visits`, `/visits/:id*`, `/visits/duplicate-check`, `/schedule/day` |
| `controllers/imports.controller.ts` | `/imports/visits/*` |
| `services/visits.service.ts` | `transition(tx, visitId, op, ctx)` (named ops, 4.3), `createVisitTx`, `updateVisit`, `reschedule`, `flagLateBatch` (batch form of `late_flag`), `setInviteStatus`, `appendEvent`, `anonymiseCandidate` delegate; pure DTO mappers |
| `services/visits-query.service.ts` | `getDto/getDtos`, `list`, `dayView`, `findByQrToken`, `resolveQr`, `searchByNameOrPhone`, `matchForUnscheduled`, `findDuplicates`, `getEvents` |
| `services/requirements.service.ts` | Requirement CRUD, archive |
| `services/candidates.service.ts` | Find-or-create by e-mail, PII edits, phone normalisation (internal) |
| `services/duplicate-check.service.ts` | One implementation of the D21 check shared by create, PATCH, reschedule, import |
| `services/import.service.ts` | Parse, validate, preview, commit |
| `services/import-template.service.ts` | CSV/XLSX template generation |
| `services/scheduling-anonymiser.service.ts` | `anonymiseCandidate(tx, …)`: in-place anonymisation of `Candidate`, `Visit`, `VisitEvent`, `ImportBatch.rows`; called only by admin's `AnonymisationService` (res. R4) |
| `dto/*.ts` | Zod schemas: `VisitDTO` mapper, create/patch/reschedule/cancel bodies, import row, list filters |
| `events/*.ts` | `VisitCreatedEvent`, `VisitUpdatedEvent`, `VisitRescheduledEvent`, `VisitCancelledEvent` |
| `*.spec.ts` | Colocated unit tests (state machine 100 % coverage gate, IST math, QR validity, import parser) |

No listeners and no jobs: scheduling reacts to nothing and runs on no schedule.

## 4. Data / API contracts

### 4.1 Endpoints owned (shapes, status codes and error codes as root section 6.4; detail below)

All routes `@Roles('ta')` (Admin implied). Mutations need `X-Requested-With: ivm`. Security has no access (403).

| Method + path | Request detail | Response / notes |
|---|---|---|
| `GET /requirements` | `active` (bool), `q` (code/title, min 2), `page`, `pageSize`; default sort `title` | `RequirementDTO[]`, `meta` |
| `POST /requirements` | `code` `^[A-Z0-9._-]{2,40}$` (input upper-cased), `title` 1-150, optional `hiringManager`, `panelText` | 201. 409 `CODE_TAKEN` |
| `GET /requirements/:id`, `PATCH` | PATCH `title`, `hiringManager`, `panelText`; `code` is immutable; `If-Match` required | 412 `VERSION_CONFLICT`, 428 |
| `POST /requirements/:id/archive`, `/unarchive` | no body | sets `active` + `archivedAt` together; idempotent; audited |
| `GET /visits` | `date` or `dateFrom`+`dateTo` (default today; span <= 366 days), `requirementId`, `status`, `late`, `ready`, `inviteStatus`, `q`, `sort` (allow-list `slotStart`, `-slotStart`, `candidateName`, `status`, `createdAt`; default `slotStart`) | `VisitDTO[]`, `meta{page,pageSize,total}` |
| `GET /schedule/day` | `date` required | `{date, groups:[{requirement, visits}]}` (R30-R32); ETag / `If-None-Match` |
| `POST /visits` | root body. `candidate.name` 1-120, `email` required, `phone` required (A5, A4), `slotStart` required | 201 `VisitDTO` + `Location` |
| `POST /visits/duplicate-check` | `{email?, phone?, visitDate, excludeVisitId?}` (at least one of email/phone; `excludeVisitId` leaves the visit being edited out of the match, res. R7) | `{duplicates:[{visitId,status,slotStart}]}`; warn-only, never blocks |
| `GET /visits/:id`, `GET /visits/:id/events` | events: `cursor`, `limit` <= 200, ascending `id` | `VisitDTO` / `VisitEventDTO[]` + `meta.nextCursor` |
| `PATCH /visits/:id` | root body, `If-Match` required | `VisitDTO` |
| `POST /visits/:id/reschedule` | `{visitDate, slotStart, slotEnd?}`, `If-Match` required | 201 `{old, new}` |
| `POST /visits/:id/cancel` | `{reason?}` <= 300, `If-Match` required | `VisitDTO` |
| `GET /imports/visits/template` | `format=csv|xlsx` (default csv) | file download; header row only plus one example row |
| `POST /imports/visits/preview` | multipart `file`, <= `IMPORT_MAX_BYTES` (2 MiB), <= `IMPORT_MAX_ROWS` (500) | 201 `{batchId, totalRows, validRows, errorRows, rows:[{rowNumber, status:"valid"\|"invalid"\|"duplicate", errors:[{field,code,message}], data}]}`; a `duplicate` row counts as invalid (in `errorRows`) (res. R7) |
| `GET /imports/visits/:batchId` | - | preview again; 404; 410 `IMPORT_EXPIRED` |
| `POST /imports/visits/:batchId/commit` | `{skipInvalid?=false}` | 200 `{created, skipped, visitIds[]}`; 409 `IMPORT_HAS_ERRORS` (`details:{invalidRows, validRows}`) when invalid rows exist and `skipInvalid=false` (res. R7) |
| `DELETE /imports/visits/:batchId` | - | 204; sets `status=discarded` and nulls `rows`; 404, 410 `IMPORT_EXPIRED` (res. R7) |

Error codes used (all in root 6.8 except the one flagged in 11): `VALIDATION_ERROR`, `VISIT_DATE_INVALID`, `DUPLICATE_VISIT`, `REQUIREMENT_ARCHIVED`, `CODE_TAKEN`, `INVALID_TRANSITION`, `VERSION_CONFLICT`, `PRECONDITION_REQUIRED`, `IMPORT_INVALID`, `IMPORT_HAS_ERRORS`, `IMPORT_EXPIRED`, `NOT_FOUND`, `FORBIDDEN`.

### 4.2 Prisma models

| Model | Access |
|---|---|
| `JobRequirement`, `ImportBatch` | read + write. All UUID PKs use `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid` (res. R6); raw INSERTs need no id, but raw SQL must quote camelCase columns and still set `"updatedAt"` |
| `Candidate` | read + write (find-or-create, PII edits, anonymise) |
| `Visit` | read + write (every column except the `Pass` link `heldPass`, which only `gate` writes via `Pass.currentVisitId`) |
| `VisitEvent` | write (insert only, in the mutating tx); read; `@@index([recordedAt])` (res. R6, used by the audit feed range scan) |
| `Pass` (via `Visit.heldPass`), `ContactNote` (latest outcome), `UnscheduledArrival` (via `unscheduledOrigin`) | **read-only**, only as Prisma relation includes to fill `currentPassNumber`, `lastContactOutcome`, `unscheduledArrivalId` in `VisitDTO` (gap G3) |
| `Settings` | read via `SettingsService` (office days/hours, `graceMinutes`) |
| `AuditLog` | write via `AuditService.record` for requirement and import actions only |

### 4.3 Internal service contract (consumed by `gate`, `coordination`, `admin`, `invites`)

`VisitsService.transition(tx, visitId, op, ctx)` (res. R4). `op` is one of the named ops: `arrive` (T1/T2), `admit{passNumber, occurredAt, backEntered, expectedVersion}` (T3), `exit` (T4, T14), `step_out` (T5), `left_before_admit` (T6), `no_show` (T7), `no_show_undo` (T8), `cancel` (T9), `unscheduled_add` (T11), `unscheduled_link` (T12), `correct{set, reason}` (T15), `pull_forward`, `ready_mark`, `ready_clear`, `late_flag`. `ctx` carries the actor/device/ip (from `RequestContext`), optional `expectedVersion`, `occurredAt`, `reason`, and, for `exit`, `step_out` and close-open (T14), `passOutcome: returned|not_returned|lost` (res. R2, L1; written to `Visit.passOutcome` and recorded in `VisitEvent.data`, the pass effect is the caller's). Gate close-open (T14) calls op `exit` with VisitEvent type `eod_closed` and `backEntered=true` (L7). Returns `{visit, previous}`. **`transition()` publishes no events and never writes `Pass`**: the caller (gate, coordination, admin) owns the transaction and the advisory pool lock, runs `PassService` (admit preconditions 5-7 are `PassService`'s; every `PassService` method takes an explicit `at`, no SQL `now()`, res. R6) and appends its domain events to the after-commit queue in the same transaction. T10 (reschedule) runs inside scheduling (new visit via `createVisitTx`, old visit marked `rescheduled`); `unscheduled_link` to an other-date visit reuses that logic and returns the new visit. Errors are `AppError`s with the root codes.

Other primitives, all taking `tx`:

| Method | Caller | Purpose |
|---|---|---|
| `createVisitTx(tx, input, opts{source, initialStatus, arrivedAt?})` | self (`createVisit` wrapper), `unscheduled_add` (T11), T12 reschedule-to-today | Find-or-create candidate, duplicate check, QR token, insert, `created` event |
| `reschedule` (internal, T10) | self; reused by op `unscheduled_link` for other-date matches (new visit created `arrived_waiting`) | Not exported separately |
| op `pull_forward` | `coordination` | Slot edit with late recompute; event `pulled_forward` (PATCH slot edits use the same internal logic with event `updated`) |
| ops `ready_mark` / `ready_clear` | `coordination` | F-T1 flag write (R60) |
| op `late_flag`; batch form `flagLateBatch(tx, visitIds, at)` (L7) | `coordination` (`late-check`) | One conditional `UPDATE ... WHERE id = ANY($visitIds) ... RETURNING` plus `late_flagged` events (actor system); `at` is the explicit timestamp for `lateAt`/`updatedAt` |
| `setInviteStatus(tx, visitId, status, {emailMessageId, reason?})` | `invites` | Writes `inviteStatus`, `inviteUpdatedAt`; event `invite_sent`/`invite_failed` (gap G1) |
| `appendEvent(tx, visitId, type, data, {bumpVersion?})` | any module | Root-sanctioned `VisitEvent` insert (L7). With `bumpVersion:true` it also bumps `Visit.version` in the same statement; contact notes call it with `type='contact_noted'`, `bumpVersion:true`, so `POST /visits/:id/contact-notes` makes `visit.upsert` fire (res. R1, gap G9) |
| `anonymiseCandidate(tx, {candidateId, visitIds, candidateToo})` | `admin` (`AnonymisationService`) | R70 |
| pure DTO mappers (`toVisitDto`, `toVisitEventDto`) | any module | No I/O |

## 5. Business rules

### 5.1 Requirements

| # | Rule |
|---|---|
| R1 | `code` is upper-cased on input, unique, and **immutable after create** (res. R7); a duplicate returns 409 `CODE_TAKEN`. |
| R2 | Archiving sets `active=false`, `archivedAt=now`; unarchiving reverses both. Archiving an already archived requirement is a no-op 200. |
| R3 | An archived requirement rejects **new** visits (create, import row, PATCH changing `requirementId` to it, T11) with 409 `REQUIREMENT_ARCHIVED`. Existing visits, reschedule of an existing visit, and reads are unaffected. |
| R4 | Every requirement write bumps `version`, requires `If-Match` on PATCH, and writes `AuditLog` `requirement.created/updated/archived/unarchived` with `changedFields` only (no free text values). |
| R5 | `GET /requirements` defaults to `active=true` when the filter is omitted. |

### 5.2 Create, edit, duplicate check

| # | Rule |
|---|---|
| R6 | `POST /visits` runs in one transaction: validate, find-or-create `Candidate`, duplicate check, insert `Visit(status=scheduled, source=manual, inviteStatus=pending)`, insert `created` event, publish `visit.created` after commit. |
| R7 | **Date validity.** `visitDate >= today` (IST) and `ISO weekday ∈ Settings.officeDays`, else 422 `VISIT_DATE_INVALID`. `slotStart` must fall on `visitDate` (IST) between `officeOpenTime` (inclusive) and `officeCloseTime` (exclusive), else 422 `VALIDATION_ERROR` (path `slotStart`). `slotEnd`, if given, is later than `slotStart` on the same date. A slot earlier than now is allowed for today. |
| R8 | **Candidate resolution.** Look up `Candidate` by lower-cased e-mail. Found: reuse; if `name` or normalised `phone` differ, update the candidate (latest wins) and record the field names in `changedFields`. Not found: create. Phone is **not** used to merge candidates. Anonymised candidates have null e-mail and never match. |
| R9 | A new visit copies `requirement.panelText` into `panelText` when the request omits it. A QR token is generated for every non-`unscheduled` visit: 32 random bytes, base64url (43 chars), unique; retry up to 3 times on a unique-index collision. The token is not returned in `VisitDTO` and no endpoint exposes it; E2E tests read it through a SQL helper (res. R15). |
| R10 | **Duplicate check (D21, F-S4).** A duplicate exists when another visit has `visitDate` equal to the target date, `status NOT IN (cancelled, rescheduled)` (so `no_show`, `exited` and `unscheduled` visits count), and its candidate has the same lower-cased e-mail **or** the same normalised phone. The visit being edited is excluded (`excludeVisitId` on the check endpoint, res. R7; the writer's own visit id internally). |
| R11 | Create, PATCH (e-mail or phone change), reschedule (target date) and import commit **block** on a duplicate with 409 `DUPLICATE_VISIT` and `details.existingVisitId`. `POST /visits/duplicate-check` only reports. |
| R12 | A unique violation on `uq_visit_candidate_date` (race) is mapped to the same 409 `DUPLICATE_VISIT`. |
| R13 | The duplicate check lives in one service used by every writer; no caller re-implements it. |
| R14 | **PATCH.** `slotStart`, `slotEnd`, `requirementId` and `candidate.email` are editable only while `status=scheduled`; the slot must stay on the same `visitDate` (a date change is a reschedule). Otherwise 409 `INVALID_TRANSITION` with `details.status`. `candidate.name`, `candidate.phone`, `panelText`, `notes` are editable in any status except an anonymised visit (409 `INVALID_TRANSITION`). |
| R15 | Changing `candidate.email` to an e-mail owned by a different `Candidate` row is rejected with 422 `VALIDATION_ERROR` (path `candidate.email`); no silent merge (gap G6). |
| R16 | After a slot change, recompute `late`: if `late=true` and `now < newSlotStart + graceMinutes`, set `late=false`, `lateAt=null` and list `late` in `changedFields`. `late` is never set to true by PATCH. |
| R17 | `notifyCandidate` defaults to false. `emailChanged` forces an updated invite regardless. The event carries `changedFields[]`, `slotChanged`, `emailChanged`, `notifyCandidate`. |
| R18 | A PATCH with no effective change returns 200 with the current resource, bumps no version and emits nothing. |
| R19 | Every write bumps `version` in the same `UPDATE` and returns `ETag`. Edit, reschedule and cancel require `If-Match` (428 if missing, 412 `VERSION_CONFLICT` with `current` if stale). |

### 5.3 Cancel and reschedule

| # | Rule |
|---|---|
| R20 | **Cancel (T9)** only from `scheduled` (D24); any other status gives 409 `INVALID_TRANSITION` with `details.status`. Effects: `status=cancelled`, `cancelledAt`, `cancelReason`, `ready=false`, `qrInvalidatedAt=now`, event `cancelled`, publish `visit.cancelled`. `late` is left as is. |
| R21 | **Reschedule (T10)** from `scheduled` or `no_show` only. New `visitDate` must differ from the old one, be an office day and `>= today`; the duplicate check runs on the new date excluding the old visit. In one transaction: old visit -> `rescheduled` (`ready=false`, `qrInvalidatedAt=now`, event `rescheduled`); new visit inserted with `status=scheduled`, `source=manual`, new `qrToken`, `rescheduledFromId=old.id`, carrying candidate, requirement, `panelText`, `notes`, `late=false`, `ready=false`, `inviteStatus=pending`, `created` event with `data.rescheduledFromId`. Publish `visit.rescheduled` after commit. A no-show reschedule leaves the old `noShowAt` intact. |
| R22 | A visit that already has a `rescheduledTo` cannot be rescheduled again (its status is `rescheduled`, so R21 rejects it). |

### 5.4 Day view and listing

| # | Rule |
|---|---|
| R30 | `GET /schedule/day` returns every visit of `date`, all statuses (cancelled and rescheduled included; the UI filters, res. R7), one `VisitDTO` each, grouped by requirement. |
| R31 | Groups are ordered by earliest `slotStart` in the group, then requirement `title`; visits inside a group by `slotStart`, then candidate name. |
| R32 | The response supports `ETag`; it is a read-only projection of `Visit` plus the DTO joins, built with a fixed number of queries (no N+1) for up to 400 rows. |
| R33 | `GET /visits` `q` matches case-insensitive partial on candidate name, phone or e-mail (min 2 chars) using the trigram indexes. |

### 5.5 Import (F-S3)

| # | Rule |
|---|---|
| R40 | Accepted: `.csv` (UTF-8, optional BOM, comma) and `.xlsx` (first sheet). Header row must equal the template columns `name,email,phone,requirementCode,visitDate,slotStart,slotEnd,panelText,notes` (case-insensitive, any order); otherwise 422 `IMPORT_INVALID`. > 500 data rows, > 2 MiB, empty file, or unreadable file also give 422 `IMPORT_INVALID`. Fully blank rows are ignored. |
| R41 | Cell formats (res. R7): `visitDate` is an IST `YYYY-MM-DD` (Excel date cells accepted); `slotStart`/`slotEnd` are `HH:mm` 24 h on `visitDate` in IST (no ISO date-times). `phone` is E.164 or a 10-digit Indian mobile, normalised to E.164; any other form is a row error. `email`, `phone`, `name`, `requirementCode`, `visitDate`, `slotStart` are required. Values are trimmed and e-mail lower-cased. |
| R42 | Each row is validated with the same rules as `POST /visits` (R7, R3, R8-R11). `requirementCode` is matched case-insensitively; unknown or archived codes are row errors. Row status: `valid`, `invalid` (with `errors[{field, code, message}]`) or `duplicate`; `duplicate` counts as invalid in `errorRows` (res. R7). The visit date must be an office day and the slot within office hours (res. R7 rule above); candidates match by e-mail only (res. R8). |
| R43 | A row is `duplicate` when it matches an existing visit per R10 **or** an earlier row of the same file (same e-mail or phone, same date); the first row of a pair stays `valid`. |
| R44 | Preview creates an `ImportBatch(status=previewed, expiresAt=now+24h)` with `rows` (validated data plus per-row errors, which is PII), counts, and writes `AuditLog import.previewed` (counts only). Nothing is written to `Visit`. |
| R45 | Commit runs in **one transaction**: re-validates every row (state may have changed since preview), creates visits via `createVisit` with `source=import`, `importBatchId`, `created` events, then sets `status=committed`, `committedAt`, `rows=null`, and writes `AuditLog import.committed` (counts). One `visit.created` event per visit is published after commit. |
| R46 | If any row is `invalid` or `duplicate` (at preview or at the commit re-validation) and `skipInvalid=false`: 409 `IMPORT_HAS_ERRORS` with `details:{invalidRows, validRows}` (res. R7), nothing written. With `skipInvalid=true`: invalid rows are skipped and counted in `skipped`. |
| R47 | Commit of an already committed batch: 409 `INVALID_TRANSITION` with `details.status=committed`. A client retry with the same `Idempotency-Key` replays the first response instead. |
| R48 | A batch past `expiresAt` (or with `rows=null` and `status=previewed`) returns 410 `IMPORT_EXPIRED` and is lazily set to `expired`. |
| R49 | Any T or A user may read, commit or discard any batch. `DELETE /imports/visits/:batchId` sets `status=discarded` and nulls `rows` (R7); a discarded batch returns 410 on read and commit. No PII is retained after discard. |
| R50 | The template endpoint produces the exact header from R40 plus one example row; xlsx has text-formatted columns so phone leading `+` and zeros survive. |

### 5.6 State machine (`transition()`)

| # | Rule |
|---|---|
| R51 | Transitions T1-T15 behave exactly as root 5.1: preconditions, side effects, timing formulas, `If-Match` optionality (S8). The table in `visit-state-machine.ts` is the only place statuses are changed; a lint rule forbids `status:` in any Prisma `update/updateMany` outside `visits.service.ts`. |
| R52 | Each transition is a conditional `UPDATE ... WHERE id=? AND status=<from> [AND version=?] RETURNING *`; 0 rows triggers a re-read that returns the precise error: `INVALID_TRANSITION` (`details.status`), `VISIT_NOT_TODAY`, `NOT_READY_TO_ADMIT`, or 412 `VERSION_CONFLICT` (+`current`). |
| R53 | Within the same tx, `transition()` inserts the `VisitEvent` (type, `fromStatus`, `toStatus`, `occurredAt`, `recordedAt`, `backEntered`, actor kind/id/role, `deviceId`, `ip`, `reason`, `data`) taking actor/device/ip from `RequestContext`. A job context yields `actorKind=system`. |
| R54 | **Timing maintenance**: arrive sets `arrivedAt` and `firstArrivedAt` (if null); admit adds `admittedAt - arrivedAt` to `totalWaitSec`; exit and step-out add `exitedAt|steppedOutAt - admittedAt` to `totalInsideSec`; left-before-admit adds `exitedAt - arrivedAt` to `totalWaitSec`; T14 from `stepped_out` adds nothing (interval already closed). Negative intervals clamp to 0. |
| R55 | `ready=false` is cleared by T3, T5, T6, T7, T9, T10 (old visit); T2 (re-entry) leaves it false (D22). T4 and T14 need no clear because `ready` is already false after T3. |
| R56 | **Back-entry (S12).** Gate actions accept `occurredAt`. It must satisfy `visitDate 00:00 IST <= occurredAt <= now` and `>= occurredAt` of the visit's latest status event; else 422 `BACKDATE_INVALID`. When supplied, `VisitEvent.backEntered=true` and `Visit.backEntered=true`. T14 is always back-entered. |
| R57 | **Invariants I1-I6** (root 5.1) are asserted in the service before commit for T15, and enforced by the DB CHECKs; a CHECK violation is mapped to 422 `CORRECTION_INVALID`. |
| R58 | **T15 `correct` (res. R13)** is op `correct{set, reason}`: mandatory `reason` (>= 10 chars); `rescheduled` visits cannot be corrected (422 `CORRECTION_INVALID`); every supplied timestamp must be <= now and fall on the visit's `visitDate` (IST); `exitedAt` is required when setting `exited`. It is recorded as a `corrected` `VisitEvent` with `data.before` / `data.after` (changed columns, non-PII) and does **not** set `backEntered` (reserved for paper-fallback back-entry, R56). It emits no pass changes itself; `admin` performs them through `PassService` in the same tx. |
| R59 | `transition()` never calls another module, never publishes events and never writes `Pass` (res. R4). |
| R60 | **Ready flag.** Ops `ready_mark`/`ready_clear` require status `scheduled` or `arrived_waiting` and `visitDate = today`; setting an already set flag (or clearing a clear one) is a no-op without version bump or event. Marking sets `readyAt=now`, `readyById`; events `ready_marked`/`ready_cleared`. |
| R61 | **Late flag.** `flagLateBatch(tx, visitIds, at)` performs one `UPDATE "Visit" SET late=true, "lateAt"=$at, version=version+1, "updatedAt"=$at WHERE id = ANY($visitIds) AND visitDate=:today AND status='scheduled' AND late=false AND slotStart + graceMinutes*interval '1 minute' <= $at RETURNING id` (`late-check` selects the due ids; the predicate is repeated as the guard, with `at` instead of SQL `now()`), then inserts one `late_flagged` event per row. Re-running it changes nothing. The raw statement quotes camelCase columns and sets `"updatedAt"` explicitly (res. R6); it is the batch form of op `late_flag`. |
| R62 | `late` and `ready` are written only through ops `late_flag`/`ready_mark`/`ready_clear` and the T-rules above (plus R16 and T15). |
| R63 | **QR validity** (`resolveQr(token, today)`): unknown token -> `unknown`; `visitDate != today` -> `wrong_date`; `qrInvalidatedAt` set -> `cancelled` (status `cancelled`) or `invalidated` with reason `rescheduled` (status `rescheduled`) or `anonymised` (visit anonymised); else `valid`. Precedence: `unknown`, then `cancelled`/`invalidated`, then `wrong_date`. Status `no_show` leaves the QR `valid`; refusal comes from T1 (root T7). `gate` maps these to `QR_UNKNOWN` / `QR_CANCELLED` / `QR_INVALIDATED{reason}` / `QR_WRONG_DATE` (L3). `resolveQr` takes the **bare** token (gate strips the `IVM1.` prefix, res. R3) and, for `wrong_date`, `cancelled` and `invalidated`, also returns `{visitId, candidateName, visitDate, slotStart, phoneLast4}` so gate can fill `details` and prefill the unscheduled form (res. R3). |
| R64 | `setInviteStatus` updates only `inviteStatus` and `inviteUpdatedAt`, bumps `version`, and appends `invite_sent` (for `sent`) or `invite_failed` (for `failed`, `bounced`, `complaint`, with `data.inviteStatus`); other values (`delivered`, `pending`) write no event. It refuses `not_applicable` visits. |
| R65 | Ops `unscheduled_add` (T11) and `unscheduled_link` (T12) (via `createVisitTx` with `initialStatus=arrived_waiting`) sets `source=unscheduled`, `inviteStatus=not_applicable`, `qrToken=null`, `arrivedAt=firstArrivedAt=` the supplied time (the `UnscheduledArrival.recordedAt`, per root T11/T12); it still runs the D21 duplicate check. T12 (reschedule-to-today) creates the new visit the same way with `source=manual`. |
| R70 | **`anonymiseCandidate`** (res. R4; called by admin's `AnonymisationService`, never by anything else) applies exactly root 10.7 to scheduling tables: `Candidate` (`name="Anonymised"`, e-mail/phone null, `anonymisedAt`), `Visit` (`notes`, `panelText`, `qrToken` null; `qrInvalidatedAt` set; `anonymisedAt`), `VisitEvent` (`reason` null, `data` reduced to a whitelist of non-PII keys), `ImportBatch.rows` null. They never touch statuses, flags, timestamps, durations, `passNumber` or `requirementId`. They bump `version` but append no event. |

### 5.7 PII in events (S3)

| # | Rule |
|---|---|
| R71 | `VisitEvent.data` and `AuditLog` carry field **names** (`changedFields`) and non-PII values only (ids, enums, timestamps, pass numbers, `passOutcome`, booleans). Never name, e-mail, phone, `notes`, `panelText`. |
| R72 | Every `VisitDTO` that carries live durations includes `asOf` (server time) so clients render durations from `asOf` plus a local clock (res. R11). |

## 6. Events

**Emitted (after commit, via `EventBus.publishAfterCommit(tx, ...)`):**

| Event | Payload (besides base) | When |
|---|---|---|
| `visit.created` | `visitId, visitDate, source` | R6, R45, T11 |
| `visit.updated` | `visitId, visitDate, changedFields[], slotChanged, emailChanged, notifyCandidate` | R14-R17 |
| `visit.rescheduled` | `oldVisitId, newVisitId, oldDate, newDate` | R21 (also T12) |
| `visit.cancelled` | `visitId, visitDate` | R20 |

`visit.arrived`, `visit.admitted`, `visit.exited` etc. are emitted by the caller of `transition()` (`gate`, `coordination`, `admin`), not by scheduling (`transition()` publishes nothing, res. R4). Events from ops `ready_mark`/`ready_clear`/`late_flag` and from `setInviteStatus`/`appendEvent` are emitted by their callers (`visit.ready_changed`, `visit.late_flagged`, `visit.contact_noted {visitId, visitDate, version}` by `coordination`; `invite.status_changed` by `invites`). `visit.contact_noted` causes `visit.upsert` because `appendEvent('contact_noted')` bumps `Visit.version` (res. R1).

**Consumed:** none.

**Socket events triggered (indirectly, by `realtime` listening to the above):** `visit.upsert` (cause = `VisitEventType`) and `counters.updated` on `staff:{date}`; for reschedule on both dates.

## 7. Dependencies

| Allowed | Notes |
|---|---|
| `common` | `EventBus`, `Clock`/IST helpers, `RequestContext`, `AppError`, Zod primitives (`Phone`, `Email`, `IsoDate`, `Pagination`), `generateQrToken()` (gap G2) |
| `config` | `SettingsService.get()` |
| `database` | `PrismaService`, `TxClient` |
| `audit` | `AuditService.record(tx, ...)` |
| `auth` | none; `RolesGuard` and role decorators live in `common` (res. R4), `SessionGuard` is global; no service import |

Forbidden: any import of `invites`, `gate`, `coordination`, `reporting`, `admin`, `realtime`, `jobs` (even types). Consumers import only `VisitsService`, `VisitsQueryService`, `SchedulingAnonymiser`. Third-party: a CSV parser and an XLSX reader (maintained libraries), `multer` for upload.

## 8. Edge cases

| Case | Handling |
|---|---|
| Two TAs edit one visit | Stale `If-Match` -> 412 `VERSION_CONFLICT` with `current`; UI merges (O22). |
| Two TAs create the same candidate/day concurrently | Second hits `uq_visit_candidate_date` -> 409 `DUPLICATE_VISIT` (R12). |
| Candidate booked, no-show, TA tries `POST /visits` again same day | Blocked: `no_show` counts as active (R10). TA undoes the no-show (coordination) or reschedules to another date. |
| Candidate already `cancelled` for the day, re-booked same day | Allowed: `cancelled`/`rescheduled` are excluded from the check and from the unique index. |
| Two interviews for one candidate the same day (E10) | Blocked by D21; TA records the second in `notes`/`panelText`. |
| Reschedule to the same date | 422 `VALIDATION_ERROR` (path `visitDate`); use PATCH for a slot change. |
| Reschedule from `arrived_waiting` or later | 409 `INVALID_TRANSITION` (D24 spirit; T10 only from `scheduled`/`no_show`). |
| Reschedule to a non-office day or the past | 422 `VISIT_DATE_INVALID`. |
| Cancel a `scheduled` visit whose date has passed | Allowed (clean-up, W8.3); `invites` skips the e-mail for past dates. |
| Slot moved later after `late=true` | R16 clears `late`; the `late` alert is resolved by `alerts-reconcile`. |
| Edit e-mail of a visit whose invite is `queued` | `emailChanged=true`; `invites` coalesces (renders at send time to the new address). |
| QR token collision | Retry up to 3 times, then 500. Probability negligible (256 bit). |
| Same import file uploaded twice | Two independent batches; the second previews rows as `duplicate` (R43); committing it with `skipInvalid=true` creates nothing. |
| `duplicate-check` while editing a visit | Pass `excludeVisitId` so the visit does not match itself (res. R7). |
| Import with `slotStart` as an ISO date-time or a non-E.164 / non-10-digit phone | Row `invalid` with a `code` per field (R41). |
| Correct a `rescheduled` visit, or a timestamp in the future / on another day | 422 `CORRECTION_INVALID` (R58). |
| Import row with a formula-like cell (`=SUM(...)`) | Stored as literal text; escaped at export time by `reporting`. |
| Preview of 500 rows | One query pre-loads requirements and same-date visits; no per-row queries. |
| Committing while another TA adds a conflicting visit | Re-validation (R45) catches it; row becomes skipped or the commit is rejected per `skipInvalid`. |
| Admin lowers `officeDays` after visits were booked | Existing visits are unaffected; only new writes validate. |
| Requirement archived with future visits | Visits remain schedulable-through (reschedule/PATCH without requirement change) and visible. |
| Visit already anonymised | Reads return anonymised DTO; writes to PII fields give 409 `INVALID_TRANSITION`; status transitions still follow the table. |
| Back-entered `occurredAt` before previous event | 422 `BACKDATE_INVALID` (R56). |

## 9. Acceptance criteria

| # | Given / When / Then |
|---|---|
| AC1 | Given an active requirement and an office day, when TA posts a valid visit, then 201 with `status=scheduled`, `inviteStatus=pending`, `version=1`, a `created` `VisitEvent` with the actor and device, and `visit.created` is published once after commit (R6). |
| AC2 | Given the same e-mail on the same date exists as `scheduled`, `no_show` or `exited`, when TA posts another visit, then 409 `DUPLICATE_VISIT` with `existingVisitId`; the same call succeeds if the existing one is `cancelled` or `rescheduled` (R10-R11). |
| AC3 | Given a different e-mail but the same phone on the same date, when TA creates a visit, then 409 `DUPLICATE_VISIT` (R10). |
| AC4 | Given two parallel creates for one candidate and date, when both commit, then exactly one succeeds and the other returns 409 `DUPLICATE_VISIT` (R12). |
| AC5 | Given a Sunday (not in `officeDays`) or yesterday, when TA creates a visit, then 422 `VISIT_DATE_INVALID`; a slot outside office hours gives 422 `VALIDATION_ERROR` on `slotStart` (R7). |
| AC6 | Given an archived requirement, when TA creates a visit, imports a row, or PATCHes to it, then 409 `REQUIREMENT_ARCHIVED`; rescheduling an existing visit of that requirement still works (R3). |
| AC7 | Given a `scheduled` visit at version 3, when TA PATCHes the slot with `If-Match: "3"`, then version becomes 4 and `visit.updated` has `slotChanged=true`; with `If-Match: "2"` then 412 with `current`; without the header 428 (R19). |
| AC8 | Given a `late=true` scheduled visit and `now < newSlotStart + grace`, when the slot is PATCHed later, then `late=false`, `lateAt=null`, `changedFields` contains `late` (R16). |
| AC9 | Given status `arrived_waiting`, when TA PATCHes `slotStart`, `candidate.email` or `requirementId`, then 409 `INVALID_TRANSITION`; PATCHing `notes` succeeds (R14). |
| AC10 | Given a visit PATCHed to an e-mail owned by another candidate, then 422 `VALIDATION_ERROR` on `candidate.email` and nothing changes (R15). |
| AC11 | Given a `scheduled` visit, when TA cancels with `If-Match`, then `status=cancelled`, `ready=false`, `qrInvalidatedAt` set, `visit.cancelled` published; given `arrived_waiting`, `inside`, `exited` or `no_show`, then 409 `INVALID_TRANSITION` with `details.status` (R20). |
| AC12 | Given a `scheduled` visit, when rescheduled to another office date, then the response holds `old.status=rescheduled` and a `new` visit (`scheduled`, new `qrToken`, `rescheduledFromId=old.id`, inherited candidate/requirement/panel/notes, `late=false`, `ready=false`), exactly one `visit.rescheduled` is emitted, and scanning the old token reports `invalidated/rescheduled` (R21, R63). |
| AC13 | Given a `no_show` visit, when rescheduled, then it succeeds and `noShowAt` on the old row is unchanged (R21). |
| AC14 | Given a reschedule target date on which the candidate already has an active visit, then 409 `DUPLICATE_VISIT` and the old visit is unchanged (R21). |
| AC15 | Given a day with visits in three requirements, when TA requests `/schedule/day`, then groups are ordered by earliest slot then title and visits by slot then name; cancelled and rescheduled visits are included with their status (R30-R31). |
| AC16 | Given a valid 120-row CSV, when TA previews, then 201 with counts and per-row `valid`; no `Visit` rows exist; an `ImportBatch` with `previewed` exists (R44). |
| AC17 | Given a file with a bad header, 501 rows, or 3 MiB, when previewed, then 422 `IMPORT_INVALID` and no batch is created (R40). |
| AC18 | Given rows with unknown requirement code, bad date, bad phone, and a repeat of an earlier row, then each is reported with its own `errors[{field,code,message}]`, row statuses are `invalid`/`duplicate`, the repeat is `duplicate`, and `errorRows` counts the duplicates (R42-R43, res. R7); an ISO date-time in `slotStart` is `invalid` and `+919876543210` and `9876543210` both normalise to E.164 (R41). |
| AC19 | Given a batch with one error row, when committed with `skipInvalid=false`, then 409 `IMPORT_HAS_ERRORS` with `details:{invalidRows, validRows}` and zero visits; with `skipInvalid=true`, `created = valid rows`, `skipped = 1`, all in one transaction, each with `source=import`, `importBatchId`, and one `visit.created` each; `rows` becomes null (R45-R46). |
| AC20 | Given a conflicting visit created after preview, when the batch is committed, then re-validation treats that row as invalid (R45). |
| AC21 | Given a committed batch, when committed again, then 409 `INVALID_TRANSITION`; with the same `Idempotency-Key` the first response is replayed (R47). |
| AC22 | Given a batch 25 h old, when fetched or committed, then 410 `IMPORT_EXPIRED` (R48). |
| AC22a | Given a previewed batch, when `DELETE /imports/visits/:batchId`, then 204, `status=discarded`, `rows=null`, and a later commit returns 410 (R49). |
| AC22b | Given `POST /visits/duplicate-check` with `excludeVisitId` equal to the only matching visit, then `duplicates` is empty (res. R7). |
| AC23 | Given the state-machine unit suite, when every from x to cell is exercised, then only the cells of root 5.1 succeed, wrong actors are denied, and coverage of `visit-state-machine.ts` is 100 % (R51). |
| AC24 | Given an `arrived_waiting` visit, when two `transition(admit)` calls race, then exactly one updates a row; the other returns `INVALID_TRANSITION`; one `admitted` event exists (R52). |
| AC25 | Given a visit exited via T4, then `totalInsideSec = exitedAt - admittedAt`; given step-out then re-entry then admit then exit, then wait and inside totals sum all closed intervals (R54). |
| AC26 | Given `inside`, when T5 step-out runs, then `ready=false`; after T2 re-entry `ready` is still false (R55, D22). |
| AC27 | Given a gate action with `occurredAt` earlier than the visit's last event, then 422 `BACKDATE_INVALID`; with a valid back-dated time, both `VisitEvent.backEntered` and `Visit.backEntered` are true (R56). |
| AC28 | Given op `correct` producing `inside` without `passNumber`, a `rescheduled` visit, `exited` without `exitedAt`, or a timestamp in the future or on another day, then 422 `CORRECTION_INVALID`; a valid correction stores `before/after` and the reason in a `corrected` event and leaves `backEntered` unchanged (R57-R58, res. R13). |
| AC29 | Given op `ready_mark` on `inside` or on a past date, then 409 / `VISIT_NOT_TODAY`; setting an already set flag changes neither `version` nor events (R60). |
| AC30 | Given three scheduled visits past slot+grace, when `late_flag` (batch form `flagLateBatch`) runs twice, then three `late_flagged` events (actor system) exist after the first run and none after the second (R61). |
| AC31 | Given QR token states unknown, other date, cancelled, rescheduled, `no_show`, valid, then `resolveQr` returns `unknown`, `wrong_date`, `cancelled`, `invalidated(rescheduled)`, `valid`, `valid` respectively; `wrong_date`, `cancelled` and `invalidated` carry `{visitId, candidateName, visitDate, slotStart, phoneLast4}` (R63, R3). |
| AC32 | Given `setInviteStatus(sent)` and `(bounced)`, then `invite_sent` and `invite_failed` events exist, `delivered` writes none, and a `not_applicable` visit is refused (R64). |
| AC33 | Given `anonymiseCandidate` called by admin's `AnonymisationService` for a visit, then PII fields are null, timestamps/status/pass numbers are unchanged, and dashboard/report aggregates are identical before and after (R70). |
| AC34 | Given every mutating route in this module, then the audit-completeness test finds one `AuditLog` or `VisitEvent` row with non-null actor and no PII in `data` (R4, R53, R71). |
| AC35 | Given a Security session, when calling any endpoint in section 4.1, then 403 `FORBIDDEN`. |
| AC36 | Given `appendEvent` with `type='contact_noted'`, then `Visit.version` increments by one in the same statement and a `visit.contact_noted {visitId, visitDate, version}` event can be published by the caller (res. R1). |
| AC37 | Given a requirement created with `code="abc-1"`, then it is stored as `ABC-1` and a PATCH containing `code` is rejected (R1; res. R7). |

## 10. Out of scope

- Pass allocation, `Pass` writes, QR scan HTTP endpoints, arrive/admit/exit endpoints (`gate`).
- Ready/no-show/pull-forward endpoints, suggestions, contact notes, unscheduled resolution endpoints, alerts (`coordination`); this module only supplies primitives.
- E-mail composition, sending, delivery tracking, QR PNG rendering, templates (`invites`).
- Dashboard counters, history/metrics/CSV exports (`reporting`); settings and retention scheduling (`admin`, `jobs`).
- Candidate self-service, a Candidate CRUD API, interview rounds or outcomes, ATS or calendar sync, recurring visits, bulk cancel.
- ID-number fields (O4), pull-forward scope beyond the same requirement (O6).

## 11. Contract gaps

| # | Gap and decision |
|---|---|
| G1 | Resolved: R4. `setInviteStatus`, `appendEvent` and the other write methods are sanctioned for invites (L2). (Version is bumped, so a TA may see one 412 after an invite status change.) |
| G2 | Open (not covered by resolutions R1-R15): root puts QR token creation in `POST /visits` (scheduling) but token generation belongs to the invites feature and `scheduling` may not import `invites`. Decision: a pure `generateQrToken()` and the `IVM1.` prefix constant live in `common/`; `invites` owns payload encoding and PNG rendering. `common` spec must list it. |
| G3 | Open (not covered by resolutions R1-R15): `VisitDTO` needs `currentPassNumber`, `lastContactOutcome`, `unscheduledArrivalId` from `gate`/`coordination` tables. Decision: read-only Prisma relation includes on `Visit` inside `VisitsQueryService`, not cross-module service calls. |
| G4 | Resolved: R7, L12. 409 `IMPORT_HAS_ERRORS` (`details:{invalidRows, validRows}`) when invalid rows exist and `skipInvalid=false`. |
| G5 | Resolved: R7. `DELETE /imports/visits/:batchId` sets `discarded`; `expired` is still set lazily on access. |
| G6 | Resolved: R7 for candidate resolution by e-mail only, `code` upper-cased and immutable, office-day/office-hours checks, import cell formats (`HH:mm`, IST `YYYY-MM-DD`, E.164 or 10-digit phone), and `/schedule/day` returning all statuses. Still this spec's own decisions: e-mail edit colliding with another `Candidate` (R15), `panelText` defaulting (R9), group ordering of the day view (R31). |
| G7 | Resolved: R4 (named ops `ready_mark`, `ready_clear`, `late_flag`, `pull_forward`, `unscheduled_add`, `unscheduled_link`, `correct`; `createVisitTx`; `anonymiseCandidate`). Resolved: L7 (`appendEvent(tx, visitId, type, data, {bumpVersion?})`, `flagLateBatch(tx, visitIds, at)`, `anonymiseCandidate(tx, {candidateId, visitIds, candidateToo})`; close-open = op `exit` with VisitEvent type `eod_closed`). |
| G8 | Resolved: R4. `transition()` publishes no events and never writes `Pass`; callers run `PassService` and append to the after-commit queue in the same tx. |
| G9 | Resolved: L7. Contact notes call `appendEvent(tx, visitId, 'contact_noted', data, {bumpVersion:true})`, which bumps `Visit.version` (R1). |
