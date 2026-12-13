# `modules/auth` — Specification

**Conforms to:** `backend/SPEC.md` v1.0 (§1.5 S10, S11; §3.2 `Session`; §6.3; §7 `session.*`; §9; §10.1; §10.2) and the binding resolutions R1, R4, R6, R12. Root wins on any conflict, except where a resolution overrides it.
**Product decisions applied:** `product-decisions.md` (global rules R1-R12 and `AUTH-Q1`..`AUTH-Q14`, plus the auth-relevant parts of GATE-Q10, USERS-Q5/Q7/Q10, REALTIME-Q1/Q11, AUDIT-Q10). They are final and override earlier wording in this file.

## 1. Purpose

Authentication and session lifecycle for the three roles: login/logout, cookie sessions, brute-force lockout, Security gate auto-lock/unlock, forced credential change, and the global **default-deny** `SessionGuard` (and, via `common`, the `RolesGuard`) that every other module relies on.

* **Layer:** L1 (`auth → users`, `auth → audit`, plus L0). Leaf for `realtime` (L6), which imports `SessionService.validate()` for the Socket.IO handshake.
* **Owns tables:** `Session` (sole writer). **Reads/updates through `UsersService` only:** `User` (never writes `User` directly, root rule 5).
* **Does not own:** user CRUD and credential hashing (`users`), the `RolesGuard` and the `@Roles`/`@Public` decorators (`common`, R4), CSRF guard, throttler and `RequestContext` (`common`), RBAC data-scope inside services (each module).

## 2. Requirements traced

| ID | Satisfied by |
|---|---|
| D12 | Individual accounts on a shared gate device: one session per user, S10 supersede per `deviceId`, every action attributed via `RequestContext` |
| D15 | App-managed username/password for TA/Admin; no SSO |
| D28 | 6-digit PIN (Security), 10+ char password (TA/Admin), 5 failures → 15 min lock, TA/Admin 8 h session, gate 10 min idle auto-lock, httpOnly Secure SameSite cookie, server-side sessions |
| O19 | Closed by D28 (values in rules 1–12) |
| N6 | Hashed credentials (argon2id + pepper), lockout, session timeout, server-side RBAC (rules 2, 4, 9, 14) |
| N7 | Auth audit rows with actor, device, ip (rule 16) |
| E15 | Shift change on a shared device: new login supersedes the previous session on that `deviceId`; every action attributed per user |
| S10, S11 | Per-device single Security session; Security 12 h absolute TTL |
| F-A1 (partial) | Session revocation on deactivate/reset/role change (listeners) |

## 3. Planned files

| Path (under `modules/auth/`) | Role |
|---|---|
| `auth.module.ts` | Wires providers; registers `SessionGuard` as `APP_GUARD` (after the throttler and CSRF guard from `common`; `common`'s `RolesGuard` is registered immediately after it by the app layer); exports `SessionService`, `AuthContext` |
| `controllers/auth.controller.ts` | `login`, `logout`, `me`, `lock`, `unlock`, `activity`, `change-credential` |
| `services/auth.service.ts` | Login, unlock, change-credential orchestration (lockout bookkeeping via `UsersService`) |
| `services/session.service.ts` | `create`, `validate(rawToken)`, `touch`, `lock`, `unlock`, `revoke`, `revokeAllForUser`, `revokeOnDevice` (only writer of `Session`) |
| `services/session-sweeper.service.ts` | In-process 30 s interval (not pg-boss): auto-locks idle Security sessions, revokes expired sessions |
| `services/session-token.ts` | 32 random bytes → base64url; `sha256` hex hashing |
| `services/session-cookie.ts` | Builds/clears the `ivm_sid` cookie (name/secure from config) |
| `guards/session.guard.ts` | Global default-deny authentication, lock, device and credential-change gating (rule 8) |
| `auth-context.ts` | `AuthContext` type `{userId, role, sessionId, deviceId, locked}`; populates `RequestContext` |
| `dto/login.dto.ts` · `unlock.dto.ts` · `change-credential.dto.ts` · `auth-me.dto.ts` | Zod `strict()` schemas and response shapes |
| `listeners/user-deactivated.listener.ts` | `user.deactivated` → revoke all sessions (`deactivated`) |
| `listeners/user-credential-reset.listener.ts` | `user.credential_reset` (R1) → revoke all sessions (`admin_reset`) |
| `listeners/user-role-changed.listener.ts` | `user.role_changed` (USERS-Q10, AUTH-Q14) → revoke all sessions (`role_changed`) |
| `events/session-locked.event.ts` · `session-revoked.event.ts` | Event classes |
| `*.spec.ts` | Colocated unit tests (lockout, idle math with injected `Clock`, `SessionGuard` matrix; the `RolesGuard` matrix test lives in `common`) |

## 4. Data / API contracts

All under `/api/v1`. Success envelope `{data}`; error envelope per root §6.1. Every auth response carries `Cache-Control: no-store`.

| Endpoint | Roles | Request → Response | Errors |
|---|---|---|---|
| `POST /auth/login` | public | `{username, secret}` (strict, R2; `username` trimmed and lowercased, non-empty after trim, **no format check at login** (AUTH-Q3): a username that does not match `^[a-z0-9._-]{3,32}$` is simply unknown and gets the same 401 `INVALID_CREDENTIALS` as any wrong login, so there is no format oracle; `secret` 1–128 chars, **not trimmed**, **no format check**; the server knows the account type, so there is no PIN/password mode toggle and no login-mode endpoint, to avoid user enumeration, R12) → `200 {data:{user{id,username,displayName,role,mustChangeCredential}, session{expiresAt, idleLockMinutes}}}` + `Set-Cookie ivm_sid`. `idleLockMinutes` = 10 for `security`, `null` otherwise | 401 `INVALID_CREDENTIALS` (identical for unknown user / wrong credential; `details.attemptsRemaining`), 423 `ACCOUNT_LOCKED` (`details.lockedUntil`, `details.retryAfterSeconds`, plus `Retry-After` header), 403 `ACCOUNT_DEACTIVATED`, 400 `DEVICE_ID_REQUIRED` (Security), 429 `RATE_LIMITED` (20/min/IP, R6; a 429 is never a failed attempt) |
| `POST /auth/logout` | `*` (incl. locked, must-change) | → 204; revokes current session; clears cookie | 401 |
| `GET /auth/me` | `*` (incl. locked, must-change) | → `{data:{user{…,mustChangeCredential}, session{expiresAt, locked, idleLockMinutes}}}`; `idleLockMinutes` is 10 for `security`, `null` otherwise; works while the session is locked (R12); evaluates idle lock first (rule 9) | 401 |
| `POST /auth/lock` | S (Security only; TA/Admin sessions have no lock, REALTIME-Q11). Also allowed through the lock gate | → 204; sets `lockedAt`; emits `session.locked {reason:"manual"}`. The client idle timer calls this endpoint (R12); the server-side idle lock (rule 9) remains as the backstop. On an **already locked** session it is idempotent (AUTH-Q9): 200 `{data:{session:{locked:true}}}`, no change, no audit row, no event | 429 |
| `POST /auth/unlock` | S (locked session only is allowed through the lock gate; also valid on unlocked, no-op) | `{secret}` (the session user's PIN; L4; strict; `secret` 1–128 chars, not trimmed, **no format check**) → 204; clears `lockedAt`, sets `lastActivityAt=now`. A malformed secret (5 digits, letters, 100 chars) is a plain wrong credential: 401 `INVALID_CREDENTIALS`, counted as a failed attempt (AUTH-Q7, no format oracle). On a session that is not locked and a correct PIN: 204, no state change, no audit row | 401 `INVALID_CREDENTIALS`, 423 `ACCOUNT_LOCKED`, 422 (empty/missing/extra keys), 429 (10/min/user, R6) |
| `POST /auth/activity` | S | → 204; sets `lastActivityAt=now` (client sends ≤1/min) | 423 `SESSION_LOCKED`, 429 (default 300/min/user) |
| `POST /auth/change-credential` | TA, A (also allowed while must-change). Security accounts cannot change their own PIN; Admin resets it (R12) | `{currentSecret, newSecret}` (L4; strict; neither value is trimmed, AUTH-Q12) → 204; revokes all **other** sessions of the user and keeps the current one (AUTH-Q2; the UI says "Other devices were signed out") | 401 `INVALID_CREDENTIALS`, 403 `FORBIDDEN` (Security, always), 422 `VALIDATION_ERROR` (policy / `newSecret = currentSecret`), 423, 429 (10/min/user, R6) |

**Prisma:** writes `Session`; via `UsersService` reads/updates `User` (`failedAttempts`, `lockedUntil`, `lastLoginAt`, `credentialHash`, `mustChangeCredential`); failed-login counter writes do not bump `User.version` (R12). Writes `AuditLog` through `AuditService`.

**Cross-cutting request rules (product-decisions R1, R2, R6, R7, R8):**
* **Check order** on every request follows R1: 401 session → 400 `DEVICE_ID_REQUIRED` (Security only) → 403 role → … ; the lock (423) and forced-change (403) gates of rule 8 sit between the device rule and the role check.
* **Bodies (R2).** Unknown keys in a body → 422 `VALIDATION_ERROR` (strict). `logout`, `lock` and `activity` have no documented body: a missing body is treated as `{}`; unknown keys → 422. Secrets are never trimmed (AUTH-Q12); `username` is.
* **CSRF rejection (GATE-Q10, AUTH-Q4).** A mutation without a valid `Origin` / `X-Requested-With` → 403 `FORBIDDEN` with `details.reason:"csrf"`, before any auth logic. It is not a failed login and is not audited.
* **Rate limits (R6, AUTH-Q5).** Login 20/min/IP; `unlock` and `change-credential` 10/min/user (sensitive writes); every other auth route 300/min/user. A 429 `RATE_LIMITED` is **never** counted as a failed login attempt and is **not audited** (it is only logged).
* **`X-Device-Id` (R8).** Format `^[A-Za-z0-9-]{8,64}$` (a 36-char UUID fits).

**`Session` field usage:** `tokenHash=sha256(token)`; `deviceId` from `X-Device-Id`; `userAgent` truncated to 300; `ip` from `RequestContext`; `expiresAt = createdAt + 8 h` (ta/admin) or `+ 12 h` (security), never sliding; `revokedReason ∈ logout|expired|deactivated|superseded|admin_reset|role_changed`. Session PK uses `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid` (R6); raw SQL on `Session` must quote camelCase columns and set `"updatedAt"` where the column exists.

## 5. Business rules

1. **Credential formats (D28).** Security: PIN `^\d{6}$`. TA/Admin: password 10–128 chars with at least one non-space character (no other composition rules; AUTH-Q12). Secrets are **never trimmed**, so spaces at either end are part of the password. Format is validated only when a credential is *set* (change-credential for TA/Admin, via `users`), never on login/unlock. The 128 maximum applies in the UI too.
2. **Hashing.** argon2id over `CREDENTIAL_PEPPER + credential` (params `ARGON2_MEMORY_KIB`/`ARGON2_TIME_COST`, p=1). Unknown username still runs one verification against a dummy hash (constant-time path). If stored hash params are outdated, rehash on successful login (does not bump `User.version`).
3. **Login check order:** (a) user lookup (case-insensitive; a username not matching `^[a-z0-9._-]{3,32}$` is simply unknown, AUTH-Q3); unknown ⇒ dummy verify, then 401 `INVALID_CREDENTIALS` with the **same shape** and an `attemptsRemaining` taken from a per-username throttle counter (Postgres or in-memory, keyed by a hash of the attempted username, same limit and window as a real user's `failedAttempts`) so timing and shape match a real user (L10; the plain username is never stored); (b) if `lockedUntil > now` ⇒ 423 `ACCOUNT_LOCKED` (`details.lockedUntil`, `details.retryAfterSeconds`, `Retry-After` header) **before** comparing the credential (a correct credential during a lock does not log in and does not extend the lock); (c) verify credential; wrong ⇒ register failure, 401 with `details.attemptsRemaining = max(0, LOGIN_MAX_FAILURES − failedAttempts)`; (d) if `active=false` ⇒ 403 `ACCOUNT_DEACTIVATED` (only after a correct credential, to avoid account-state probing); (e) if role `security` and `X-Device-Id` missing ⇒ 400 `DEVICE_ID_REQUIRED`; (f) create session.
4. **Lockout (D28).** 5 consecutive failures set `lockedUntil = now + 15 min` (`LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`). The increment is one atomic SQL statement in `UsersService.registerFailedLogin` (concurrent wrong attempts can never be undercounted). A failure after `lockedUntil` has passed starts again at 1. Success resets `failedAttempts=0`, `lockedUntil=null`. Counter writes never bump `User.version` (R12). Failures counted from: `/auth/login`, `/auth/unlock` (a malformed secret is just a wrong credential and counts, AUTH-Q7), and a wrong `currentSecret` in `/auth/change-credential`. Attempts while locked (423) are not counted, do not extend the lock and are **not audited** (R7, AUTH-Q13). Admin unlock (`users`) clears it. The rate limits (rule 20) are separate (429); a 429 is never a failed attempt. Timing: over 30 attempts the median response time for unknown usernames must be within 20 % of the median for known usernames (AUTH-Q6).
5. **Session creation.** Token = 256-bit random base64url; only `sha256` stored; the raw value exists only in the cookie. Cookie `ivm_sid`: `HttpOnly`, `Secure` (unless `COOKIE_SECURE=false` locally), `SameSite=Strict`, `Path=/`, `Expires=session.expiresAt`. Login also revokes the session presented in the request cookie, if any (`superseded`). `lastLoginAt=now` set via `UsersService`.
6. **Per-device supersede (S10).** In the same transaction as session creation, every other unrevoked `security` session with the same `deviceId` is revoked (`superseded`, one `auth.session_revoked` row each) and `session.revoked` is emitted for each (post-commit) so the previous guard's tab disconnects. Other devices and TA/Admin sessions are unaffected.
7. **Device binding.** For role `security`: `X-Device-Id` is required on every request (missing or malformed ⇒ 400 `DEVICE_ID_REQUIRED`) and must equal `Session.deviceId`, else **401 `UNAUTHENTICATED`** (GATE-Q10, AUTH-Q1; never 403). Header format: `^[A-Za-z0-9-]{8,64}$` (R8). A mismatch does **not** revoke the real session (otherwise anyone holding a copied cookie could log the guard out) but writes one `auth.device_mismatch` audit row (actor = the session's user, `meta.sessionId`, presented device id), throttled to 1 row per minute per session (AUTH-Q10, R7). TA/Admin: header optional; a valid value is recorded in `RequestContext`; a malformed value is **ignored** (treated as not sent), never rejected (R8).
8. **`SessionGuard` order** (skips `@Public`): (1) cookie present and `sha256` matches a `Session` with `revokedAt IS NULL` and `expiresAt > now` and `user.active` ⇒ else 401 `UNAUTHENTICATED` (inactive user: also revoke the session `deactivated` with an `auth.session_revoked` row; this is the backstop if the `user.deactivated` event was lost); (2) device rule (7); (3) idle evaluation (9); (4) locked session ⇒ 423 `SESSION_LOCKED` unless route ∈ {`/auth/unlock`, `/auth/lock`, `/auth/logout`, `/auth/me`} (`/auth/me` works while locked, R12; `/auth/lock` is idempotent on a locked session, AUTH-Q9); requests rejected while locked are not audited (R7); (5) `user.mustChangeCredential` ⇒ 403 `CREDENTIAL_CHANGE_REQUIRED` unless route ∈ {`/auth/change-credential`, `/auth/me`, `/auth/logout`}; (6) populate `RequestContext`/`AuthContext` (actor id, role, device, session id); (7) for role `security`, non-GET requests set `lastActivityAt=now`. Role is read live on every request; in addition a role change revokes the user's sessions (rule 19).
9. **Gate idle auto-lock (D28).** Applies to role `security` only (12 h absolute TTL plus this 10-min idle lock, R12). A session is idle when `now − lastActivityAt ≥ GATE_IDLE_LOCK_MINUTES` (10). Activity = REST mutations (non-GET) + `POST /auth/activity`; GET polling and socket traffic are not activity. On the first request after the idle window, or in the 30 s sweep, the session is locked by a conditional `UPDATE … WHERE lockedAt IS NULL` (only the winner audits/emits): `lockedAt=now`, audit `auth.session_locked` (`meta.reason="idle"`), post-commit `session.locked {reason:"idle"}`. Worst-case lock latency ≈ 10 min 30 s. The client idle timer additionally calls `POST /auth/lock` (R12), so in normal use the lock is immediate and this rule is the server-side backstop. On lock, realtime emits `session.locked` and disconnects the socket; the client reconnects after unlock and `server.hello` carries `locked:boolean` (R12, handled in `realtime`). A socket that reconnects while the session is still locked gets `server.hello{locked:true}`, joins only its `user:{id}` room and **stays connected** (REALTIME-Q1, realtime R-4/R-23). Lock exists for Security only (REALTIME-Q11); TA/Admin sessions never lock. `idleLockMinutes` is environment-only (D28, ADMIN-Q11) and reaches the client only through `GET /auth/me` and the login response, never through public settings (REALTIME-Q2).
10. **Lock / unlock.** `POST /auth/lock` (manual) locks immediately (`reason:"manual"`); on an already locked session it is a 200 no-op without audit row or event (AUTH-Q9). The `auth.session_locked` row carries `meta.reason ∈ manual|idle`. `POST /auth/unlock` verifies the session user's own PIN (a colleague's PIN is rejected; they must log in, which supersedes). Success: `lockedAt=null`, `lastActivityAt=now`, audit `auth.session_unlocked`. Wrong or malformed PIN ⇒ 401 `INVALID_CREDENTIALS`, rule 4.
11. **Forced change.** `mustChangeCredential` is true for TA/Admin after Admin create/reset (set by `users`) ⇒ rule 8(5). Security accounts always have it `false` (R12); a Security PIN is changed only by an Admin reset.
12. **Change credential.** Body `{currentSecret, newSecret}` (L4). Verify `currentSecret` (wrong ⇒ 401 + lockout count); `newSecret` must satisfy the TA/Admin password rule of rule 1 (10–128 chars, at least one non-space character, not trimmed) and differ from `currentSecret`; Role `security` is always rejected with 403 `FORBIDDEN` (PINs are system-generated by `users` and revealed once to the Admin on create or reset; they are never user-chosen, R12). Success: new hash, `mustChangeCredential=false`, all **other** sessions of the user revoked (reason `logout`, one `auth.session_revoked` audit row each), current session kept (AUTH-Q2; UI text "Other devices were signed out"); audit `auth.credential_changed`.
13. **Logout.** User-initiated only. Sets `revokedAt`, `revokedReason="logout"`, clears cookie, audit `auth.logout`, emits `session.revoked {reason:"logout"}` (socket disconnect).
14. **Authorization (`RolesGuard`, owned by `common`, R4; reads the role `SessionGuard` populates).** Default-deny: a route with neither `@Public()` nor `@Roles(...)` is rejected at **application boot** (route scan) and, defensively, returns 403 `FORBIDDEN` at runtime. `admin` satisfies any `@Roles('ta')`; `ta` never satisfies `admin`; `security` is not implied by `admin`: a route marked only `security` rejects Admin with 403 (routes that allow Admin list `admin` explicitly, e.g. `S,A`).
15. **Revocation events.** `user.deactivated` ⇒ revoke all user sessions (`deactivated`); `user.credential_reset` ⇒ revoke all (`admin_reset`) (R1); `user.role_changed` ⇒ revoke all (`role_changed`, rule 19). Each revoked session emits `session.revoked` and writes one `auth.session_revoked` row (actorKind `system`, `meta.reason`, `meta.sessionId`). `auth.logout` is never reused for revocation (R1).
16. **Audit rows** (all inside the mutating transaction, actor/device/ip/requestId from context): `auth.login_succeeded` (entity `session`, id = session id, `meta.supersededSessionIds`), `auth.login_failed` (written for failures 1–4 only (AUDIT-Q10); entity `user`; **actor is always `actorKind=system`**; `entityId` = the user id when the account is known, else `null` with `meta.reason="unknown_user"`; **the attempted username is never stored**; `meta.via ∈ login|unlock|change_credential`; plan decision 3), `auth.locked_out` (the **5th** failure writes this row **only**, no `auth.login_failed` for it (AUDIT-Q10); same system-actor / `entityId = userId` convention, `meta.attempts=5`, `meta.lockedUntil`), `auth.logout` (user-initiated only), `auth.session_revoked` (supersede, deactivate, reset, expiry, other-session revoke; `meta.reason`), `auth.session_locked` (`meta.reason ∈ manual|idle`), `auth.session_unlocked`, `auth.credential_changed`, `auth.device_mismatch` (rule 7; throttled 1/min/session). `auth.session_revoked` `meta.reason` also takes `role_changed`. **Not audited (R7):** attempts rejected while the account is locked (423), 429, CSRF rejections, requests rejected while the session is locked, a no-op `lock` / `unlock`. No row contains credentials, tokens or cookies.
17. **Expiry sweep.** Every 30 s: unrevoked sessions with `expiresAt ≤ now` ⇒ `revokedAt=now`, reason `expired`, emit `session.revoked`, audit `auth.session_revoked` (system, `meta.reason="expired"`).
18. **No secrets in logs.** Credential, cookie and token never logged or placed in error bodies (root §10.5 redaction).
19. **Role change (USERS-Q10, AUTH-Q14).** When a user's role changes (TA ↔ Admin), `user.role_changed {userId}` (emitted by `users`) revokes **all** of that user's sessions (`revokedReason="role_changed"`, one `session.revoked` event and one `auth.session_revoked` row each). The user signs in again and the UI shows the new role. The live role read in rule 8 stays as a backstop. Role change, reset and deactivate on the caller's **own** account are rejected by `users` (409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`, USERS-Q5), so an Admin never revokes their own session this way.
20. **Rate limits (R6, AUTH-Q5).** Login 20/min/IP; `unlock` and `change-credential` 10/min/user; `me`, `lock`, `activity`, `logout` default 300/min/user. 429 `RATE_LIMITED` with `Retry-After`; a 429 never counts as a failed attempt and is not audited (R7).
21. **CSRF and denied requests (AUTH-Q4, R7).** A CSRF rejection is 403 `FORBIDDEN` with `details.reason:"csrf"`, not counted as a failed login, not audited.

## 6. Events

| Direction | Event | Detail |
|---|---|---|
| Emits | `session.locked` | `{userId, sessionId, reason: idle\|manual}` → realtime delivers `session.locked` to `user:{id}` and disconnects the socket (R12); the client reconnects after unlock |
| Emits | `session.revoked` | `{userId, sessionId, reason}` → realtime delivers `session.revoked` and disconnects |
| Consumes | `user.deactivated` | revoke all sessions (idempotent) |
| Consumes | `user.credential_reset` | `{userId}`; revoke all sessions (`admin_reset`) (R1) |
| Consumes | `user.role_changed` | `{userId}`; revoke all sessions (`role_changed`) (USERS-Q10, AUTH-Q14); emitted by `users` |
| Socket events triggered | `session.locked`, `session.revoked` (via realtime) | |

All emitted via `EventBus.publishAfterCommit(tx, …)`. Listeners are idempotent (revoking an already revoked session is a no-op).

## 7. Dependencies

* May import: `common` (`EventBus`, `Clock`, `RequestContext`, `AppError`, decorators, `RolesGuard`, throttler), `config` (`AppConfig`), `database` (`PrismaService`, `TxClient`), `users` (`UsersService`, `CredentialHasher`), `audit` (`AuditService`).
* Must not import: `scheduling`, `invites`, `gate`, `coordination`, `reporting`, `admin`, `realtime`.
* Imported by: `realtime` (`SessionService.validate`), `common` consumers via `AuthContext` type only through `RequestContext` (no import of `auth` from L0).

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| 1 | Cookie missing, malformed, unknown hash | 401 `UNAUTHENTICATED`, no DB write |
| 2 | Wrong credential for unknown user | Same 401 body and comparable timing as wrong credential for known user |
| 3 | Correct PIN while account is locked | 423, not logged in, lock not extended |
| 4 | Two concurrent wrong logins at attempt 4 | Atomic increment: exactly one reaches 5 and locks; the other sees 423 or count 5 (`attemptsRemaining=0`) |
| 5 | Idle lock hits during a gate action in flight | Mutation request after window ⇒ 423 `SESSION_LOCKED`, action not executed; UI shows PIN screen, retries after unlock |
| 6 | Guard B logs in on the device while A is locked | A's session revoked `superseded`; A's socket receives `session.revoked` |
| 7 | Same Security user logs in on two devices | Allowed (one session per device) |
| 8 | Cookie used from another device (stolen) | `X-Device-Id` mismatch ⇒ 401 `UNAUTHENTICATED` for that request only; the real session is **not** revoked; one `auth.device_mismatch` row (≤1/min/session) (AUTH-Q10) |
| 9 | User deactivated while logged in; `user.deactivated` event lost | Next request rejected by guard step (1) and session revoked |
| 10 | Role changed ta↔admin mid-session | All of that user's sessions are revoked (`role_changed`); the next request with the old cookie is 401; the user signs in again (AUTH-Q14) |
| 11 | `POST /auth/activity` on non-Security session | 403 `FORBIDDEN` (route is `S`) |
| 12 | TA with `mustChangeCredential` calls `/visits` | 403 `CREDENTIAL_CHANGE_REQUIRED` |
| 13 | Clock skew / server restart across idle window | Idle evaluated from DB `lastActivityAt` with the single `Clock`; sweep catches up on first tick |
| 14 | Credential reset, deactivate or role change for the caller's own account | Rejected by `users`: 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`; no session is revoked (USERS-Q5). The own password is changed through `change-credential` |
| 15 | Missing `Origin`/`X-Requested-With` on a mutation (incl. login) | Rejected by the `common` CSRF guard before auth logic: 403 `FORBIDDEN` with `details.reason:"csrf"`; not a failed login, not audited |
| 16 | Security user calls `POST /auth/change-credential` | 403 `FORBIDDEN` always (R12) |
| 17 | Socket of a locked session | Realtime emits `session.locked` and disconnects; a reconnect while locked gets `server.hello{locked:true}`, joins only `user:{id}` and stays connected; client reconnects after unlock (R12, REALTIME-Q1) |
| 18 | `POST /auth/lock` on an already locked session | 200 `{data:{session:{locked:true}}}`, no change, no audit row, no event (AUTH-Q9) |
| 19 | Login with a username that violates the format (2 or 33 chars, `@`, spaces inside) | Same 401 `INVALID_CREDENTIALS` shape as any wrong login (`attemptsRemaining` from the per-username counter); no 422 and no format hint (AUTH-Q3) |
| 20 | `/auth/unlock` with 5 digits or letters | 401 `INVALID_CREDENTIALS`, counted as a failed attempt (AUTH-Q7) |
| 21 | Login hits the IP rate limit, or `unlock` / `change-credential` hit 10/min | 429 `RATE_LIMITED` + `Retry-After`; not counted as a failed attempt, not audited (R6, R7) |
| 22 | Attempts while the account is locked | 423, not counted, not audited (AUTH-Q13) |
| 23 | New password of spaces only, or 10 spaces | 422 `VALIDATION_ERROR` (needs one non-space character); a password with leading/trailing spaces and one other character is accepted and stored untrimmed (AUTH-Q12) |

## 9. Acceptance criteria

1. Given a Security user created through `users` (PIN = the generated `initialCredential`, read from the create response; never a fixed value such as `123456`, which is never issued), when logging in with `X-Device-Id`, then 200, cookie is `HttpOnly; Secure; SameSite=Strict`, `Session.expiresAt = createdAt+12h`, `idleLockMinutes=10`, DB holds only the sha256 of the cookie value, and the login body is `{username, secret}` (no mode field). (rules 5, S11, R12)
2. Given a TA user, when logging in, then `expiresAt = createdAt+8h` and `idleLockMinutes=null`.
3. Given 5 consecutive wrong credentials, when a 6th attempt (correct credential) arrives within 15 min, then 423 `ACCOUNT_LOCKED` with `details.lockedUntil`, `details.retryAfterSeconds` and a `Retry-After` header; the earlier wrong attempts returned 401 `INVALID_CREDENTIALS` with `details.attemptsRemaining` 4,3,2,1,0; after 15 min the correct credential logs in and `failedAttempts=0`. (rule 4)
4. Given 4 failures then a success, then `failedAttempts` resets to 0 and 5 further failures are needed to lock.
5. Given an unknown username and a known user with a wrong credential, when both log in, then 401 bodies of identical shape (including `details.attemptsRemaining`) and the unknown-user audit row contains no username; repeated attempts on the unknown username decrement `attemptsRemaining` from the per-username throttle counter exactly like a real user (4,3,2,1,0) and then return 423 `ACCOUNT_LOCKED` with the same shape. (rules 2, 3, 16, L10)
6. Given a deactivated user with the correct credential, then 403 `ACCOUNT_DEACTIVATED`; with a wrong credential, 401.
7. Given a Security login without `X-Device-Id` and a correct PIN, then 400 `DEVICE_ID_REQUIRED` and no session row. (rule 3e)
8. Given an active Security session on device D, when another Security user logs in with the same `X-Device-Id`, then the first session has `revokedReason="superseded"`, `session.revoked` was emitted, and the first cookie now returns 401. (rule 6)
9. Given a Security session idle ≥ 10 min, when any request arrives, then 423 `SESSION_LOCKED`, `lockedAt` set, one `auth.session_locked` row, one `session.locked` event; GET `/auth/me` returns `locked:true` and `idleLockMinutes`; GET `/gate/snapshot` returns 423. (rules 8, 9)
10. Given a locked session, when `/auth/unlock` gets the correct PIN, then 204 and the next request succeeds; with a wrong PIN, 401 and `failedAttempts` +1; with another user's PIN, 401. (rule 10)
11. Given a Security session that sends only GET requests for 10 min, then it locks; given it sends a POST every 9 min, it stays unlocked. (rule 9)
12. Given a TA user with `mustChangeCredential=true`, when calling `GET /visits`, then 403 `CREDENTIAL_CHANGE_REQUIRED`; `/auth/me` and `/auth/logout` succeed; after a valid `change-credential` the flag is false and other sessions are revoked. (rules 8, 11, 12)
13. Given any Security user (`mustChangeCredential` is always `false`), when calling `/auth/change-credential`, then 403 `FORBIDDEN`. (R12)
14. Given a TA/Admin `newSecret` shorter than 10 chars, longer than 128 chars, made only of spaces, or equal to `currentSecret`, then 422 with `details[]`; a body using the old field names (`credential`, `current`, `next`) is rejected with 422 (L4).
15. Given a route without `@Roles`/`@Public`, then the app fails to boot (route-scan test), and an `admin` calling a `security`-only route gets 403 while calling a `ta` route gets 200. (rule 14)
16. Given `user.deactivated` for a user with 2 sessions, then both are revoked (`deactivated`), 2 `session.revoked` events and 2 `auth.session_revoked` system rows (and no `auth.logout` rows) exist; `user.credential_reset` revokes the same way with reason `admin_reset`; if the event is dropped, the next request still returns 401. (rules 8, 15)
17. Given a session past `expiresAt`, then the next request is 401 and the sweep marks it `expired` within 30 s with an `auth.session_revoked` row (`meta.reason="expired"`). (rule 17)
18. Given a Security cookie sent with a different (well-formed) `X-Device-Id`, then 401 `UNAUTHENTICATED`, the real session stays valid, and one `auth.device_mismatch` row exists (a second mismatch within a minute on the same session writes no second row). (rule 7, AUTH-Q10)
19. Given any auth mutation above, then exactly one `AuditLog` row with non-null actor (or system), `deviceId` (when sent) and no credential/token content. (rule 16)
20. Given a manual `POST /auth/lock` (as sent by the client idle timer), then 204, `session.locked {reason:"manual"}` is emitted and the next mutation returns 423 `SESSION_LOCKED`. (R12)
21. Given 21 login requests from one IP in a minute, then the 21st is 429 `RATE_LIMITED` with `Retry-After`, and the 429 does not change `failedAttempts`. (rule 20)
22. Given a locked Security session, when `POST /auth/lock` is sent, then 200, no new audit row, no event. (rule 10, AUTH-Q9)
23. Given a manual lock and an idle lock, then the two `auth.session_locked` rows carry `meta.reason` `manual` and `idle`. (rule 16)
24. Given a login with username `ab` or `a@b.c` and any secret, then 401 `INVALID_CREDENTIALS` with the same body shape as a wrong login for a known user. (rule 3, AUTH-Q3)
25. Given `/auth/unlock` with `12345`, then 401 `INVALID_CREDENTIALS` and `failedAttempts` +1. (AUTH-Q7)
26. Given failures 1 to 5 on a fresh account, then failures 1-4 each write one `auth.login_failed` and the 5th writes exactly one `auth.locked_out` (`meta.attempts=5`) and no `auth.login_failed`; a 6th attempt (423) writes no row. (rules 4, 16, AUDIT-Q10, AUTH-Q13)
27. Given a mutation without the CSRF headers, then 403 `FORBIDDEN` with `details.reason:"csrf"`, no counter change, no audit row. (rule 21)
28. Given a TA with two sessions, when Admin changes the role to Admin, then both sessions are revoked (`role_changed`), 2 `session.revoked` events and 2 `auth.session_revoked` rows exist, and the old cookie returns 401. (rule 19)
29. Given a TA/Admin request with `X-Device-Id: x_y` (malformed), then it is processed as if the header were absent (no 400, no 401). (rule 7, R8)
30. Given 11 `change-credential` or `unlock` requests from one user in a minute, then the 11th is 429. (rule 20)

## 10. Out of scope

User CRUD, credential generation/reset, Admin unlock (`users`); CSRF guard, throttler, `RequestContext` plumbing (`common`); Socket.IO handshake and room logic (`realtime`); data-scope rules (Security sees only today) inside services; SSO, MFA, remember-me, password reset by email, refresh tokens, per-user concurrent session limits beyond S10.

## 11. Contract gaps

* Resolved: R1. `user.credential_reset {userId}` is a root §9 event (emitted by `users`, consumed by `auth`).
* **`UsersService`/`CredentialHasher` internal API** used by auth (`registerFailedLogin`, `registerSuccessfulLogin`, `setCredential`, `verifyCredential`) is not in root §1.2; defined in `users/SPEC.md` (still open for root).
* Resolved: L10. For an unknown username `INVALID_CREDENTIALS` has the same shape, with `attemptsRemaining` from a per-username throttle counter (Postgres or in-memory), so timing and shape match a real user (rule 3a).
* Resolved: L4. Login `{username, secret}`, unlock `{secret}`, change-credential `{currentSecret, newSecret}`; no body uses `credential`.
* Resolved: R1. Revocation and expiry write `auth.session_revoked`; `auth.logout` is user-initiated logout only.
* **Sweeper** is an in-process 30 s interval, not a pg-boss job (root §8 lists none; root §10.1 mentions the 30 s sweep without an owner).
* Resolved: R12. Security session must match `X-Device-Id` on every request (rule 7).
* Resolved: R12. `POST /auth/change-credential` is TA/Admin only; Security PINs are changed by Admin reset and `mustChangeCredential` is always false for Security.
* Resolved: R12. Login is `{username, secret}` with no mode toggle; `INVALID_CREDENTIALS`/`ACCOUNT_LOCKED` carry `attemptsRemaining` / `retryAfterSeconds` + `Retry-After`.
* Resolved: R4. `RolesGuard` and role decorators live in `common`; `SessionGuard` stays in `auth`.
* Resolved: AUTH-Q1 / GATE-Q10. Device mismatch is 401 `UNAUTHENTICATED` (root §10 text of 403 is corrected by root); `X-Device-Id` format `^[A-Za-z0-9-]{8,64}$`, malformed on TA/Admin ignored (R8).
* Resolved: AUTH-Q2. Change-credential revokes all other sessions and keeps the current one (backend rule 12 stands; the frontend gap 6 is corrected there).
* Resolved: AUTH-Q3. Server username rule `^[a-z0-9._-]{3,32}$`, lookup case-insensitive; a wrong format at login is the same 401 as any wrong login; at user creation (`users`) it is 422.
* Resolved: AUTH-Q4. CSRF rejection is 403 `FORBIDDEN` `details.reason:"csrf"`, not a failed login, not audited.
* Resolved: AUTH-Q5 / R6. Rate limits: login 20/min/IP, unlock and change-credential 10/min/user, others 300/min/user; a 429 is never a failed attempt.
* Resolved: AUTH-Q6. Timing parity: unknown vs known username medians within 20 % over 30 attempts (rule 4).
* Resolved: AUTH-Q7. Unlock with a malformed secret is 401 `INVALID_CREDENTIALS`, counted.
* Resolved: AUTH-Q8. Frontend only: when the LockScreen lockout countdown ends the keypad re-enables by itself (to be written in `frontend/src/features/auth/SPEC.md`).
* Resolved: AUTH-Q9. `POST /auth/lock` on a locked session is a 200 no-op; `auth.session_locked` `meta.reason ∈ manual|idle`. The endpoint table and rule 8(4) now allow `/auth/lock` through the lock gate.
* Resolved: AUTH-Q10. Stolen cookie with another device id: 401, real session kept, `auth.device_mismatch` audit row (≤1/min/session). The `auth.device_mismatch` action still has to be added to the audit taxonomy (`audit/SPEC.md`, root).
* Resolved: AUTH-Q11. Frontend only: logout while offline clears local state and retries the server logout once online; the server session otherwise ends by TTL and the Security 10 min idle lock covers a shared tablet (accepted risk).
* Resolved: AUTH-Q12. Secrets are never trimmed; new password 10–128 chars with at least one non-space character; the frontend gets the 128 maximum.
* Resolved: AUTH-Q13 / R7. Attempts while locked (423) are not counted and not audited.
* Resolved: AUTH-Q14 / USERS-Q10. Role change revokes the user's sessions (rule 19). **Open for root §3.2 / §9 and `users/SPEC.md`:** the `role_changed` revoke reason and the `user.role_changed` event are new and must be declared there; the frontend needs a banner for `revoked_role_changed` (unknown reasons fall back to the generic text).
* Resolved: AUDIT-Q10. Attempts 1-4 write `auth.login_failed`; the 5th writes `auth.locked_out` only.
* Resolved: USERS-Q5 / Q7. Self reset, deactivate and role change are rejected by `users` (409 `SELF_ACTION`), so edge case 14 changed.
* Resolved: REALTIME-Q1 / Q11 / Q2. A reconnect while locked stays connected with `locked:true`; lock is Security-only; `idleLockMinutes` comes only from `/auth/me` and login.
* Resolved: R1, R2, R8. Check order (401 → 400 device → 403 role), strict body keys, device id format.
