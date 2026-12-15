# auth: module plan

**Layer:** L1 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) task B7 · **Screens:** [frontend auth design](../../../../frontend/src/features/auth/design.html)
**Status:** Built (B7, 2026-12-13). Open items are in `tasks.md`.

This file records how the module is built and the rulings made while building it. It does not restate the spec: read `SPEC.md` first.

## 1. Scope

Login and logout, cookie sessions, brute-force lockout, Security idle lock and unlock, forced and voluntary credential change, and the global default-deny `SessionGuard`. Covers D28, E15, N6.

## 2. Boundaries

| | |
|---|---|
| Owns | `Session` (sole writer) |
| Imports | `common`, `config`, `database`, `users` (`UsersService`, `CredentialHasher`), `audit` |
| Imported by | `realtime` (`SessionService.validate` for the socket handshake) |
| Never | writes `User` directly (always through `UsersService`); imports any L2+ module |

## 3. How it is built

| File | Responsibility |
|---|---|
| `controllers/auth.controller.ts` | `/auth/login`, `/logout`, `/me`, `/lock`, `/unlock`, `/change-credential`, `/activity` |
| `services/auth.service.ts` | Login flow, lockout bookkeeping via `UsersService`, change-credential |
| `services/session.service.ts` | Create, validate, supersede, lock, revoke; idle lock for Security |
| `services/session-token.ts`, `session-cookie.ts` | Opaque token, sha256 at rest; `ivm_sid` cookie flags |
| `services/session-sweeper.service.ts` | In-process 30 s sweep (expiry, idle lock), not a pg-boss job |
| `services/unknown-user-throttle.ts` | Same response shape and timing for unknown usernames |
| `guards/` | `SessionGuard` (registered as `APP_GUARD` in `AppModule`) |
| `listeners/` | Revoke sessions on `user.credential_reset`, deactivate, `user.role_changed` |
| `no-store.interceptor.ts` | `Cache-Control: no-store` on auth responses |
| `auth-context.ts` | `AuthContext` placed on `RequestContext` |

## 4. Rulings made during the build

- `auth.login_failed` meta is `attempts` only; rule 17 beats rule 16.
- Other sessions revoked on a credential change get `revokedReason=credential_changed`; the schema comment beats the rule 12 wording.
- Device binding: a Security request with another `X-Device-Id` is 401, keeps the real session, and writes `auth.device_mismatch` (throttled to 1/min/session) (PD4).
- A role change revokes the user's sessions (`user.role_changed`, reason `role_changed`) (PD3).
- A 7-day purge of old sessions is contributed through `HOUSEKEEPING_TASKS`.

## 5. Tests

- Integration: `backend/test/integration/auth/auth.int-spec.ts` (16 tests: lockout, unknown-user parity, sessions, idle lock, device binding, change-credential, revocation).
- End to end: `backend/test/e2e/routes.e2e-spec.ts` (default-deny and RBAC matrix over HTTP).
- Frontend: Playwright lock and wrong-PIN tests (`frontend/tests/e2e/flow-a.spec.ts`).

## 6. Risks and open points

- The 30 s sweeper runs in-process. A second backend instance would double-sweep: harmless but wasteful. MVP is single-instance (D29).
- Root `backend/SPEC.md` §1.2 still does not list the `UsersService` methods auth uses (`registerFailedLogin`, `registerSuccessfulLogin`, `setCredential`, `verifyCredential`).

## 7. Changing this module

1. Update `SPEC.md` first (rule, endpoint table, acceptance criterion).
2. Add the work item to `tasks.md`.
3. Write the failing integration test in `auth.int-spec.ts`, then implement.
4. If a route changes, update `backend/test/contract/routes.snapshot.json` and the RBAC matrix.
5. Run `npm run test:int -- auth`, `npm run lint:deps`, and the `security-reviewer` and `code-reviewer` agents.
