# `src/types/` — enums, DTOs, event payloads

Conforms to `frontend/SPEC.md`. Lowest layer: imports nothing (type-only, plus `as const` enum tuples).

## Purpose
Single TypeScript mirror of the backend wire contract (`backend/SPEC.md` §4 enums, §6.2 DTOs, §6.5–6.6 snapshots, §6.8 error codes, §7 socket payloads) so every other folder consumes identical names and values.

## Requirements traced
Backend §4/§6/§7 (binding), D33, N7 (device/actor fields), O22 (`version`), D23/D24/D27 enum semantics.

## Planned files
```
types/enums.ts     const tuples + union types for every backend enum, GateTab, GateAction, AdmitBlockReason, PassOutcome
types/api.ts       DTOs, envelopes, snapshots, request bodies shared across features, ErrorCode, ApiErrorBody
types/events.ts    Socket.IO event names + payload types (LiveEventMap)
types/index.ts     re-exports
```

## Contracts / interfaces

**`enums.ts`** — each as `export const VISIT_STATUSES = ['scheduled','arrived_waiting','inside','stepped_out','exited','no_show','cancelled','rescheduled'] as const; export type VisitStatus = typeof VISIT_STATUSES[number];`. Required set (values exactly as backend §4): `Role`, `VisitStatus`, `VisitSource`, `InviteStatus`, `VisitEventType`, `ActorKind`, `PassState`, `PassBlockedReason`, `AlertType`, `AlertSeverity`, `ContactOutcome`, `UnscheduledStatus`, `EmailKind`, `EmailStatus`, `ImportBatchStatus`, `GateTab` (`ready_queue waiting inside expected_next_hour stepped_out all`), `GateAction` (`arrive admit exit step_out left_before_admit`), `AdmitBlockedReason` (`not_ready pool_full`), `PassOutcome` (`returned not_returned lost`; the exit, step-out and close-open request bodies carry `passOutcome: PassOutcome`, never a boolean, R2/F7), `ResolveAction` (`add_to_today link_visit turn_away`), `ConnectionState`, `AccessRole` helper `ta|admin|security`.

**`api.ts`** — field names verbatim from backend §6.2: `VisitDTO`, `GateVisitDTO`, `PassSummary {total,inUse,free,blocked}`, `PassDTO`, `Counters` (incl. `computedAt`), `AlertDTO` (with `payload` as a union discriminated by `type`, R11: `unscheduled_arrival {unscheduledId, name, phoneLast4}`, `passes_full {since, inUse, total}`, `pass_not_returned {passNumber, visitId}`, `eod_open_items {date, count}`, `visit_late` / `visit_arrived {visitId, candidateName, slotStart}`), `UnscheduledArrivalDTO` (the item type of `snapshot.unscheduledPending`, R10), `RequirementDTO`, `UserDTO`, `EmailMessageDTO`, `ContactNoteDTO`, `VisitEventDTO`, `AuditFeedRow` (includes `actorName`; `source: 'audit_log' | 'visit_event'`; `at` is `recordedAt` for visit rows, R11), `AuthMe {user, session, idleLockMinutes}` (R12), `PublicSettings {graceMinutes,passTotal,officeOpenTime,officeCloseTime,endOfDayTime,officeDays} (no officeName, no idleLockMinutes: that comes only from GET /auth/me; REALTIME-Q2, ADMIN-Q11)`, `Settings` (admin full), `DashboardSnapshot`, `GateSnapshot`, `EodReport` (`{asOf, date, inside[], steppedOut[], passesBlocked[], passNotReturned[], scheduledNoArrival[], carriedOver[]}`; `carriedOver` items are `{kind:'visit', visit} | {kind:'pass', pass}`, R9), `ReportMetrics` (rates are fractions 0-1 or `null`, R9), `ImportPreview` (rows `{rowNumber, status: 'valid'|'invalid'|'duplicate', errors: {field, code, message}[], data}`, R7), `ErrorDetails` (typed `details` per code: `INVALID_CREDENTIALS {attemptsRemaining}`, `ACCOUNT_LOCKED {retryAfterSeconds}`, `QR_WRONG_DATE | QR_INVALIDATED | QR_CANCELLED {visitId, candidateName, visitDate, slotStart, phoneLast4}` with `QR_INVALIDATED` also carrying `reason: 'rescheduled' | 'anonymised'` (L3), `INVALID_TRANSITION {reason?}` incl. `"ACTIVE_VISITS"`), request bodies used by 2+ features: `LoginBody {username, secret}`, `UnlockBody {secret}`, `ChangeCredentialBody {currentSecret, newSecret}` (L4; no body type has a `credential` field), `ScanBody {token}` (the full `IVM1.<token>` string, R3), `Meta {page?,pageSize?,total?,nextCursor?}`, `Envelope<T>`, `ErrorBody`, `ErrorCode` (all codes in backend §6.8 as a string-literal union plus `'NETWORK'|'TIMEOUT'|'ABORTED'|'UNKNOWN'`). Timestamps are `string` (ISO with `+05:30`), dates `string` (`YYYY-MM-DD`); nullable fields are `T | null` exactly as the DTO lists. Every DTO that carries live durations (`VisitDTO`, `GateVisitDTO`, snapshots, `EodReport`) includes `asOf: string` (server time, ISO), mirrored here verbatim (R11); UI durations are rendered from `asOf` plus `useNow` (F6). There is no client-only `asOf` stamp type.

**`events.ts`** — `LiveEventMap` keyed by the event names in backend §7.2: `server.hello {serverTime, today, locked: boolean, …}` (R12), `server.tick`, `server.day_changed`, `visit.upsert {visit: VisitDTO | GateVisitDTO; cause: VisitEventType; ts}`, `counters.updated`, `passes.updated`, `alert.created`, `alert.updated`, `unscheduled.upsert`, `settings.updated`, `session.locked {reason:'idle'|'manual'}` (the server disconnects the socket right after, R12), `session.revoked {reason}`; client→server `subscribe {date}`, `unsubscribe {date}`.

## Rules
1. Every enum in backend §4 has exactly one tuple + union here, with identical string values and member order; none is omitted or renamed.
2. Types are hand-mirrored (F6). A drift test (`tests/unit/enums.contract.test.ts`) parses `backend/src/database/schema.prisma` enum blocks and fails if any shared enum differs (skipped with a warning when the file is absent).
3. DTO field names are verbatim backend names (no camelCase↔snake_case conversion; enum values stay lowercase snake_case).
4. No runtime logic, classes, or React imports in this folder; only `const` tuples and types.
5. `GateVisitDTO` and `VisitDTO` are distinct types; code that handles both uses a discriminating helper in `utils/` (not casts).
6. `ErrorCode` includes every code in backend §6.8; adding a code requires a backend SPEC change first.
7. Nullable vs optional is preserved: backend `?` fields are optional here; `T | null` fields are required-nullable.
8. Request-body types live in the owning feature (`schemas.ts`) unless used by ≥2 features, then here.
9. `types/` never encodes UI labels (those are in `utils/labels.ts`).

## Dependencies
None (TypeScript only). Zod enum schemas in features import tuples from `types/enums` (`z.enum(VISIT_STATUSES)`).

## Edge cases
- Backend adds an enum value: unions are closed, so UI code must handle unknown values defensively (`StatusBadge` shows "Unknown"); drift test fails to prompt an update.
- Security responses omit fields (`email`, `notes`): only `GateVisitDTO` is typed for Security paths.
- `passNumber` (last) vs `currentPassNumber` (holder) naming kept exactly.
- `Counters.late` is "outstanding" while `lateTotal` includes arrived-late — documented in field comments.

## Acceptance criteria
1. **Given** the backend schema file, **when** the drift test runs, **then** all 15 Prisma enums match value-for-value.
2. **Given** `GateVisitDTO.actions: GateAction[]`, **then** TypeScript rejects `'enter'` as a member.
2a. **Given** an exit request body typed from `types/`, **then** `{passOutcome:'lost'}` compiles and `{passReturned:true}` does not; `VisitDTO.passOutcome` is typed `PassOutcome | null` (L1).
2c. **Given** `UnlockBody` and `ChangeCredentialBody`, **then** `{secret:'123456'}` and `{currentSecret, newSecret}` compile and any body with a `credential` field is a type error (L4).
2b. **Given** an `AlertDTO` with `type:'pass_not_returned'`, **then** `payload.passNumber` and `payload.visitId` are typed and `payload.phoneLast4` is a type error.
3. **Given** a handler typed with `LiveEventMap['alert.created']`, **then** `payload.alert.type` narrows to `AlertType`.
4. **Given** `tsc --noEmit`, **then** `types/` compiles with `strict` and no `any`.

## Out of scope
Validation (Zod lives in features), formatting, API calls, backend Prisma types (not imported).

## Contract gaps
Resolved: F6. G4 (no generated types/OpenAPI artifact) is handled by hand-mirroring plus the drift test against `schema.prisma`. See root §20.
