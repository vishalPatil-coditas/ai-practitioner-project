# `modules/users` — Specification

**Conforms to:** `backend/SPEC.md` v1.0 (§3.2 `User`; §6.3 users rows; §9 `user.deactivated`; §10.1; §10.6 `user.*`) and the binding resolutions R1, R6, R12. Root wins on any conflict, except where a resolution overrides it. The accepted product decisions in `product-decisions.md` (global rules R1-R12 there, and `USERS-Q1`..`USERS-Q14`) are final and override earlier wording here; they are cited as "PD R<n>" and "PD USERS-Q<n>" (not to be confused with the root resolutions R1, R6, R12).

## 1. Purpose

Account administration for the three staff roles: create, edit (display name, role), deactivate/activate, credential reset, lockout unlock, and the credential primitives (generation, hashing, verification, bookkeeping counters) that `auth` consumes. Candidates are **not** users (no login).

* **Layer:** L1 (`users → audit`, plus L0). `auth` depends on `users`; `users` never imports `auth`.
* **Owns tables:** `User` (sole writer). Does not touch `Session` (revocation is event-driven via `auth`).
* **Exposes (internal):** `UsersService`, `CredentialHasher`.

## 2. Requirements traced

| ID | Satisfied by |
|---|---|
| F-A1 | Create, deactivate, reset password/PIN, assign role (rules 1–11) |
| D19 | Separate Admin role manages users; all `/users*` routes are Admin-only |
| D12 | Individual accounts for Security (one `User` per guard), PIN credentials |
| D15 | App-managed username/password for TA/Admin |
| D28 | 6-digit PIN / 10+ char password policy, lockout fields, admin unlock |
| N6 | argon2id + pepper hashing, server-generated initial credentials shown once |
| N7 | Every mutation audited (`user.*`) with actor, device, before/after |
| §3 | Admin ⊇ ta: `@Roles('admin')` only; `ta` and `security` cannot manage users |
| E15 | Per-guard accounts make shift changes attributable |

## 3. Planned files

| Path (under `modules/users/`) | Role |
|---|---|
| `users.module.ts` | Providers; exports `UsersService`, `CredentialHasher` |
| `controllers/users.controller.ts` | The 7 endpoints in §4, `@Roles('admin')` |
| `services/users.service.ts` | CRUD, deactivate/activate, reset, unlock, last-admin guard, `ensureSeedAdmin`, and auth-facing counters (rule 14) |
| `services/credential-hasher.service.ts` | argon2id over `CREDENTIAL_PEPPER + credential`; `hash`, `verify`, `needsRehash`, `dummyVerify` |
| `services/credential-generator.ts` | Cryptographic generation of initial credentials (rule 6) |
| `services/credential-policy.ts` | `validate(role, credential)` (PIN `^\d{6}$`, password 10–128 chars) |
| `dto/create-user.dto.ts` · `update-user.dto.ts` · `list-users.query.ts` · `user.dto.ts` | Zod `strict()` schemas; `UserDTO` mapper (never exposes `credentialHash`, `failedAttempts`) |
| `events/user-deactivated.event.ts` · `user-credential-reset.event.ts` · `user-role-changed.event.ts` | Event classes |
| `*.spec.ts` | Unit tests (policy, generator, last-admin logic); integration tests against real Postgres |

## 4. Data / API contracts

All Admin-only (`@Roles('admin')`), `/api/v1`, envelope per root §6.1. Responses with a credential carry `Cache-Control: no-store`.

| Endpoint | Request → Response | Errors |
|---|---|---|
| `GET /users` | `?role&active&q&page&pageSize&sort` (`sort` ∈ `username`,`displayName`,`lastLoginAt`, `-` prefix = descending; default `username`; `page` default 1, `pageSize` default 25, max 100; `q` ≥2 chars after trim, partial on username/displayName; rule 22) → `{data: UserDTO[], meta:{page,pageSize,total}}` | 422 |
| `POST /users` | `{username, displayName, role}` → 201 + `Location`, `{data:{user: UserDTO, initialCredential}}`. `initialCredential` appears **only here** | 409 `USERNAME_TAKEN`, 422, 429 (rule 21) |
| `GET /users/:id` | → `UserDTO` (ETag = `version`) | 404 |
| `PATCH /users/:id` | `{displayName?, role?}` (at least one) + `If-Match` → `UserDTO` (also allowed on a deactivated user; a save that changes nothing is a no-op, rule 19) | 428, 412 `VERSION_CONFLICT` (+`current`), 409 `LAST_ADMIN`, 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (role on own account), 422, 404 |
| `POST /users/:id/reset-credential` | `{}` (a missing body is treated as `{}`) → `{data:{initialCredential}}` (the only way a Security PIN changes; Security cannot change their own PIN, R12) | 404, 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`, 422 (unknown body key), 429 |
| `POST /users/:id/unlock` | `{}` → `UserDTO` (200 no-op when not locked, rule 9) | 404, 422 (unknown body key), 429 |
| `POST /users/:id/deactivate` · `POST /users/:id/activate` | `{}` → `UserDTO` | 404, 409 `LAST_ADMIN` (deactivate), 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (deactivate), 422 (unknown body key) |

Behaviour common to all eight routes: order of checks, malformed ids, `If-Match` format, unknown keys, device id handling (rule 20); rate limits and audit scope (rule 21).

`UserDTO` (root §6.3): `id, username, displayName, role, active, lockedUntil, lastLoginAt, version`. `lockedUntil` is `null` once in the past. `mustChangeCredential` is also included (needed by the Admin UI) and is additive to the root shape; it is always `false` for `security` (R12).

**Prisma:** reads/writes `User` only; writes `AuditLog` via `AuditService`. Counts `User` rows by `role, active` (index `[role, active]`).

**Field rules (`dto/`):** `username` trimmed, lowercased, `^[a-z0-9._-]{3,32}$`; `displayName` trimmed 1–100 chars; `role` ∈ `admin|ta|security`; `q` trimmed, empty = no filter, partial case-insensitive, `%` and `_` are literal characters; unknown **body** properties rejected with 422, unknown **query** parameters ignored (PD R2).

## 5. Business rules

1. **Create.** Username is unique (stored lowercase; collisions are case-insensitive by construction). Server generates the initial credential, stores only the hash, returns it once. `active=true`, `failedAttempts=0`, `createdById = actor`, `version=1`. `mustChangeCredential = (role ∈ {ta, admin})`; Security accounts always get `false` (R12; PINs are system-generated by this service (rule 7), revealed once to the Admin, and changed only by an Admin reset; an Admin cannot choose a PIN, root §10.1). UUID PK is `@id @default(dbgenerated("gen_random_uuid()")) @db.Uuid` (R6).
2. **Admin-only.** Every route is `@Roles('admin')`; `ta`/`security` get 403 `FORBIDDEN`. There is no self-service profile edit.
3. **Edit.** `PATCH` requires `If-Match` (S8). `username` is immutable. Changing role **between `security` and `ta`/`admin`** is rejected (422, `details:[{path:"role", message:"Cannot switch between security and staff; create a new user"}]`) because credential type (PIN vs password) and TTL differ (R12). `ta ↔ admin` is allowed and, in the same transaction, publishes `user.role_changed {userId, from, to}` post-commit so `auth` ends all of that user's sessions (rule 18; PD USERS-Q10, AUTH-Q14); the user logs in again and the UI shows the correct role. Changing the role of **your own** account is rejected (rule 17); changing your own `displayName` is allowed. A PATCH that changes nothing is a no-op (rule 19).
4. **Last-admin protection.** Deactivating or demoting an `admin` is rejected with 409 `LAST_ADMIN` when no other `active` admin would remain. The check runs in the same transaction after `SELECT … FOR UPDATE` on all active admin rows, so two admins demoting/deactivating each other concurrently cannot both succeed. Self-actions are rejected earlier by rule 17 (`SELF_ACTION`, checked before this guard), so `LAST_ADMIN` is a defence-in-depth guard reachable in practice only when two Admins act on each other at the same time.
5. **Deactivate.** `active=false`, `deactivatedAt=now`, `version+1`; post-commit event `user.deactivated {userId}` ⇒ `auth` revokes all sessions. History rows (audit, visit events) keep the user id; the account is never deleted. Deactivating your own account is rejected (rule 17). Idempotent: deactivating an inactive user returns 200 with current data, no version bump, no audit row and no event (PD R5).
6. **Activate.** `active=true`, `deactivatedAt=null`, `version+1`; credential and `mustChangeCredential` unchanged. Activate does **not** change a lock: `lockedUntil` and `failedAttempts` stay as they are, so the lock expires by itself or an Admin unlocks (PD USERS-Q11). Idempotent when already active (200, no version bump, no audit row, no event).
7. **Initial credential generation** (`crypto.randomInt`/`randomBytes`, never `Math.random`): TA/Admin: 16 chars from `A-Za-z2-9` minus ambiguous `I l O` (≥ ~90 bits); Security: 6 digits, regenerated while all digits equal or a strictly ascending/descending run (`000000`, `123456`, `654321` are never issued).
8. **Reset.** New generated credential, hash replaced, `failedAttempts=0`, `lockedUntil=null`, `mustChangeCredential = (role ≠ security)`, `version+1`. Post-commit `user.credential_reset {userId}` (R1) ⇒ `auth` revokes that user's sessions (`admin_reset`, audited there as `auth.session_revoked`). Works on inactive users (takes effect on activation). Resetting your **own** credential is rejected (rule 17); an Admin changes their own password through `POST /auth/change-credential`. Two resets racing on one user: the last write wins, both are audited, and only the later credential works (PD USERS-Q2).
9. **Unlock.** Clears `failedAttempts` and `lockedUntil`; no credential change; `version+1`; audited. "Not locked" means `lockedUntil` is null or in the past: then the call is a no-op that returns 200 with the current `UserDTO`, writes nothing (no version bump, no audit row, no event; PD R5, USERS-Q2).
10. **No credential ever** appears in audit rows, logs, events, list/get responses or error bodies. `initialCredential` MUST be in the pino redaction list alongside `secret`, `currentSecret` and `newSecret` (L4; no request body uses a field named `credential`).
11. **Audit (inside the tx; actor/device/ip from `RequestContext`; entity `user`, id = user id):** `user.created` (after: `{username, role, active:true}`), `user.updated` (changed fields among `displayName`, `role`; before/after values), `user.deactivated`, `user.activated` (`before/after.active`), `user.credential_reset` (`meta.mustChangeCredential`), `user.unlocked` (`before.lockedUntil`, `before.failedAttempts`). `failedAttempts` is a count, not personal data: it is allow-listed **only** as `before.failedAttempts` of `user.unlocked` (PD AUDIT-Q11); the allow-list excludes `credentialHash` and every credential. A role change is recorded by `user.updated` (before/after `role`); the session revocation it causes is audited by `auth` as `auth.session_revoked`. No audit row is written for 403/409/412/422/428/429 responses, for no-op saves (rule 19) or for requests throttled by rule 21 (PD R5, R7).
12. **Hashing** (`CredentialHasher`): argon2id over `CREDENTIAL_PEPPER + credential`, `ARGON2_MEMORY_KIB`/`ARGON2_TIME_COST`, p=1; `dummyVerify()` burns equal time for unknown users; `needsRehash(hash)` when parameters changed.
13. **Policy** (`CredentialPolicy.validate`): Security `^\d{6}$`; TA/Admin length 10–128, any characters, leading/trailing whitespace **not** trimmed, and at least one non-space character (PD AUTH-Q12). Used by `auth` for change-credential and by seed.
14. **Auth-facing methods** (called inside `auth`'s transaction, no `If-Match`): `findByUsername`, `findById`, `registerFailedLogin(tx, id, at)` (`at` = `Clock.now()` passed by the caller; one atomic raw `UPDATE "User" SET "failedAttempts" = CASE WHEN "lockedUntil" IS NOT NULL AND "lockedUntil" <= $at THEN 1 ELSE "failedAttempts"+1 END, "lockedUntil" = CASE WHEN <new count> >= LOGIN_MAX_FAILURES THEN $at + LOGIN_LOCK_MINUTES ELSE "lockedUntil" END, "updatedAt" = $at WHERE "id" = $id AND ("lockedUntil" IS NULL OR "lockedUntil" <= $at) RETURNING "failedAttempts", "lockedUntil"`; the `WHERE` guard means a failure that races a just-set lock updates zero rows, so it never extends the lock; zero rows ⇒ the method re-reads and returns the current `lockedUntil` so `auth` answers 423; no SQL `now()` (plan decisions 5, R6); camelCase columns are quoted and `"updatedAt"` is set explicitly, R6; the result lets `auth` compute `attemptsRemaining` and `retryAfterSeconds`, R12), `registerSuccessfulLogin(tx, id, at)` (resets counters, `lastLoginAt=at`), `setCredential(tx, id, newCredential, {mustChange})`. These counter/`lastLoginAt` writes **do not bump `version`** (R12; so an Admin edit form is not made stale by someone else's failed login); `setCredential` does.
15. **Seed.** `ensureSeedAdmin(username, password)` is idempotent: creates the first Admin from `SEED_ADMIN_USERNAME`/`SEED_ADMIN_PASSWORD` only if no `admin` user exists; password validated by rule 13; `mustChangeCredential=true`; audited with `actorKind=system`. Invoked by the seed script through a Nest application context (the seed in `database/` cannot import `users`).
16. **Optimistic locking.** `version` bumps on every Admin-driven write that actually changes state (rules 3, 5, 6, 8, 9; no-op saves excluded, rule 19) in the same `UPDATE`; `GET` returns `ETag: "<version>"`.
17. **Self-actions are blocked** (PD USERS-Q5, Q7). The API rejects reset-credential, deactivate and role change on **your own** account with 409 `INVALID_TRANSITION` and `details:{reason:"SELF_ACTION"}`. This check runs before the last-admin guard (rule 4). Editing your own `displayName` is allowed (PATCH with `displayName` only). An Admin changes their own password through `POST /auth/change-credential`. The Admin UI disables Reset on the own row. Unlock and activate on yourself cannot occur (a locked or inactive account cannot be signed in).
18. **Role change ends sessions** (PD USERS-Q10, AUTH-Q14). A successful `ta ↔ admin` change publishes `user.role_changed {userId, from, to}` via `publishAfterCommit`; `auth` revokes all sessions of that user (audited by `auth` as `auth.session_revoked`, socket `session.revoked`). The user logs in again; nothing relies on the old role.
19. **No-op saves and races** (PD R5, USERS-Q2). A PATCH whose values equal the stored values, an unlock of a not-locked user, a deactivate of an inactive user and an activate of an active user all return 200 with the current `UserDTO`: no `version` bump, no audit row, no event. PATCH of `displayName` on a **deactivated** user is allowed (an Admin may fix a name) and behaves like any other PATCH. Concurrent resets of one user: last write wins, both audited, only the later credential works.
20. **Order of checks, validation, ids, device id** (PD R1, R2, R3, R8, USERS-Q3, Q4, Q6, Q13). Every `/users*` request is evaluated in this order: 401 session → 400 `DEVICE_ID_REQUIRED` (Security session without `X-Device-Id` only) → 403 role → 404 unknown or malformed id → 428 missing `If-Match` → 422 body/query validation → 412 stale version → 409 business rule (`SELF_ACTION`, then `LAST_ADMIN`). A malformed id in the path (not a UUID) is 404 `NOT_FOUND`, not 422. `If-Match` must be `"<n>"` or `W/"<n>"`; missing → 428; `*`, unquoted, empty or `abc` → 422; stale → 412 with `current`. Unknown keys in a body → 422 `VALIDATION_ERROR`; text fields are trimmed and whitespace-only counts as empty; a missing body on the `{}`-bodied routes is treated as `{}`. A Security session without `X-Device-Id` gets 400; with a valid device id it gets 403 `FORBIDDEN`; a device id that does not match the session gets 401 `UNAUTHENTICATED` (PD GATE-Q10, AUTH-Q1). For TA/Admin `X-Device-Id` is optional and a malformed value is ignored, not rejected.
21. **Rate limits and audit scope** (PD R6, R7, USERS-Q14). Default 300 requests/min/user on every `/users*` route; the sensitive writes `POST /users`, `POST /users/:id/reset-credential` and `POST /users/:id/unlock` are limited to 10/min/user. Over the limit → 429 `RATE_LIMITED` with `Retry-After`. A 429 is logged, never audited.
22. **List behaviour** (PD R4, R2, USERS-Q1, Q9). `page` and `pageSize` below 1, non-numeric, or `pageSize` above 100 → 422; default `pageSize` 25; a page past the last returns 200 with `data:[]` and the real `meta.total`. `sort` is a field name (ascending) or `-field` (descending) over `username`, `displayName`, `lastLoginAt`; ties are broken by `id` so paging is stable; users with `lastLoginAt = null` sort **last in both directions**. Unknown query parameters are ignored; a known parameter with a bad value (`sort`, `role`, `active`, paging) → 422. `q` is trimmed; empty or whitespace-only `q` means no filter; a trimmed `q` of one character → 422; `%` and `_` match literally.

## 6. Events

| Direction | Event | Payload / notes |
|---|---|---|
| Emits | `user.deactivated` | `{userId}`; consumed by `auth` (revoke sessions → `session.revoked` socket event) |
| Emits | `user.credential_reset` | `{userId}`; root §9 event (R1), consumed by `auth` which revokes that user's sessions |
| Emits | `user.role_changed` | `{userId, from, to}`; published after a `ta ↔ admin` change (rules 3, 18); consumed by `auth` which revokes that user's sessions (PD AUTH-Q14) |
| Consumes | — | none |
| Socket events | none directly | session socket events come from `auth` |

Emitted with `EventBus.publishAfterCommit(tx, …)`. Because delivery is at-most-once, `auth`'s `SessionGuard` independently rejects inactive users (defence in depth).

## 7. Dependencies

* May import: `common`, `config`, `database`, `audit` (`AuditService`).
* Must not import: `auth` (L1 sibling in the opposite direction), and no module from L2–L6.
* Imported by: `auth`, `admin` (read-only user lookups for the audit viewer display names), the application bootstrap/seed.

## 8. Edge cases

| # | Case | Handling |
|---|---|---|
| 1 | Username differs only by case (`Ravi` vs `ravi`) | Normalised to lowercase before the uniqueness check ⇒ 409 `USERNAME_TAKEN` |
| 2 | Two concurrent `POST /users` same username | DB unique constraint violation mapped to 409 `USERNAME_TAKEN` |
| 3 | The only admin deactivates/demotes themselves | 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (rule 17, checked before `LAST_ADMIN`) |
| 4 | Two admins deactivate/demote each other at the same time | Row lock serialises; second gets 409 `LAST_ADMIN` (or 401 if its session was already revoked) |
| 5 | Stale `PATCH` (`If-Match` old) | 412 `VERSION_CONFLICT` with `current` user |
| 6 | Missing `If-Match` on `PATCH` | 428 `PRECONDITION_REQUIRED` |
| 7 | Role switch security ↔ staff | 422 (rule 3, R12); Admin deactivates old account and creates a new one |
| 8 | Admin loses the one-time credential | Use reset; the old credential is already invalid |
| 9 | Reset on a locked user | Lock cleared with the reset (rule 8) |
| 10 | Deactivated user is a visit's `createdById`/actor | History keeps the id; audit viewer shows `displayName` |
| 11 | Reset, deactivate or role change on own account | 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (rule 17); own password via change-credential |
| 12 | Seed run twice, or admin already exists | No-op; no duplicate admin, no password overwrite |
| 13 | `q` of 1 char after trim | 422 `VALIDATION_ERROR`; empty/whitespace-only `q` = no filter (rule 22) |
| 14 | Failed login on a user while an Admin edits them | Counters do not bump `version`; no spurious 412 |
| 15 | Security user wants a new PIN | Cannot self-change (R12; `POST /auth/change-credential` is TA/Admin only); Admin calls reset-credential |
| 16 | Two concurrent resets of one user | Last write wins; both audited (two `user.credential_reset` rows); only the later credential works (rule 19) |
| 17 | PATCH `displayName` on a deactivated user | Allowed; normal PATCH (version+1, audit row) (rule 19) |
| 18 | PATCH with unchanged values; unlock of a not-locked user | 200 current data; no version bump, no audit row, no event (rules 9, 19) |
| 19 | Malformed id (`abc`, not a UUID) in the path | 404 `NOT_FOUND` (rule 20) |
| 20 | Security session without `X-Device-Id` / with a mismatching one | 400 `DEVICE_ID_REQUIRED` / 401 `UNAUTHENTICATED`; with a matching id 403 `FORBIDDEN` (rule 20) |
| 21 | `ta ↔ admin` change of a logged-in user | Their sessions end; next request 401; they log in again (rule 18) |
| 22 | Activate a user who is still locked | Lock unchanged; expires by itself or Admin unlocks (rule 6) |
| 23 | `page` past the last page; `pageSize` 0 or 101; `page=0` | Empty `data` with 200; the others 422 (rule 22) |

## 9. Acceptance criteria

1. Given an Admin, when `POST /users {username:"Ravi.K", displayName:"Ravi", role:"security"}`, then 201, `user.username="ravi.k"`, `initialCredential` matches `^\d{6}$` and is not all-equal/sequential, `mustChangeCredential=false` (always, R12), one `user.created` audit row without any credential, and `GET /users/:id` never contains a credential. (rules 1, 7, 10, 11)
2. Given a role `ta` create, then the credential is 16 chars from the allowed alphabet, `mustChangeCredential=true`, and `CredentialHasher.verify` succeeds against the stored hash while the DB column differs from the plaintext. (rules 1, 7, 12)
3. Given a TA or Security caller, when hitting any `/users*` route, then 403 `FORBIDDEN`; unauthenticated ⇒ 401; a Security caller without `X-Device-Id` ⇒ 400 `DEVICE_ID_REQUIRED`, with a mismatching device id ⇒ 401 `UNAUTHENTICATED`. (rules 2, 20)
4. Given username `ravi.k` exists, when creating `RAVI.K`, then 409 `USERNAME_TAKEN`; username `ab` or containing a space ⇒ 422.
5. Given a user at `version 3`, when `PATCH` with `If-Match: "2"`, then 412 with `error.current`; without the header 428; with `"3"` or `W/"3"` 200 and `version=4`; `*`, unquoted `3`, empty or `abc` ⇒ 422. (rules 3, 16, 20)
6. Given a `security` user, when `PATCH {role:"ta"}`, then 422; given `ta`, `PATCH {role:"admin"}` ⇒ 200, `user.updated` audit with before/after role, `user.role_changed` published once post-commit and the user's sessions ended (rule 18).
7. Given exactly one active admin acting on their own account, when deactivating or demoting, then 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` and no change (not `LAST_ADMIN`); given two active admins A and B, A deactivating or demoting B succeeds. Two concurrent mutual demotions/deactivations ⇒ exactly one succeeds and the other gets 409 `LAST_ADMIN` (or 401 if its session was already revoked). (rules 4, 17)
8. Given an active user with sessions, when deactivated, then `active=false`, `deactivatedAt` set, `user.deactivated` event emitted once, audit row written; repeating the call returns 200 with no additional audit row or event. (rule 5)
9. Given an inactive user, when activated, then `active=true`, `deactivatedAt=null`, credential unchanged. (rule 6)
10. Given a user locked after 5 failures, when Admin calls `/unlock`, then `failedAttempts=0`, `lockedUntil=null`, `user.unlocked` audit row with prior values, and the user can log in with the unchanged credential. (rule 9)
11. Given a user, when `/reset-credential`, then the old credential no longer verifies, the new one does, `mustChangeCredential` equals `(role≠security)` (false for Security, R12), lock cleared, `user.credential_reset {userId}` event emitted once post-commit, and auth then revokes that user's sessions; when the target is the caller's own account the call is 409 `SELF_ACTION` and nothing changes. (rules 8, 17, R1)
12. Given 5 concurrent `registerFailedLogin` calls on a fresh user, then `failedAttempts=5`, `lockedUntil = at+15min` (`at` from the injected clock), `version` unchanged and `"updatedAt"` advanced; a call after `lockedUntil` passed sets `failedAttempts=1`; a failure arriving while `lockedUntil > at` changes nothing and does not move `lockedUntil`. (rule 14)
13. Given the seed runs twice with an empty `User` table, then exactly one admin with `mustChangeCredential=true` and one system-actor audit row. (rule 15)
14. Given any users mutation, then exactly one `AuditLog` row with non-null actor, `actorRole`, `deviceId` (when sent), and before/after free of `credentialHash` and credentials; `failedAttempts` appears only as `before.failedAttempts` of `user.unlocked`. (rule 11)
15. Given `GET /users?role=security&active=true&q=ra&page=1`, then only matching users, `meta.total` correct, `lockedUntil` null for expired locks.
16. Given Admin A with another active Admin present, when A calls reset-credential, deactivate or a role-changing PATCH on A's own id, then 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` for each, no version bump, no audit row; PATCH of own `displayName` ⇒ 200. A stale `If-Match` on such a PATCH ⇒ 412 first. (rules 17, 20)
17. Given a logged-in `ta` user promoted to `admin` (or an Admin demoted), then their sessions are revoked, the next request is 401 and a fresh login shows the new role. (rule 18)
18. Given a PATCH with unchanged values, an unlock of a not-locked user, a deactivate of an inactive user or an activate of an active user, then 200 with current data, `version` unchanged, no audit row, no event; PATCH of `displayName` on a deactivated user ⇒ 200 with `version+1` and an audit row. (rule 19)
19. Given `GET /users/abc` (or any `:id` route with a malformed id) as Admin, then 404 `NOT_FOUND`; as TA 403. Given an unknown key in any body, then 422; given `reset-credential`, `unlock`, `deactivate` or `activate` with no body, then they behave as with `{}`. Given a Security caller without `X-Device-Id`, then 400 `DEVICE_ID_REQUIRED`; an Admin with a missing or malformed `X-Device-Id` is served normally. (rule 20)
20. Given 11 `POST /users` (or reset-credential, unlock) calls by one Admin within a minute, then the 11th gets 429 `RATE_LIMITED` with `Retry-After` and no audit row; the other routes allow 300/min. (rule 21)
21. Given 30+ users, then `GET /users` returns 25 rows by default, `pageSize=100` works, `pageSize=101`, `pageSize=0` and `page=0` ⇒ 422, a page past the last ⇒ 200 with `data:[]`; `sort=-lastLoginAt` and `sort=lastLoginAt` both list `lastLoginAt = null` users last; `q=%` matches only usernames/display names containing a literal `%`; `q=" ra "` behaves as `ra`; `q=""` means no filter. (rule 22)

## 10. Out of scope

Login/session/lockout enforcement and guards (`auth`); candidate records; password reset by email or self-service reset; user import; deleting users; permissions finer than the three roles; SSO; credential history/expiry; username rename.

## 11. Contract gaps

* Resolved: R1. `user.credential_reset {userId}` is a root §9 event; auth consumes it to revoke sessions.
* Resolved: R12. Security ↔ staff role switches are rejected with 422.
* Resolved: R12. `mustChangeCredential=false` for Security; Security cannot change their own PIN.
* Resolved: R12. Failed-login counters do not bump `User.version`.
* Resolved: USERS-Q1. List defaults and limits (25/100), `-field` sort, nulls last, 422 on bad paging (rule 22).
* Resolved: USERS-Q2. No-op PATCH/unlock/deactivate/activate: 200, no version bump, no audit, no event; PATCH allowed on a deactivated user; racing resets: last write wins (rule 19).
* Resolved: USERS-Q3. `If-Match` formats: `"<n>"`/`W/"<n>"`; missing 428; `*`, unquoted, empty, `abc` 422; stale 412 (rule 20).
* Resolved: USERS-Q4. Malformed id in the path is 404 (rule 20).
* Resolved: USERS-Q5. Reset, deactivate and role change on your own account: 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`; UI disables Reset on the own row (rule 17).
* Resolved: USERS-Q6. Security without `X-Device-Id` 400 `DEVICE_ID_REQUIRED`, with it 403; mismatching device id 401; TA/Admin device id optional (rule 20).
* Resolved: USERS-Q7. Superseded by USERS-Q5; the last-admin guard stays as defence in depth (rules 4, 17).
* Resolved: USERS-Q8. Users page filters, pager and row menus are frontend scope (`frontend/src/features/admin/SPEC.md`); backend `GET /users` supports the matching parameters (rule 22).
* Resolved: USERS-Q9. Empty/whitespace `q` = no filter; `q` trimmed; `%` and `_` literal (rule 22).
* Resolved: USERS-Q10 and AUTH-Q14. A `ta ↔ admin` change ends the user's sessions via `user.role_changed` (rules 3, 18).
* Resolved: USERS-Q11. Activate does not change a lock (rule 6).
* Resolved: USERS-Q12. Credential reveal dialog cannot be dismissed except by "I have noted it"; Copy button (frontend scope; backend unaffected).
* Resolved: USERS-Q13. Unknown body keys 422; missing body on `{}` routes treated as `{}` (rule 20).
* Resolved: USERS-Q14. 300/min default, 10/min for create, reset and unlock (rule 21).
* Resolved: AUTH-Q12 (policy: 10–128 chars, not trimmed, at least one non-space, rule 13) and AUDIT-Q11 (`before.failedAttempts` on `user.unlocked` is allow-listed, rule 11).
* Open for other modules: `auth` must consume `user.role_changed` (revoke sessions); root §9 event list and §6.3 error table need `user.role_changed` and `SELF_ACTION`.
* **Seed** creates the Admin through `UsersService.ensureSeedAdmin` via a Nest context (root §2 only says "first Admin from env").
* **`UserDTO` additive field** `mustChangeCredential`; weak generated PINs (all-equal/sequential) excluded.
