# auth: tasks

Companion to [plan.md](plan.md). Same rules as the root [task.md](../../../../task.md): claim with `[~]` before coding, mark `[x]` only after the verify command passed.

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- auth && npm run lint:deps`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| AUTH-1 | Login, logout, `/auth/me`, cookie sessions (sha256 token, supersede) | B7 | [x] | `auth.int-spec.ts` |
| AUTH-2 | Lockout after 5 failures for 15 min; unknown-user mirror (same shape and timing) | B7 | [x] | `auth.int-spec.ts` |
| AUTH-3 | Security idle lock, manual lock, unlock with PIN | B7 | [x] | `auth.int-spec.ts`; Playwright lock test |
| AUTH-4 | Global default-deny `SessionGuard` wired in `AppModule` | B7 | [x] | `routes.e2e-spec.ts` |
| AUTH-5 | Device binding + `auth.device_mismatch` audit (PD4) | B7 | [x] | `auth.int-spec.ts` |
| AUTH-6 | Change credential (TA/Admin), revoke other sessions | B7 | [x] | `auth.int-spec.ts` |
| AUTH-7 | Revocation listeners: reset, deactivate, role change (PD3) | B7 | [x] | `auth.int-spec.ts` |
| AUTH-8 | 7-day session purge housekeeping task | B7 | [x] | `auth.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| AUTH-9 | Add the auth-facing `UsersService` methods to root `backend/SPEC.md` §1.2 | — | [ ] | Spec text only (SPEC §11) |
| AUTH-10 | Production check: real boot with `COOKIE_SECURE=true` over HTTPS | servers | [!] | Blocked on hosting (RELEASE_CHECKLIST §3) |

## Adding a task

Add a row under **Open** with the next free `AUTH-n` ID, the spec rule or requirement it serves, and its dependencies. Move it to **Done** with evidence (test file, commit) when verified.
