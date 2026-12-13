# `backend/src/common/` — Shared building blocks (SPEC)

**Status:** v1.1 · Conforms to `backend/SPEC.md` (root). Product decisions of 2026-12-13 (`product-decisions.md`, cited as PD-R1…PD-R12 for its global rules and `<MODULE>-Q<n>` for questions) are applied. Layer **L0**. Not a Nest feature module: one `@Global() CommonModule` re-exporting the providers below.

## 1. Purpose
Cross-cutting plumbing every module relies on: the **response/error envelope**, error-code catalogue, **RBAC decorators + RolesGuard** (R4), **CSRF** and **X-Device-Id / X-Request-Id** handling, **If-Match / ETag** helpers, **Idempotency-Key** interceptor, **Zod validation** (nestjs-zod) and shared primitives, **IST time** utilities + `Clock`, the **post-commit domain event bus**, **pagination** helpers, **logging** (pino + redaction), throttling presets, **health** endpoints (`/api/health`, `/api/health/ready`, outside `/api/v1`, R5), the `HEALTH_CONTRIBUTORS` and `HOUSEKEEPING_TASKS` tokens (both defined here, L6) and the **template placeholder whitelist + template Zod schema** shared by `admin` and `invites` (R4). Contains no business rules and no knowledge of Visit/Pass semantics.

## 2. Requirements traced
| ID | Requirement | Where satisfied here |
|---|---|---|
| N1 | Status visible ≤ 3 s | `EventBus` post-commit fan-out; ETag/304 for polling fallback (root §7.4) |
| N5 | Availability / graceful shutdown | health endpoints, readiness flips to 503 while draining |
| N6 | Security: server-side RBAC, CSRF, throttling, HTTPS | `RolesGuard`, `CsrfGuard`, `DeviceGuard`, throttler presets, boot-time default-deny check |
| N7 | Audit (actor, device, ip) | `RequestContext` (ALS) supplies actor/device/ip/requestId to Audit/VisitEvent writers |
| N8 | Privacy | log redaction list; `ZodIssue` messages never echo input values |
| N10 | IST everywhere | `Clock`, `ist.ts`, wire serializer (`+05:30`), offset-less input = IST |
| D12/D15 | Individual accounts, device attribution | `X-Device-Id` required for `security` |
| D27 | Idempotent ack, no repeat | idempotency + natural idempotency conventions |
| S8 / O22 | Optimistic locking | `If-Match` parsing, `ETag`, `VERSION_CONFLICT` helper |
| S12 | Back-entry `occurredAt` | `IstDateTime` primitive, `Clock` for ≤ now checks |
| S13 | Snapshot + version guards | weak-ETag / `If-None-Match` on snapshot endpoints |
| Root §1.4, §6.1, §6.7, §6.8, §9, §10.2, §10.5, §10.8 | envelopes, idempotency, error codes, events, RBAC, logging, validation | all of this folder |

## 3. Planned files
| Path (under `backend/src/common/`) | Role |
|---|---|
| `common.module.ts`, `index.ts` | Global module + barrel (the only import surface for other modules) |
| `errors/error-codes.ts` | `ErrorCode` const map → HTTP status (root §6.8, exact strings) |
| `errors/app-error.ts` | `AppError` class (the only thing services throw) |
| `errors/all-exceptions.filter.ts` | Global filter → error envelope; maps Zod/Http/Throttler/Prisma/unknown |
| `http/response-envelope.interceptor.ts` | Wraps returns in `{data, meta?}`; status/Location handling; wire serializer (Date→IST ISO, bigint→string) |
| `http/response-helpers.ts` | `ok()`, `paged()`, `created(data, location)`, `accepted()`, `noContent()` return markers |
| `http/etag.interceptor.ts`, `http/etag.decorator.ts` | Strong ETag from `version`; `@WeakEtag({exclude})` for snapshots; `If-None-Match` → 304 |
| `http/if-match.ts` | `parseIfMatch()`, `@IfMatchVersion({required})` param decorator, `versionConflict(current)`; accepts only `"n"` or `W/"n"` (PD-R3) |
| `http/raw-response.decorator.ts` | `@RawResponse()` opt-out of the envelope (CSV streams, files) |
| `http/path-params.ts` | `UuidParam(name)` / `IntParam(name)` pipes: a malformed path id (not a UUID, not an integer) ⇒ 404 `NOT_FOUND`, never 422 (PD-R2) |
| `http/request-checks.interceptor.ts`, `http/resource-exists.decorator.ts` | Enforces the PD-R1 order after the guards: optional `@ResourceExists(loader)` (404) → `If-Match` presence/format (428/422) → then the global Zod pipe (422); see §4.5 |
| `text/mask-contact.ts` | `maskContactText(s)`: replaces email-like and phone-like substrings with `[masked]` (AUDIT-Q13); called by `audit` on every free-text `reason` and on `meta` strings before the row is written |
| `context/request-context.ts` | `RequestContext` service over `AsyncLocalStorage` |
| `context/request-context.middleware.ts` | Request-id, device-id, ip, user-agent capture |
| `security/roles.decorator.ts`, `public.decorator.ts`, `roles.guard.ts` | `@Roles()`, `@Public()`, role implication `admin ⊇ ta` |
| `security/csrf.guard.ts`, `skip-csrf.decorator.ts` | Origin + `X-Requested-With` check on mutations |
| `security/device.guard.ts` | `X-Device-Id` mandatory for role `security` |
| `security/route-policy.check.ts` | Boot-time check: every route has `@Roles` or `@Public` |
| `security/throttle.ts` | Throttler module config, `RateLimits` presets (PD-R6 table, §4.5), tracker; a 429 is logged, never audited |
| `idempotency/idempotent.decorator.ts`, `idempotency.interceptor.ts`, `idempotency.service.ts` | `IdempotencyRecord` claim/replay |
| `validation/zod.ts`, `validation/primitives.ts`, `validation/zod-issues.ts` | Global `ZodValidationPipe`, `strictObject()`, shared primitives, issue→`details` mapper |
| `time/clock.ts`, `time/ist.ts`, `time/qa-clock.ts` | `Clock` (injectable), pure IST helpers; `QaOffsetClock` (PD-R11f) is selected **only** when `AppConfig.qa.enabled` (never in production), see §4.9 |
| `events/domain-event.ts`, `events/event-names.ts`, `events/event-bus.ts`, `events/on-domain-event.decorator.ts` | Event base, name constants (root §9), bus, safe listener decorator |
| `pagination/offset.ts`, `pagination/cursor.ts`, `pagination/sort.ts` | Query schemas + helpers (PD-R4: defaults 25/100, feed preset 50/200, NULLs last, `INVALID_CURSOR`) |
| `logging/logger.config.ts`, `logging/redaction.ts` | `nestjs-pino` config, redaction paths |
| `health/health.controller.ts`, `health/health-contributors.ts` | `GET /api/health`, `GET /api/health/ready` (outside `/api/v1`, R5); `HEALTH_CONTRIBUTORS` multi-provider token (R4): `common` provides the `database` check, `jobs` fills the pg-boss check |
| `housekeeping/housekeeping-tasks.ts`, `idempotency/idempotency-purge.task.ts` | `HOUSEKEEPING_TASKS` multi-provider token, **defined here** (L0, L6): any module contributes a purge task, `jobs` only consumes it and runs the tasks; `common` registers its own `IdempotencyRecord` purge task (> 24 h) itself |
| `templates/template-placeholders.ts`, `templates/template.schema.ts` | Placeholder whitelist and the template Zod schema (R4, R8, L5); used by `admin` (settings PUT) and `invites` (composer/preview). One set for every template: `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`; the cancellation fields may use any of them except `{{qrImage}}`; `{{privacyNotice}}` is required in the invite body. Syntax (INVITES-Q6): names are case-sensitive; spaces inside the braces are tolerated (`{{ date }}` ≡ `{{date}}`, normalised before storage and rendering); `{{{x}}}`, an unclosed `{{` or an unknown name ⇒ 422 naming the offender. Text fields are trimmed and whitespace-only counts as empty (ADMIN-Q10). The schema exports the field-length limits as constants shared by the settings PUT and the preview endpoint (INVITES-Q5) |
| `**/*.spec.ts` | Colocated unit tests |

## 4. Contracts

### 4.1 Envelope (root §6.1)
* Success: handler returns a plain value → `{ "data": value }`. `paged(items, total, q)` → `{ data: items, meta:{page,pageSize,total} }`; `cursorPage(items, nextCursor)` → `meta:{nextCursor}`. `created(data, locationPath)` → 201 + `Location`; `accepted(data)` → 202; `noContent()` → 204 (no body); `undefined` return on a non-204 route is a programming error (500 in non-prod, tested).
* Error: `{ "error": { code, message, details?, requestId, current? } }`. `requestId` always from `RequestContext`; `current` only for `VERSION_CONFLICT`; 5xx `message` is always `"Internal server error"` (stack goes to logs only).
* Wire serializer (last step): `Date` → ISO-8601 with `+05:30` (`toIstIso`), `bigint` → decimal **string**, `undefined` dropped. DTO mappers still own date-only fields (`visitDate` → `"YYYY-MM-DD"`); the serializer is a safety net, not the mapper.

### 4.2 Error catalogue (`ErrorCode` → status; exact root §6.8 strings)
| HTTP | Codes |
|---|---|
| 400 | `MALFORMED_REQUEST`, `DEVICE_ID_REQUIRED` |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` |
| 403 | `FORBIDDEN`, `ACCOUNT_DEACTIVATED`, `CREDENTIAL_CHANGE_REQUIRED`, `WEBHOOK_SIGNATURE_INVALID` |
| 404 / 410 | `NOT_FOUND`, `QR_UNKNOWN` / `IMPORT_EXPIRED` |
| 409 | `IMPORT_HAS_ERRORS`, `INVALID_TRANSITION`, `NOT_READY_TO_ADMIT`, `POOL_FULL`, `PASS_IN_USE`, `PASS_BLOCKED`, `VISIT_NOT_TODAY`, `DUPLICATE_VISIT`, `QR_WRONG_DATE`, `QR_INVALIDATED`, `QR_CANCELLED`, `REQUIREMENT_ARCHIVED`, `CODE_TAKEN`, `USERNAME_TAKEN`, `LAST_ADMIN`, `INVITE_NOT_APPLICABLE`, `ALREADY_SCHEDULED_TODAY`, `IDEMPOTENCY_IN_PROGRESS` |
| 412 | `VERSION_CONFLICT` |
| 422 | `VALIDATION_ERROR`, `IMPORT_INVALID`, `PASS_INVALID`, `BACKDATE_INVALID`, `CORRECTION_INVALID`, `VISIT_DATE_INVALID`, `SLOT_NOT_EARLIER`, `IDEMPOTENCY_KEY_REUSED`, `INVALID_CURSOR` (AUDIT-Q5: bad cursor, or a cursor reused with different filters) |
| 423 | `ACCOUNT_LOCKED`, `SESSION_LOCKED` |
| 428 / 429 | `PRECONDITION_REQUIRED` / `RATE_LIMITED` (+`Retry-After`) |
| 500 / 503 | `INTERNAL_ERROR` / `SERVICE_UNAVAILABLE` |

`AppError(code, { message?, details?, current?, cause? })`; HTTP status is derived from the table, never passed by callers. Detail conventions: `INVALID_CREDENTIALS` carries `details.attemptsRemaining` (identical shape for an unknown username, L10); `ACCOUNT_LOCKED` carries `details.retryAfterSeconds` and a `Retry-After` header (R12); `QR_WRONG_DATE`/`QR_INVALIDATED`/`QR_CANCELLED` carry `details:{visitId,candidateName,visitDate,slotStart,phoneLast4}` (R3); `QR_INVALIDATED` adds `reason: rescheduled` only (L3; GATE-Q3: an anonymised visit has no token, so it scans as `QR_UNKNOWN`). `IMPORT_HAS_ERRORS` (409, R7) carries `details:{invalidRows, validRows}` (L12). `INVALID_TRANSITION` may carry `details.reason` ∈ `SELF_ACTION` (USERS-Q5), `ANONYMISED` (COORD-Q6), `ACTIVE_VISITS`, `not_late`, or `details.status`; `VALIDATION_ERROR` may carry `details.reason` such as `empty_file` (SCHED-Q4). A unit test asserts the HTTP table equals root §6.8 (set equality); `INVALID_CURSOR` is added to root §6.8 in the same pass (rule 3).

**Socket ack codes** (realtime; ack payloads `{ok:false, code}`, never an HTTP status; defined once here so the strings cannot drift): `RATE_LIMITED` (REALTIME-Q12: over 20 messages / 10 s), `INVALID_DATE` (subscribe date outside today ± 366 days), `SUBSCRIPTION_LIMIT` (a 4th extra distinct date; today's room is automatic and not counted) and the handshake errors `UNAUTHENTICATED`, `ORIGIN_NOT_ALLOWED`, `TOO_MANY_CONNECTIONS`. `RATE_LIMITED` is shared with the HTTP catalogue (429).

### 4.3 Filter mapping
| Thrown | Result |
|---|---|
| `AppError` | as declared |
| `ZodValidationException` (nestjs-zod) | 422 `VALIDATION_ERROR`, `details:[{path:"a.b.0", message}]` (max 50; messages never include the offending value) |
| `HttpException` 404 / body-parser 400 / 413 | `NOT_FOUND` / `MALFORMED_REQUEST` / `MALFORMED_REQUEST` (`details.reason:"payload_too_large"`) |
| `ThrottlerException` | 429 `RATE_LIMITED` + `Retry-After` seconds; logged at `warn`, **not audited**, and never counted as a failed login (PD-R6, PD-R7) |
| Prisma `P2025` | 404 `NOT_FOUND` |
| Any other Prisma / unknown error | 500 `INTERNAL_ERROR` (services must translate expected `P2002`/CHECK violations into domain `AppError`s; see database spec) |
| Anything on `/api/health/ready` failing | 503 `SERVICE_UNAVAILABLE` |

### 4.4 Request context (`RequestContext`, AsyncLocalStorage)
`{ requestId, actor?: {kind:'user'|'system', id?, role?, sessionId?}, deviceId?, ip, userAgent?, startedAt }`. Middleware sets `requestId` (accept inbound `X-Request-Id` only if it matches `^[A-Za-z0-9-]{8,40}$`, else generate uuid v4; echo as `X-Request-Id`), `deviceId` (from `X-Device-Id`; format `^[A-Za-z0-9-]{8,64}$`, a 36-char UUID fits, PD-R8; a malformed value is **ignored** for TA/Admin and on public routes, i.e. `deviceId` stays unset; for role `security` a missing or malformed value fails in `DeviceGuard`), `ip` (`req.ip`, honours `TRUST_PROXY`), `userAgent` (truncated 300). Auth's `SessionGuard` (module `auth`) sets `actor`. Jobs/webhooks run `RequestContext.runAsSystem(name, fn)` → `actor.kind='system'`. Audit/VisitEvent writers read only from here.

### 4.5 Guard pipeline (registered once as `APP_GUARD`, in this order)
`ThrottlerGuard` → `CsrfGuard` → `SessionGuard` (auth) → `DeviceGuard` → `RolesGuard`.
| Guard | Rule |
|---|---|
| `CsrfGuard` | For `POST/PUT/PATCH/DELETE` (also on `@Public` routes such as login): require header `X-Requested-With: ivm` **and** `Origin` present and ∈ {origin(`APP_BASE_URL`)} ∪ `CORS_ORIGINS`; else 403 `FORBIDDEN` with `details.reason:"csrf"`. `@SkipCsrf()` (only `POST /webhooks/ses`, authenticated by SNS signature). |
| `DeviceGuard` | After session: role `security` without a valid (present and well-formed) `X-Device-Id` → 400 `DEVICE_ID_REQUIRED`; TA/Admin are never rejected for it (PD-R8). The session↔device match (a Security session must match `X-Device-Id` on every request, R12) is enforced by `auth`'s `SessionGuard`: a mismatch is **401 `UNAUTHENTICATED`** (GATE-Q10), the real session is not revoked, and `auth` writes a throttled `auth.device_mismatch` audit row (AUTH-Q10); not done here. (Login itself is public: `auth` enforces the header for security-role usernames.) |
| `RolesGuard` | (Lives in `common` with `@Roles`/`@Public`; `SessionGuard` lives in `auth`, R4.) `@Public()` → pass. Else `@Roles(...)` required; actor role satisfies if equal or if `admin` and the route allows `ta`. No metadata → deny 403 (defence in depth; boot check below makes this unreachable). `security` is **never** implied by `admin`/`ta`; where a route lists `S` and `A` (e.g. close-open) it lists both explicitly. |
| Boot check | `route-policy.check.ts` walks all routes at `onApplicationBootstrap`; any route lacking `@Roles`/`@Public` aborts startup (default-deny, root §6.1). |
| Throttler | In-memory store (single instance). Presets `RateLimits` (PD-R6, all 429 `RATE_LIMITED` + `Retry-After`): `DEFAULT` 300/min keyed by user id (fallback IP); `LOGIN` 20/min per IP; `GATE_SCAN` 120/min/user, **one bucket shared by scan + search**; `SENSITIVE_WRITE` 10/min/user (user create, credential reset, unlock, change-credential, unlock-screen); `EXPORT` 6/min/user, **one bucket shared by the three export routes**; `ADMIN` 60/min/user on `/admin/*`; `RETENTION_RUN` 2/min (manual retention run); `INVITE_RESEND` 1/min keyed by `:id` visit param (INVITES-Q1: the 429 wins over the "queued message exists" 202 within 60 s). A 429 is logged, **not** audited and **not** a failed login. `@SkipThrottle()` on health + webhook. |

**Order of checks (PD-R1)** on every request: 401 session → 400 `DEVICE_ID_REQUIRED` (Security only) → 403 role → 404 unknown or malformed id → 428 missing `If-Match` → 422 body/query validation → 412 stale version → 409 business rule. Guards give 401/400/403 (the CSRF 403 and the throttler 429 run first and sit outside the ladder, PD-R7); `RequestChecksInterceptor` (after guards, before the global pipe) runs the route's `@ResourceExists(loader)` (404), then `If-Match` presence (428) and format (422); the Zod pipe then validates body/query (422); 412 comes from the conditional `UPDATE`; 409 from the service. Path-id pipes (`UuidParam`/`IntParam`) run inside the 404 step. Controllers declare `@Param` before `@Body`/`@Query`.

### 4.6 If-Match / ETag
* `@IfMatchVersion({ required })` yields `number | undefined`. Accepts only `"3"` or `W/"3"` (PD-R3); `*`, unquoted (`3`), empty, `abc` → 422 `VALIDATION_ERROR`; absent + required → 428 `PRECONDITION_REQUIRED`; order 428 → 422 → 412 (PD-R1).
* **No-change saves (PD-R5):** a PATCH/PUT whose values equal the stored ones returns 200 with the current data and unchanged `ETag`; **no** version bump, no audit row, no event. Services detect it before the conditional `UPDATE`; the interceptor/serializer adds nothing.
* Services pass the version into the conditional `UPDATE … WHERE version=?`; 0 rows ⇒ `throw versionConflict(currentDto)` → 412 with `error.current`.
* Response `ETag: "<version>"` when `data` is a single object with integer `version`. Snapshot/list endpoints annotated `@WeakEtag({ exclude:['serverTime','computedAt','asOf'] })` get `W/"<sha1(canonical JSON without excluded keys)>"`; matching `If-None-Match` → 304, empty body.

### 4.7 Idempotency (root §6.7; table `IdempotencyRecord`)
`@Idempotent()` marks routes (visit create, import commit, invite resend, gate transitions + pass block, unscheduled create/resolve, no-show/undo, ready, ack-bulk). Flow in `IdempotencyInterceptor` (runs after guards, before pipes):
1. No header or anonymous actor → pass through. Header must be a UUID, else 422 `VALIDATION_ERROR`.
2. `requestHash = sha256(METHOD + " " + path + "?" + sortedQuery + "\n" + canonicalJson(body))`.
3. Claim: `INSERT … (userId,key,method,path,requestHash) ON CONFLICT (userId,key) DO NOTHING RETURNING id` (raw SQL omits `id`, which the DB generates via `gen_random_uuid()`, still sets `"updatedAt"` if the table has one, and double-quotes camelCase columns, R6).
4. Not inserted → load row: hash differs → 422 `IDEMPOTENCY_KEY_REUSED`; `completedAt` null → 409 `IDEMPOTENCY_IN_PROGRESS` (claim older than 60 s is treated as abandoned and re-claimed via conditional `UPDATE`); completed → replay stored status + body with `Idempotent-Replay: true`. Rows older than 24 h count as absent (housekeeping deletes them).
5. After a **2xx** result: store `responseStatus` and `responseBody = {headers:{location?}, body:<envelope>}`, set `completedAt`. After any **error**: delete the claim so the client can retry the same key (errors such as `POOL_FULL` are state-dependent and must not be replayed).

### 4.8 Validation (root §10.8)
Global `ZodValidationPipe` (`APP_PIPE`). `strictObject()` = `z.object().strict()`: **unknown keys in a body → 422 `VALIDATION_ERROR`** (PD-R2); **unknown query params are ignored** (query schemas are non-strict) while a known param with a bad value → 422; a missing or empty body on a route is parsed as `{}` (so `{}`-bodied routes work and required fields still 422); an extra body on a `{}`-only route (e.g. retention run) → 422. All text fields are trimmed and whitespace-only counts as empty. Rollout note: strict bodies need a client-compatibility check before switch-on (see §10). Shared primitives (exact names): `Uuid`, `IsoDate` (`YYYY-MM-DD`, real calendar date), `IstDateTime` (ISO-8601; offset-less ⇒ IST; output `Date`), `Email` (trim, lowercase, ≤254), `Phone` (PD-R9, MVP India only: strip spaces/dashes; accept a 10-digit mobile starting 6–9, optionally prefixed `+91`, `0091` or `0`; output E.164 `+91XXXXXXXXXX`; anything else → 422; same rule as the UI), `TrimmedString(max, {min})` (trim first; whitespace-only fails `min`), `BoolQuery` (`"true"|"false"`), `EnumList(enum)` (comma list → array), `OffsetQuery`, `CursorQuery`. A malformed **path** id (not a UUID / not an integer) → **404 `NOT_FOUND`** via `UuidParam`/`IntParam` (PD-R2); a malformed id in a **query/body** field → 422. `maskContactText` lives in `text/mask-contact.ts` (§3).

### 4.9 Time (`Clock`, `ist.ts`)
`Clock { now(): Date }` — **the only source of "now"** (`SystemClock` in prod, `FakeClock` in tests). IST has no DST: all helpers are pure arithmetic with the fixed +05:30 offset and are independent of the process `TZ`.
| Helper | Contract |
|---|---|
| `istDateOf(d): IsoDate` | IST calendar date of an instant |
| `todayIst(clock)` | `istDateOf(clock.now())` |
| `startOfIstDay(date): Date` | `date`T00:00+05:30 as an instant (= previous UTC day 18:30Z) |
| `toIstIso(d): string` | `2026-12-12T10:00:00+05:30` (ms dropped when 0) |
| `parseInstant(s): Date` | ISO-8601; offset-less ⇒ IST; invalid ⇒ throws |
| `combineIst(date, "HH:mm"): Date` | e.g. office open/close/EOD instants for a date |
| `isoWeekday(date): 1..7` / `isOfficeDay(date, officeDays)` | Mon=1 |
| `addDays(date, n)` / `diffMinutes(a, b)` | date arithmetic on `IsoDate` strings |
| `dbDateToIso(d)` / `isoToDbDate(s)` | `@db.Date` ⇄ string: `Date` at UTC midnight ⇄ `YYYY-MM-DD` (never use local-time constructors) |
**QA clock (PD-R11f, staging only):** when `AppConfig.qa.enabled` (`QA_TOOLS_ENABLED=true`, refused in production by config) the provider is `QaOffsetClock`: `now() = real now + offset`, the offset read from `qa.clockFile` (cached ≤ 1 s) and written by `npm run qa:set-clock`; the offset may only move time **forward**; `reset` clears it. Jobs run on real cron ticks but read time from `Clock`, so moving the clock to 19:30 IST makes the next `daily-tick` fire the end-of-day job. Never wired in `production`/`test` provider sets.
Lint: `new Date()` without args, `Date.now()` and `moment`/`dayjs` are forbidden outside `time/` (rule `no-restricted-syntax`).

### 4.10 Event bus (root §1.4, §9)
```
abstract DomainEvent { eventId, occurredAt, actor:{kind,id?,role?,deviceId?}, requestId? }   // base filled by the bus
EventBus.publishAfterCommit(tx: TxClient, event)   // buffers on tx; flushed on commit, discarded on rollback
EventBus.publish(event)                            // outside a tx (job after its own commit, webhook)
EventBus.idle(): Promise<void>                     // resolves when queue drained (test hook)
@OnDomainEvent(EventNames.VisitArrived)            // wraps @OnEvent: try/catch + log, never rethrows
```
Buffering uses `database`'s `onCommit(tx, cb)` registry (see database spec); the bus never opens transactions. Dispatch is per-process FIFO, asynchronous (not awaited by the request path), listeners run via `Promise.allSettled`; failures are logged `{eventName,eventId,listener}` at `error`. `event-names.ts` exports every event name of root §9 as constants (set-equality unit test against the root list); concrete event classes live in each module's `events/`.

### 4.11 Pagination (root §6.1)
`OffsetQuery` (PD-R4): `page ≥ 1` (1), `pageSize` default **25**, max **100** → `{skip,take}`; a `FeedOffsetQuery` preset (audit/export-style feeds and reports history) uses default **50**, max **200**; `page`/`pageSize`/`limit` < 1 or non-numeric → 422; a page past the last → 200 with an empty list. `CursorQuery`: `cursor?`, `limit 1–200` (50) (alerts use their own preset 1–50, default 20, COORD-Q11); cursor = base64url(JSON) of the sort key plus a hash of the active filters (`{at,source,id,f}` for audit; `{id,f}` for events); a malformed cursor **or one reused with different filters** → 422 `INVALID_CURSOR`; `nextCursor` is set only when more rows actually exist (fetch `limit+1`). `parseSort(raw, allowList, default)` accepts `field` (asc) / `-field` (desc) (comma list), unknown field → 422, always appends `id` as stable tiebreaker; **NULLs sort last in both directions** (`NULLS LAST`).

### 4.12 Logging (root §10.5)
`nestjs-pino`, JSON, timestamps as IST ISO via `Clock`. Bound props: `requestId, actorId, role, deviceId`. Log level by status: 2xx/3xx `info`, 4xx `warn` (no body), 5xx `error` (stack). `/health*` not auto-logged. **Redaction paths:** `req.headers.cookie`, `req.headers.authorization`, `res.headers["set-cookie"]`, and `*.secret`, `*.currentSecret`, `*.newSecret`, `*.initialCredential`, `*.token`, `*.qrToken`, `*.email`, `*.toEmail`, `*.phone`, `*.name`, `*.note`, `*.notes`, `*.panelText`; query-string `q` replaced by `[REDACTED]`. Request/response bodies are never logged. A 429 is logged at `warn` with route, `actorId` or ip and the bucket name (it is not audited, PD-R6/R7).

### 4.13 Health
Served version-neutral at **`GET /api/health`** (liveness: `{data:{status:"ok"}}`, always 200 while process is up) and **`GET /api/health/ready`** (readiness). Readiness runs every `HealthContributor {name, check()}` registered on the multi-provider token `HEALTH_CONTRIBUTORS` (R4) in parallel with a 2 s timeout each: `database` (`SELECT 1`, provided here) and `pgboss` (contributed by `jobs`). Any failure ⇒ 503 `SERVICE_UNAVAILABLE` with `details.checks:{name:"up"|"down"}`. After SIGTERM readiness returns 503 immediately (draining). Both are `@Public`, `@SkipThrottle`, exempt from `DeviceGuard`.

## 5. Rules
1. Services throw only `AppError`; no module defines its own HTTP status or error shape.
2. Every response body is an envelope except `@RawResponse()` routes and 204/304.
3. `ErrorCode` strings and statuses equal root §6.8 exactly; adding a code requires a root change first.
4. Every route carries `@Roles(...)` or `@Public()`; startup aborts otherwise.
5. Mutating requests without `X-Requested-With: ivm` or with a disallowed/missing `Origin` get 403 before any handler/session work; only the SNS webhook is exempt.
6. A `security` request without a valid `X-Device-Id` (`^[A-Za-z0-9-]{8,64}$`) gets 400 `DEVICE_ID_REQUIRED`; for TA/Admin and public routes a malformed value is ignored, never rejected (PD-R8). A device-id mismatch on a Security session is 401 `UNAUTHENTICATED` (auth).
7. `If-Match` required + missing ⇒ 428; present but not `"n"`/`W/"n"` ⇒ 422; stale ⇒ 412 with `error.current`; the version check always lives in the conditional `UPDATE`, never read-then-write.
8. Same `Idempotency-Key` + same payload replays the stored 2xx response (`Idempotent-Replay: true`) without re-executing; different payload ⇒ 422; in-flight ⇒ 409; errors never persist a replayable record.
9. `Clock` is the only time source; `new Date()`/`Date.now()` outside `time/` fails lint. All wire timestamps carry `+05:30`; offset-less input is IST.
10. `publishAfterCommit` events are delivered only after a successful commit, in publish order, and never when the transaction rolls back; a throwing listener never affects the HTTP response or other listeners.
11. Listeners must be idempotent (at-most-once delivery; reconcile jobs cover loss).
12. `bigint` never reaches JSON as a number; it is serialized as a string.
13. No PII (cookies, credentials, tokens, email, phone, name, notes) appears in logs; Zod error details never echo input.
14. `common` imports only `config`, `database` and third-party libs; it must not import `modules/*` (lint).
15. Checks run in the PD-R1 order (§4.5); a malformed path id is 404, never 422.
16. Body: unknown keys 422; query: unknown params ignored; missing body = `{}`; text trimmed (PD-R2). No-change saves are 200/no bump/no audit/no event (PD-R5).
17. List defaults 25/100 (feeds 50/200), NULLs last, `-field` = desc, `INVALID_CURSOR` on a bad or filter-mismatched cursor (PD-R4).
18. 403/409/412/422/429 on business routes, requests rejected while locked and CSRF rejections write no audit row (PD-R7); `common` only logs them.
19. Free-text reasons are passed through `maskContactText` before an audit row is written (AUDIT-Q13).

## 6. Dependencies
Internal: `config` (`AppConfig`), `database` (`PrismaService`, `TxClient`, `onCommit`). **Intra-L0 import order (R4):** `config/app-config.ts` has no imports; `config/settings.service.ts` → `database`; `common` → `config` + `database`; `database` never imports `common`. External: `nestjs-zod`, `zod`, `@nestjs/event-emitter`, `nestjs-pino`, `@nestjs/throttler`, `@nestjs/swagger` (schema output only). Consumed by every module; `auth` supplies `SessionGuard` and fills `RequestContext.actor`; `jobs` contributes the `pgboss` check to `HEALTH_CONTRIBUTORS` and consumes `HOUSEKEEPING_TASKS` (both tokens are defined in `common`; any module contributes, L6).

## 7. Edge cases
| # | Case | Handling |
|---|---|---|
| 1 | Inbound `X-Request-Id` is junk/too long | Ignored; new uuid generated |
| 2 | Client sends `If-Match: *`, `If-Match: 3`, an empty value or `3abc` | 422 `VALIDATION_ERROR` (only `"3"` / `W/"3"` are valid; PD-R3) |
| 3 | Double-tap sends same `Idempotency-Key` while first request still running | 409 `IDEMPOTENCY_IN_PROGRESS`; client retries after ≤1 s and gets the replay |
| 4 | Process crashes between handler commit and idempotency completion | Claim stays incomplete; after 60 s it is re-claimed and the handler re-runs — safe because state preconditions in the conditional UPDATE reject the duplicate (e.g. `INVALID_TRANSITION`) |
| 5 | Listener throws or is slow | Logged; response and other listeners unaffected |
| 6 | `publishAfterCommit` called with a non-transaction client | Throws a programming error (`TxClient` brand check) |
| 7 | Request on 00:00 IST boundary / `visitDate` for slot at 00:30 IST | Helpers derive date from the +05:30 shifted instant, not UTC date |
| 8 | Response contains `Date` nested in arrays/objects | Serializer walks plain objects/arrays only; class instances must be mapped to DTOs first |
| 9 | `Origin` missing on a mutation from a non-browser client | 403; scripts/tests must send `Origin` + `X-Requested-With` |
| 10 | Snapshot polled every 3 s while nothing changed | `If-None-Match` ⇒ 304 (volatile `serverTime`, `computedAt`, `asOf` excluded from hash) |
| 11 | Health checked during shutdown | `/api/health` 200, `/api/health/ready` 503 |
| 12 | Security request, malformed `X-Device-Id` | 400 `DEVICE_ID_REQUIRED`; TA/Admin with the same header: ignored, request proceeds |
| 13 | `GET /users/not-a-uuid`, stale `If-Match`, and invalid body in one request | 404 first (PD-R1); with a valid id the order is 428 → 422 → 412 → 409 |
| 14 | Audit reason contains `call me on 98765 43210 or a@b.com` | stored as `call me on [masked] or [masked]` (AUDIT-Q13) |
| 15 | Cursor from filter set A reused with filter set B | 422 `INVALID_CURSOR` |
| 16 | PATCH with the same values as stored | 200, same `ETag`, no audit/event |

## 8. Acceptance criteria
| # | Given / When / Then |
|---|---|
| A1 | Given any service throws `AppError('POOL_FULL',{details:{free:0,total:15}})`, when the route is called, then status 409 and body `{error:{code:'POOL_FULL',message,details,requestId}}` with `X-Request-Id` equal to `requestId`. |
| A2 | Given a controller method without `@Roles`/`@Public`, when the app boots, then startup fails naming the route. |
| A3 | Given role `ta` calls a route `@Roles('admin')`, then 403 `FORBIDDEN`; given `admin` calls `@Roles('ta')`, then allowed; given `admin` calls `@Roles('security')`, then 403. |
| A4 | Given `POST` without `X-Requested-With` (or `Origin: https://evil.example`), then 403 `FORBIDDEN` `details.reason='csrf'` and no handler ran. |
| A5 | Given a `security` session and no `X-Device-Id`, when any authenticated route is called, then 400 `DEVICE_ID_REQUIRED`. |
| A6 | Given `PATCH` with stale `If-Match:"2"` on a resource at version 3, then 412 `VERSION_CONFLICT` with `error.current.version=3`; given no header on a route requiring it, then 428. |
| A7 | Given two identical `POST /visits` with the same `Idempotency-Key`, then one row is created, the second returns the same status/body with `Idempotent-Replay: true`; given a different body, then 422 `IDEMPOTENCY_KEY_REUSED`; given the first failed with 409, then a retry with the same key re-executes. |
| A8 | Given a body with an unknown property, then 422 `VALIDATION_ERROR` with `details[0].path` = that property and no input value in `message`. |
| A9 | Given `Clock` frozen at `2026-12-12T18:29:59Z`, then `todayIst`=`2026-12-12`; at `18:30:00Z` then `2026-12-13`; `parseInstant("2026-12-12T10:00:00")` = `04:30:00Z`. |
| A10 | Given a handler publishes an event then its transaction rolls back, then no listener is invoked; given it commits, then listeners run once, in publish order. |
| A11 | Given a listener that throws, when the event is published after commit, then the HTTP response is unaffected and an `error` log with `eventName` exists. |
| A12 | Given `GET /api/v1/gate/snapshot` returns 200 with `ETag`, when repeated with `If-None-Match` and no data change, then 304. |
| A13 | Given the database is unreachable, then `/api/health` = 200 and `/api/health/ready` = 503 with `details.checks.database='down'`; `/api/v1/health` does not exist (404); with `jobs` loaded, `details.checks` also lists the pg-boss contributor from `HEALTH_CONTRIBUTORS`. |
| A14 | Given a request carrying cookie + email in body, then the log line contains neither value (`[REDACTED]`). |
| A16 | Given the template schema, then an invite field with `{{unknown}}` or a cancellation field with `{{qrImage}}` ⇒ validation failure naming the placeholder; `inviteBody` without `{{privacyNotice}}` ⇒ failure (R8, L5); `{{ date }}` is accepted and normalised to `{{date}}`, `{{{date}}}`, an unclosed `{{` and `{{Date}}` (case) ⇒ failure (INVITES-Q6); every field accepts exactly the L5 set `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}` (cancellation fields: all except `{{qrImage}}`); the schema is importable by both `admin` and `invites`. |
| A15 | Given 400 parallel `GET`s by one user within a minute, then requests beyond 300 get 429 `RATE_LIMITED` with `Retry-After`. |
| A17 | Given a route with a path id, when a request has no session, a Security session without device id, a wrong role, a malformed id, no `If-Match`, an invalid body, a stale version, and a business conflict in turn, then the statuses are 401, 400, 403, 404, 428, 422, 412, 409 in that order (PD-R1). |
| A18 | Given `If-Match` values `"3"` and `W/"3"`, then both parse to 3; `*`, `3`, empty and `abc` give 422 (PD-R3). |
| A19 | Given `page=0`, `pageSize=101` (default preset) or non-numeric `limit`, then 422; a page past the last returns 200 and `[]`; with NULL sort values present, they come last for both `field` and `-field`; a cursor reused under other filters gives 422 `INVALID_CURSOR`; `nextCursor` is absent on the final page (PD-R4). |
| A20 | Given the buckets of PD-R6, then the 121st scan+search in a minute, the 7th export (any of the three routes), the 11th sensitive write and the 61st admin request get 429; no `AuditLog` row and no failed-login count results (PD-R6, PD-R7). |
| A21 | Given a body with an unknown key, an unknown query param, and an empty body on a `{}` route, then 422, ignored, and success respectively; whitespace-only text counts as empty (PD-R2). |
| A22 | Given `maskContactText("mail a@b.com or +91 98765-43210")`, then both substrings are replaced and surrounding text is kept (AUDIT-Q13). |
| A23 | Given `Phone` input `98765 43210`, `+91-9876543210`, `00919876543210`, `09876543210`, then each yields `+919876543210`; `5876543210`, `12345` and `+14155550100` give 422 (PD-R9). |

## 9. Out of scope
`SessionGuard`, lockout, session TTL (auth) · concrete event classes and listeners (owning modules) · Socket.IO gateway and its Origin check (realtime) · pg-boss and the job catalogue (jobs) · per-module DTO schemas and data-scope rules (services) · `main.ts` wiring (helmet, cookie-parser, Swagger mount) · OpenAPI document generation.

## 10. Contract gaps
1. Resolved: R4 (intra-L0 import order: `config/app-config.ts` no imports; `config/settings.service.ts` → `database`; `common` → `config` + `database`; `database` never imports `common`; lint enforces at file level).
2. Resolved: R4 (`RolesGuard` and role decorators live in `common`; `SessionGuard` lives in `auth`).
3. CSRF failure has no error code in §6.8: use `FORBIDDEN` + `details.reason="csrf"`.
4. Resolved: R5 (health at `/api/health` and `/api/health/ready`, outside `/api/v1`).
5. Idempotency details not in §6.7: errors release the key (only 2xx stored); stale in-flight claim re-claimable after 60 s; `responseBody` JSON shape `{headers:{location?}, body}`; `@Idempotent()` also on bulk ack.
6. Weak-ETag for snapshots excludes `serverTime`/`computedAt` from the hash (otherwise 304 could never occur).
7. `bigint` ids (`VisitEvent.id`, `AuditLog.id`) are exposed as decimal strings on the wire.
8. Event dispatch is non-blocking (not awaited by the request); `EventBus.idle()` exists for tests.
9. Resolved: R4 (template placeholder whitelist and template Zod schema live in `common/`; `HEALTH_CONTRIBUTORS` token in `common`, filled by `jobs`).
10. Resolved: L6 (the `HOUSEKEEPING_TASKS` token is defined in `common` (L0); `common` registers its own `IdempotencyRecord` purge task, `jobs` only consumes the token).
11. Resolved: L3 (`QR_CANCELLED` is in the §6.8 catalogue: the visit was cancelled; `QR_INVALIDATED` carries `details.reason` = `rescheduled`). Superseded in part by GATE-Q3: `anonymised` is removed (an anonymised visit's token is gone, the scan is `QR_UNKNOWN`).
12. Resolved: L6 (the `settings.updated` → cache-invalidate listener lives in `config/settings.service.ts`, not in `common`; it subscribes through `@nestjs/event-emitter` directly, so `config` keeps importing only `database`).
13. Resolved: PD-R1 (order of checks 401 → 400 device → 403 → 404 → 428 → 422 → 412 → 409; `RequestChecksInterceptor` + `@ResourceExists`), GATE-Q10 / AUTH-Q1 (device mismatch is 401 `UNAUTHENTICATED`; CSRF stays 403 `details.reason:"csrf"`).
14. Resolved: PD-R2 (strict body 422; query lenient; malformed path id 404; trim; missing body = `{}`). Open (engineering, before switch-on): confirm strict bodies do not break existing client code; roll out behind the client-compat check.
15. Resolved: PD-R3 (`If-Match` is `"n"` or `W/"n"`; `*`, unquoted, empty, `abc` → 422; replaces the old 400 `MALFORMED_REQUEST` and bare-integer wording).
16. Resolved: PD-R4 / AUDIT-Q5 / COORD-Q11 (defaults 25/100, feeds 50/200, NULLs last, `-field` desc, `INVALID_CURSOR`, `nextCursor` only when more rows exist; alerts limit 1–50).
17. Resolved: PD-R5 / AUDIT-Q9 (no-change save: 200, no bump, no audit, no event).
18. Resolved: PD-R6 (rate-limit buckets; 429 logged, not audited, not a failed login), PD-R7 (what is audited; common audits nothing), PD-R8 (`X-Device-Id` `^[A-Za-z0-9-]{8,64}$`, ignored when malformed for TA/Admin), PD-R9 (Phone India-only).
19. Resolved: REALTIME-Q3 / Q12 (socket ack codes `INVALID_DATE`, `SUBSCRIPTION_LIMIT`, `RATE_LIMITED` catalogued in §4.2); `INVALID_CURSOR` added to the HTTP catalogue (root §6.8 updated in the same pass).
20. Resolved: AUDIT-Q13 (`maskContactText` in `common/text`, applied by `audit` to free-text reasons), INVITES-Q6 (placeholder syntax tolerance in `template.schema`), INVITES-Q5 (shared limits constants), GATE-Q3 (`QR_INVALIDATED.reason` = `rescheduled` only).
21. Resolved: PD-R11f (`QaOffsetClock`, staging only, forward-only). PD-R10 (duration display `36m` / `1h 12m` / `<1m`) is a frontend `utils/durations` rule; the backend emits seconds only, so nothing is added to `common`. USERS-Q5 / AUTH-Q14: `INVALID_TRANSITION{reason:"SELF_ACTION"}` is catalogued; the `user.role_changed` event and the `role_changed` revoke reason belong to `users`/`auth` and need no `common` change.
