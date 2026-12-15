# users: module plan

**Layer:** L1 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) task B6 · **Screens:** [frontend admin design](../../../../frontend/src/features/admin/design.html) (Users tab)
**Status:** Built (B6, 2026-12-13). Open items are in `tasks.md`.

## 1. Scope

Staff account administration for the three roles: create, edit (display name, role), deactivate and activate, credential reset, unlock. Also the credential primitives `auth` uses: generation, argon2id hashing with pepper, verification, failed-login counters. Candidates are not users.

## 2. Boundaries

| | |
|---|---|
| Owns | `User` (sole writer) |
| Imports | `common`, `config`, `database`, `audit` |
| Imported by | `auth`, `admin` (display names), the seed |
| Never | imports `auth`; touches `Session` (revocation is event-driven) |

## 3. How it is built

| File | Responsibility |
|---|---|
| `controllers/users.controller.ts` | 8 routes under `/users` (list, get, create, patch, deactivate, activate, reset-credential, unlock) |
| `services/users.service.ts` | CRUD, last-admin row locks, self-action block, no-op saves, list sort and filters, atomic login counters |
| `services/credential-generator.ts` | Generated passwords and 6-digit PINs (weak PINs excluded) |
| `services/credential-hasher.service.ts` | argon2id m=19456, t=2, p=1 plus `CREDENTIAL_PEPPER` |
| `services/credential-policy.ts` | Password 10–128 chars, never trimmed, at least one non-space |
| `events/` | `user.credential_reset`, `user.role_changed`, `user.deactivated` |
| `users.tokens.ts` | DI tokens for the hasher |

## 4. Rulings made during the build

- Reset, deactivate or role change on your own account: 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` (PD3). The last-admin guard stays as defence in depth.
- Failed-login counters do not bump `User.version`.
- Security ↔ staff role switches are rejected with 422; `ta ↔ admin` revokes sessions.
- `%` and `_` in the list search `q` are literal (`escapeLike`).

## 5. Tests

- Integration: `backend/test/integration/users/users.int-spec.ts` (17 tests).
- Unit: `services/credentials.spec.ts` (4 tests).

## 6. Risks and open points

- The seed CLI hashes the Admin password itself and does not call `UsersService.ensureSeedAdmin`. Both use the same hasher settings, but there are two code paths.
- Staff anonymisation is not defined: `User` has no `anonymisedAt`. The audit viewer's "Former user" label (audit rule 14) depends on it. This needs a Legal decision (O17).

## 7. Changing this module

Update `SPEC.md`, then add a task in `tasks.md`, then write a failing test in `users.int-spec.ts`, then implement. If the change affects sign-in, check that `auth` listeners still revoke sessions correctly. Run `npm run test:int -- users` and the `security-reviewer` agent.
