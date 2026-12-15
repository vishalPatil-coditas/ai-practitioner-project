# auth (frontend): feature plan

**Contract:** [SPEC.md](SPEC.md) · **Design:** [design.html](design.html) · **Work items:** [tasks.md](tasks.md)
**QA suite:** [backend auth test-cases](../../../../backend/src/modules/auth/test-cases.md) (covers `/login`, the forced-change screen, the gate LockScreen and the user menu, UI and API)
**Backend:** [auth module](../../../../backend/src/modules/auth/plan.md) · **Global plan:** [plan.md](../../../../plan.md) task F5
**Status:** Basic version built (F5, 2026-12-13). The spec's component split, ForbiddenPage, returnTo and revoke messages are not built yet.

## 1. Scope

The `/login` page (one "Password or PIN" field, no mode toggle), lockout messages, forced and voluntary credential change, logout and shift change on the shared gate tablet, the gate LockScreen and idle lock, reactions to `session.locked` / `session.revoked`, and the route guards.

## 2. Spec versus build

| Spec (§3–§5) | Built today | Gap |
|---|---|---|
| `pages/LoginPage.tsx` with `LoginForm`, `LockoutNotice`, countdown | `LoginPage.tsx` (one file) shows attempts left and the retry-after time | Split into components; check the live countdown (AC 4) |
| Forced change: full-screen `ForceChangeCredential` rendered by `RequireAuth`, **no route** | `/change-credential` route plus a redirect in `app/App.tsx` | Deviation from the fixed route list (SPEC §3). Move to the blocker overlay |
| `ForbiddenPage` rendered in place by `RequireRole` | `RequireRole` redirects to the role's home | Missing (AC 6, 17 in admin) |
| `returnTo` after login | Not handled | Missing (AC 5) |
| `LockScreen`, `PinPad`, `IdleLockProvider` in this feature, mounted by `GateLayout` | Lock overlay and idle timer live inside `features/gate/GatePage.tsx` | Move into auth, export via `index.ts` |
| `useSessionEvents`: revoke reasons → `/login?reason=…` with message | `services/live.ts` clears the session on `session.revoked`; no reason message | Missing (AC 12, 24) |
| `UserMenu` with `ChangeCredentialDialog` (TA/Admin only) | Not built; change only via the forced route | Missing (AC 18, 21) |
| `messages.ts` error-code map | Inline strings | Consolidate |

## 3. Approach for the remaining work

1. Create `features/auth/index.ts` as the public surface (SPEC §4) and move the lock screen and idle timer out of `GatePage` without changing behaviour. The existing Playwright lock tests must stay green.
2. Replace the `/change-credential` route with the `ForceChangeCredential` overlay, and add `ForbiddenPage` and `returnTo` to the guards in `app/`.
3. Add `useSessionEvents` with the revoke-reason messages, and `UserMenu` with `ChangeCredentialDialog`.
4. Add Vitest tests for the guards and the schemas (`loginSchema`, `changeCredentialSchema`: 10–128 chars, untrimmed, at least one non-space).

Design for each state is in [design.html](design.html). UX review it before building.

## 4. Rules that must not regress

- One secret field labelled "Password or PIN"; no pre-login lookup.
- Security never sees "Change password".
- Secrets are never trimmed or stored. Nothing is put in `localStorage` except the device id.
- Lock screen: gate data is removed from the DOM and the page is `inert`. Unlock restores the route and search text.

## 5. Verify

`cd frontend && npm run typecheck && npm run lint && npm test && npm run test:e2e -- flow-a` (the app must be running for e2e). Then run the `ui-reviewer` and `ux-reviewer` agents.
