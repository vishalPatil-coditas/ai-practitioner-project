# `modules/admin` — Specification

**Conforms to:** `backend/SPEC.md` v1.0 (§1.2 `admin`; §5.1 T15; §5.2 settings change/unblock; §6.6 admin rows; §8 `retention-purge`; §9; §10.6; §10.7) and the binding resolutions R2, R4, R6, R8, R13, R14. Root wins on any conflict, except where a resolution overrides it.

## 1. Purpose

The Admin-only control surface: write `Settings`, expose the audit viewer, correct visit status/timestamps, unblock passes, anonymise candidates on request, and run the retention purge. Also serves the read-only `GET /settings/public` to every role.

* **Layer:** L5 (`admin → users, scheduling, gate, coordination[anonymiseContactNotes], invites[anonymiseEmailMessages], audit, config, L1`). Imports downward only; nothing imports `admin`.
* **Owns tables:** `Settings` (sole writer; `config.SettingsService` only reads/caches). Writes **no** table owned by another module: `AnonymisationService` only orchestrates retention and on-request anonymisation by calling each owning module's `anonymise*` method (R4, root §1.3 rule 7). Reads `audit_feed` through `audit`.
* **Delegates writes to owners:** `Visit` via `scheduling.VisitsService.transition(tx, visitId, {op:'correct', set, reason}, ctx)`; `Pass` via `gate.PassService`; `AuditLog` via `AuditService`; jobs via `JobsService`.

## 2. Requirements traced

| ID | Satisfied by |
|---|---|
| F-A2 | Settings: pass pool N / valid pass numbers, grace period, retention, office hours (rules 1–7) |
| F-A3 | Status/timestamp correction with mandatory reason, originals kept (rules 8–13) |
| F-A4 | Audit viewer `GET /admin/audit` (rule 20) |
| F-I4 | Admin edits invite/cancellation templates and office address/instructions via settings |
| D19 | Separate Admin role; every `/admin/*` route is `@Roles('admin')` |
| D16, W9, O7/O17 | Retention purge anonymises in place (rules 16–19); anonymise on request (DPDP) |
| D23, E7 | Only Admin unblocks a pass; only Admin corrects earlier days |
| D26 | Editable privacy notice (`Settings.privacyNotice`) |
| D29 | `retention-purge` pg-boss job |
| D34 | Defaults live in `Settings` (seeded elsewhere); validated ranges here |
| E6, E8 | Admin correction of missed exits; lowering N while more people are inside |
| N7, N8 | All mutations audited; no PII in audit; anonymisation keeps aggregates |
| S8 | `If-Match` required on settings and corrections |

## 3. Planned files

| Path (under `modules/admin/`) | Role |
|---|---|
| `admin.module.ts` | Wires providers; imports `UsersModule`, `SchedulingModule`, `GateModule`, `CoordinationModule`, `InvitesModule`, `AuditModule`, `ConfigModule`, `JobsModule` |
| `controllers/settings.controller.ts` | `GET /settings/public` (all roles), `GET/PUT /admin/settings` |
| `controllers/audit.controller.ts` | `GET /admin/audit` → `AuditQueryService` |
| `controllers/corrections.controller.ts` | `POST /admin/visits/:id/correct` |
| `controllers/passes-admin.controller.ts` | `POST /admin/passes/:number/unblock` |
| `controllers/privacy.controller.ts` | `POST /admin/candidates/:id/anonymise`, `POST /admin/retention/run` |
| `services/settings-admin.service.ts` | Validate, optimistic-lock update, pass sync, audit, event |
| `services/visit-correction.service.ts` | Orchestrates T15 (§5) |
| `services/anonymisation.service.ts` | Orchestrates §10.7 per candidate/visit batch by calling `scheduling.anonymiseCandidate`, `gate.anonymiseUnscheduled`, `coordination.anonymiseContactNotes` and `invites.anonymiseEmailMessages(tx, visitIds)`; contains no SQL on other modules' tables (R4) |
| `services/retention.service.ts` | Eligibility query, batching, counts, audit + event |
| `jobs/retention-purge.job.ts` | Registers `retention-purge` (cron `0 2 * * *`, tz IST) with `JobsService.register` |
| `dto/settings.dto.ts` · `settings-public.dto.ts` | Zod: `UpdateSettingsSchema` (strict, full body; composes the template schema and placeholder whitelist that live in `common/`, R4), `PublicSettings` |
| `dto/audit-query.dto.ts` · `correct-visit.dto.ts` · `unblock-pass.dto.ts` · `anonymise-candidate.dto.ts` | Request schemas |
| `events/` | `settings-updated.event.ts`, `visit-corrected.event.ts`, `retention-completed.event.ts` |
| `*.spec.ts` | Unit + integration tests (Testcontainers) |

## 4. Data / API contracts

All `/api/v1`; envelope per root §6.1. `@Roles('admin')` unless stated.

| Endpoint | Request → Response | Errors |
|---|---|---|
| `GET /settings/public` (`admin, ta, security`) | → `{graceMinutes, passTotal, officeName, officeOpenTime, officeCloseTime, officeDays, idleLockMinutes}` (`passTotal = cardinality(passNumbers)`; `idleLockMinutes` from env `GATE_IDLE_LOCK_MINUTES`) | 401, 423 |
| `GET /admin/settings` | → full `Settings` incl. `version`, `updatedAt`, `updatedById`; `ETag` | — |
| `PUT /admin/settings` | **Strict full body** (all editable fields; bounds in rule 2, R14) + `If-Match` → `200 Settings` | 428, 412 `VERSION_CONFLICT` (+`current`), 422 `VALIDATION_ERROR` |
| `GET /admin/audit` | query per `audit/SPEC.md` §4.2 → `{data: AuditFeedRow[], meta:{nextCursor?}}` | 422 |
| `POST /admin/visits/:id/correct` | `{reason, set:{status?, firstArrivedAt?, arrivedAt?, admittedAt?, steppedOutAt?, exitedAt?, passNumber?, passOutcome?, ready?, late?, leftBeforeAdmit?, slotStart?}}` (`passOutcome` is the `PassOutcome` enum `returned\|not_returned\|lost`, R2, applied to the pass the visit releases) + `If-Match` → `200 VisitDTO` | 404, 412, 428, 422 `CORRECTION_INVALID` / `VALIDATION_ERROR`, 409 `PASS_IN_USE` / `PASS_BLOCKED` / `POOL_FULL` |
| `POST /admin/passes/:number/unblock` | `{note?}` (≤300) → `200 PassDTO` (`free`) | 404, 409 `INVALID_TRANSITION` (not `blocked`) |
| `POST /admin/candidates/:id/anonymise` | `{reason}` (10–500 chars) → 204 | 404, 409 `INVALID_TRANSITION` (`details.reason="ACTIVE_VISITS"`), 422 |
| `POST /admin/retention/run` | `{}` → `202 {data:{queued:true, jobId}}` (`jobId` of the queued or already-queued job) | — |

**Editable `Settings` fields (PUT body = all of):** `passNumbers, graceMinutes, retentionMonths, officeDays, officeOpenTime, officeCloseTime, endOfDayTime, passesFullAlertMinutes, officeName, officeAddress, reportingInstructions, privacyNotice, inviteSubject, inviteBody, cancellationSubject, cancellationBody`. `id`, `version`, `updatedAt`, `updatedById` in the body are rejected (strict).

**Prisma:** writes `Settings`. Via owners: `Visit`, `VisitEvent`, `Pass`, `AuditLog`. Via the owners' `anonymise*` methods called by `AnonymisationService` (admin writes none of these directly): `Candidate`, `Visit`, `VisitEvent`, `ImportBatch` (scheduling), `ContactNote` (coordination), `EmailMessage` (invites), `UnscheduledArrival` (gate). Reads `audit_feed`, `User`.

## 5. Business rules

### Settings
1. **Role + concurrency.** Admin only. `PUT` takes a strict full body and requires `If-Match` (428 if missing, 412 if stale). Update is `UPDATE "Settings" … WHERE id=1 AND version=$v`, `version+1`, `updatedById=actor`.
2. **Validation (Zod, 422 with `details[{path,message}]`).** `passNumbers`: 1–200 distinct integers in 1..9999 (stored sorted; ≤ 200 entries, R14); `graceMinutes` 0–240; `retentionMonths` 1–120; `officeDays` non-empty distinct subset of 1..7 (ISO, 1=Mon); `officeOpenTime/CloseTime/endOfDayTime` `HH:mm` 24 h IST, with `officeOpenTime < officeCloseTime ≤ endOfDayTime < 24:00` (`officeCloseTime ≤ endOfDayTime`, R14); `passesFullAlertMinutes` 1–240; text lengths per root §3.2; `officeName`, `officeAddress`, `inviteSubject`, `inviteBody`, `cancellationSubject`, `cancellationBody` non-empty; `reportingInstructions`, `privacyNotice` may be empty. Template validation uses the whitelist and Zod schema in `common/` (R4): all four template fields (`inviteSubject`, `inviteBody`, `cancellationSubject`, `cancellationBody`) share one placeholder set, `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}` (L5; replaces the R8 `{{visitDate}}`/`{{slotStart}}` names); the cancellation fields may use any of them except `{{qrImage}}`; any other `{{…}}` (or `{{qrImage}}` in a cancellation field) ⇒ 422 naming the placeholder. `{{privacyNotice}}` is **mandatory** in `inviteBody`; a body without it ⇒ 422 (R8). Text is stored as plain text (HTML in templates rejected by escaping at render, not stripped here).
3. **Pass sync (E8, §5.2).** If `passNumbers` changed, within the same transaction and under the pool advisory lock (`withPoolLock`), call `PassService.syncPassNumbers(tx)`: new numbers become `free` rows; removed numbers become `active=false`, and a removed pass that is `in_use`/`blocked` remains so until returned/unblocked. Lowering N below the current `in_use` count is **allowed**; admissions are then blocked by root §5.2 precondition 7. `PassService` writes the `pass.pool_synced` audit row and emits `pass.pool_changed`.
4. **No-op.** A body identical to the stored values returns 200 with the current row: no version bump, no audit row, no event.
5. **Audit & events.** One `settings.updated` row (entity `settings`, id `"1"`) with `before/after` via `AuditDiff` (scalars as values, text/template fields as `meta.changedFields` only). After commit: `settings.updated {changedFields}` (⇒ `config` cache invalidation, coordination, realtime `settings.updated` with `PublicSettings`).
6. **Effects of timing changes.** `graceMinutes`: lowering takes effect at the next `late-check` (flags more visits); raising never un-flags existing `late` visits. `endOfDayTime`/office hours are read by `daily-tick` each minute, so changes apply the same day if the new time is still in the future. `retentionMonths` applies at the next purge run (no immediate purge).
7. **Public settings.** `GET /settings/public` exposes only the fields listed in §4 (no templates, no retention).

### Corrections (T15, F-A3)
8. **Authorisation/scope.** Admin only; any `visitDate` (earlier days are Admin-only, D23); `If-Match` required.
9. **Input (R13).** `reason` 10–500 chars (mandatory, else 422); `set` has ≥ 1 key. Allowed `status` targets: `scheduled, arrived_waiting, inside, stepped_out, exited, no_show, cancelled`. **`rescheduled` visits cannot be corrected** (rejected as a source or target; 422 `CORRECTION_INVALID`; use the reschedule flow). Timestamps: ISO with offset (offset-less = IST), ≤ now, and on the visit's `visitDate` IST day. `exitedAt` is required when setting `exited`.
10. **Validity.** The resulting row must satisfy invariants I1–I6 (root §5.1) plus root §3.3 CHECKs; otherwise 422 `CORRECTION_INVALID` with `details` listing violated invariants (e.g. `exited` without `exitedAt`; `ready=true` while `exited`; `firstAdmittedAt < firstArrivedAt`).
11. **Execution** (one transaction, in order): (a) load visit `FOR UPDATE`, check `version`; (b) take the pool advisory lock **only if** the correction touches `status`, `passNumber` or passes; (c) release pass: if the visit currently holds one and the result is no longer `inside` or the pass number changes, `PassService.release(tx, …, at)` with `passOutcome` (R2; default `returned`; `not_returned` or `lost` ⇒ pass `blocked` with that `blockedReason`). `PassService` methods take an explicit `at` timestamp, never SQL `now()` (R6); (d) allocate: if the result is `inside`, require a free active pass and `in_use < N` (root §5.2 preconditions 5–7) via `PassService.allocate(tx, …)` ⇒ 409 `PASS_IN_USE` / `PASS_BLOCKED` / `POOL_FULL`, 422 `PASS_INVALID` for an unknown number; (e) `VisitsService.transition(tx, visitId, {op:'correct', set, reason}, ctx)` (R4, R13) performs the conditional `UPDATE`, derived-field recompute and writes `VisitEvent corrected` with `data.before` / `data.after` (changed fields only, no PII) and `reason`; `transition()` publishes no events and never writes `Pass`, so admin itself ran `PassService` in steps (c)/(d); (f) append the events to the after-commit queue in the same transaction and emit after commit.
12. **No back-entry flag (R13).** A correction is recorded as a `corrected` `VisitEvent` (with `before/after` and `reason`) and does **not** set `backEntered`; that flag is reserved for paper-fallback back-entry (S12/N5).
13. **Events/audit.** `VisitEvent corrected` (in `audit_feed` as `visit.corrected`); post-commit `visit.corrected {visitId, visitDate, changedFields}` plus `pass.state_changed`/`pass.pool_changed` from `PassService`. Admin writes no separate `AuditLog` row for corrections.

### Pass unblock
14. `blocked → free` only (`PassService.unblock(tx, number, note)`); ⇒ audit `pass.unblocked` (written by `PassService` with `after.state="free"`, `reason=note`), event `pass.state_changed` + `pass.pool_changed` (coordination resolves `pass_not_returned`). A blocked pass that was removed from the pool (`active=false`) becomes `free` but stays inactive. Security cannot unblock (403).

### Retention & anonymisation (D16, O17, §10.7)
15. **Eligibility.** Visits with `anonymisedAt IS NULL AND visitDate < (todayIST − retentionMonths calendar months)`. Candidate anonymised only when none of their visits is newer than the cutoff or still un-anonymised.
16. **Scope of change (root §10.7), executed by the owners' `anonymise*` methods (R4)** — `Candidate`: `name="Anonymised"`, `email=null`, `phone=null`, `anonymisedAt`; `Visit`: `notes=null`, `panelText=null`, `qrToken=null`, `qrInvalidatedAt=COALESCE(old, now)`, `anonymisedAt`; `VisitEvent`: `reason=null`, `data` keys limited to a non-PII allow-list (`changedFields, passNumber, passOutcome, reEntry, before/after` stripped to allow-listed fields); `ContactNote.note=null`; `EmailMessage`: `toEmail, subject, lastError=null`; `UnscheduledArrival`: `name, phone, note=null`, `anonymisedAt` (rows with `resolvedVisitId` in the anonymised set or `visitDate` older than cutoff); `ImportBatch.rows=null`. **Never changed:** `status`, flags, all timestamps, durations, requirement, pass numbers, counts ⇒ reports/metrics are unchanged. `version` is bumped on updated `Candidate`/`Visit` rows.
17. **Batching/idempotency.** Batches of 500 visits per short transaction; each batch is re-selectable by predicate, so a re-run or retry is safe. Job `retryLimit 2`. Each batch calls the owners in one transaction (`scheduling.anonymiseCandidate`, `gate.anonymiseUnscheduled`, `coordination.anonymiseContactNotes`, `invites.anonymiseEmailMessages(tx, visitIds)`). After the run: `AuditLog retention.run` (entity `system`, `meta:{trigger: scheduled|manual, anonymisedVisits, anonymisedCandidates, requestedById?}`; actor `system`) and post-commit `retention.completed {anonymisedVisits, anonymisedCandidates}` (logged only).
18. **Schedule/trigger.** Cron `0 2 * * *` IST. `POST /admin/retention/run` enqueues the same job with `singletonKey="retention-purge"` (a second click while queued/running coalesces) and `trigger:"manual"`; responds 202 `{data:{queued:true, jobId}}` (R14). In `NODE_ENV=test` the cron is not registered and tests call `runJob('retention-purge')` (R15).
19. **On-request anonymisation (DPDP).** `POST /admin/candidates/:id/anonymise {reason}`: immediate, ignores the age cutoff, applies rule 16 (through the same owner `anonymise*` calls) to the candidate and **all** their visits plus `UnscheduledArrival` rows linked through `resolvedVisitId`. Rejected with 409 `INVALID_TRANSITION` (`details.reason="ACTIVE_VISITS"`) when the candidate has any visit with `visitDate ≥ today` in status `scheduled`, `arrived_waiting`, `inside` or `stepped_out` (TA must cancel/complete first). Already anonymised ⇒ 204, no new audit row. Audit `candidate.anonymised` (entity `candidate`, `reason`, `meta:{visits: n}`; no PII).

### Audit viewer
20. `GET /admin/audit` is read-only, Admin only, delegates to `AuditQueryService` and adds no filtering logic. It does not itself write audit rows.

## 6. Events

| Direction | Event | Detail |
|---|---|---|
| Emits | `settings.updated` | `{changedFields[]}` → `config` (cache), coordination, realtime (`settings.updated` to `staff:all`, `gate:all`) |
| Emits | `visit.corrected` | `{visitId, visitDate, changedFields[]}` → coordination (resolve stale alerts), realtime (`visit.upsert`) |
| Emits | `retention.completed` | `{anonymisedVisits, anonymisedCandidates}` → logged |
| Emits (via `PassService`) | `pass.state_changed`, `pass.pool_changed` | unblock, correction pass effects, pool sync → realtime `passes.updated`, coordination |
| Consumes | none | |
| Socket events triggered | `settings.updated`, `visit.upsert` (cause `corrected`), `passes.updated`, `counters.updated` (via reporting) | all via `realtime` |

## 7. Dependencies

* May import: `common`, `config`, `database`, `audit`, `users` (display names), `jobs` (`JobsService`), `scheduling` (`VisitsService`, `VisitsQueryService`, `anonymiseCandidate`), `gate` (`PassService`, `PassQueryService`, `anonymiseUnscheduled`), `coordination` (`anonymiseContactNotes` only), `invites` (`anonymiseEmailMessages` only).
* Must not import (beyond the anonymise entry points above): `coordination`, `invites`; never `reporting`, `realtime`, `auth` internals (guards come from the global `APP_GUARD`).
* Mutations of `Visit.status` only through `VisitsService.transition`; of `Pass` only through `PassService`; of `AuditLog` only through `AuditService` (root rule 3–4). PII scrubbing only through each owner's `anonymise*` method (R4); no exceptions.

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| 1 | `PUT /admin/settings` with stale `If-Match` | 412 `VERSION_CONFLICT` with `current` |
| 2 | N lowered to 10 while 12 are inside (E8) | Allowed; no passes revoked; admit blocked until `in_use < 10`; `passesFree = 0` |
| 3 | Removing a pass that is `in_use` or `blocked` | Stays until returned/unblocked, then never becomes free-and-active |
| 4 | Admin PUT with duplicate/zero/negative pass numbers | 422 |
| 5 | `endOfDayTime` set earlier than now | Next `daily-tick` enqueues `eod-report` once (`JobExecution` key `eod:{date}`); no re-run if already done |
| 6 | Correct a visit to `inside` when pool full or pass taken | 409 `POOL_FULL` / `PASS_IN_USE`; nothing changed |
| 7 | Correct `inside → exited` without `exitedAt` | Defaults rejected: 422 `CORRECTION_INVALID` (must supply `exitedAt`, R13) |
| 8 | Correction with only `reason` | 422 |
| 9 | Correct an anonymised visit | Allowed (only non-PII fields exist); event written |
| 10 | Unblock a pass that is `free`/`in_use` | 409 `INVALID_TRANSITION` |
| 11 | Retention run overlaps the next cron | `singletonKey` prevents concurrent runs |
| 12 | Candidate has an older anonymisable visit but a newer live visit | Visit anonymised; candidate row kept until the newer visit ages out |
| 13 | On-request anonymise for a candidate with a future `scheduled` visit | 409 `ACTIVE_VISITS` |
| 14 | `retentionMonths` lowered from 6 to 1 | Next 02:00 run anonymises the larger set in batches; audited |
| 15 | Settings update while `eod-report` mid-run | Job reads `Settings` at start; change applies next tick |
| 16 | Template with an unknown placeholder | 422 naming the placeholder |
| 17 | `inviteBody` without `{{privacyNotice}}` | 422 (R8) |
| 18 | Correct a `rescheduled` visit | 422 `CORRECTION_INVALID` (R13) |
| 19 | `officeCloseTime` later than `endOfDayTime`, or retention > 120 months, or > 200 pass numbers | 422 (R14) |

## 9. Acceptance criteria

1. Given a TA or Security user, when calling any `/admin/*` route, then 403 `FORBIDDEN`; `GET /settings/public` succeeds for all three roles and returns no template or retention fields. (rules 7, §4)
2. Given settings at `version 4`, when `PUT` with `If-Match:"3"` ⇒ 412; no header ⇒ 428; `"4"` ⇒ 200, `version=5`, `updatedById` = actor, event `settings.updated` emitted once. (rules 1, 5)
3. Given `graceMinutes=300`, `passNumbers=[1,1,2]`, open time ≥ close time, `{{unknown}}` in `inviteBody`, an `inviteBody` with no `{{privacyNotice}}`, `{{qrImage}}` in a cancellation field, `officeCloseTime > endOfDayTime`, `retentionMonths=121`, a pass number of 10000 or 201 entries, or an extra/missing body field, then 422 with per-field `details`; nothing changes. (rule 2, R8, R14)
4. Given `passNumbers` 1–15 → 1–10 with 3 passes in use and 2 of them numbered 12 and 14, then passes 11–15 become `active=false`, 12 and 14 stay `in_use`, `PassSummary.total=10`, one `settings.updated` and one `pass.pool_synced` audit row. (rule 3, E8)
5. Given 12 people inside and N lowered to 10, then PUT succeeds and a subsequent admit returns 409 `POOL_FULL` until `in_use < 10`. (rule 3)
6. Given an identical PUT body, then 200, version unchanged, zero audit rows. (rule 4)
7. Given `inviteBody` and `graceMinutes` changed, then the audit row's `before/after` contain `graceMinutes` only and `inviteBody` appears in `meta.changedFields`. (rule 5)
8. Given a visit `exited` on an earlier day with a wrong `exitedAt`, when Admin corrects it with `reason` ≥ 10 chars and `If-Match`, then 200, a `VisitEvent corrected` exists with `data.before/after.exitedAt`, the reason, actor, device, `backEntered` unchanged (not set by a correction), and `visit.corrected` is emitted; with `reason` of 5 chars ⇒ 422. (rules 9, 12, 13, R13)
9. Given a correction producing an invalid row (`status=exited` and no `exitedAt`; `ready=true` with `status=inside`; `firstAdmittedAt` before `firstArrivedAt`; correcting a `rescheduled` visit or setting `status=rescheduled`; a timestamp in the future or on another day), then 422 `CORRECTION_INVALID` and the visit is unchanged. (rules 9, 10)
10. Given an `exited` visit corrected to `inside` with `passNumber=7` while pass 7 is free and `in_use<N`, then 200, pass 7 `in_use` held by the visit (UNIQUE `currentVisitId`), `pass.state_changed` emitted; with pass 7 in use ⇒ 409 `PASS_IN_USE`; with pool full ⇒ 409 `POOL_FULL`; both leave no partial change. (rule 11)
11. Given a visit `inside` with pass 4 corrected to `exited` with `passOutcome=not_returned`, then pass 4 is `blocked(not_returned)`, and with `passOutcome=lost` it is `blocked(lost)`; with `returned` (default) it is `free`. (rule 11, R2)
12. Given a `blocked` pass, when Admin unblocks with a note, then `state=free`, `pass.unblocked` audited with the note, `pass.pool_changed` emitted and any `pass_not_returned` alert resolves; unblocking a `free` pass ⇒ 409; by Security ⇒ 403. (rule 14)
13. Given visits older than the cutoff, when `retention-purge` runs, then candidate/visit/event/note/email/unscheduled/import PII fields are null/"Anonymised", `anonymisedAt` set, and `status`, timestamps, durations, pass numbers, requirement are unchanged so `/reports/metrics` for the old range is identical before and after; one `retention.run` audit row with counts and `trigger`. (rules 15–17)
14. Given a candidate with an old visit and a newer visit inside the retention window, then the visit is anonymised and the candidate row is not. (edge 12)
15. Given the job runs twice (retry), then the second run changes nothing and reports zero counts. (rule 17)
16. Given `POST /admin/retention/run` clicked twice quickly, then 202 `{data:{queued:true, jobId}}` both times and one job executes. (rule 18, R14)
17. Given `POST /admin/candidates/:id/anonymise` with a reason, then 204, the candidate's visits (any age) are anonymised immediately through the owners' `anonymise*` methods (admin issues no direct `UPDATE`s), linked `UnscheduledArrival` rows scrubbed, one `candidate.anonymised` audit row with no PII; repeating returns 204 with no new row; with a `scheduled` visit today or later ⇒ 409 `ACTIVE_VISITS`. (rule 19)
18. Given `GET /admin/audit?entityType=settings&from=…&to=…`, then rows from `audit_feed` in the order and shape defined in `audit/SPEC.md`; a TA ⇒ 403. (rule 20)
19. Given any admin mutation above, then it produces the audit/`VisitEvent` rows listed with non-null actor, role and `deviceId` (when sent); the layering lint confirms `admin` writes `Visit.status`/`Pass`/`AuditLog` only through their owners.

## 10. Out of scope

User management (`users`); login/sessions (`auth`); audit storage/taxonomy (`audit`); EOD close of today's items by Security (`gate` T14); EOD/carry-over reports and CSV export (`reporting`); email template rendering and sending (`invites`); building the pass allocation SQL (`gate`); the daily-tick dispatcher and housekeeping (`jobs`); backup/restore; legal-hold or per-field retention rules; undoing an anonymisation (irreversible by design).

## 11. Contract gaps

* Resolved: R4. `AnonymisationService` orchestrates each owning module's `anonymise*` method; no cross-module writes. Resolved: L6 (root §1.3 now lists the allowed downward import admin (L5) → invites (L2), used for `invites.anonymiseEmailMessages`).
* Resolved: R4, R13. Correction is `transition(op='correct', {set, reason})`, recorded as a `corrected` VisitEvent; it does not set `backEntered`. Derived-field recompute (`totalWaitSec/InsideSec`, `noShowAt`, `cancelledAt`) is mirrored in `scheduling/SPEC.md`.
* **`PassService` API** assumed: `allocate`, `release`, `unblock`, `syncPassNumbers`, each taking an explicit `at` (R6), with `PassService` writing `pass.*` audit rows (admin writes none for them). Open: exact signatures belong in `gate/SPEC.md`.
* Resolved: R13. `rescheduled` visits cannot be corrected; timestamps ≤ now and on the visit date; `exitedAt` required for `exited`.
* Resolved: R14. Anonymise-on-request is rejected with 409 `INVALID_TRANSITION` (`details.reason="ACTIVE_VISITS"`) while the candidate has live/future visits.
* Resolved: R14. Strict full-body `PUT` with pass numbers 1–9999 (≤ 200 entries), retention ≤ 120 months, `officeCloseTime ≤ endOfDayTime`. `passesFullAlertMinutes` ≤ 240 remains this spec's own bound.
* Resolved: R14. `POST /admin/retention/run` → 202 `{data:{queued:true, jobId}}`.
* Resolved: R4, R8, L5. Template placeholder whitelist and Zod schema live in `common/`; `{{privacyNotice}}` mandatory in `inviteBody`.
* Resolved: L5. One placeholder set for all templates (`{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`); the cancellation template may use any except `{{qrImage}}`; the R8 `{{visitDate}}`/`{{slotStart}}` names are gone.
