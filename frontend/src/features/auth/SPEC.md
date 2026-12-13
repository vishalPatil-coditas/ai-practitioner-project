# Frontend feature: `auth`

**Status:** v1.0 · **Date:** 2026-12-12 · **Conforms to:** `backend/SPEC.md` (canonical API) and the frontend root spec (folder layout, shared modules). Binding decisions: D12, D15, D28, D32, D33, E15, N6.

## 1. Purpose

Everything about who the user is and whether the session may be used:

- the `/login` page (username + one "Password or PIN" field; the server knows the account type, so there is no mode toggle and no pre-login lookup, R12/F4),
- lockout and error messaging (D28),
- forced and voluntary credential change,
- logout and shift change on the shared gate device (E15),
- the **gate `LockScreen`** (auto-lock after the idle window from `/auth/me` `idleLockMinutes`, default 10 min; PIN re-entry),
- reacting to `session.locked` (the server then disconnects the socket; the client reconnects after unlock) / `session.revoked` and to `SESSION_LOCKED` / `UNAUTHENTICATED` / `CREDENTIAL_CHANGE_REQUIRED` errors from anywhere in the app,
- route guards (`RequireAuth`, `RequireRole`) and the post-login landing rule.

The frontend hides things by role for usability only. The server enforces RBAC (N6).

## 2. Requirements traced

| ID | Requirement | Where covered |
|---|---|---|
| D12 | Security uses individual accounts (username + PIN) on a shared device | LoginForm (single secret field), Logout, LockScreen "Sign out / switch user" |
| D15 | TA/Admin app-managed username/password, no SSO | LoginForm (single secret field) |
| D28 | 6-digit PIN; password 10+ chars; lockout 5 failures / 15 min; TA/Admin session 8 h; gate auto-lock 10 min idle; httpOnly cookie | Sections 7-8 (UX rules 3-6, 14-20) |
| E15 | Guard shift change mid-day, per-user attribution | Sign out on LockScreen and header; UX rule 12 |
| D32 | Offline: banner and blocked actions | LockScreen offline state (UX rule 19) |
| N6 | HTTPS, lockout, session timeout, server-side RBAC | Guards, session handlers |
| N12 | Gate usable by non-technical staff, large touch targets | PIN pad, 48 px minimum targets |
| S10 | One active Security session per device; new login supersedes | `session.revoked` reason `superseded` |
| S11 | Security session 12 h absolute | `UNAUTHENTICATED` handling |

## 3. Pages & routes

| Route | Roles | Page component | Notes |
|---|---|---|---|
| `/login` | public (redirects away when already signed in) | `pages/LoginPage.tsx` | Query params: `returnTo` (path to return to), `reason` (`expired` \| `revoked_*` \| `signed_out`) |
| (no route) forced change | signed-in TA/Admin with `mustChangeCredential=true` (Security accounts never have it, R12) | `components/ForceChangeCredential.tsx` | Full-screen blocker rendered by `RequireAuth`. The root route list is fixed, so there is no `/change-credential` route. |
| (no route) forbidden | signed-in, wrong role | `pages/ForbiddenPage.tsx` | Rendered in place by `RequireRole`; link to the role's home |
| (overlay) lock | Security on `/gate` | `components/LockScreen.tsx` | Mounted by `GateLayout` (`app/`) through the feature's public `index.ts` (F4) |

Landing rule after login: `security` goes to `/gate`; `ta` and `admin` go to `/dashboard`. `returnTo` is honoured only if the role may open that path (`/gate` for Security; everything except `/gate` for TA/Admin; `/admin/*` for Admin only). Otherwise the landing route is used.

## 4. Planned files

```
features/auth/
  index.ts                       public exports: RequireAuth, RequireRole, LockScreen, ForceChangeCredential,
                                 LockButton, ChangeCredentialDialog, UserMenu, IdleLockProvider, useSessionEvents
  pages/LoginPage.tsx
  pages/ForbiddenPage.tsx
  components/LoginForm.tsx
  components/PinPad.tsx
  components/LockoutNotice.tsx
  components/RequireAuth.tsx
  components/RequireRole.tsx
  components/ForceChangeCredential.tsx
  components/ChangeCredentialDialog.tsx
  components/ChangeCredentialForm.tsx
  components/LockScreen.tsx
  components/LockButton.tsx
  components/UserMenu.tsx
  components/IdleLockProvider.tsx
  api.ts                         authKeys (re-exports `['auth','me']`, owned by hooks/useAuth) + useLogin, useLogout, useLock, useUnlock, useActivityPing, useChangeCredential
  schemas.ts                     loginSchema, unlockSchema, changeCredentialSchema
  hooks/useSessionEvents.ts      handles session.locked / session.revoked
  hooks/useIdleLock.ts           idle timer, activity throttle
  hooks/useCountdown.ts          lockout countdown (mm:ss)
  messages.ts                    error-code to user-message map, revoke-reason messages
```

Shared pieces used (not owned here): `services/apiClient.ts`, `hooks/useAuth.ts`, `hooks/useLiveEvents.ts`, `types/enums.ts` (`Role`), `components/ui/*`, `ConfirmDialog`, `OfflineBanner`, `utils` (IST formatting).

## 5. Components

| Component | Props summary | Behaviour |
|---|---|---|
| `LoginPage` | none | Redirects to the landing route if already authenticated. Shows `LoginForm`, the `reason` banner and a static help line ("Five wrong attempts lock the account for 15 minutes."). |
| `LoginForm` | `onSuccess(user)` | RHF + Zod. Fields: username and a single "Password or PIN" field (`type=password`, `autocomplete=current-password`). No mode toggle, no `PinPad`, no account-type lookup (R12). Submit calls `useLogin` with `{username, secret}`. Disabled while pending or while a lockout countdown is active. Shows `LockoutNotice` on `ACCOUNT_LOCKED` and the remaining-attempts hint on `INVALID_CREDENTIALS`. |
| `PinPad` | `value, onChange, length=6, disabled, onComplete?` | 3x4 touch keypad (min 48 px keys), backspace, six masked dots. Physical keyboard digits also work. Used only inside `LockScreen` (the login form has no pad); calls `onComplete` at 6 digits. |
| `LockoutNotice` | `retryAfterSeconds: number` | "Account locked until 14:35 IST (mm:ss left). Wait, or ask an Admin to unlock it." The clock time is server-adjusted now + `retryAfterSeconds` (from `ACCOUNT_LOCKED` `details.retryAfterSeconds`, R12). Uses `useCountdown`; fires `onExpire` so the login form submit and the `LockScreen` keypad re-enable by themselves, with no reload and no tap (AUTH-Q8). |
| `RequireAuth` (lives here, re-exported by `app/guards`, FL3) | `children` | While `/auth/me` loads: full-page spinner. No session: redirect `/login?returnTo=<path>`. `mustChangeCredential` (TA/Admin): render `ForceChangeCredential` instead of children. `session.locked`: render children inside `LockScreen` only for Security. |
| `RequireRole` | `roles: Role[], children` | `admin` satisfies `ta` (role implication). Mismatch: render `ForbiddenPage`. |
| `ChangeCredentialForm` | `onDone, forced?: boolean` | TA/Admin password fields only (see section 7). Security cannot change their own PIN (Admin resets, R12). On success shows "Password changed. Other devices were signed out." (AUTH-Q2) and calls `onDone`. |
| `ForceChangeCredential` | none | TA/Admin only. Full-screen, no close, no navigation. Offers only "Sign out". |
| `ChangeCredentialDialog` | `open, onOpenChange` | Voluntary change, opened from `UserMenu`. TA/Admin only; never rendered for Security (R12). |
| `LockScreen` | none (reads `useAuth`) | Opaque full-screen overlay, `role="dialog" aria-modal`, focus trapped in the PIN pad, content underneath set `inert`. Shows display name, lock reason, PIN pad, "Unlock", "Sign out / switch user". |
| `LockButton` | none | Header button for Security: calls `useLock`, then shows `LockScreen`. |
| `UserMenu` | none | Shows display name and role badge. Items: Change password (TA/Admin only), Lock (Security only), Sign out. |
| `IdleLockProvider` | `children` | Wraps the gate layout (inside `GateLayout`). Owns idle detection (UX rules 14-16). |

## 6. Data / API usage

`authKeys = { me: ['auth','me'] }`. The `me` query is owned by the shared `hooks/useAuth.ts` (F4) so other features can read it without importing this feature. This feature owns the mutations and writes that key only through `setQueryData` / `invalidateQueries`.

| Hook | Backend endpoint | Cache effect | Notes |
|---|---|---|---|
| `useAuth().me` (shared) | `GET /auth/me` | key `['auth','me']`, `staleTime: Infinity`, refetched on window focus and after any auth mutation | Returns `user`, `session` and `idleLockMinutes` (R12). Works while locked. 401 means signed out. |
| `useLogin` | `POST /auth/login` `{username, secret}` | On success: `setQueryData(['auth','me'], {user, session})`, clear all other cached data, then navigate | Errors: `INVALID_CREDENTIALS` 401 (`details.attemptsRemaining`), `ACCOUNT_LOCKED` 423 (`details.retryAfterSeconds` plus `Retry-After` header), `ACCOUNT_DEACTIVATED` 403, `RATE_LIMITED` 429 |
| `useLogout` | `POST /auth/logout` (204) | `queryClient.clear()`, disconnect socket, navigate `/login?reason=signed_out`. Runs even when the request fails. | If the request fails because the device is offline, the client still clears local state, sets a non-sensitive `pendingLogout` flag and **retries the server logout once** when the device is back online (AUTH-Q11). The retry result is ignored; if it also fails the server session ends by TTL, and Security's 10-minute auto-lock covers a shared tablet (accepted risk). |
| `useLock` | `POST /auth/lock` (2xx) | Sets `me.session.locked = true` | Security only. Also the target of the client idle timer (R12). Idempotent: locking an already locked session returns 200 with no change (AUTH-Q9); the client treats any 2xx as success. |
| `useUnlock` | `POST /auth/unlock` `{secret}` (204; L4) | Sets `locked=false`, refetches `['auth','me']`, then `invalidateQueries()` for everything (socket reconnects and refetches the snapshot, root spec) | Errors: 401 `INVALID_CREDENTIALS` (`details.attemptsRemaining`), 423 `ACCOUNT_LOCKED` (`details.retryAfterSeconds`), 401 `UNAUTHENTICATED`. After unlock the socket reconnects and `server.hello` reports `locked:false`. |
| `useActivityPing` | `POST /auth/activity` (204) | none | Security only, at most one per 60 s. `SESSION_LOCKED` response sets `locked=true`. |
| `useChangeCredential` | `POST /auth/change-credential` `{currentSecret, newSecret}` (204; L4) | Refetch `['auth','me']` (clears `mustChangeCredential`) | TA/Admin only (the UI never calls it for Security). The server revokes **all other sessions** of the user and keeps the current one (AUTH-Q2). Errors: 401 `INVALID_CREDENTIALS` (wrong current), 422 `VALIDATION_ERROR`, 429 `RATE_LIMITED` (10/min/user, R6) |

**Live events consumed** (via `useSessionEvents`, which registers handlers through `useLiveEvents`; room `user:{userId}`):

| Event | Handling |
|---|---|
| `session.locked` `{reason: "idle" \| "manual"}` | Set `me.session.locked = true`; show `LockScreen` with a reason line. The server disconnects the socket right after emitting it; the client reconnects after unlock (`server.hello.locked`). Ignored for TA/Admin. |
| `session.revoked` `{reason}` | `queryClient.clear()`, disconnect, navigate `/login?reason=revoked_<reason>`. See messages in UX rule 10. Reasons include `role_changed` (an Admin changed the user's role, AUTH-Q14). |

**Global error handling (set up in `api.ts` via the QueryClient default `onError` / apiClient interceptor hook):**

| ApiError.code | Action |
|---|---|
| `UNAUTHENTICATED` | Treated as session end: clear cache, `/login?reason=expired&returnTo=<path>`. No other 401 code logs the user out. |
| `SESSION_LOCKED` | Set locked state; `LockScreen` appears; the failed action is not retried automatically. |
| `CREDENTIAL_CHANGE_REQUIRED` | Refetch `me`; `RequireAuth` then shows `ForceChangeCredential`. |

## 7. Forms & validation (Zod, mirrors backend)

| Schema | Field | Rule |
|---|---|---|
| `loginSchema` | `username` | trim, lowercase, `^[a-z0-9._-]{3,32}$` (same rule as the server, AUTH-Q3; the server lookup is case-insensitive) |
| | `secret` | non-empty (max 128), **not trimmed** (AUTH-Q12). No length or digit rule at login: the field takes a password or a PIN, and the 10-char rule is not enforced so the seeded Admin and older accounts can still sign in. |
| `unlockSchema` | `secret` | `^\d{6}$` |
| `changeCredentialSchema` (TA/Admin only) | `currentSecret` | non-empty (not trimmed) |
| | `newSecret` | length 10-128, not trimmed, must contain at least one non-space character, must differ from `currentSecret` (AUTH-Q12) |
| | `confirm` | equals `newSecret` (client-only field, not sent) |

Server `422` `details: [{path, message}]` is mapped onto the matching RHF fields. A `401 INVALID_CREDENTIALS` on change-credential becomes a field error on `currentSecret`, never a logout. No request body uses a field named `credential`: login `{username, secret}`, unlock `{secret}`, change-credential `{currentSecret, newSecret}` (L4). The credential is never written to storage, query cache, logs or URL; the form value is cleared on submit and on unmount.

## 8. UX rules

1. `/login` shows no data and no role hint before sign-in. Failed login uses one generic message for unknown user and wrong credential: "Incorrect username, password or PIN". When `details.attemptsRemaining` is a number it appends "N attempts left" (R12).
2. Submit is disabled and shows a spinner while pending. Enter submits. Double-submit is impossible.
3. On `ACCOUNT_LOCKED`: show `LockoutNotice` with the IST clock time (server-adjusted now + `details.retryAfterSeconds`) and a live countdown. Submit stays disabled until the countdown ends, then re-enables without a reload.
4. The 5-failure / 15-min policy is stated as static help text. When `INVALID_CREDENTIALS` carries `details.attemptsRemaining`, the form also shows "N attempts left" (R12). The count is never inferred client-side.
5. `ACCOUNT_DEACTIVATED`: "This account is deactivated. Contact an Admin."
6. `RATE_LIMITED` (429; login 20/min per IP, unlock 10/min per user, change-credential 10/min per user, R6): "Too many attempts. Wait a minute and try again." (uses `Retry-After` from `ApiError.retryAfterSec` when present). A 429 is **not** a failed attempt: the "N attempts left" hint is left unchanged and nothing is shown as a lockout.
7. Network failure or 5xx: "Can't reach the server. Check the connection and retry." Entered username is kept; the credential is cleared.
8. There is no PIN/password mode and nothing is remembered about the account type: the single "Password or PIN" field is sent as `secret` and the server decides (no user enumeration, R12).
9. When `/login` is opened already signed in, redirect to the landing route (no flash of the form).
10. `reason` banners: `expired` "Your session expired. Sign in again."; `signed_out` "You have been signed out."; `revoked_deactivated` "Your account was deactivated."; `revoked_admin_reset` "Your credential was reset by an Admin. Use the new one."; `revoked_superseded` "Another user signed in on this device."; `revoked_role_changed` "Your role was changed by an Admin. Sign in again." (AUTH-Q14); any other revoke reason: "Your session ended. Sign in again."
11. Logout clears all cached data (the query cache holds candidate PII) and disconnects the socket before the redirect. Back-navigation after logout shows `/login`, not stale data.
12. Shift change (E15): `LockScreen` and the user menu both offer "Sign out / switch user". The next guard logs in with their own PIN on the same device; the previous session is superseded server-side.
13. `RequireRole` renders `ForbiddenPage` for a wrong role (for example TA opening `/admin/users`) and never calls the data endpoints for that page. Nav items the role cannot open are not rendered.
14. Gate idle lock: the idle window is `idleLockMinutes` from `GET /auth/me` (R12; not from `GET /settings/public`), defaulting to 10 only if `/auth/me` has not loaded. The timer resets on `pointerdown`, `keydown`, `touchstart` and on every successful mutation (so QR scans, which are API calls, count as activity).
15. While active, `IdleLockProvider` sends `POST /auth/activity` at most once per 60 s. When the local timer expires it calls `POST /auth/lock` (R12) and shows `LockScreen` at once, even if that call fails. Locking early is safe.
16. TA/Admin have no idle lock. Their only time limit is the 8 h session (`UNAUTHENTICATED` handling). A Security session is bound to its `X-Device-Id` (format `^[A-Za-z0-9-]{8,64}$`, a UUID fits, R8): a request with a different id returns 401 `UNAUTHENTICATED` (R12, AUTH-Q1); the real session is not revoked server-side, so the legitimate device keeps working. TA/Admin do not need the header.
17. `LockScreen` covers the whole viewport, hides all gate data (underlying DOM `inert`, `aria-hidden`), cannot be dismissed with Esc or a click outside, and autofocuses the PIN pad. It also appears immediately after a page reload when `/auth/me` says `locked=true`, before any gate data is rendered.
18. Unlock: six digits auto-submit once; wrong PIN shows "Incorrect PIN" (plus "N attempts left" from `details.attemptsRemaining`) with a shake and clears the pad (it counts toward the 5-failure lockout). `ACCOUNT_LOCKED` shows `LockoutNotice` (from `details.retryAfterSeconds`) and disables the pad; only "Sign out" remains until the countdown ends, when the notice disappears and the **keypad re-enables by itself** with no tap or reload (AUTH-Q8). A `429` shows the rate-limit message of rule 6 without clearing the lock state. `UNAUTHENTICATED` goes to `/login?reason=expired`.
19. If the device is offline, `LockScreen` shows "No connection. Use the paper log." (D32, with `OfflineBanner`) and the pad stays usable but submits fail with the network message. Nothing is queued.
20. After a successful unlock the user lands exactly where they were (same route, same tab, same search text). All queries are invalidated and the socket resyncs, so the screen shows fresh data.
21. Voluntary and forced change forms (TA/Admin only) never show or log the credential; show/hide toggle for the password. The new password is 10-128 characters, is not trimmed (spaces count) and needs at least one non-space character (AUTH-Q12); the field error says "Use 10 to 128 characters". Success toast "Password changed. Other devices were signed out." (the server revokes the user's other sessions and keeps this one, AUTH-Q2). For the forced flow the app then renders the normal route with no reload.
22. All login and `LockScreen` controls are reachable by keyboard and have visible labels. PIN keys have `aria-label` ("digit 7", "delete").
23. **Logout while offline (AUTH-Q11).** "Sign out" always works locally: cache cleared, socket closed, redirect to `/login?reason=signed_out`. If the `POST /auth/logout` could not be sent, a `pendingLogout` flag is kept and the request is retried once when the device is back online; `LoginPage` waits for that single retry (or its failure) before treating an existing server session as "already signed in".
24. **Username rule (AUTH-Q3).** The login form validates `^[a-z0-9._-]{3,32}$` like the server (a wrong format at creation is a 422 in the admin feature); a server `401 INVALID_CREDENTIALS` for any wrongly formatted or unknown username shows the same generic message as a wrong secret.

## 9. Edge cases

- The server auto-locks while the guard is mid-scan: the in-flight request returns `423 SESSION_LOCKED`. `LockScreen` appears; the guard unlocks and repeats the scan (no automatic retry, avoiding a double action).
- `session.locked` arrives, then the server disconnects the socket (R12). `LockScreen` is already up and the client does not reconnect while locked. On unlock the socket reconnects, `server.hello` reports `locked:false`, and the snapshot is refetched. If a reconnect after a reload reports `locked:true`, `LockScreen` stays.
- Two tabs on one gate device: locking in one tab shows `LockScreen` in the other on its next `me` refetch, `session.locked` event or `SESSION_LOCKED` response.
- Logout in one tab, action in another: `UNAUTHENTICATED` sends the second tab to `/login`.
- Session expires (8 h / 12 h) while the app is open: the next request or the socket `connect_error: UNAUTHENTICATED` redirects with `reason=expired`.
- A user is deactivated while signed in: `session.revoked` sends them out within seconds.
- Admin resets a staff credential while that user is signed in (`user.credential_reset` makes auth revoke their sessions): revoked with `admin_reset`; after login `mustChangeCredential` forces a new password. A reset Security PIN has `mustChangeCredential=false`; the guard just signs in with the new PIN.
- An Admin changes the signed-in user's role: `session.revoked` with reason `role_changed` arrives, the user lands on `/login` with "Your role was changed by an Admin. Sign in again." and the UI shows the new role after the next login (AUTH-Q14).
- The user changes their password on one device while signed in on another: the other device receives `session.revoked` (or its next request returns `UNAUTHENTICATED`) and shows the generic "Your session ended. Sign in again."; the changing device stays signed in (AUTH-Q2).
- The user taps Sign out while offline: local state is cleared and the user sees `/login`; the server logout is retried once when the connection returns (AUTH-Q11).
- A stolen or copied cookie is used from another device id: those requests get 401 and the real session keeps working (AUTH-Q1).
- `returnTo` points at a route the role cannot open: ignored, landing route used.
- The browser autofills a saved password into the single field: accepted (no format rule at login). The unlock pad accepts digits only.
- Clock skew: lockout countdown uses `retryAfterSeconds` from the `ACCOUNT_LOCKED` response (server-relative, so skew does not matter), otherwise the `Retry-After` header.

## 10. Acceptance criteria

1. Given a TA with valid credentials, when they submit the form, then `POST /auth/login` is called, the cache holds the user, and they land on `/dashboard`.
2. Given a Security user entering their PIN in the single field, when they log in, then they land on `/gate` and every later request carries `X-Device-Id`.
3. Given a wrong password, when submitted, then a generic error shows and the form stays editable.
4. Given the backend returns `ACCOUNT_LOCKED` with `details.retryAfterSeconds` 900, when the form renders the error, then submit is disabled, the IST time and a countdown show, and submit re-enables at zero.
5. Given an unauthenticated user, when they open `/schedule`, then they go to `/login?returnTo=/schedule` and return to `/schedule` after login.
6. Given a TA, when they open `/admin/users`, then `ForbiddenPage` shows and no `/users` request is made.
7. Given a TA/Admin with `mustChangeCredential=true`, when the user signs in, then only the forced change screen is reachable until `POST /auth/change-credential` succeeds.
8. Given a Security session idle for `idleLockMinutes` (from `/auth/me`), when the timer fires, then `POST /auth/lock` is sent and `LockScreen` covers the screen with no gate data visible.
9. Given `LockScreen`, when the correct PIN is entered, then `POST /auth/unlock` returns 204, `LockScreen` closes, and the previous route and filters are intact.
10. Given `LockScreen`, when a wrong PIN is entered, then "Incorrect PIN" shows and the pad clears; after the fifth failure the lockout notice shows, the pad is disabled, and when the countdown reaches zero the pad re-enables by itself without a tap or reload.
11. Given a `session.locked` socket event, when received, then `LockScreen` shows within one render.
12. Given a `session.revoked` event with reason `deactivated`, when received, then the user is at `/login` with the deactivation message and the query cache is empty.
13. Given any request returns `SESSION_LOCKED`, when handled, then `LockScreen` appears and no retry is made.
14. Given a page reload while locked, when `/auth/me` returns `locked=true`, then `LockScreen` renders before any gate list.
15. Given a guard taps "Sign out / switch user" on `LockScreen`, when confirmed, then `/auth/logout` is called, the cache is cleared and `/login` shows the single-field form (no mode toggle).
16. Given a wrong `currentSecret` in change-credential, when the server returns 401 `INVALID_CREDENTIALS`, then the user stays signed in and the `currentSecret` field shows the error.
17. Given `INVALID_CREDENTIALS` with `details.attemptsRemaining: 2`, when rendered, then the form shows "2 attempts left"; with no `attemptsRemaining` it shows only the generic message.
18. Given a Security user, when they open the user menu, then there is no "Change password" item and `POST /auth/change-credential` is never called.
19. Given the login form, when inspected, then it has exactly one secret field labelled "Password or PIN" and no mode toggle.
20. Given `session.locked` then a socket disconnect, when the user unlocks, then the socket reconnects, `server.hello` has `locked:false` and the snapshot refetches.
21. Given a TA changes their password successfully, when the server returns 204, then the toast reads "Password changed. Other devices were signed out.", the current session stays signed in, and `POST /auth/change-credential` was sent with `newSecret` of 10-128 characters.
22. Given a new password of 9 characters, or 129 characters, or only spaces, when submitted, then the form shows a field error and sends no request; a 12-character password with inner spaces is accepted and sent untrimmed.
23. Given the device is offline, when the user taps Sign out, then local state is cleared and `/login` shows at once; when the device is back online, then `POST /auth/logout` is sent once and its result is ignored.
24. Given a `session.revoked` event with reason `role_changed`, when received, then the user is at `/login` with the role-changed message and an empty cache.
25. Given a 429 on login, when handled, then "Too many attempts. Wait a minute and try again." shows and the "N attempts left" hint is unchanged.
26. Given `POST /auth/lock` on an already locked session returns 200, when handled, then `LockScreen` stays up with no error.

## 11. Out of scope

SSO, "remember me", password reset by email or self-service forgot-password (Admin resets), MFA, showing other active sessions, session-expiry warnings, biometric or QR-badge login, the gate screens themselves (feature `gate`), the shared apiClient/socket internals, alert handling.

## 12. Contract gaps

1. Resolved: F4. `hooks/useAuth.ts` owns `['auth','me']`.
2. Resolved: F1/FL2. `useLiveEvents` lets features register `session.locked` / `session.revoked` handlers through its `handlers` option.
3. Resolved: R12/F4. Single "Password or PIN" field, login sends `{username, secret}`; no mode toggle, no login-mode endpoint.
4. Resolved: R12. `INVALID_CREDENTIALS` returns `details.attemptsRemaining`; `ACCOUNT_LOCKED` returns `details.retryAfterSeconds` plus `Retry-After`.
5. Resolved: R12. Security accounts have `mustChangeCredential=false` and cannot change their PIN; `/auth/change-credential` is TA/Admin only.
5a. Resolved: L4. Login `{username, secret}`, unlock `{secret}`, change-credential `{currentSecret, newSecret}`; no body uses `credential`.
5b. Resolved: FL3. `RequireAuth` lives in `features/auth` and renders `ForceChangeCredential`; `app/guards` re-exports it; `GateLayout` mounts `LockScreen`; there is no `OverlayHost`.
6. Resolved: AUTH-Q2. A successful credential change revokes all of the user's other sessions and keeps the current one; the UI says "Other devices were signed out".
7. `session.revoked` `reason` values are taken from `Session.revokedReason` (`logout|expired|deactivated|superseded|admin_reset`, plus `role_changed` from AUTH-Q14; backend must add it to the enum). The event payload type is not enumerated in section 7.2.
8. Resolved: R12. The client idle timer calls `POST /auth/lock`.
9. Resolved: AUTH-Q1/R8 (device mismatch is 401 `UNAUTHENTICATED`; header format `^[A-Za-z0-9-]{8,64}$`), AUTH-Q3 (username rule `^[a-z0-9._-]{3,32}$`; wrong format at login gets the generic 401), AUTH-Q5/R6 (429 is not a failed attempt), AUTH-Q8 (keypad re-enables after lockout), AUTH-Q9 (lock is idempotent), AUTH-Q11 (offline logout retried once online), AUTH-Q12 (new password 10-128, not trimmed, one non-space character), AUTH-Q14 (`role_changed` revoke banner).
