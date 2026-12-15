# users: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- users && npm run test:unit -- credentials`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| USR-1 | All 8 `/users` routes with `If-Match`, no-op saves, list paging and sort | B6 | [x] | `users.int-spec.ts` |
| USR-2 | Credential generation, policy, argon2id hasher with pepper | B6 | [x] | `credentials.spec.ts` |
| USR-3 | Last-admin row locks; self-action block (PD3) | B6 | [x] | `users.int-spec.ts` |
| USR-4 | Auth-facing atomic counters (`registerFailedLogin`, `registerSuccessfulLogin`) | B6 | [x] | `auth.int-spec.ts` |
| USR-5 | Events `user.credential_reset`, `user.role_changed`, deactivate | B6/B7 | [x] | `auth.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| USR-6 | Seed creates the Admin through `UsersService.ensureSeedAdmin` (one hashing path) | — | [ ] | Deferred in B6; `database/seeds` currently hashes directly |
| USR-7 | Staff anonymisation marker (`User.anonymisedAt`) and the "Former user" label in the audit viewer | Legal O17 | [!] | Needs a decision before build; touches `audit` rule 14 |
| USR-8 | Declare `user.role_changed` and `SELF_ACTION` in root `backend/SPEC.md` §9 / §6.3 | — | [ ] | Spec text only |

## Adding a task

Next free ID is `USR-9`. Link the spec rule (`U-n`) or QA case it serves.
