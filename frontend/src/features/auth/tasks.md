# auth (frontend): tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md): claim with `[~]`, mark `[x]` only after the verify command passed.

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd frontend && npm run typecheck && npm run lint && npm test` (plus `npm run test:e2e` with the app running)

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| FAUTH-1 | Login page: single "Password or PIN" field, attempts left, lockout time | F5 | [x] | `LoginPage.tsx`; Playwright Flow A |
| FAUTH-2 | Role landing (`security` → `/gate`, staff → `/dashboard`) and role guard | F5 | [x] | `app/App.tsx`, `App.test.tsx` |
| FAUTH-3 | Forced credential change for TA/Admin | F5 | [x] | `ChangeCredentialPage.tsx` (as a route; see FAUTH-6) |
| FAUTH-4 | Gate idle lock and PIN unlock, wrong-PIN message | F5/F11 | [x] | In `GatePage.tsx`; Playwright lock test |

## Open

| ID | Task | Spec AC | Depends on | Status | Notes |
|---|---|---|---|---|---|
| FAUTH-5 | `index.ts` public surface; move `LockScreen`, `PinPad`, `IdleLockProvider` out of `GatePage` | SPEC §4 | — | [ ] | Pure refactor; keep e2e green |
| FAUTH-6 | Replace `/change-credential` route with the `ForceChangeCredential` overlay | 7 | FAUTH-5 | [ ] | Root route list is fixed |
| FAUTH-7 | `ForbiddenPage` rendered in place by `RequireRole` | 6 | — | [ ] | Admin AC 17 relies on it |
| FAUTH-8 | `returnTo` after login, honoured only for paths the role may open | 5 | — | [ ] | |
| FAUTH-9 | `useSessionEvents`: revoke reasons → `/login?reason=…` with message, cache cleared | 12, 24 | — | [ ] | Includes `role_changed` banner |
| FAUTH-10 | `UserMenu` with `ChangeCredentialDialog` (TA/Admin), toast "Password changed. Other devices were signed out." | 18, 21, 22 | — | [ ] | |
| FAUTH-11 | Lockout countdown on login and lock screen re-enables at zero | 4, 10 | FAUTH-5 | [ ] | Verify current behaviour first |
| FAUTH-12 | Offline sign-out: clear local state now, send logout once back online | 23 | — | [ ] | |
| FAUTH-13 | Vitest for guards and Zod schemas | 19, 22 | FAUTH-6..8 | [ ] | |
| FAUTH-14 | Design review follow-ups (PR #7): move "Switch user" out of the keypad with a confirm; spec login copy; all seven reason banners incl. superseded; lock-screen offline and 429 states; show/hide toggle and spec password errors | review | — | [ ] | UX/UI review of design.html, 2026-12-15 |

## Adding a task

Next free ID is `FAUTH-15`. Reference the SPEC acceptance number.
