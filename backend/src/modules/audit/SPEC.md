# `modules/audit` — Specification

**Conforms to:** `backend/SPEC.md` v1.0 (§1.3 rule 4, S2, S3, S4; §3.2 `AuditLog`; §3.3 `audit_feed`; §10.3; §10.6) and the binding resolutions R1, R6, R11. Root wins on any conflict, except where a resolution overrides it.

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
| N8 / D16 / O17 | PII-free `before/after/meta` (S3): allow-lists and sanitiser (rules 7–9); no scrub needed at retention |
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
| `dto/audit-record.input.ts` | Internal input type + Zod schema (`AuditEntryInput`) |
| `dto/audit-feed-query.dto.ts` · `audit-feed-row.dto.ts` | Zod query schema and `AuditFeedRow` shape used by `admin` |
| `*.spec.ts` | Unit tests (sanitiser, diff, cursor codec); integration tests (view ordering, filters, same-tx rollback) |

## 4. Data / API contracts

### 4.1 Internal API (no HTTP)

`AuditService.record(tx: TxClient, entry): Promise<void>` where `entry = { action: AuditAction, entityType, entityId?, before?, after?, reason?, meta?, actor? }`.

* `actor` is optional; default = `RequestContext` actor (`actorKind=user`, `actorId`, `actorRole`, `deviceId`, `ip`, `requestId`). Jobs/webhooks/listeners pass `actor: {kind:'system'}` (id/role null) and a `requestId` of the form `job:<name>:<jobId>` (≤ 40 chars).
* `AuditLog` columns filled: `at=now()`, `actorKind`, `actorId`, `actorRole`, `deviceId`, `ip`, `requestId`, `action`, `entityType`, `entityId` (string ≤ 64: uuid, pass number, `"1"` for settings, `null` for `system`/`export`), `before`, `after`, `reason`, `meta`.

`AuditQueryService.query(filters, cursor?, limit)` → `{rows: AuditFeedRow[], nextCursor?: string}`.

### 4.2 `audit_feed` read contract (root §3.3 view; consumed by `GET /admin/audit`)

| Filter | Type | Semantics |
|---|---|---|
| `from`, `to` | `YYYY-MM-DD` | Inclusive IST days on `at` (R11): `from` = 00:00:00.000 IST of that day, `to` = 23:59:59.999 IST of that day |
| `source` | `audit_log` \| `visit_event` | View `source` column (R11) |
| `entityType` | enum list (comma) | `user, session, settings, pass, alert, requirement, candidate, import, unscheduled, export, system, visit` |
| `entityId` | string | Exact match |
| `actorId` | uuid | Exact |
| `action` | comma list or prefix with trailing `.*` (e.g. `pass.*`, `visit.corrected`) | Exact / prefix |
| `cursor`, `limit` | opaque, 1–200 (default 50) | Keyset pagination |

`AuditFeedRow`: `{ source, id, at (ISO +05:30), actor:{kind, id, displayName, role}, actorName, deviceId, action, entityType, entityId, before, after, reason }`. `actor.displayName` and the flat `actorName` (same value, R11) are joined from `User` at read time (null for system). `ip` and `requestId` are stored but not part of the view and not exposed. For `visit_event` rows: `action='visit.'||type`, `entityType='visit'`, `entityId=visitId`, `at=recordedAt` (R11; when it was recorded; business time `occurredAt` is shown in the visit timeline, not here), `before/after` = `data.before/data.after`.

Ordering: `at DESC, source ASC, id DESC` (total order, R11). Cursor = base64url of the keyset `(at, source, id)` (no OFFSET). Range scans over visit rows rely on `@@index([recordedAt])` on `VisitEvent` (R6). Returns `meta:{nextCursor}` (absent on last page).

**Prisma:** writes `AuditLog` (insert only; PK `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid`, so any raw INSERT needs no id; raw SQL must quote camelCase columns and set `"updatedAt"` if the table has one, R6); reads `audit_feed` via `$queryRaw` (view has no Prisma model) and `User` (display names, batched `IN` lookup per page).

## 5. Business rules

1. **Same-transaction write.** `record` requires an open `TxClient` (no autocommit overload). It is called inside the mutating transaction, so a rolled-back mutation leaves no audit row and a failed audit insert aborts the mutation (atomic N7). It never swallows errors.
2. **Actor from context.** Callers cannot pass `deviceId`, `ip`, `requestId` or `actorId` explicitly except through `actor: {kind:'system'}`. If neither a `RequestContext` actor nor a system actor exists, `record` throws (programming error). There is no API to name an arbitrary user as actor. Events raised before a session exists (`auth.login_failed`, `auth.locked_out`) use `actor: {kind:'system'}` and put the affected account in `entityId` (the user id when the username matched, `null` for an unknown user), so the account is searchable via the `entityId` filter without an actor override (plan decision 3).
3. **Closed taxonomy.** `action` must be a member of `AuditAction`; `entityType` ∈ the `AuditLog.entityType` set (`user|session|settings|pass|alert|requirement|candidate|import|unscheduled|export|system`). `visit.*` actions are **never** written to `AuditLog` (they live in `VisitEvent`); `record` rejects them. Taxonomy (root §10.6): `auth.login_succeeded|login_failed|locked_out|logout|session_revoked|session_locked|session_unlocked|credential_changed` (`logout` = user-initiated only; `session_revoked` = revocation or expiry by supersede, deactivate, reset or sweep, R1), `user.created|updated|deactivated|activated|credential_reset|unlocked`, `requirement.created|updated|archived|unarchived`, `candidate.anonymised`, `import.previewed|committed`, `settings.updated`, `pass.assigned|released|blocked|unblocked|pool_synced`, `alert.acknowledged`, `unscheduled.recorded|resolved`, `export.visits_csv|metrics_csv|eod_csv`, `retention.run`. `auth.session_revoked` uses entityType `session`. Adding an action requires a root change first.
4. **Mutation completeness.** Every mutating route in root §6 produces at least one `AuditLog` or `VisitEvent` row, never zero. Exactly one row for single-entity mutations; multi-effect routes may add secondary rows (e.g. `settings.updated` + `pass.pool_synced`; `pass.assigned` alongside the `VisitEvent`). Reads, health, and no-op idempotent replays write none.
5. **Reason.** `reason` ≤ 500 chars; empty string is stored as `null`. Callers whose rule demands a reason (corrections, anonymise, undo no-show) validate the minimum length themselves; audit only enforces the maximum.
6. **Append-only.** The module exposes no update or delete. No other module may write `AuditLog` (root rule 4). `housekeeping` does not purge it; there is no retention deletion of audit rows (they hold no PII). Optional DB hardening (trigger rejecting `UPDATE`/`DELETE`) is recommended but not required by this spec.
7. **No PII (S3).** `before/after/meta/reason` must never contain candidate name, email, phone, panel text, notes, contact-note text, `toEmail`, QR tokens, credentials, hashes, cookies or session tokens. Enforced by (a) per-`entityType` value allow-list in `audit-field-allowlist.ts` (values of other keys are replaced with `"[redacted]"` and the key name is added to `meta.changedFields`), and (b) a deny-list scan of keys case-insensitively containing `name` (except `displayName`, `officeName`, `username`, `candidateId`), `email`, `phone`, `note`, `panel`, `token`, `credential`, `hash`, `subject` — a hit throws in `NODE_ENV ∈ {development,test}` and strips the key with a `warn` log in production (never fails a production mutation).
8. **Allow-listed value fields** (initial): `user`: `role, active, displayName, username, mustChangeCredential, lockedUntil, failedAttempts`; `settings`: scalar/array fields (`passNumbers, graceMinutes, retentionMonths, officeDays, officeOpenTime, officeCloseTime, endOfDayTime, passesFullAlertMinutes`) as values, and template/text fields (`officeName, officeAddress, reportingInstructions, privacyNotice, inviteSubject, inviteBody, cancellationSubject, cancellationBody`) as **changed-field names only** (long text, kept out of rows); `pass`: `state, blockedReason, currentVisitId, active`; `alert`: `acknowledgedAt, acknowledgedById`; `requirement`: `code, title, active`; `candidate`: `anonymisedAt` only; `unscheduled`: `status, resolvedVisitId`; `import`: `status, totalRows, validRows, errorRows`.
9. **Size.** Serialized `before` and `after` ≤ 8 KB each; larger values are truncated to `{truncated:true, changedFields:[…]}`.
10. **Export audit (S4/D26).** `export.*` rows: `entityType='export'`, `entityId=null`, `meta = {filters: sanitizeExportFilters(filters), rowCount}` where the free-text `q` is replaced by `hasQuery: boolean` and no other free text is kept; written in the request transaction before streaming begins, with `rowCount` taken from the count query.
11. **Diff helper.** `AuditDiff.diff` returns only changed allow-listed keys in both `before` and `after` plus `changedFields`; an empty diff means the caller should skip the write (no phantom rows for no-op edits).
12. **Query reads the view only**, never `AuditLog`/`VisitEvent` directly, so both sources are always merged and filtered identically. Filters are parameterised (`$queryRaw` tagged template; no string concatenation); `action` prefix match uses `LIKE 'prefix.%'` with escaped input.
13. **Pagination** is keyset (rule in §4.2); a cursor that fails to decode ⇒ 422 `VALIDATION_ERROR`; `limit > 200` ⇒ 422. Stable under concurrent inserts (new rows appear only on a fresh first page).
14. **Display names** resolved in one batched lookup per page; unknown/deleted ids yield `displayName=null`.
15. **Time.** `at` is stored UTC, rendered IST `+05:30`; `from/to` day boundaries are IST (N10).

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
| 7 | Retention anonymisation | Audit rows untouched (S3); feed still renders them; `VisitEvent.reason/data` scrub is done by `admin` retention and shows as null |
| 8 | Empty diff on an edit | Caller skips `record` (rule 11); no row |
| 9 | Very large settings text change | Only `changedFields` recorded (rule 8) |
| 10 | Actor user later deactivated | Row keeps `actorId`; `displayName` still resolved |
| 11 | Two rows with identical `at` | Total order via `(at, source, id)`; cursor never skips or repeats |
| 12 | `entityId` filter with no `entityType` | Allowed; exact match across entity types |
| 13 | `to` before `from`, or `from`/`to` not `YYYY-MM-DD` | 422 `VALIDATION_ERROR` |
| 15 | Session revoked or expired by the system | Row `auth.session_revoked` (system actor, `meta.reason`), never `auth.logout` (R1) |
| 14 | Export of 0 rows | Still audited with `rowCount=0` |

## 9. Acceptance criteria

1. Given a mutation that calls `record` then throws, when the transaction rolls back, then no `AuditLog` row exists. Given `record` itself fails, then the mutation is not committed. (rule 1)
2. Given an authenticated TA with `X-Device-Id: d1`, when any audited mutation runs, then the row has `actorKind=user`, `actorId`, `actorRole=ta`, `deviceId=d1`, `ip`, `requestId`, and the caller could not override them. (rules 1–2)
3. Given a job invocation, when `record(tx,{actor:{kind:'system'},…})` runs, then `actorKind=system`, `actorId=null`, `requestId` starts with `job:`. (rule 2)
4. Given `action="visit.arrived"` or an unknown string, then `record` rejects it; given `entityType="visit"`, rejected. (rule 3)
5. Given an `after` containing `email` or `notes` in test mode, then `record` throws; in production mode the key is stripped and a warning is logged; no `AuditLog` row anywhere contains a candidate name, email or phone after the full e2e day scenario (grep-style assertion). (rule 7)
6. Given a `settings` change of `graceMinutes 15→20` and `inviteBody`, then `before/after` carry `graceMinutes` values and `inviteBody` appears only in `meta.changedFields`. (rule 8)
7. Given `export.visits_csv` with filters `{q:"sharma", status:"exited"}`, then `meta.filters` has `hasQuery:true`, no `q`, and `meta.rowCount` equals the exported rows. (rule 10)
8. Given the integration "audit-completeness" suite iterating every mutating route in root §6, then each produces at least one `AuditLog`/`VisitEvent` row with non-null actor and old→new data where applicable; single-entity routes produce exactly one. (rule 4)
9. Given rows in both `AuditLog` and `VisitEvent`, when querying `audit_feed` with `source=visit_event&action=visit.corrected&entityId=<visitId>`, then only that visit's corrections return with `before/after`/`reason`; with `action=pass.*` only `AuditLog` pass rows. (rules 12)
10. Given 120 rows and `limit=50`, when paging by `nextCursor`, then pages of 50/50/20 are returned with no duplicates or gaps even when 10 rows are inserted between page requests; ordering is `at DESC, source, id DESC` and every row has `actorName` (null for system). (rule 13, edge 11, R11)
11. Given `from=2026-12-12&to=2026-12-12` (inclusive IST days), then rows from 2026-12-12T00:00:00+05:30 to 23:59:59.999+05:30 (stored UTC) are returned and nothing from the neighbouring IST days. (rule 15)
12. Given a malformed cursor, `limit=500`, `to<from`, or a `from` that is not `YYYY-MM-DD`, then 422 `VALIDATION_ERROR`.
13. Given a deactivated actor, then the row's `actor.displayName` still resolves; given a system row, `displayName=null`. (rule 14)
14. Given `AuditDiff.diff` with no allow-listed change, then it returns an empty `changedFields`, and callers write no row. (rule 11)
14a. Given a session revoked by supersede, deactivation, credential reset or expiry, then an `auth.session_revoked` row exists and the action `auth.logout` appears only for user-initiated logout; given `visit_event` rows, then `source='visit_event'` and `at=recordedAt`. (R1, R11)
15. Given the layering lint (dependency-cruiser), then `audit` imports nothing above L0 and no module other than `audit` inserts into `AuditLog`. (rule 6 / root rule 4)

## 10. Out of scope

The Admin audit HTTP endpoint and its authorisation (`admin`); writing `VisitEvent` (`scheduling`); deciding what each module audits beyond the taxonomy; audit-log retention/archival or deletion; log shipping; tamper-evident hashing/signing; audit of read access (only exports are audited); per-field PII scrubbing of `VisitEvent` (retention in `admin`).

## 11. Contract gaps

* Resolved: R11. `audit_feed.source` is `audit_log | visit_event`.
* Resolved: R11. `at` = `recordedAt` for visit rows; `occurredAt` is not in the view. `AuditFeedRow` includes `actorName`; sort is `at desc` with keyset `(at, source, id)`.
* Resolved: R11. `from`/`to` are inclusive IST days. (`entityType` includes `visit` for feed filtering remains this spec's decision.)
* **PII guard behaviour** (throw in dev/test, strip+warn in prod) and the per-entity allow-list are decisions of this spec (root S3 only states the principle).
* **Mutation completeness wording:** root §10.3 says "exactly one row"; multi-effect routes (settings with pass sync, admit with `pass.assigned`) legitimately write more; this spec requires "at least one, exactly one for single-entity routes".
* Resolved: R1. `auth.session_revoked` is in the taxonomy; `auth.logout` is user-initiated only (see `auth/SPEC.md`).
