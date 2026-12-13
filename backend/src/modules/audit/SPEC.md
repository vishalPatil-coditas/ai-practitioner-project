# `modules/audit` — Specification

**Conforms to:** `backend/SPEC.md` v1.0 (§1.3 rule 4, S2, S3, S4; §3.2 `AuditLog`; §3.3 `audit_feed`; §10.3; §10.6), the binding resolutions R1, R6, R11, and the accepted product decisions in `product-decisions.md` (global rules R1-R12 and `AUDIT-Q1`..`AUDIT-Q16`, plus the audit-relevant rows of other modules). Root wins on any conflict, except where a resolution or an accepted product decision overrides it.

## 1. Purpose

The single writer of `AuditLog` and the read model over `audit_feed` (the UNION of `AuditLog` and `VisitEvent`). Guarantees N7 ("who, when, old → new, device on every mutation") by making audit a synchronous, same-transaction, context-stamped write that no caller can forget fields on, and N8/S3 by keeping PII out of audit data.

* **Layer:** L1 (leaf of L1: imports only L0). Imported by `auth`, `users`, and every L2+ module.
* **Owns tables/views:** `AuditLog` (sole writer, append-only); reads `audit_feed`.
* **No controller.** The Admin audit viewer endpoint `GET /admin/audit` is owned by the `admin` module and calls `AuditQueryService`.
* **Not owned:** `VisitEvent` (written only through `scheduling.VisitsService.appendEvent`; audit only reads it through the view).

## 2. Requirements traced

| ID | Satisfied by |
|---|---|
| N7 | `AuditService.record(tx, …)` stamps actor/role/device/ip/requestId from `RequestContext`; same-transaction write (rules 1–5) |
| F-A4 | `AuditQueryService.query` over `audit_feed` (rules 12–15) |
| N8 / D16 / O17 | PII-free `before/after/meta` (S3): allow-lists, sanitiser and free-text masking (rules 7–9, 16–17); no scrub needed at retention |
| D26 | Every CSV export writes `export.*` (S4): `sanitizeExportFilters` helper (rule 10) |
| D27 | Alert acknowledgement is audited (`alert.acknowledged`); taxonomy owned here |
| D23 / E7 | `pass.*` actions in the taxonomy |
| E6 / F-A3 | Corrections visible in the feed via `VisitEvent.corrected` (before/after, reason) |
| S2, S3, S4 | Split between `VisitEvent` and `AuditLog`; PII-free; no `ExportLog` |

## 3. Planned files

| Path (under `modules/audit/`) | Role |
|---|---|
| `audit.module.ts` | Provides/exports `AuditService`, `AuditQueryService`, `AuditDiff` |
| `services/audit.service.ts` | `record(tx, entry)`; the only code path that inserts into `AuditLog` |
| `services/audit-query.service.ts` | Keyset-paginated reads of `audit_feed` with filters; resolves actor display names |
| `services/audit-diff.ts` | `diff(entityType, before, after)` → `{before, after, changedFields}` restricted to the allow-list |
| `audit-actions.ts` | `AuditAction` string-literal union + `AUDIT_ENTITY_TYPES` (the §10.6 taxonomy, single source of truth) |
| `audit-field-allowlist.ts` | Per-`entityType` allow-list of fields that may appear as values in `before/after` |
| `audit-export-filters.ts` | `sanitizeExportFilters(filters)` (rule 10) |
| `audit-mask.ts` | `maskPii(text)`: thin wrapper over the shared `maskContactText` (common/text), which replaces email- and phone-like values in free text with `[masked]` (rule 16); also used by `scheduling.VisitsService.appendEvent` |
| `audit-meta-allowlist.ts` | Per-`action` allow-list of `meta` keys that may be stored and exposed (rule 17) |
| `database/migrations/*_audit_append_only` (owned by `database`, required by this spec) | Trigger that rejects `UPDATE` and `DELETE` on `AuditLog`; applied in every environment including test (rule 6) |
| `dto/audit-record.input.ts` | Internal input type + Zod schema (`AuditEntryInput`) |
| `dto/audit-feed-query.dto.ts` · `audit-feed-row.dto.ts` | Zod query schema and `AuditFeedRow` shape used by `admin` |
| `*.spec.ts` | Unit tests (sanitiser, diff, cursor codec); integration tests (view ordering, filters, same-tx rollback) |

## 4. Data / API contracts

### 4.1 Internal API (no HTTP)

`AuditService.record(tx: TxClient, entry): Promise<void>` where `entry = { action: AuditAction, entityType, entityId?, before?, after?, reason?, meta?, actor? }`.

* `actor` is optional; default = `RequestContext` actor (`actorKind=user`, `actorId`, `actorRole`, `deviceId`, `ip`, `requestId`). Jobs/webhooks/listeners pass `actor: {kind:'system'}` (id/role null) and a `requestId` of the form `job:<name>:<jobId>` (≤ 40 chars). The one exception: a manually requested job (`retention.run` with `trigger=manual`) passes `actor: {kind:'user', id: requestedById}`; `record` loads the role from `User`, `deviceId`/`ip` stay null, and it accepts a user actor only when `requestId` starts with `job:` (rule 2, JOBS-Q11).
* Free text (`reason` and any string value inside `before/after/meta`) is masked by `maskPii` before storage (rule 16); `meta` keys are filtered by the per-action allow-list (rule 17).
* `AuditLog` columns filled: `at=now()`, `actorKind`, `actorId`, `actorRole`, `deviceId`, `ip`, `requestId`, `action`, `entityType`, `entityId` (string ≤ 64: uuid, pass number, `"1"` for settings, `null` for `system`/`export`), `before`, `after`, `reason`, `meta`.

`AuditQueryService.query(filters, cursor?, limit)` → `{rows: AuditFeedRow[], nextCursor?: string}`.

### 4.2 `audit_feed` read contract (root §3.3 view; consumed by `GET /admin/audit`)

| Filter | Type | Semantics |
|---|---|---|
| `from`, `to` | `YYYY-MM-DD` | Inclusive IST days on `at` (R11): `from` = 00:00:00.000 IST of that day, `to` = 23:59:59.999 IST of that day |
| `source` | `audit_log` \| `visit_event` | View `source` column (R11) |
| `entityType` | enum list (comma) | `user, session, settings, pass, alert, requirement, candidate, import, unscheduled, export, invite, system, visit`; a value outside the set ⇒ 422 |
| `entityId` | string, trimmed, 1–64 chars | Exact match |
| `actorId` | uuid | Exact; not a uuid ⇒ 422 |
| `action` | comma list (each ≤ 60 chars, trimmed) of tokens matching `^[a-z][a-z_]*(\.([a-z][a-z_]*\|\*))?$`; a trailing `.*` means prefix (e.g. `pass.*`, `visit.corrected`) | Exact / prefix. A token with any other character (`%`, `*` alone, `pass*`, upper case, …) ⇒ 422. A well-formed token that matches no action is not an error: 200 with an empty list |
| `cursor`, `limit` | opaque; `limit` integer 1–200 (default 50) | Keyset pagination. `limit` 0, negative, non-integer or non-numeric ⇒ 422 |

Invalid filter values are 422 `VALIDATION_ERROR` (R2); unknown query parameters are ignored. A malformed `X-Device-Id` on a TA/Admin request is ignored, not rejected (R8, AUDIT-Q16); the audit endpoint is Admin-only.

`AuditFeedRow`: `{ source, id, at (ISO +05:30), actor:{kind, id, displayName, role}, actorName, deviceId, action, entityType, entityId, before, after, reason, meta }` (AUDIT-Q3: this nested shape plus the flat `actorName` is the contract; root is aligned). `actor.displayName` and the flat `actorName` (same value, R11) are joined from `User` at read time: `null` for system or an unknown id, the literal `"Former user"` for an anonymised staff user (rule 14). `meta` is the allow-listed, non-personal object of rule 17 for `audit_log` rows (`null` when empty) and always `null` for `visit_event` rows; it is exposed to Admin only (the only reader). `ip` and `requestId` are stored but not part of the view and not exposed. For `visit_event` rows: `action='visit.'||type`, `entityType='visit'`, `entityId=visitId`, `at=recordedAt` (R11; when it was recorded; business time `occurredAt` is shown in the visit timeline, not here), `before/after` = `data.before/data.after`.

Ordering: `at DESC, source ASC, id DESC` (total order, R11). Cursor = base64url of the keyset `(at, source, id)` plus a fingerprint of the active filters (no OFFSET). Range scans over visit rows rely on `@@index([recordedAt])` on `VisitEvent` (R6). Returns `meta:{nextCursor}`; `nextCursor` is present only when more rows actually exist (the query fetches `limit+1` rows), so a window of exactly `limit` rows has no `nextCursor` (AUDIT-Q5).

**Prisma:** writes `AuditLog` (insert only; PK `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid`, so any raw INSERT needs no id; raw SQL must quote camelCase columns and set `"updatedAt"` if the table has one, R6); reads `audit_feed` via `$queryRaw` (view has no Prisma model) and `User` (display names, batched `IN` lookup per page).

## 5. Business rules

1. **Same-transaction write.** `record` requires an open `TxClient` (no autocommit overload). It is called inside the mutating transaction, so a rolled-back mutation leaves no audit row and a failed audit insert aborts the mutation (atomic N7). It never swallows errors.
2. **Actor from context.** Callers cannot pass `deviceId`, `ip`, `requestId` or `actorId` explicitly except through `actor: {kind:'system'}`. If neither a `RequestContext` actor nor a system actor exists, `record` throws (programming error). There is no API to name an arbitrary user as actor, except the job-handler exception of §4.1 (manual `retention.run`, whose actor is the Admin who clicked; a cron run is System, JOBS-Q11). For TA/Admin requests a malformed `X-Device-Id` is ignored and `deviceId` is stored as null (R8). Events raised before a session exists (`auth.login_failed`, `auth.locked_out`) use `actor: {kind:'system'}` and put the affected account in `entityId` (the user id when the username matched, `null` for an unknown user), so the account is searchable via the `entityId` filter without an actor override (plan decision 3).
3. **Closed taxonomy.** `action` must be a member of `AuditAction`; `entityType` ∈ the `AuditLog.entityType` set (`user|session|settings|pass|alert|requirement|candidate|import|unscheduled|export|invite|system`). `visit.*` actions are **never** written to `AuditLog` (they live in `VisitEvent`); `record` rejects them. Taxonomy (root §10.6): `auth.login_succeeded|login_failed|locked_out|logout|session_revoked|session_locked|session_unlocked|credential_changed|device_mismatch` (`logout` = user-initiated only; `session_revoked` = revocation or expiry by supersede, deactivate, admin reset, credential change, role change or sweep, with `meta.reason` ∈ `superseded|deactivated|admin_reset|credential_changed|role_changed|expired`, R1, AUTH-Q2, AUTH-Q14; `session_locked` has `meta.reason` ∈ `manual|idle`, AUTH-Q9), `user.created|updated|deactivated|activated|credential_reset|unlocked`, `requirement.created|updated|archived|unarchived`, `candidate.anonymised`, `import.previewed|committed|discarded` (AUDIT-Q6), `invite.resent` (AUDIT-Q7), `settings.updated`, `pass.assigned|released|blocked|unblocked|pool_synced`, `alert.acknowledged`, `unscheduled.recorded|resolved`, `export.visits_csv|metrics_csv|eod_csv`, `retention.run`. `auth.session_revoked`, `auth.session_locked|unlocked` and `auth.device_mismatch` use entityType `session` (entityId = session id); `auth.login_failed|locked_out` use entityType `user`. A role change is audited as `user.updated` (before/after `role`) plus one `auth.session_revoked` per session with `meta.reason=role_changed`; `user.role_changed` is a domain event of `users`, not an audit action. Adding an action requires a root change first (root §10.6 is aligned with the additions above).
4. **Mutation completeness.** Every mutating route in root §6 produces at least one `AuditLog` or `VisitEvent` row, never zero. Exactly one row for single-entity mutations; multi-effect routes may add secondary rows (e.g. `settings.updated` + `pass.pool_synced`; `pass.assigned` alongside the `VisitEvent`). Reads, health, and no-op idempotent replays write none. "One row" means **one primary row per mutating request** (AUDIT-Q8): reschedule writes one `visit.rescheduled` feed row on the old visit whose `before/after` name both the old and the new visit id, plus the `visit.created` event on the new visit; pull-forward writes one `visit.pulled_forward` row (before/after slot). Both are `VisitEvent`s written through `appendEvent`, never `AuditLog` rows (rule 3), so the feed never shows the same action twice. A save that changes nothing (visit PATCH with the same values, settings PUT, unlock of a not-locked user, correction to the stored value) writes no row, no event and no version bump (R5, AUDIT-Q9).
5. **Reason.** `reason` is trimmed, masked (rule 16) and ≤ 500 chars; empty or whitespace-only is stored as `null`. Callers whose rule demands a reason (corrections, anonymise, undo no-show) validate the minimum length themselves; audit only enforces the maximum.
6. **Append-only.** The module exposes no update or delete. No other module may write `AuditLog` (root rule 4). `housekeeping` does not purge it; there is no retention deletion of audit rows (they hold no PII). Audit write routes do not exist: `PUT/PATCH/DELETE/POST` on `/admin/audit` or `/admin/audit/:id` return 404 `NOT_FOUND`, not 405 (AUDIT-Q15). A database trigger rejects `UPDATE` and `DELETE` on `AuditLog`; it exists in **every** environment, including test (AUDIT-Q15).
7. **No PII (S3).** `before/after/meta/reason` must never contain candidate name, email, phone, panel text, notes, contact-note text, `toEmail`, QR tokens, credentials, hashes, cookies or session tokens. Enforced by (a) per-`entityType` value allow-list in `audit-field-allowlist.ts` (values of other keys are replaced with `"[redacted]"` and the key name is added to `meta.changedFields`), and (b) a deny-list scan of keys case-insensitively containing `name` (except `displayName`, `officeName`, `username`, `candidateId`), `email`, `phone`, `note`, `panel`, `token`, `credential`, `hash`, `subject` — a hit throws in `NODE_ENV ∈ {development,test}` and strips the key with a `warn` log in production (never fails a production mutation).
8. **Allow-listed value fields** (initial): `user`: `role, active, displayName, username, mustChangeCredential, lockedUntil, failedAttempts` (`failedAttempts` is a count, not personal data; it is recorded in `before` on `user.unlocked`, AUDIT-Q11); `settings`: scalar/array fields (`passNumbers, graceMinutes, retentionMonths, officeDays, officeOpenTime, officeCloseTime, endOfDayTime, passesFullAlertMinutes`) as values (the arrays `passNumbers` and `officeDays` appear as full before/after lists, up to 200 numbers, ADMIN-Q12; `idleLockMinutes` is environment-only and never a settings field, ADMIN-Q11), and template/text fields (`officeName, officeAddress, reportingInstructions, privacyNotice, inviteSubject, inviteBody, cancellationSubject, cancellationBody`) as **changed-field names only** (long text, kept out of rows); `pass`: `state, blockedReason, currentVisitId, active`; `alert`: `acknowledgedAt, acknowledgedById`; `requirement`: `code, title, active`; `candidate`: `anonymisedAt` only; `unscheduled`: `status, resolvedVisitId`; `import`: `status, totalRows, validRows, errorRows`.
9. **Size.** Serialized `before` and `after` ≤ 8 KB each; larger values are truncated to `{truncated:true, changedFields:[…]}`.
10. **Export audit (S4/D26).** `export.*` rows: `entityType='export'`, `entityId=null`, `meta = {filters: sanitizeExportFilters(filters), rowCount}` where the free-text `q` is replaced by `hasQuery: boolean` and no other free text is kept; written in the request transaction once validation and the rate limit have passed and streaming is about to start (so an aborted download keeps its row), with `rowCount` taken from the count query. A 422 or a 429 (exports are limited to 6/min/user shared across the three routes, R6) writes no audit row (R7, REPORTING-Q7, AUDIT-Q12).
11. **Diff helper.** `AuditDiff.diff` returns only changed allow-listed keys in both `before` and `after` plus `changedFields`; an empty diff means the caller skips the write **and** the version bump and any event (R5, AUDIT-Q9: no phantom rows for no-op edits, for visits, settings and users alike).
12. **Query reads the view only**, never `AuditLog`/`VisitEvent` directly, so both sources are always merged and filtered identically. Filters are parameterised (`$queryRaw` tagged template; no string concatenation); `action` prefix match uses `LIKE 'prefix.%'` with escaped input.
13. **Pagination** is keyset (rule in §4.2); a cursor that fails to decode ⇒ 422 `VALIDATION_ERROR`; a well-formed cursor reused with different filters than it was issued for ⇒ 422 `INVALID_CURSOR` (AUDIT-Q5); `limit` outside 1–200 or non-integer ⇒ 422. `nextCursor` is returned only when more rows exist. Stable under concurrent inserts (new rows appear only on a fresh first page).
14. **Display names** resolved in one batched lookup per page; unknown/deleted ids yield `displayName=null`; a deactivated actor still resolves to the real name; an **anonymised** staff user resolves to `"Former user"` (AUDIT-Q14). Reading staff names at read time is accepted (staff names are business contact data); this needs Legal confirmation under O17.
15. **Time.** `at` is stored UTC, rendered IST `+05:30`; `from/to` day boundaries are IST (N10).
16. **Free-text masking (AUDIT-Q13).** Every free-text string stored by `record` (`reason`, and any string value in `before/after/meta`) passes through `maskPii(text)` in all environments, after trim and before the 500-char cut: an email-like token (`\S+@\S+\.\S+`) and a phone-like run (8 or more digits, allowing spaces, dashes, dots, parentheses and a leading `+`) are each replaced by `[masked]`. Masking never rejects a request. The same helper is applied by `scheduling.VisitsService.appendEvent` to `VisitEvent.reason`, so both feed sources behave alike. The UI hint "Don't enter phone numbers or emails" under every free-text reason is a frontend rule; masking is the server-side safety net.
17. **`meta` allow-list and exposure (AUDIT-Q1).** The feed exposes `meta` for `audit_log` rows. Only these non-personal keys are stored and returned; `record` drops others (throws in development/test): `export.*`: `filters` (sanitised, rule 10), `rowCount`; `retention.run`: `trigger` (`scheduled|manual`), `counts` (object of integers, e.g. `anonymised`, `skipped`); `auth.session_revoked`: `reason`, `sessionId`; `auth.session_locked`: `reason` (`manual|idle`); `auth.login_failed`, `auth.locked_out`: `attempts` (integer); `alert.acknowledged`: `bulk` (boolean, true when acknowledged through the bulk route); `invite.resent`: `messageId`; any action: `changedFields` (rules 7–8). `ip` and `requestId` are never exposed.
18. **Login and lockout rows (AUDIT-Q10).** Failed attempts 1–4 write `auth.login_failed` (`meta.attempts` 1–4); the 5th writes **only** `auth.locked_out` (`meta.attempts=5`), not an additional `login_failed`. A wrong unlock PIN counts the same way. Both use the system actor, entityType `user`, entityId = the user id (`null` for an unknown username, whose text is never stored). Attempts rejected because the account is locked (423) and rate-limited calls (429) write nothing and are not counted.
19. **What is not audited (R7, AUDIT-Q12).** Besides the security events (failed login, lockout, unlock, device mismatch, session revoked/locked), only successful mutations are audited. 403, 409, 412, 422 and 429 on business routes, requests rejected while the session is locked, CSRF rejections and throttled exports write no row (they are logged). Self-actions rejected with 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (USERS-Q5) are such failures.
20. **Pass actions on exit, step-out and close-open (AUDIT-Q2, GATE-Q12).** Outcome `returned` writes `pass.released`; `not_returned` or `lost` writes **one** `pass.blocked` row (`before.state=in_use`, `after.state=blocked`, `after.blockedReason` = the outcome) and no `pass.released`; the visit event (`visit.exited`, `visit.stepped_out`, `visit.eod_closed`) is written in addition. A step-out or close-open of a visit holding no pass writes no pass row.
21. **`auth.device_mismatch` (AUTH-Q10).** Written when a Security request carries a well-formed `X-Device-Id` different from the session's device (the request itself gets 401 `UNAUTHENTICATED`; the session is **not** revoked). Actor system, entityType `session`, entityId = session id, `deviceId` = the presented device id; `auth` throttles to at most 1 row per session per minute and writes it in its own transaction (the rejected request has no mutation transaction).
22. **`import.discarded` and `invite.resent` (AUDIT-Q6, AUDIT-Q7).** `import.discarded`: entityType `import`, entityId = batch id, written when `DELETE /imports/visits/:batchId` discards a previewed batch; 409 (already committed) and 404 (expired, already discarded, unknown) write nothing, and of a racing discard and commit only the winner writes a row. `invite.resent`: entityType `invite`, entityId = visit id, `meta.messageId` = the queued message, written only when a resend actually queues a new message; the 429 (within 60 s of the last resend) and the 202 that returns an already queued message write nothing (INVITES-Q1). Delivery, bounce and complaint notifications write no audit row; a delivered email emits `visit.upsert` only (INVITES-Q9).
23. **`retention.run` (AUDIT-Q1, JOBS-Q11, JOBS-Q12).** One row per executed run, entityType `system`, entityId `null`, **even when all counts are zero**, written in the same transaction as the run marker so a retry after a crash writes no second row. Actor: System for the 02:00 cron run (`meta.trigger=scheduled`); the Admin who clicked (`requestedById`) for a manual run (`meta.trigger=manual`; the exception in §4.1). `meta.counts` includes `skipped` (visits not in a terminal state or still holding a pass, which the job skips, JOBS-Q10).
24. **Bulk acknowledge (COORD-Q14).** "Acknowledge all" acts on every open alert matching the active type filter, ignoring pagination; one `alert.acknowledged` row per newly acknowledged alert (`meta.bulk=true`), all in one transaction. Already acknowledged alerts add none.

## 6. Events

| Direction | Event | Notes |
|---|---|---|
| Emits | none | Audit is a synchronous side effect of other modules' transactions |
| Consumes | none | Writers call `record` directly; listeners that audit (e.g. `auth` revocation listeners writing `auth.session_revoked`) call it inside their own transaction |
| Socket events | none | The audit feed is pull-only |

## 7. Dependencies

* May import: `common` (`RequestContext`, `Clock`, `AppError`), `config`, `database` (`PrismaService`, `TxClient`). Nothing from L1 siblings or above.
* Imported by: `auth`, `users` (L1), `scheduling`, `invites`, `gate`, `coordination`, `reporting`, `admin`. **Not `jobs`**: `jobs` (L1) must not import `audit` (jobs §7); job handlers live in their owning modules and write audit rows there with the system actor (plan decision 4).
* Must not import any feature module (no cycles); action/entity types are defined here, not in callers.

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| 1 | Caller supplies PII in `after` | Dev/test: throw; prod: key replaced by `"[redacted]"`, warn log (rule 7) |
| 2 | Unauthenticated event (failed login, unknown user) | Caller passes `actor:{kind:'system'}`; the known account goes in `entityId` (user id), never as actor (rule 2, `auth` rule 16) |
| 3 | Mutation rolls back after `record` | Audit row rolls back with it (same tx) |
| 4 | Audit insert fails (DB error) | Mutation fails with 500 `INTERNAL_ERROR`; nothing partially committed |
| 5 | Job/webhook with no HTTP request | System actor + `requestId=job:<name>:<id>`; `deviceId`/`ip` null |
| 6 | Back-entered visit events | Feed `at` = `recordedAt`; the business `occurredAt` stays on the `VisitEvent` |
| 7 | Retention anonymisation (candidate) | Audit rows untouched (S3); feed still renders them; `VisitEvent.reason/data` scrub is done by `admin` retention and shows as null. A **staff** user who is anonymised keeps their old rows, shown with actor name "Former user" (rule 14) |
| 8 | Empty diff on an edit | Caller skips `record` (rule 11); no row |
| 9 | Very large settings text change | Only `changedFields` recorded (rule 8) |
| 10 | Actor user later deactivated | Row keeps `actorId`; `displayName` still resolved |
| 11 | Two rows with identical `at` | Total order via `(at, source, id)`; cursor never skips or repeats |
| 12 | `entityId` filter with no `entityType` | Allowed; exact match across entity types |
| 13 | `to` before `from`, or `from`/`to` not `YYYY-MM-DD`; invalid `source`/`entityType`/`actorId`/`entityId`/`action` value; `limit` 0, negative or non-numeric | 422 `VALIDATION_ERROR` (R2, AUDIT-Q4, AUDIT-Q5) |
| 15 | Session revoked or expired by the system | Row `auth.session_revoked` (system actor, `meta.reason`), never `auth.logout` (R1) |
| 14 | Export of 0 rows | Still audited with `rowCount=0` |
| 16 | Cursor reused with different filters | 422 `INVALID_CURSOR` (rule 13) |
| 17 | Window of exactly `limit` rows | No `nextCursor` (rule 13 / §4.2) |
| 18 | Free text containing an email or a phone number | Stored with `[masked]` in place of the value (rule 16) |
| 19 | Retention run with nothing to anonymise | One `retention.run` row with zero counts; a retry after a crash writes none (rule 23) |
| 20 | Stolen cookie, other device id | One `auth.device_mismatch` row (≤1/min/session), session kept (rule 21) |
| 21 | 5th failed login | One `auth.locked_out` only (rule 18); attempts while locked write nothing |
| 22 | Resend within 60 s, or with a message already queued | No `invite.resent` row (rule 22) |
| 23 | `PUT/PATCH/DELETE/POST` on `/admin/audit` | 404; DB trigger also rejects `UPDATE`/`DELETE` (rule 6) |

## 9. Acceptance criteria

1. Given a mutation that calls `record` then throws, when the transaction rolls back, then no `AuditLog` row exists. Given `record` itself fails, then the mutation is not committed. (rule 1)
2. Given an authenticated TA with `X-Device-Id: d1`, when any audited mutation runs, then the row has `actorKind=user`, `actorId`, `actorRole=ta`, `deviceId=d1`, `ip`, `requestId`, and the caller could not override them. (rules 1–2)
3. Given a job invocation, when `record(tx,{actor:{kind:'system'},…})` runs, then `actorKind=system`, `actorId=null`, `requestId` starts with `job:`. (rule 2)
4. Given `action="visit.arrived"` or an unknown string, then `record` rejects it; given `entityType="visit"`, rejected. (rule 3)
5. Given an `after` containing `email` or `notes` in test mode, then `record` throws; in production mode the key is stripped and a warning is logged; no `AuditLog` row anywhere contains a candidate name, email or phone after the full e2e day scenario (grep-style assertion). (rule 7)
6. Given a `settings` change of `graceMinutes 15→20` and `inviteBody`, then `before/after` carry `graceMinutes` values and `inviteBody` appears only in `meta.changedFields`. (rule 8)
7. Given `export.visits_csv` with filters `{q:"sharma", status:"exited"}`, then `meta.filters` has `hasQuery:true`, no `q`, and `meta.rowCount` equals the exported rows, and the feed row exposes that `meta` to Admin; given a 422 or a 429 on an export, then no row. (rules 10, 17)
8. Given the integration "audit-completeness" suite iterating every mutating route in root §6, then each produces at least one `AuditLog`/`VisitEvent` row with non-null actor and old→new data where applicable; single-entity routes produce exactly one. (rule 4)
9. Given rows in both `AuditLog` and `VisitEvent`, when querying `audit_feed` with `source=visit_event&action=visit.corrected&entityId=<visitId>`, then only that visit's corrections return with `before/after`/`reason`; with `action=pass.*` only `AuditLog` pass rows. (rules 12)
10. Given 120 rows and `limit=50`, when paging by `nextCursor`, then pages of 50/50/20 are returned with no duplicates or gaps even when 10 rows are inserted between page requests; ordering is `at DESC, source, id DESC` and every row has `actorName` (null for system). (rule 13, edge 11, R11)
11. Given `from=2026-12-12&to=2026-12-12` (inclusive IST days), then rows from 2026-12-12T00:00:00+05:30 to 23:59:59.999+05:30 (stored UTC) are returned and nothing from the neighbouring IST days. (rule 15)
12. Given a malformed cursor, `limit` of 500, 0, -1 or `abc`, `to<from`, a `from` that is not `YYYY-MM-DD`, or an invalid `source`, `entityType`, `actorId`, `entityId` (65 chars) or `action` (upper case, `%`, `pass*`), then 422 `VALIDATION_ERROR`; given a valid cursor reused with different filters, then 422 `INVALID_CURSOR`; given a well-formed unknown action, then 200 with an empty list. (rule 13, §4.2)
13. Given a deactivated actor, then the row's `actor.displayName` still resolves; given a system row, `displayName=null`; given an anonymised staff actor, `actor.displayName` and `actorName` are `"Former user"`. (rule 14)
14. Given `AuditDiff.diff` with no allow-listed change, then it returns an empty `changedFields`, and callers write no row. (rule 11)
14a. Given a session revoked by supersede, deactivation, credential reset or expiry, then an `auth.session_revoked` row exists and the action `auth.logout` appears only for user-initiated logout; given `visit_event` rows, then `source='visit_event'` and `at=recordedAt`. (R1, R11)
15. Given the layering lint (dependency-cruiser), then `audit` imports nothing above L0 and no module other than `audit` inserts into `AuditLog`. (rule 6 / root rule 4)
16. Given a `reason` of `call 9000011122 or a@b.com`, then the stored and returned reason contains `[masked]` twice and neither value; the same holds for a `VisitEvent` reason. (rule 16)
17. Given a feed read as Admin, then each `audit_log` row carries `meta` limited to the allow-listed keys of its action, `visit_event` rows carry `meta:null`, and no row exposes `ip` or `requestId`. (rule 17)
18. Given 5 failed logins, then four `auth.login_failed` rows (`meta.attempts` 1–4) and one `auth.locked_out` (`meta.attempts=5`) exist and no fifth `login_failed`; a login while locked adds none. (rule 18)
19. Given exit, step-out or close-open with `returned`, then `pass.released`; with `not_returned` or `lost`, then exactly one `pass.blocked` (`after.blockedReason` set) and no `pass.released`. (rule 20)
20. Given a Security request with a different well-formed `X-Device-Id`, then 401, the session stays valid, and at most one `auth.device_mismatch` row per session per minute. (rule 21)
21. Given a successful import discard, a resend that queues a message, and a retention run with zero counts, then `import.discarded`, `invite.resent` and `retention.run` exist; given a manual run, the actor is the requesting Admin, and a retried run writes no second row. (rules 22–23)
22. Given `PUT`/`PATCH`/`DELETE`/`POST` on `/admin/audit` or `/admin/audit/:id`, then 404; given SQL `UPDATE` or `DELETE` on `AuditLog` in any environment, then the trigger rejects it. (rule 6)
23. Given a PATCH, settings PUT or unlock that changes nothing, then 200, no row, no event, no version bump. (rule 11, R5)

## 10. Out of scope

The Admin audit HTTP endpoint and its authorisation (`admin`); writing `VisitEvent` (`scheduling`); deciding what each module audits beyond the taxonomy; audit-log retention/archival or deletion; log shipping; tamper-evident hashing/signing; audit of read access (only exports are audited); per-field PII scrubbing of `VisitEvent` (retention in `admin`).

## 11. Contract gaps

* Resolved: R11. `audit_feed.source` is `audit_log | visit_event`.
* Resolved: R11. `at` = `recordedAt` for visit rows; `occurredAt` is not in the view. `AuditFeedRow` includes `actorName`; sort is `at desc` with keyset `(at, source, id)`.
* Resolved: R11. `from`/`to` are inclusive IST days. (`entityType` includes `visit` for feed filtering remains this spec's decision.)
* **PII guard behaviour** (throw in dev/test, strip+warn in prod) and the per-entity allow-list are decisions of this spec (root S3 only states the principle).
* **Mutation completeness wording:** root §10.3 says "exactly one row"; multi-effect routes (settings with pass sync, admit with `pass.assigned`) legitimately write more; this spec requires "at least one, exactly one for single-entity routes".
* Resolved: R1. `auth.session_revoked` is in the taxonomy; `auth.logout` is user-initiated only (see `auth/SPEC.md`).
* Resolved: AUDIT-Q1. The feed row exposes an allow-listed, non-personal `meta` (rule 17); a `retention.run` row is written even with zero counts (rule 23). The `audit_feed` view (root §3.3) must select `meta` for `audit_log` rows (null for `visit_event`).
* Resolved: AUDIT-Q2 / GATE-Q12. `pass.released` for `returned`; one `pass.blocked` for `not_returned`/`lost` (rule 20).
* Resolved: AUDIT-Q3. Nested `actor{kind,id,displayName,role}` plus flat `actorName` is the row shape (§4.2); root is aligned.
* Resolved: AUDIT-Q4. Invalid filter values are 422 `VALIDATION_ERROR`; a well-formed unknown action gives an empty list (§4.2).
* Resolved: AUDIT-Q5. `limit` 1–200 (default 50), 0/negative/non-numeric ⇒ 422; cursor with other filters ⇒ 422 `INVALID_CURSOR`; `nextCursor` only when more rows exist (rule 13). `INVALID_CURSOR` must be added to the root error catalogue.
* Resolved: AUDIT-Q6. `import.discarded` is in the taxonomy (rule 22).
* Resolved: AUDIT-Q7. A resend that queues a message writes `invite.resent` (entityType `invite`, a new entity type for this spec; rule 22).
* Resolved: AUDIT-Q8. "One row" = one primary row per mutating request; reschedule and pull-forward rows defined in rule 4. Interpreted as `VisitEvent`s (never `AuditLog` rows, rule 3) so the feed never doubles them.
* Resolved: AUDIT-Q9 / R5. No-op saves write no row, no event, no version bump (rules 4, 11).
* Resolved: AUDIT-Q10. 5th failed login writes only `auth.locked_out` (rule 18).
* Resolved: AUDIT-Q11. `failedAttempts` stays allow-listed and is recorded in `before` on `user.unlocked`; the exclusion in `users/SPEC.md` is removed there.
* Resolved: AUDIT-Q12 / R7. Denied, failed, locked-out, CSRF-rejected and throttled requests are not audited (rule 19).
* Resolved: AUDIT-Q13. Server masks email- and phone-like values in free text (rule 16); the UI hint belongs to the frontend specs. **Needs Legal confirmation (O17).**
* Resolved: AUDIT-Q14. Names are read at read time; anonymised staff show "Former user" (rule 14). **Needs Legal confirmation (O17).** `users/SPEC.md` does not yet define staff anonymisation; the marker used by rule 14 (`User.anonymisedAt` or equivalent) has to be declared there.
* Resolved: AUDIT-Q15. Audit write routes are 404, not 405; the UPDATE/DELETE trigger exists in every environment including test (rule 6). Test database reset helpers must not rely on `DELETE` on `AuditLog`.
* Resolved: AUDIT-Q16 / R8. A malformed `X-Device-Id` from TA/Admin is ignored (rule 2).
* Resolved: AUTH-Q10, AUTH-Q9, AUTH-Q2, AUTH-Q14, USERS-Q10. `auth.device_mismatch` added (rule 21); `session_locked` meta reason `manual|idle`; `session_revoked` reasons `superseded|deactivated|admin_reset|credential_changed|role_changed|expired`; a role change is audited as `user.updated` plus `auth.session_revoked` (`user.role_changed` is a domain event, not an audit action).
* Resolved: JOBS-Q11, JOBS-Q12. Manual retention actor is the requesting Admin, cron is System; one row per run, idempotent on the run marker (rule 23).
* Resolved: COORD-Q14, REPORTING-Q7. Bulk acknowledge writes one row per newly acknowledged alert with `meta.bulk` (rule 24); throttled or invalid exports write no row (rule 10).
