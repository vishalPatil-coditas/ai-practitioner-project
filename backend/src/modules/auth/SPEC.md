# `modules/auth` — Specification

**Conforms to:** `backend/SPEC.md` v1.0 (§1.5 S10, S11; §3.2 `Session`; §6.3; §7 `session.*`; §9; §10.1; §10.2) and the binding resolutions R1, R4, R6, R12. Root wins on any conflict, except where a resolution overrides it.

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
| F-A1 (partial) | Session revocation on deactivate/reset (listeners) |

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
| `events/session-locked.event.ts` · `session-revoked.event.ts` | Event classes |
| `*.spec.ts` | Colocated unit tests (lockout, idle math with injected `Clock`, `SessionGuard` matrix; the `RolesGuard` matrix test lives in `common`) |

## 4. Data / API contracts

All under `/api/v1`. Success envelope `{data}`; error envelope per root §6.1. Every auth response carries `Cache-Control: no-store`.

| Endpoint | Roles | Request → Response | Errors |
|---|---|---|---|
| `POST /auth/login` | public | `{username, secret}` (strict; username trimmed+lowercased; `secret` 1–128 chars, **no format check**; the server knows the account type, so there is no PIN/password mode toggle and no login-mode endpoint, to avoid user enumeration, R12) → `200 {data:{user{id,username,displayName,role,mustChangeCredential}, session{expiresAt, idleLockMinutes}}}` + `Set-Cookie ivm_sid`. `idleLockMinutes` = 10 for `security`, `null` otherwise | 401 `INVALID_CREDENTIALS` (identical for unknown user / wrong credential; `details.attemptsRemaining`), 423 `ACCOUNT_LOCKED` (`details.lockedUntil`, `details.retryAfterSeconds`, plus `Retry-After` header), 403 `ACCOUNT_DEACTIVATED`, 400 `DEVICE_ID_REQUIRED` (Security), 429 |
| `POST /auth/logout` | `*` (incl. locked, must-change) | → 204; revokes current session; clears cookie | 401 |
| `GET /auth/me` | `*` (incl. locked, must-change) | → `{data:{user{…,mustChangeCredential}, session{expiresAt, locked, idleLockMinutes}}}`; `idleLockMinutes` is 10 for `security`, `null` otherwise; works while the session is locked (R12); evaluates idle lock first (rule 9) | 401 |
| `POST /auth/lock` | S | → 204; sets `lockedAt`; emits `session.locked {reason:"manual"}`. The client idle timer calls this endpoint (R12); the server-side idle lock (rule 9) remains as the backstop | — |
| `POST /auth/unlock` | S (locked session only is allowed through the lock gate; also valid on unlocked, no-op) | `{secret}` (the session user's PIN; L4) → 204; clears `lockedAt`, sets `lastActivityAt=now` | 401 `INVALID_CREDENTIALS`, 423 `ACCOUNT_LOCKED`, 429 |
| `POST /auth/activity` | S | → 204; sets `lastActivityAt=now` (client sends ≤1/min) | 423 `SESSION_LOCKED` |
| `POST /auth/change-credential` | TA, A (also allowed while must-change). Security accounts cannot change their own PIN; Admin resets it (R12) | `{currentSecret, newSecret}` (L4) → 204 | 401 `INVALID_CREDENTIALS`, 403 `FORBIDDEN` (Security, always), 422 `VALIDATION_ERROR` (policy / `newSecret = currentSecret`), 423, 429 |

**Prisma:** writes `Session`; via `UsersService` reads/updates `User` (`failedAttempts`, `lockedUntil`, `lastLoginAt`, `credentialHash`, `mustChangeCredential`); failed-login counter writes do not bump `User.version` (R12). Writes `AuditLog` through `AuditService`.

**`Session` field usage:** `tokenHash=sha256(token)`; `deviceId` from `X-Device-Id`; `userAgent` truncated to 300; `ip` from `RequestContext`; `expiresAt = createdAt + 8 h` (ta/admin) or `+ 12 h` (security), never sliding; `revokedReason ∈ logout|expired|deactivated|superseded|admin_reset`. Session PK uses `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid` (R6); raw SQL on `Session` must quote camelCase columns and set `"updatedAt"` where the column exists.

## 5. Business rules

1. **Credential formats (D28).** Security: PIN `^\d{6}$`. TA/Admin: password 10–128 chars (no composition rules). Format is validated only when a credential is *set* (change-credential for TA/Admin, via `users`), never on login/unlock.
2. **Hashing.** argon2id over `CREDENTIAL_PEPPER + credential` (params `ARGON2_MEMORY_KIB`/`ARGON2_TIME_COST`, p=1). Unknown username still runs one verification against a dummy hash (constant-time path). If stored hash params are outdated, rehash on successful login (does not bump `User.version`).
3. **Login check order:** (a) user lookup; unknown ⇒ dummy verify, then 401 `INVALID_CREDENTIALS` with the **same shape** and an `attemptsRemaining` taken from a per-username throttle counter (Postgres or in-memory, keyed by a hash of the attempted username, same limit and window as a real user's `failedAttempts`) so timing and shape match a real user (L10; the plain username is never stored); (b) if `lockedUntil > now` ⇒ 423 `ACCOUNT_LOCKED` (`details.lockedUntil`, `details.retryAfterSeconds`, `Retry-After` header) **before** comparing the credential (a correct credential during a lock does not log in and does not extend the lock); (c) verify credential; wrong ⇒ register failure, 401 with `details.attemptsRemaining = max(0, LOGIN_MAX_FAILURES − failedAttempts)`; (d) if `active=false` ⇒ 403 `ACCOUNT_DEACTIVATED` (only after a correct credential, to avoid account-state probing); (e) if role `security` and `X-Device-Id` missing ⇒ 400 `DEVICE_ID_REQUIRED`; (f) create session.
4. **Lockout (D28).** 5 consecutive failures set `lockedUntil = now + 15 min` (`LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`). The increment is one atomic SQL statement in `UsersService.registerFailedLogin` (concurrent wrong attempts can never be undercounted). A failure after `lockedUntil` has passed starts again at 1. Success resets `failedAttempts=0`, `lockedUntil=null`. Counter writes never bump `User.version` (R12). Failures counted from: `/auth/login`, `/auth/unlock`, and a wrong `currentSecret` in `/auth/change-credential`. Attempts while locked are not counted and do not extend the lock. Admin unlock (`users`) clears it. IP throttle (20/min) is separate (429).
5. **Session creation.** Token = 256-bit random base64url; only `sha256` stored; the raw value exists only in the cookie. Cookie `ivm_sid`: `HttpOnly`, `Secure` (unless `COOKIE_SECURE=false` locally), `SameSite=Strict`, `Path=/`, `Expires=session.expiresAt`. Login also revokes the session presented in the request cookie, if any (`superseded`). `lastLoginAt=now` set via `UsersService`.
6. **Per-device supersede (S10).** In the same transaction as session creation, every other unrevoked `security` session with the same `deviceId` is revoked (`superseded`, one `auth.session_revoked` row each) and `session.revoked` is emitted for each (post-commit) so the previous guard's tab disconnects. Other devices and TA/Admin sessions are unaffected.
7. **Device binding.** For role `security`: `X-Device-Id` is required on every request (400 `DEVICE_ID_REQUIRED`) and must equal `Session.deviceId`, else 401 `UNAUTHENTICATED`. Header format: 8–64 chars `[A-Za-z0-9-]`. TA/Admin: header optional; if sent it is recorded in `RequestContext`.
8. **`SessionGuard` order** (skips `@Public`): (1) cookie present and `sha256` matches a `Session` with `revokedAt IS NULL` and `expiresAt > now` and `user.active` ⇒ else 401 `UNAUTHENTICATED` (inactive user: also revoke the session `deactivated` with an `auth.session_revoked` row; this is the backstop if the `user.deactivated` event was lost); (2) device rule (7); (3) idle evaluation (9); (4) locked session ⇒ 423 `SESSION_LOCKED` unless route ∈ {`/auth/unlock`, `/auth/logout`, `/auth/me`} (`/auth/me` works while locked, R12); (5) `user.mustChangeCredential` ⇒ 403 `CREDENTIAL_CHANGE_REQUIRED` unless route ∈ {`/auth/change-credential`, `/auth/me`, `/auth/logout`}; (6) populate `RequestContext`/`AuthContext` (actor id, role, device, session id); (7) for role `security`, non-GET requests set `lastActivityAt=now`. Role is read live on every request (role changes apply immediately).
9. **Gate idle auto-lock (D28).** Applies to role `security` only (12 h absolute TTL plus this 10-min idle lock, R12). A session is idle when `now − lastActivityAt ≥ GATE_IDLE_LOCK_MINUTES` (10). Activity = REST mutations (non-GET) + `POST /auth/activity`; GET polling and socket traffic are not activity. On the first request after the idle window, or in the 30 s sweep, the session is locked by a conditional `UPDATE … WHERE lockedAt IS NULL` (only the winner audits/emits): `lockedAt=now`, audit `auth.session_locked` (`meta.reason="idle"`), post-commit `session.locked {reason:"idle"}`. Worst-case lock latency ≈ 10 min 30 s. The client idle timer additionally calls `POST /auth/lock` (R12), so in normal use the lock is immediate and this rule is the server-side backstop. On lock, realtime emits `session.locked` and disconnects the socket; the client reconnects after unlock and `server.hello` carries `locked:boolean` (R12, handled in `realtime`).
10. **Lock / unlock.** `POST /auth/lock` (manual) locks immediately (`reason:"manual"`). `POST /auth/unlock` verifies the session user's own PIN (a colleague's PIN is rejected; they must log in, which supersedes). Success: `lockedAt=null`, `lastActivityAt=now`, audit `auth.session_unlocked`. Wrong PIN ⇒ rule 4.
11. **Forced change.** `mustChangeCredential` is true for TA/Admin after Admin create/reset (set by `users`) ⇒ rule 8(5). Security accounts always have it `false` (R12); a Security PIN is changed only by an Admin reset.
12. **Change credential.** Body `{currentSecret, newSecret}` (L4). Verify `currentSecret` (wrong ⇒ 401 + lockout count); `newSecret` must satisfy the TA/Admin password rule of rule 1 and differ from `currentSecret`; Role `security` is always rejected with 403 `FORBIDDEN` (PINs are system-generated by `users` and revealed once to the Admin on create or reset; they are never user-chosen, R12). Success: new hash, `mustChangeCredential=false`, all **other** sessions of the user revoked (reason `logout`, one `auth.session_revoked` audit row each), current session kept; audit `auth.credential_changed`.
13. **Logout.** User-initiated only. Sets `revokedAt`, `revokedReason="logout"`, clears cookie, audit `auth.logout`, emits `session.revoked {reason:"logout"}` (socket disconnect).
14. **Authorization (`RolesGuard`, owned by `common`, R4; reads the role `SessionGuard` populates).** Default-deny: a route with neither `@Public()` nor `@Roles(...)` is rejected at **application boot** (route scan) and, defensively, returns 403 `FORBIDDEN` at runtime. `admin` satisfies any `@Roles('ta')`; `ta` never satisfies `admin`; `security` is not implied by `admin`: a route marked only `security` rejects Admin with 403 (routes that allow Admin list `admin` explicitly, e.g. `S,A`).
15. **Revocation events.** `user.deactivated` ⇒ revoke all user sessions (`deactivated`); `user.credential_reset` ⇒ revoke all (`admin_reset`) (R1). Each revoked session emits `session.revoked` and writes one `auth.session_revoked` row (actorKind `system`, `meta.reason`, `meta.sessionId`). `auth.logout` is never reused for revocation (R1).
16. **Audit rows** (all inside the mutating transaction, actor/device/ip/requestId from context): `auth.login_succeeded` (entity `session`, id = session id, `meta.supersededSessionIds`), `auth.login_failed` (entity `user`; **actor is always `actorKind=system`**; `entityId` = the user id when the account is known, else `null` with `meta.reason="unknown_user"`; **the attempted username is never stored**; `meta.via ∈ login|unlock|change_credential`; plan decision 3), `auth.locked_out` (on the failure that triggers the lock, same system-actor / `entityId = userId` convention, `meta.lockedUntil`), `auth.logout` (user-initiated only), `auth.session_revoked` (supersede, deactivate, reset, expiry, other-session revoke; `meta.reason`), `auth.session_locked`, `auth.session_unlocked`, `auth.credential_changed`. No row contains credentials, tokens or cookies.
17. **Expiry sweep.** Every 30 s: unrevoked sessions with `expiresAt ≤ now` ⇒ `revokedAt=now`, reason `expired`, emit `session.revoked`, audit `auth.session_revoked` (system, `meta.reason="expired"`).
18. **No secrets in logs.** Credential, cookie and token never logged or placed in error bodies (root §10.5 redaction).

## 6. Events

| Direction | Event | Detail |
|---|---|---|
| Emits | `session.locked` | `{userId, sessionId, reason: idle\|manual}` → realtime delivers `session.locked` to `user:{id}` and disconnects the socket (R12); the client reconnects after unlock |
| Emits | `session.revoked` | `{userId, sessionId, reason}` → realtime delivers `session.revoked` and disconnects |
| Consumes | `user.deactivated` | revoke all sessions (idempotent) |
| Consumes | `user.credential_reset` | `{userId}`; revoke all sessions (`admin_reset`) (R1) |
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
| 8 | Cookie used from another device (stolen) | `X-Device-Id` mismatch ⇒ 401 for Security sessions |
| 9 | User deactivated while logged in; `user.deactivated` event lost | Next request rejected by guard step (1) and session revoked |
| 10 | Admin demoted ta↔admin mid-session | Role read live; takes effect on the next request |
| 11 | `POST /auth/activity` on non-Security session | 403 `FORBIDDEN` (route is `S`) |
| 12 | TA with `mustChangeCredential` calls `/visits` | 403 `CREDENTIAL_CHANGE_REQUIRED` |
| 13 | Clock skew / server restart across idle window | Idle evaluated from DB `lastActivityAt` with the single `Clock`; sweep catches up on first tick |
| 14 | Credential reset for the caller's own account | Allowed; own session revoked after the response |
| 15 | Missing `Origin`/`X-Requested-With` on a mutation (incl. login) | Rejected by the `common` CSRF guard before auth logic |
| 16 | Security user calls `POST /auth/change-credential` | 403 `FORBIDDEN` always (R12) |
| 17 | Socket of a locked session | Realtime emits `session.locked` and disconnects; client reconnects after unlock (R12) |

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
14. Given a TA/Admin `newSecret` shorter than 10 chars, or `newSecret` equal to `currentSecret`, then 422 with `details[]`; a body using the old field names (`credential`, `current`, `next`) is rejected with 422 (L4).
15. Given a route without `@Roles`/`@Public`, then the app fails to boot (route-scan test), and an `admin` calling a `security`-only route gets 403 while calling a `ta` route gets 200. (rule 14)
16. Given `user.deactivated` for a user with 2 sessions, then both are revoked (`deactivated`), 2 `session.revoked` events and 2 `auth.session_revoked` system rows (and no `auth.logout` rows) exist; `user.credential_reset` revokes the same way with reason `admin_reset`; if the event is dropped, the next request still returns 401. (rules 8, 15)
17. Given a session past `expiresAt`, then the next request is 401 and the sweep marks it `expired` within 30 s with an `auth.session_revoked` row (`meta.reason="expired"`). (rule 17)
18. Given a Security cookie sent with a different `X-Device-Id`, then 401.
19. Given any auth mutation above, then exactly one `AuditLog` row with non-null actor (or system), `deviceId` (when sent) and no credential/token content. (rule 16)
20. Given a manual `POST /auth/lock` (as sent by the client idle timer), then 204, `session.locked {reason:"manual"}` is emitted and the next mutation returns 423 `SESSION_LOCKED`. (R12)
21. Given 21 login requests from one IP in a minute, then the 21st is 429 `RATE_LIMITED` with `Retry-After`.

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
