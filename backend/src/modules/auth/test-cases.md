# auth — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (`/login`, forced-change screen, gate LockScreen, user menu) and API.
**Sources:** `backend/src/modules/auth/SPEC.md` (rules `A-n` = its §5, edge cases `EC-n` = its §8, acceptance `AC-A-n` = its §9), `frontend/src/features/auth/SPEC.md` (UX rules `UX n` = its §8, frontend edge cases `FE-EC`, acceptance `AC-F-n` = its §10), `backend/SPEC.md` §6.1/§6.3/§6.8 and `backend/test/SPEC.md` (§4.2, R1, R12, L4, L10), and `product-decisions.md` (global rules R1-R12, decisions `AUTH-Q1`..`AUTH-Q14` and the auth-relevant GATE-Q10, USERS-Q5/Q10, REALTIME-Q1/Q11, AUDIT-Q10), which are final and override earlier wording. Backend rules added by the decisions: A-19 (role change), A-20 (rate limits), A-21 (CSRF); acceptance AC-A-22..30; edge cases EC-18..23.
Developers already cover the same rules with unit and integration tests (frozen clock, atomic-counter races, guard matrix). This file is what QA does by hand, with real devices, real roles and real mistakes.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `A-4` = backend rule, `EC-3` = backend edge case, `AC-A-3` = backend acceptance, `UX 3` / `AC-F-4` = frontend rule / acceptance, `D28` etc. = requirement ID.

---

## 0. How to test auth

### 0.1 What auth is (in tester words)
Auth is the front door of the whole app. It decides **who you are** (login with username plus one "Password or PIN" field), **whether your session may be used right now**, and **what happens when it must not be**. There are three roles:
* **Security** (guard): 6-digit PIN, bound to one **device**, 12 h hard limit, auto-locks after **10 min idle** and needs the PIN again (LockScreen).
* **TA** (recruiter) and **Admin**: password of 10+ characters, 8 h hard limit, no idle lock. A new or reset account is **forced to change its password** before doing anything else.
* **Lockout:** 5 wrong credentials in a row lock the account for 15 min (an Admin can unlock). Wrong PIN on the LockScreen and wrong current password in "change password" count too.
* A new guard login on the same device **supersedes** (kicks out) the previous guard's session.
* **No separate UI** for the session sweeper (30 s background job: idle lock, expiry), the lockout counter or the audit rows. Test these through their visible effects: LockScreen, `/auth/me`, 401/423 responses, Admin audit feed, Admin Users screen (lock state, unlock, reset, deactivate), WebSocket frames in DevTools. Where the spec's time is too long for a manual run, ask the developer for a **test environment with short values** (see 0.4).

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| Security guards **A**, **B**, **C** (PIN login) | shift change, supersede, lockout (use C for destructive lockout runs) |
| **TA** accounts `ta1`, `ta2`, and a fresh `ta-new` (never logged in, `mustChangeCredential=true`) | normal flow, two-session tests, forced change |
| **Admin** accounts `admin1` (your safe account) and `admin2` | role tests, unlock/reset/deactivate; never lock out the last Admin |
| A deactivated TA `ta-off` and a throwaway TA `ta-lock` | deactivated login, lockout runs |
| **Device 1** = tablet (or Chrome profile 1), **Device 2** = second tablet or second Chrome profile | `X-Device-Id` is stored per browser; a second profile = a second device |
| Mailpit | not needed for auth (no reset-by-email); keep it open to confirm no auth email is ever sent |

### 0.3 Tools
* UI: Chrome (Android tablet), Safari (iPad, also as installed home-screen app), Edge. DevTools: Network (throttle, offline, request blocking, WS frames), Application (cookies, local/session storage).
* API: Postman/Bruno with a **cookie jar**. Base path `/api/v1`. Every mutation (incl. login) needs `Origin` = the app origin and `X-Requested-With: ivm`. Security calls need `X-Device-Id` (`^[A-Za-z0-9-]{8,64}$`, R8). Use a different jar per actor. Postman Runner or a small script for parallel calls.
* Admin screens: Users (lock state, Unlock, Reset credential, Deactivate, change role) and the audit feed.

### 0.4 Time and settings (QA cannot freeze the clock)
* Real values: idle lock 10 min, login lock 15 min, TA/Admin session 8 h, Security session 12 h, sweeper 30 s, IP throttle 20 login requests/min. These are **server environment settings, not Admin screen settings** (idle minutes arrive via `GET /auth/me`).
* Ask the developer to run the QA environment with short values for the long tests: idle lock 1-2 min (`GATE_IDLE_LOCK_MINUTES`), lockout 1 min (`LOGIN_LOCK_MINUTES`), and to **set `Session.expiresAt` of a named session to "now + 1 min"** (or to the past) to test TTL. On QA/staging only (never production) these come as the R11 presets (idle lock 1 min, short session TTL, `qa:set-clock` to move IST time forward). Re-run the P1 lockout and idle cases once with the real values before release.
* Worst-case server idle-lock latency is about 10 min 30 s (client timer normally locks at once). Allow for that.
* **Rate-limit warning:** the login IP throttle (20/min/IP) is per IP. Run TC-AUTH-030 alone, when no other tester shares your office IP/NAT. Other limits (R6): unlock and change-credential 10/min/user, other auth routes 300/min/user (TC-AUTH-032, 152).
* All displayed times are IST. Set the tablet to another timezone and a clock 5 min wrong once (TC-AUTH-228).

### 0.5 Standard test data (create before each run)
| Code | State | How to get it |
|---|---|---|
| `SEC-A`, `SEC-B`, `SEC-C` | Security users, active, PIN = the generated `initialCredential` from the Admin create/reset response (never `123456`) | Admin creates; note PIN, shown only once |
| `TA-1`, `TA-2`, `ADM-1`, `ADM-2` | active, password changed from initial, `mustChangeCredential=false` | Admin creates, first login, change password |
| `TA-NEW` | active, `mustChangeCredential=true` | Admin creates, do not log in |
| `TA-OFF` | `active=false` | Admin deactivates a TA |
| `TA-LOCK`, `SEC-LOCK` | throwaway accounts for lockout runs | Admin creates; unlock via Admin after use |
| `NOBODY` | username that does not exist (`nobody.zz9`) | — |
| `DEV-1`, `DEV-2` | valid device ids: `qa-device-0001`, `qa-device-0002` (8-64 chars) | Postman header |
| Cookie jars | `jar-secA`, `jar-secB`, `jar-ta1`, `jar-adm1` | Postman |

Boundary values to keep at hand:
| Field | Values |
|---|---|
| `secret` (login) | empty, 1, 6, 10, 128, 129 chars |
| Username (rule `^[a-z0-9._-]{3,32}$`, same in UI and server; at login a wrong format is just a wrong login) | 2, 3, 32, 33 chars; uppercase; spaces; `@` |
| New password (change-credential) | 9, 10, 128, 129 chars; 10 spaces; spaces plus one letter; equal to current |
| PIN (unlock pad) | 5, 6, 7 digits |
| `X-Device-Id` | 7, 8, 64, 65 chars; with `_`, space, uuid form |
| Counters | attempts 0-5, lock 15 min, idle 10 min, TTL 8 h / 12 h, activity ping 1 per 60 s |

Keep a note of each session's cookie value (for replay tests) and the time of each step.

### 0.6 Role matrix for every auth route (run in TC-AUTH-180; all with CSRF headers)
| Route | No session | Admin | TA | Security |
|---|---|---|---|---|
| `POST /auth/login` | public (200 / 401 / 403 / 423 / 429 by credentials) | n/a | n/a | n/a (needs `X-Device-Id`) |
| `POST /auth/logout` | 401 `UNAUTHENTICATED` | 204 | 204 | 204 (also when locked) |
| `GET /auth/me` | 401 | 200 | 200 | 200 (also when locked) |
| `POST /auth/lock` | 401 | 403 `FORBIDDEN` | 403 | 204 (200 no-op when already locked) |
| `POST /auth/unlock` | 401 | 403 | 403 | 204 / 401 wrong PIN |
| `POST /auth/activity` | 401 | 403 | 403 | 204 (423 when locked) |
| `POST /auth/change-credential` | 401 | 204 / 401 / 422 | 204 / 401 / 422 | 403 `FORBIDDEN` always |

State gates (run in TC-AUTH-101 and TC-AUTH-151):
| Session state | Allowed routes | Everything else |
|---|---|---|
| Security **locked** | `/auth/unlock`, `/auth/lock` (idempotent), `/auth/logout`, `/auth/me` | 423 `SESSION_LOCKED` |
| TA/Admin **must change credential** | `/auth/change-credential`, `/auth/me`, `/auth/logout` | 403 `CREDENTIAL_CHANGE_REQUIRED` |

---

## 1. Login

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-001 | UI | P1 | + | Given `SEC-A` on Device 1. Open `/login`, type username and the 6-digit PIN in the single field, press Enter | Form has exactly **one** secret field labelled "Password or PIN" (masked, no mode toggle, no pin pad). Lands on `/gate`. DevTools: every later request carries `X-Device-Id` | AC-A-1, AC-F-2, AC-F-19, UX 8 |
| TC-AUTH-002 | API | P1 | + | `POST /auth/login` `{username:"<SEC-A>", secret:"<PIN>"}` with `X-Device-Id: qa-device-0001` | 200 `{data:{user{id,username,displayName,role:"security",mustChangeCredential:false}, session{expiresAt, idleLockMinutes:10}}}`. `expiresAt` about now + 12 h with `+05:30` offset. `Set-Cookie: ivm_sid=...; HttpOnly; Secure; SameSite=Strict; Path=/; Expires=<expiresAt>` (`Secure` may be absent only on a local http build). `Cache-Control: no-store`. Body contains no hash, token or failure counters | AC-A-1, A-5 |
| TC-AUTH-003 | UI+API | P1 | + | Login as `TA-1`, then as `ADM-1` (UI and API) | Both land on `/dashboard`. API: `expiresAt` about now + 8 h, `idleLockMinutes: null`. No `X-Device-Id` needed | AC-A-2, AC-F-1, UX landing rule, D28 |
| TC-AUTH-004 | API | P2 | + | Username variants for `TA-1`: `" TA-1 "`, uppercase, mixed case | All log in (username is trimmed and lowercased) | §4 login |
| TC-AUTH-005 | API | P1 | B | Login body `secret`: empty, missing, null, number `123456`, 1 char wrong, 128 chars wrong, 129 chars | Empty/missing/null/number/129 chars: 422 `VALIDATION_ERROR` (`details[]`). 1 and 128 chars wrong: **401** `INVALID_CREDENTIALS` (no format check at login, so a short secret is never "invalid format") | §4 login, A-1 |
| TC-AUTH-006 | API | P1 | - | Login with unexpected shape: extra fields (`mode`, `role:"admin"`, `mustChangeCredential:false`), old field `credential`, array body, malformed JSON, wrong content-type | Unknown fields and `credential` -> 422; malformed JSON -> 400 `MALFORMED_REQUEST`. No session, no cookie, no 500, no stack trace | AC-A-1, L4, §4 strict |
| TC-AUTH-007 | UI | P2 | B | UI username rule: type 2, 3, 32, 33 characters, `A.B`, `a b`, `a@b`, empty; empty secret | UI blocks invalid username/empty secret with an inline message and sends **no request**; 3 and 32 chars accepted by the form; uppercase accepted (lowercased). The API applies no format check at login: a 2/33-char or illegal-char username gets the same 401 as any wrong login (TC-AUTH-046) | §7 loginSchema, UX 2, AUTH-Q3 |
| TC-AUTH-008 | UI | P1 | + | Throttle to slow 3G. Submit login, then press Enter/click again while pending | Spinner on the button, fields and button disabled, **one** `POST /auth/login` in Network. Enter submits | UX 2 |
| TC-AUTH-009 | API | P1 | - | Security login with a **correct** PIN and **no** `X-Device-Id` | 400 `DEVICE_ID_REQUIRED`; no `Set-Cookie`; no session (a following `/auth/me` is 401). With a **wrong** PIN and no header: 401 `INVALID_CREDENTIALS` (credential is checked first) | AC-A-7, A-3 (e) |
| TC-AUTH-010 | API | P2 | B | Security login with `X-Device-Id`: 7, 8, 64, 65 chars; with `_`, a space, a dot; uuid with dashes | 8-64 chars of `A-Za-z0-9-` (uuid form fine) -> 200. 7 / 65 / illegal chars -> 400 `DEVICE_ID_REQUIRED`. Format is `^[A-Za-z0-9-]{8,64}$` (a 36-char UUID fits) | A-7, R8, AUTH-Q1 |
| TC-AUTH-011 | API | P2 | + | TA login without `X-Device-Id`; with a valid one; with a malformed one (3 chars, `_`) | Without: 200. Valid: 200 and the device id shows on that login's audit row. Malformed (3 chars, `_`): **ignored**, 200, no 400, and no device id on the audit row | A-7, R8, AC-A-29, EC-15 |
| TC-AUTH-012 | UI+API | P1 | - | Login as `TA-OFF` with the **correct** password; again with a **wrong** password | Correct: 403 `ACCOUNT_DEACTIVATED`, UI "This account is deactivated. Contact an Admin.", no session. Wrong: **401** `INVALID_CREDENTIALS` (never reveals deactivated before the credential is right) | AC-A-6, UX 5, A-3 (d) |
| TC-AUTH-013 | UI | P2 | + | Already signed in as `TA-1`: open `/login` directly, and press browser Back after login | Redirected to `/dashboard` with **no flash** of the login form; Back from the landing page does not show the form again | UX 9 |
| TC-AUTH-014 | UI | P1 | + | Signed out. Open `/schedule`, then `/gate`, then `/admin/users` (one by one, each as a separate run). Log in with a role allowed there | `/login?returnTo=<path>`; after login return to the path **only if the role may open it**: TA -> `/schedule` yes; Security -> `/schedule` no, lands on `/gate`; TA -> `/gate` or `/admin/users` no, lands on `/dashboard`; Admin -> `/admin/users` yes | AC-F-5, §3 landing rule |
| TC-AUTH-015 | UI | P1 | S | `/login?returnTo=https://evil.example`, `//evil.example`, `javascript:alert(1)`, `/%2F%2Fevil.example`; then log in | Only internal paths are honoured (spec: `returnTo` is a path); never leaves the site, never runs script. Lands on the role's landing route | §3, UX landing |
| TC-AUTH-016 | UI | P1 | S | After login look in DevTools: Network, URL bar, Application -> local/session storage, `document.cookie` | Secret is only in the one request body. Not in URL, storage or console. `ivm_sid` is **not** visible in `document.cookie` (HttpOnly). Only the device id is in storage. Secret field cleared on submit and when leaving the page | §7, A-5, UX 8 |
| TC-AUTH-017 | UI | P2 | X | Secrets with spaces at start/end, unicode (`pässwörd`), emoji, 128 chars; change a TA password to such a value, then log in | Round-trips exactly as typed; no 500. Secrets are **never trimmed**: a password with leading/trailing spaces logs in only when typed with those spaces | §4 login, A-1, AUTH-Q12 |
| TC-AUTH-018 | API | P2 | S | Login while presenting a stale/garbage `ivm_sid` cookie, and while presenting a valid cookie of another user | Login still works; a **new** cookie value is issued (no session fixation: value differs from any presented one); a valid presented session is revoked `superseded` (see TC-AUTH-084) | A-5 |
| TC-AUTH-019 | UI | P3 | X | Browser password manager autofill of the single field; keyboard only (Tab order, Enter); screen reader labels | Autofilled password accepted (no format rule at login); `autocomplete=current-password`; every control reachable by keyboard with visible labels | FE-EC autofill, UX 22 |

---

## 2. Failures and lockout

Use `TA-LOCK` / `SEC-LOCK` for these. After each run ask Admin to unlock (Users screen), or wait for the (short) lock.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-020 | UI+API | P1 | - | Five wrong secrets in a row on a fresh `TA-LOCK` | Each 401 `INVALID_CREDENTIALS` with `details.attemptsRemaining` **4, 3, 2, 1, 0**. UI: "Incorrect username, password or PIN" plus "N attempts left"; count taken from the server, form stays editable. Static help line "Five wrong attempts lock the account for 15 minutes." visible | AC-A-3, AC-F-3, AC-F-17, UX 1, 4 |
| TC-AUTH-021 | UI+API | P1 | - | Directly after TC-020 send the **correct** credential, then three more attempts (wrong, correct, wrong) | Every call 423 `ACCOUNT_LOCKED` with `details.lockedUntil`, `details.retryAfterSeconds` (at most 900) and header `Retry-After` (same number). **No** session/cookie. `lockedUntil` does **not** move later with the extra attempts | AC-A-3, A-3 (b), A-4, EC-3 |
| TC-AUTH-022 | UI | P1 | + | While locked, watch the login form; reload the page and submit again | `LockoutNotice`: "Account locked until HH:MM IST (mm:ss left)", live countdown, submit disabled; at zero the form re-enables **without reload**. After a reload the form is enabled, but a submit returns 423 again and shows the notice with the remaining time | AC-F-4, UX 3 |
| TC-AUTH-023 | UI+API | P1 | + | After the lock has expired (wait 15 min, or short test value) log in with the correct credential | 200. Next wrong attempts show `attemptsRemaining` starting again at 4 (counter reset) | AC-A-3, A-4 |
| TC-AUTH-024 | API | P1 | + | Four wrong, then one correct login, then wrong attempts again | Correct login resets the counter: it takes **five** new wrong attempts to lock (`attemptsRemaining` 4, 3, 2, 1, 0 again) | AC-A-4, A-4 |
| TC-AUTH-025 | API | P1 | B | Lock the account. Wait for expiry. Send **one** wrong attempt | 401 with `attemptsRemaining: 4` (starts again at 1 failure, not an instant re-lock). Wrong attempts made **during** the lock did not extend it or add to the count | A-4 |
| TC-AUTH-026 | API | P1 | C | Fresh `TA-LOCK`. Fire 10 wrong logins **in parallel** (Postman Runner, no delay), then send the correct credential | Counter is never undercounted: account ends locked; no response shows `attemptsRemaining` above 4; at most five 401s, the rest 423; correct credential afterwards -> 423. Repeat 5 times | AC-A-3, EC-4, A-4 |
| TC-AUTH-027 | UI | P1 | + | Admin opens Users, finds the locked account (lock state/"locked until"), clicks Unlock | Account can log in at once with the correct credential; Users list shows no lock; `attemptsRemaining` restarts at 4 on the next wrong try | A-4 (admin unlock, `users`) |
| TC-AUTH-028 | UI+API | P1 | + | Failures from different doors add up. TA: 3 wrong logins + 2 wrong `currentSecret` in change-credential. Security: `SEC-LOCK` signed in, lock screen, 2 wrong PINs, sign out, 3 wrong logins | 5th failure of any mix locks the account: later login -> 423, also on the other door. Audit `auth.login_failed` `meta.via` shows `login`, `unlock`, `change_credential` | A-4, A-16 |
| TC-AUTH-029 | UI+API | P1 | S | Lockout scope: lock `TA-LOCK` from Device 2/another IP, log in as `TA-LOCK` from Device 1; and log in as `TA-1` from the same IP | Lock follows the **account**, not the device: Device 1 also gets 423. Other accounts on the same IP/device are unaffected. A "nuisance lock" of a real user is possible: note it for the risk list | A-4, D28 |
| TC-AUTH-030 | API | P1 | S | Run alone. 21 login requests from one IP in one minute (any usernames), then wait a minute and log in | The **21st** is 429 `RATE_LIMITED` with `Retry-After`. UI shows "Too many attempts. Wait a minute and try again." After the window the login works. Normal use never throttled. The 429 does not change `failedAttempts` and is not audited. Limits of other auth routes: TC-AUTH-032, 152 | AC-A-21, UX 6, A-20, R6, AUTH-Q5 |
| TC-AUTH-032 | API | P2 | B | Run alone. With one valid session send 301 `GET /auth/me` in one minute; in another minute send 11 `POST /auth/unlock` with the **correct** PIN on a not-locked `SEC-A` session | `me`: the 301st is 429 `RATE_LIMITED` with `Retry-After` (default 300/min/user). `unlock`: the 11th is 429 (10/min/user). A 429 never changes `failedAttempts` and writes no audit row | A-20, R6, AUTH-Q5 |
| TC-AUTH-031 | UI | P2 | - | Block the network (DevTools Offline), then use request blocking/mocking (ask dev for a 500) on `/auth/login` and submit | "Can't reach the server. Check the connection and retry."; entered **username kept, secret cleared**; no lock-count shown; no stuck spinner | UX 7 |

---

## 3. User enumeration and error hygiene

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-040 | API | P1 | S | Same wrong secret for a known user (`TA-1`) and for `NOBODY`. Diff status, headers, body keys, `message`, `details` | Identical: 401 `INVALID_CREDENTIALS`, same `error` shape, both have `details.attemptsRemaining`. Only `requestId` differs | AC-A-5, EC-2, L10 |
| TC-AUTH-041 | API | P1 | S | Five wrong attempts on `NOBODY`, then a sixth | `attemptsRemaining` goes 4, 3, 2, 1, 0 exactly like a real user, then 423 `ACCOUNT_LOCKED` with `lockedUntil`, `retryAfterSeconds`, `Retry-After`. Expires after the same window. Audit rows for these contain **no username** | AC-A-5, A-3 (a), A-16 |
| TC-AUTH-042 | API | P2 | S | Timing: 30 wrong logins for a known user and 30 for unknown names (use different names to avoid the lock; Postman console timings; median and spread) | Response times comparable (both dominated by one password check); no consistent gap that tells the two apart. **Pass:** the median response time of unknown usernames is within **20 %** of the known-user median over 30 attempts each | A-2, EC-2, L10, AUTH-Q6 |
| TC-AUTH-046 | API | P1 | S | Login with badly formatted usernames: `ab` (2 chars), 33 chars, `a@b.c`, `a b`, `A..B!`; any secret. Compare body with a wrong login for a known user | Always 401 `INVALID_CREDENTIALS` with the same body keys and `details.attemptsRemaining` (counter per username); **never** 422 and no hint about the username format. Empty or whitespace-only username -> 422 `VALIDATION_ERROR`. (At user **creation** a wrong format is 422: see users cases) | A-3, AC-A-24, EC-19, AUTH-Q3 |
| TC-AUTH-043 | API | P1 | S | State probing: locked known user with a **wrong** secret; deactivated user with a wrong secret; deactivated user with the right secret | Locked known user -> 423 even for a wrong secret (lock checked before credential). Deactivated + wrong -> 401. Deactivated + right -> 403 `ACCOUNT_DEACTIVATED` | A-3 (b)(d), AC-A-6 |
| TC-AUTH-044 | UI | P2 | S | Open `/login` signed out, type a real and a fake username, watch Network and page | No request while typing (no account-type lookup); no role hint, no "user not found" text; no data before sign-in | UX 1, UX 8 |
| TC-AUTH-045 | API | P1 | S | Collect every error body of this module (401, 403, 422, 423, 429, 400, malformed input) and search for: hash, token, cookie value, secret you sent, stack trace, SQL, other users' names, `failedAttempts`, email, phone | None present. `error` has only `code`, `message`, `details` (documented keys), `requestId` | A-18, root §6.1 |

---

## 4. Session, cookie, expiry, device binding

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-060 | UI | P1 | S | After login inspect cookie `ivm_sid` (Application -> Cookies) and the value | `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` over https, expiry equals `session.expiresAt`. Value is an opaque random string (about 43 chars `A-Za-z0-9_-`), not a JWT, not the username/id | A-5, AC-A-1, D28 |
| TC-AUTH-061 | API | P1 | - | `GET /auth/me` with: no cookie; `ivm_sid=abc`; random 43-char value; a real cookie with one char changed; truncated; empty value | All 401 `UNAUTHENTICATED`, identical body, no 500 | EC-1, A-8 (1) |
| TC-AUTH-062 | API | P1 | S | Log in, copy the cookie, log out (or be superseded/deactivated), replay the **old** cookie on `/auth/me` and on a business route | 401 `UNAUTHENTICATED` every time. A revoked cookie is never usable again | A-8 (1), A-13 |
| TC-AUTH-063 | API | P1 | B | TA session TTL. Ask dev to set that session's `expiresAt` to now + 1 min. Keep using it (also send requests every 20 s while waiting) | Activity does **not** extend it (absolute, not sliding). After expiry next call 401 `UNAUTHENTICATED`; the UI goes to `/login?reason=expired&returnTo=<path>` with "Your session expired. Sign in again."; within 30 s the audit feed has `auth.session_revoked`, actor system, `meta.reason` = expired | AC-A-17, A-17, UX 10, D28 |
| TC-AUTH-064 | API | P1 | B | Security session TTL. Same as TC-063 for `SEC-A`; also confirm a freshly created Security session reports about 12 h and a TA session about 8 h | Same behaviour; hard limit holds even when the guard is active. Live socket gets `connect_error: UNAUTHENTICATED`/redirect with `reason=expired` | AC-A-17, S11, FE-EC |
| TC-AUTH-065 | API | P1 | S | Device binding with `SEC-A` logged in on `qa-device-0001`: call `/auth/me` and `/gate/snapshot` with (a) same id, (b) different valid id, (c) no header, (d) malformed id | (a) 200. (b) **401 `UNAUTHENTICATED`** (never 403; the real session stays valid). (c) and (d) 400 `DEVICE_ID_REQUIRED`. Applies to **every** route; order on each request: 401 session, then 400 device, then 403 role | AC-A-18, A-7, EC-8, R1, AUTH-Q1, GATE-Q10 |
| TC-AUTH-066 | UI | P1 | S | Stolen cookie: log in as `SEC-A` on Device 1. In Device 2's browser set the same `ivm_sid` value by hand (DevTools) and open `/gate` | Device 2 is refused (401, redirect `/login?reason=expired`); no gate data. Device 1 **stays signed in** (the real session is not revoked), and the audit feed shows one `auth.device_mismatch` row (see TC-AUTH-072) | EC-8, UX 16, AUTH-Q10 |
| TC-AUTH-067 | UI | P2 | S | On the gate, clear local storage (new device id) while signed in, then act; log out/in again and check the id | After the id changes the old session is refused (401) and the guard must log in again. Device id is **not** regenerated by logout/login (see gate TC-G-174) | A-7, FE gate UX 24 |
| TC-AUTH-068 | API | P2 | + | TA/Admin: use the same session with no `X-Device-Id`, with id 1, then with id 2 | All 200 (no binding for staff); audit rows record a valid id when sent. A malformed id (`x_y`) is ignored: 200, no 400/401 | A-7, R8, AC-A-29 |
| TC-AUTH-069 | UI+API | P2 | + | Two **staff** sessions of `TA-1` (two browsers) and **one** `SEC-A` on Device 1 + one `SEC-A` on Device 2 | All four stay valid at the same time (supersede is only same Security user/other user on the **same device**) | EC-7, A-6 |
| TC-AUTH-070 | UI+API | P1 | + | `TA-1` signed in. Admin changes the role to Admin (then back, and Admin -> TA with `ADM-2`). Call an admin route with the old cookie; watch the browser of the affected user | The user's sessions are **revoked** at the role change: old cookie -> 401 `UNAUTHENTICATED`, the open browser goes to `/login` (generic "Your session ended. Sign in again." unless the frontend has a role-change text). After a new login the nav and guards match the new role (`/admin/users` opens for Admin, ForbiddenPage after demotion) | EC-10, A-19, AC-A-28, AUTH-Q14, USERS-Q10 |
| TC-AUTH-071 | UI+API | P1 | S | `TA-1` signed in on two browsers. Admin **deactivates** `TA-1` (Users screen) | Both browsers leave within seconds: `/login?reason=revoked_deactivated` "Your account was deactivated."; query cache empty (Back shows no data); old cookies 401; login now 403 `ACCOUNT_DEACTIVATED` | AC-F-12, AC-A-16, UX 10, A-15 |
| TC-AUTH-072 | API | P1 | S | Stolen-cookie audit. `SEC-A` signed in on `qa-device-0001`. Replay the cookie from Postman with `X-Device-Id: qa-device-0002` three times within one minute; wait over a minute and replay once more; then use the real device | Each replay 401 `UNAUTHENTICATED`. Real session stays valid (the guard on Device 1 is not logged out). Audit feed: **one** `auth.device_mismatch` row for the first minute (actor `SEC-A`, session id, presented device id), a second row after the minute (throttle 1/min/session). No credential or token text in the row | A-7, EC-8, AC-A-18, AUTH-Q10, R7 |
| TC-AUTH-073 | UI+API | P1 | S | `TA-1` signed in in two browsers (two sessions). Admin changes `TA-1`'s role to Admin; look at the audit feed. Then try the same on your own Admin account | Both sessions revoked with reason `role_changed`: two `session.revoked` events, **two** `auth.session_revoked` rows (system actor, `meta.reason` = role_changed), no `auth.logout` rows; old cookies 401. Own-account role change/reset/deactivate by Admin is rejected 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` and no session of the Admin is revoked | A-19, AC-A-28, EC-14, AUTH-Q14, USERS-Q5 |

---

## 5. Supersede and shift change

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-080 | UI | P1 | + | Guard A on Device 1 taps "Sign out / switch user" (LockScreen or user menu) and confirms; Guard B logs in with own PIN | A: `/auth/logout` 204, cache cleared, `/login` single-field form. B: lands on `/gate` clean (no card, default tab), header shows B. Actions of B attributed to B in the audit feed (also gate TC-G-177) | AC-F-15, E15, UX 11, 12 |
| TC-AUTH-081 | UI+API | P1 | C | Guard A is **locked** (not signed out) on Device 1. Guard B logs in on the same device | A's session is revoked `superseded`: A's old cookie -> 401; A's other open tab goes to `/login?reason=revoked_superseded` "Another user signed in on this device." Audit: one `auth.login_succeeded` for B with `meta.supersededSessionIds` = A's session, and one `auth.session_revoked` (actorKind system, `meta.reason` = superseded) | AC-A-8, A-6, EC-6, UX 10 |
| TC-AUTH-082 | API | P1 | + | Postman, two jars, same header `qa-device-0001`: `SEC-A` logs in, then `SEC-B` logs in | A's cookie -> 401, B's -> 200. Both A and B exist as separate sessions in the audit | AC-A-8 |
| TC-AUTH-083 | API | P1 | - | Same two guards but on **different** device ids | Neither is superseded (both 200) | A-6, EC-7 |
| TC-AUTH-084 | UI+API | P2 | + | In one browser sign in as `TA-1` (tab 1). In tab 2 of the same browser log in as `ADM-1` | Tab 1's session (the cookie presented by login) is revoked `superseded`; tab 1 goes to `/login?reason=revoked_superseded`. Staff sessions in **other browsers** are untouched | A-5, A-6 |
| TC-AUTH-085 | API | P2 | + | `SEC-A` logs in twice on the same device id (two logins, same user) | First session revoked `superseded`, second valid | A-6 |
| TC-AUTH-086 | API | P2 | C | `SEC-A` and `SEC-B` log in at the same moment with the same device id (parallel) | After both finish, only **one** of the two cookies is valid (`/auth/me`), never two active sessions on one device. Repeat 10 times | S10, A-6 |
| TC-AUTH-087 | UI | P2 | + | After B's login on Device 1 press Back/Forward and refresh with A's old page | No data of A or the previous visits visible; request gets 401 -> `/login` | UX 11 |

---

## 6. Gate lock, idle lock and unlock

Gate actions under a lock are in the gate file (TC-G-176, TC-G-190). This section tests the **auth side**: lock state, unlock, lockout through the pad, and the events.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-100 | UI+API | P1 | + | `SEC-A` signed in, press **Lock** (header button) | `POST /auth/lock` 204, LockScreen **at once** (full viewport, shows name and a reason line). `/auth/me` -> `session.locked:true`. WS frame `session.locked {reason:"manual"}` then the socket closes | AC-A-20, A-10, UX 17 |
| TC-AUTH-101 | API | P1 | S | Locked `SEC-A` session: call `/auth/me`, `/auth/logout`, `/auth/unlock`, then `/gate/snapshot`, a gate POST, `/auth/activity`, `/auth/lock` | First three allowed. `/auth/lock` is also allowed (idempotent: 200, TC-AUTH-120). The others -> 423 `SESSION_LOCKED`. Nothing executed. These 423 rejections are not audited | A-8 (4), AC-A-9, AUTH-Q9, R7 |
| TC-AUTH-102 | UI | P1 | + | Leave the gate untouched for the idle time (short test value, e.g. 1 min; real 10 min once). Watch Network | At the time: `POST /auth/lock` is sent and LockScreen covers everything with no gate data visible. Touching the screen, key press or a QR scan before the timer resets it. Idle time comes from `/auth/me` `idleLockMinutes` | AC-F-8, UX 14, 15 |
| TC-AUTH-103 | UI | P2 | + | While using the gate for 3+ min watch Network | `POST /auth/activity` at most **once per 60 s**; none while locked | UX 15, A-9 |
| TC-AUTH-104 | API | P1 | + | Server backstop, no client timer: log in `SEC-A` in Postman and only send `GET /gate/snapshot` (and `/auth/me`) every 30 s past the idle window | GETs do **not** count as activity: first request after the window -> 423 `SESSION_LOCKED`; `/auth/me` shows `locked:true`; exactly one `auth.session_locked` audit row (`meta.reason` = idle) and one `session.locked {reason:"idle"}`. Without any request the lock appears by the 30 s sweep (`me` after about 10 min 30 s) | AC-A-9, A-9, EC-13 |
| TC-AUTH-105 | API | P2 | + | Same jar, send a **POST** that succeeds (or `/auth/activity`) every `idle - 1` min for 3 cycles; compare with GET-only | With a POST inside every window it stays unlocked; GET-only locks (TC-104) | AC-A-11, A-9 |
| TC-AUTH-106 | UI | P1 | C | Gate with a visit card open. Block only `/auth/lock` (DevTools request blocking) so the client timer cannot lock; let the idle window pass; tap **Mark arrived** | Request returns 423 `SESSION_LOCKED`; **action not executed** (visit unchanged on TA dashboard, no event); LockScreen appears; no automatic retry. After unlock the guard repeats the action once -> one event | EC-5, AC-F-13, FE-EC |
| TC-AUTH-107 | UI | P1 | + | Unlock with the correct PIN (type 6 digits on the pad and with the physical keyboard) | Auto-submits **once** at the 6th digit (one `POST /auth/unlock` -> 204). LockScreen closes; same route, tab and search text as before; data fresh; WS reconnects and `server.hello` has `locked:false` | AC-F-9, AC-F-20, UX 18, 20 |
| TC-AUTH-108 | UI+API | P1 | - | Enter a wrong PIN on the pad five times | Each: "Incorrect PIN" plus "N attempts left" (4..0), shake, pad cleared; API 401 `INVALID_CREDENTIALS`. 5th wrong -> `LockoutNotice` (IST time, countdown), pad disabled, only "Sign out" remains; further API unlock -> 423 `ACCOUNT_LOCKED`; normal login of that user also 423. When the countdown ends the keypad **re-enables by itself** (no sign-out needed) | AC-F-10, AC-A-10, UX 18, AUTH-Q8 |
| TC-AUTH-109 | UI+API | P1 | S | On `SEC-A`'s lock screen enter `SEC-B`'s PIN (correct for B) | 401 `INVALID_CREDENTIALS`, counts toward **A's** lockout, stays locked. B must sign out A and log in (which supersedes A) | A-10, AC-A-10 |
| TC-AUTH-110 | API | P2 | B | `POST /auth/unlock` with 5 digits, 7 digits, letters, empty, `{credential:"..."}`, extra field `userId` | Old field name / extra field / empty -> 422 (strict). 5 digits, 7 digits, letters (a non-empty string of 1-128 chars): **401 `INVALID_CREDENTIALS`, counted as a failed attempt** (no format oracle); more than 128 chars -> 422. Never 500 | L4, A-1, §4, AUTH-Q7, AC-A-25 |
| TC-AUTH-111 | API | P3 | + | `POST /auth/unlock` with the right PIN on a session that is **not** locked | 204, no-op (no state change, **no** `auth.session_unlocked` audit row). A wrong PIN on a not-locked session is still 401 and counted | §4 unlock, A-10 |
| TC-AUTH-112 | UI | P1 | S | Lock, then reload the page (also with Network throttled to slow 3G); open DevTools Elements right after load | LockScreen renders **before** any gate list; the DOM never contains candidate names/phones while locked | AC-F-14, UX 17 |
| TC-AUTH-113 | UI | P2 | S | On LockScreen: Esc, click outside, browser Back, Tab/Shift+Tab, screen reader | Cannot be dismissed; focus stays inside the pad; content behind is `inert`/`aria-hidden`; dialog is announced; keys labelled "digit 7", "delete"; keys at least 48 px | UX 17, 22, N12 |
| TC-AUTH-114 | UI | P2 | - | Take the tablet offline while on LockScreen, enter the PIN; then reconnect and retry | "No connection. Use the paper log." plus OfflineBanner; pad stays usable but submit fails with the network message; nothing queued; after reconnect unlock works once | UX 19, D32 |
| TC-AUTH-115 | UI | P2 | C | Same gate device, two tabs. Lock in tab 1 | Tab 2 shows LockScreen on its next `me` refetch (focus), `session.locked` event or a 423. Unlock reflection in tab 2: not specified, observe and report | FE-EC two tabs |
| TC-AUTH-116 | UI | P1 | + | Watch DevTools WS frames through lock, unlock | Order: `session.locked` frame, socket closed by server, no gate events received while locked; after unlock the socket reconnects and `server.hello.locked=false`, snapshot refetched. A reconnect made while still locked is allowed: see TC-AUTH-121 | AC-F-11, AC-F-20, EC-17, UX, REALTIME-Q1 |
| TC-AUTH-120 | API | P1 | + | Locked `SEC-A` session: send `POST /auth/lock` twice. Then check audit feed and WS frames. Also lock manually once and idle-lock once on another session and compare the audit rows | Both calls on the already locked session: **200** `{data:{session:{locked:true}}}`, no change, no new `auth.session_locked` row, no new `session.locked` event. A first lock on an unlocked session is 204. Audit rows: manual lock `meta.reason` = manual, idle lock `meta.reason` = idle | A-10, EC-18, AC-A-22, AC-A-23, AUTH-Q9 |
| TC-AUTH-121 | UI+API | P2 | S | Lock `SEC-A`. In DevTools (or a script with the cookie) open a Socket.IO connection while the session is still locked; wait 60 s; trigger a gate change from another session | `server.hello` has `locked:true`; the socket **stays connected**; it receives only `user:{id}` events and **no** `visit.upsert` / gate data. After `POST /auth/unlock` the client reconnects, `server.hello.locked=false` and data events flow again. Lock exists only for Security: TA/Admin sockets never report `locked:true` | A-9, EC-17, AUTH-Q1, REALTIME-Q1, REALTIME-Q11 |
| TC-AUTH-117 | API | P2 | S | `GET /auth/me` on a locked session | 200 with `user`, `session{locked:true, idleLockMinutes:10, expiresAt}`; no gate data, no other users | AC-A-9, A-8 |
| TC-AUTH-118 | UI+API | P1 | + | On LockScreen use "Sign out / switch user" and confirm | `/auth/logout` 204; cache cleared; WS closed; `/login` single field; Back button shows `/login`, no gate data; old cookie 401 | AC-F-15, UX 11, 12 |
| TC-AUTH-119 | API | P1 | S | `TA-1` and `ADM-1` call `/auth/lock`, `/auth/unlock`, `/auth/activity`; leave a TA idle for 15+ min then use it | 403 `FORBIDDEN` for the three; no lock button in staff UI; TA/Admin **never** lock on idle and keep working until the 8 h TTL | EC-11, UX 16, A-9 |

---

## 7. Change credential and forced change

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-140 | UI+API | P1 | + | Log in as `TA-NEW` (initial credential from the Admin create response). Try to leave: type `/dashboard`, `/schedule`, press Back, reload | Full-screen blocker "change your password", no close, no navigation, **only "Sign out"** besides the form; reload keeps it. API: `GET /visits` -> 403 `CREDENTIAL_CHANGE_REQUIRED`; `/auth/me`, `/auth/logout`, `/auth/change-credential` work | AC-A-12, AC-F-7, A-11 |
| TC-AUTH-141 | UI | P1 | + | Forced change with valid new password (10+ chars), confirm equal | Toast "Password changed"; the normal route renders **without reload**; `/auth/me` `mustChangeCredential:false`; old (initial) password no longer logs in, the new one does | AC-A-12, UX 21 |
| TC-AUTH-142 | API | P1 | B | `POST /auth/change-credential` `newSecret` of 9, 10, 128, 129 chars; equal to `currentSecret`; a new password that is only digits/only letters; 10 spaces; spaces plus one letter | 9, 129, equal, and 10 spaces (no non-space character) -> 422 `VALIDATION_ERROR` with `details[{path,message}]` (UI maps to the field, and shows the 128 maximum). 10 and 128 OK (204). Spaces plus one non-space character OK and stored **untrimmed** (login needs the exact spaces). No other composition rule | AC-A-14, A-1, A-12, AUTH-Q12, EC-23 |
| TC-AUTH-143 | UI | P2 | + | Change form: confirm field different; show/hide toggle; inspect the request in DevTools; close the form and reopen | Mismatch blocked in the UI; request body is only `{currentSecret, newSecret}` (**no** `confirm`); toggle works; values are cleared after submit and on closing; nothing in URL/storage | §7, UX 21 |
| TC-AUTH-144 | UI+API | P1 | - | Wrong `currentSecret` (UI voluntary dialog and API) | 401 `INVALID_CREDENTIALS` with `attemptsRemaining`; error appears on the `currentSecret` field; user **stays signed in** (no redirect); counts toward lockout | AC-F-16, A-12, A-4 |
| TC-AUTH-145 | API | P1 | - | Five wrong `currentSecret` in a row on change-credential for `TA-LOCK` | 5th makes the account locked: next change-credential and any login -> 423 `ACCOUNT_LOCKED` (not counted, not audited). The already signed-in session keeps working on other routes (a lock blocks login, unlock and change-credential, not an existing TA/Admin session) | A-4, AC-A-3, AUTH-Q13 |
| TC-AUTH-152 | API | P2 | S | Change-credential with the wrong `currentSecret` and a request that triggers a 429 (11 calls in a minute from one user) | The wrong secret is 401 and counted. The 11th call in the minute is 429 `RATE_LIMITED` with `Retry-After`; it is **not** counted as a failed attempt and not audited | A-4, A-20, AC-A-30, AUTH-Q5, R6 |
| TC-AUTH-146 | API | P1 | - | Body with old names `credential`, `current`, `next`; with `currentSecret` only; with extra fields; empty body | 422 each; nothing changed | AC-A-14, L4 |
| TC-AUTH-147 | UI+API | P1 | + | `TA-1` signed in in browser 1 and browser 2. In browser 1 open user menu -> **Change password** and succeed | Browser 1 stays signed in. Browser 2 is revoked (next request/socket) -> `/login` with "Your session ended. Sign in again." (reason `logout`). Browser 1 shows "Other devices were signed out". Audit: one `auth.credential_changed` and one `auth.session_revoked` per other session (`meta.reason` = logout) | AC-A-12, A-12, AUTH-Q2 |
| TC-AUTH-148 | UI+API | P1 | S | Security: open the user menu; call `POST /auth/change-credential` with valid body and correct PIN, then with a wrong `currentSecret` | UI: **no** "Change password" item. API: 403 `FORBIDDEN` both times (role check first); no failure counted; PIN unchanged | AC-A-13, AC-F-18, A-12, EC-16 |
| TC-AUTH-149 | UI+API | P1 | + | Admin resets `SEC-A`'s PIN while A is signed in; A keeps working until the event arrives | A revoked within seconds (`admin_reset`): `/login?reason=revoked_admin_reset` "Your credential was reset by an Admin. Use the new one."; old PIN fails; new PIN works and goes straight to `/gate` (`mustChangeCredential` stays false for Security). Audit: `auth.session_revoked` rows with system actor, none called `auth.logout` | AC-A-16, A-15, FE-EC, UX 10 |
| TC-AUTH-150 | UI+API | P1 | + | Admin resets `TA-1`'s password while TA-1 is signed in; then `ADM-2` tries to reset **own** credential (Reset button on the own row, and the API call) | TA-1 revoked (`admin_reset`), next login forces change-password. Own reset: button disabled in the UI; API 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`; the Admin's session stays valid and the password is unchanged (own password is changed through change-credential) | AC-A-16, EC-14, A-15, USERS-Q5 |
| TC-AUTH-151 | API | P1 | S | Forced `TA-NEW` (no change yet) calls: `/visits`, an Admin-only route, `/auth/lock`, `/settings/public`, `/auth/me`, `/auth/logout` | All business/other routes -> 403 `CREDENTIAL_CHANGE_REQUIRED` (even an admin-only route, because the session check comes before the role check); `/auth/me` and `/auth/logout` allowed | A-8 (5), EC-12, AC-A-12 |

---

## 8. Logout and revocation

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-160 | UI+API | P1 | + | `TA-1` -> user menu -> Sign out | 204, cookie cleared, redirect `/login?reason=signed_out` "You have been signed out."; query cache empty, WS closed; Back shows `/login`, not stale data; replay of the old cookie -> 401; one `auth.logout` row | UX 10, 11, A-13 |
| TC-AUTH-161 | API | P2 | - | Logout with no cookie; twice with the same cookie; without CSRF headers; while locked; while must-change | No cookie / second time -> 401; no headers -> 403; locked and must-change -> 204 | §4 logout, A-8 |
| TC-AUTH-162 | UI | P2 | - | Go offline, press Sign out | UI still ends locally (cache cleared, `/login?reason=signed_out`) even though the request failed. After reconnect the client **retries the server logout once**; check the old cookie then returns 401 and one `auth.logout` row exists. If the retry never happens the server session ends by TTL, and a Security tablet is covered by the 10 min auto-lock (accepted risk) | §6 useLogout, AUTH-Q11 |
| TC-AUTH-163 | UI | P1 | C | Same user in tabs 1 and 2. Sign out in tab 1, press an action in tab 2 | Tab 2 gets `UNAUTHENTICATED` -> `/login?reason=expired&returnTo=<path>`; no data shown; no loop of requests | FE-EC, §6 error table |
| TC-AUTH-164 | UI | P2 | X | Open `/login?reason=` with `expired`, `signed_out`, `revoked_deactivated`, `revoked_admin_reset`, `revoked_superseded`, `revoked_logout`, `revoked_foo`, `<script>alert(1)</script>` | Texts exactly as in UX 10; any other revoke reason -> "Your session ended. Sign in again."; unknown/garbage value shows no banner or plain text; never executes HTML | UX 10 |
| TC-AUTH-165 | UI+API | P1 | S | Deactivate (or reset) a user who has **two** sessions, then look at the audit feed | Both sessions revoked; **two** `auth.session_revoked` rows (system actor, `meta.reason` deactivated/admin_reset, `meta.sessionId`), **zero** `auth.logout` rows; each browser got `session.revoked` | AC-A-16, A-15, R1 |
| TC-AUTH-166 | API | P3 | S | Ask dev to deactivate a user in the DB **without** firing the event (event lost). Send any request with that user's cookie | 401 `UNAUTHENTICATED` and the session is revoked (`deactivated`) with an audit row | AC-A-16, EC-9, A-8 (1) |
| TC-AUTH-167 | UI | P2 | X | Revoke a session (deactivate) and watch Network for 30 s | Socket disconnected, no reconnect storm, no loop of `/auth/me` requests, one redirect to `/login` | §6 `session.revoked` |

---

## 9. Roles, CSRF and data scope

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-180 | API | P1 | S | Run the whole role matrix in 0.6 for all four actors on every auth route (with correct CSRF headers and, for Security, a device id) | Results exactly as in 0.6. Admin on Security-only routes -> 403 (Security is not implied by Admin). Any other combination 403 `FORBIDDEN`; no session 401 | A-14, EC-11, §4 |
| TC-AUTH-181 | UI | P1 | S | TA opens `/admin/users` (typed URL); Admin opens TA pages; TA/Admin open `/gate`; Security opens `/dashboard`, `/schedule`, `/admin/users` | Wrong role -> `ForbiddenPage` (link to own home); **no data request** of that page in Network (for example no `/users`); nav items the role cannot open are not shown. Admin may open TA pages. Gate cross-check in TC-G-171 | AC-F-6, UX 13, A-14 |
| TC-AUTH-182 | API | P1 | S | CSRF on each mutation (login, logout, lock, unlock, activity, change-credential): no `X-Requested-With`; value `foo`; no `Origin`; foreign `Origin` | Rejected with **403 `FORBIDDEN`** and `details.reason:"csrf"` **before** auth logic: no session created, **no failed-login counted** (a wrong password with a bad header must not reduce `attemptsRemaining`), no state change, **no audit row**. `GET /auth/me` needs neither header | EC-15, A-3, A-21, AC-A-27, AUTH-Q4, GATE-Q10 |
| TC-AUTH-189 | API | P3 | S | `POST /auth/logout`, `/auth/lock`, `/auth/activity` with no body, with `{}`, and with `{"x":1}` | No body and `{}` behave as normal (204 / 204 or 200 no-op / 204). `{"x":1}` -> 422 `VALIDATION_ERROR` (unknown keys are rejected on every body, R2) and nothing changes | §4, R2 |
| TC-AUTH-183 | UI | P2 | X | Host a page on another origin (or `file://`) that does `fetch(".../auth/logout", {method:"POST", credentials:"include"})` while the user is signed in | Fails: cookie is not sent (SameSite=Strict) and CSRF headers are missing; the user stays signed in | A-5, EC-15 |
| TC-AUTH-184 | API | P1 | S | Check response headers of login (200/401/423), me, logout, unlock, change-credential | `Cache-Control: no-store` on every auth response; after logout Back button does not show an authenticated page from cache | §4 |
| TC-AUTH-185 | API | P1 | S | Data-scope: read `login` 200, `me`, `unlock`, error bodies | Only own `user{id,username,displayName,role,mustChangeCredential}` and `session{expiresAt, idleLockMinutes, locked}`. No credential hash, `failedAttempts`, other users, email, phone, token hash, IP list. 423 reveals only lock time to the caller of that account (spec) | A-18, AC-A-1 |
| TC-AUTH-186 | API | P1 | S | Send a unique marker secret (`QaMarker-9f3x`) in login, unlock and change-credential (`currentSecret`, `newSecret`); then search Admin audit feed (all rows), browser URL/history, storage, error bodies; ask dev to grep server logs | Marker appears nowhere except the request body you sent. Audit rows contain no credential, token or cookie. Logs redact `secret`, `currentSecret`, `newSecret` | A-16, A-18, AC-A-19, L4 |
| TC-AUTH-187 | API | P2 | S | Injection/odd input in username and secret: `' OR 1=1 --`, `"; DROP TABLE "User";--`, `<script>`, null byte, 10 KB string, RTL/emoji text, JSON in string | 401 / 422 / 400 only; no 500, no stack, no HTML rendered in UI; attempted unknown usernames never stored in the audit feed | A-16, §4 |
| TC-AUTH-188 | API | P2 | S | Privilege tampering: login/unlock/change-credential bodies with `role`, `userId`, `deviceId`, `lockedAt`, `active`; headers `X-Role: admin`, `X-User-Id` | Strict body -> 422 / ignored headers; role never comes from the client | §4 strict, A-8 |

---

## 10. Audit trail (Admin audit feed; one row per action)

Check each row for actor, role, device (when sent), IP, request id, time; **no** credential, token or cookie text.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-200 | UI+API | P1 | S | Do: successful login (with and without a superseded session), wrong login for a known user, wrong login for `NOBODY`, the 5th failure that locks, 423 attempts afterwards | `auth.login_succeeded` (entity session, `meta.supersededSessionIds`); `auth.login_failed` (actorKind **system**, entityId = user id, `meta.via` = login); unknown user: entityId **null**, `meta.reason` = unknown_user, no username; `auth.locked_out` exactly **once**, on the 5th failure, with `meta.attempts` = 5 and `meta.lockedUntil`; the 5th failure writes **no** `auth.login_failed` (so failures 1-4 give four `auth.login_failed` rows and the 5th gives one `auth.locked_out`). Attempts made while locked write **no** row | AC-A-19, AC-A-26, A-16, AUDIT-Q10, AUTH-Q13 |
| TC-AUTH-201 | UI+API | P1 | S | Lock manually, idle-lock (short test value), unlock correct, unlock wrong | `auth.session_locked` once per lock (`meta.reason` = idle or manual); `auth.session_unlocked` once; wrong unlock -> `auth.login_failed` with `meta.via` = unlock (attempts 1-4; the 5th is `auth.locked_out`) | AC-A-9, AC-A-19, AC-A-23, A-16, AUTH-Q9 |
| TC-AUTH-202 | UI+API | P1 | S | Logout; supersede; deactivate; reset; expiry; change-credential with another session open | `auth.logout` only for the user-initiated logout; revocations are `auth.session_revoked` (system actor, `meta.reason` superseded / deactivated / admin_reset / role_changed / expired / logout for other-session revoke, `meta.sessionId`); `auth.credential_changed` once | A-13, A-15, A-16, R1 |
| TC-AUTH-203 | API | P2 | S | Check every auth mutation above for the exact number of rows | Exactly **one** row per action (no duplicates from double-tap or retries), non-null actor or system | AC-A-19 |
| TC-AUTH-204 | API | P1 | S | Produce events that must **not** be audited: 3 attempts on a locked account (423), a 429 on login (21st request) and on unlock (11th), a CSRF rejection, a business request on a locked Security session (423), a `lock` on a locked session. Then read the audit feed | No row for any of them (they are only logged). Only the earlier real events (failures 1-5, lock) have rows. A device mismatch is the exception: it **does** write `auth.device_mismatch` (TC-AUTH-072) | A-16, A-20, A-21, R7, AUTH-Q13, AUTH-Q5, AUTH-Q4 |

---

## 11. Connectivity, concurrency, devices and usability

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-AUTH-220 | UI+API | P1 | C | Double-tap the last PIN digit; or send two `POST /auth/unlock` with the **correct** PIN at the same moment; then two wrong PINs at the same moment | Correct: no error toast, locked state cleared once. Two parallel wrong PINs both count (exactly +2) | A-4, UX 18 |
| TC-AUTH-221 | UI+API | P2 | C | Admin deactivates `TA-1` at the same moment `TA-1` submits a login (correct credential). Repeat 5 times | Result is either 403 `ACCOUNT_DEACTIVATED` or a login that is revoked at once; **never** a usable session of a deactivated user | EC-9, A-8 |
| TC-AUTH-222 | API | P3 | C | Two sessions of the same TA send `change-credential` with the same `currentSecret` at the same moment | No 500; the account ends with exactly one working new password; the loser sees 401/422 | A-12 |
| TC-AUTH-223 | API | P1 | C | After the idle window, send 10 mutations in parallel with a Security session | All 423 `SESSION_LOCKED`, none executed; exactly **one** `auth.session_locked` row and one `session.locked` frame (the winner audits) | A-9, AC-A-9 |
| TC-AUTH-224 | API | P2 | X | Ask dev to restart the API (during an idle window and with signed-in users) | Users stay signed in (server-side sessions). A session already idle is locked within about 30 s after start; no session becomes "unlocked" because of the restart | EC-13, A-9 |
| TC-AUTH-225 | UI | P2 | X | Tablet: kill the app/tab while signed in, reopen; install as PWA (iPad home screen), reopen after 1 h | Still signed in until its TTL; LockScreen appears if the idle window passed; cookie works in standalone mode (SameSite=Strict) | A-5, D28 |
| TC-AUTH-226 | UI | P2 | X | Back/Forward/refresh on `/login?reason=...&returnTo=...`, bookmark `/login`, open `/login` in two tabs and log in in one | No stale data; second tab redirects to the landing page on next focus/navigation; no loop | UX 9, 11 |
| TC-AUTH-227 | UI | P1 | X | Usability with a non-technical guard (no help): sign in, lock, unlock after idle, wrong PIN, switch user, read the lockout message | Completes unaided after 10 min of training; messages clear; pad keys at least 48 px; note hesitations and misreads (for example "attempts left" wording) | N12, UX 18, 22 |
| TC-AUTH-228 | UI | P2 | X | Tablet timezone set to UTC/US and the clock 5 min wrong, then trigger a lockout | `LockoutNotice` shows the IST time and countdown based on the server's `retryAfterSeconds` (no skew); form re-enables when the countdown ends | FE-EC clock skew, UX 3 |
| TC-AUTH-229 | UI | P3 | + | Browsers: Chrome Android, Safari iPad, Edge desktop; 200 % zoom; keyboard-only; high contrast | Same behaviour; all controls named; errors not colour-only | UX 22 |

---

## 12. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Shift change under pressure."** Three guards share one tablet. Lock, switch, wrong PINs, supersede, Back button; nothing of the previous guard remains visible and every action is attributed to the right person.
2. **"Lockout abuse."** Lock real accounts from the other side of the network, from two devices, in parallel; try login, unlock, change-credential doors; check what the real user sees and how an Admin recovers.
3. **"Token hunt."** Try to reuse, tamper, replay and move the session cookie across devices, roles, logout, supersede, deactivation and reset.
4. **"Stuck states."** Force TA-NEW through every wrong path (offline, reload, second tab, Back, expired session mid-change, reset while on the forced screen).
5. **"Time machine."** With dev help change TTL and idle values; check expiry mid-action, expiry during forced change, expiry during lock, restart of the API.
6. **"Role bleed."** In every response and screen look for another user's data, role hints before login, admin buttons for non-admins.
7. **"Weird secrets."** Emoji, spaces, 128 characters, paste with newline, autofill, keyboards (Hindi/emoji) on the PIN field.
8. **"Admin as attacker and victim."** Reset, deactivate, demote Admins and TAs while signed in; make sure the last Admin can never be locked out.

---

## 13. Traceability (spec acceptance -> test cases)

| Spec | Test cases |
|---|---|
| AC-A-1 | TC-AUTH-001, 002, 006, 060, 185 |
| AC-A-2 | TC-AUTH-003 |
| AC-A-3, 4 | TC-AUTH-020..026, 145 |
| AC-A-5 | TC-AUTH-040..043 |
| AC-A-6 | TC-AUTH-012, 043 |
| AC-A-7 | TC-AUTH-009, 010 |
| AC-A-8 | TC-AUTH-081..083 |
| AC-A-9 | TC-AUTH-101, 104, 117, 201, 223 |
| AC-A-10, 11 | TC-AUTH-105, 108, 109 |
| AC-A-12 | TC-AUTH-140, 141, 147, 151 |
| AC-A-13 | TC-AUTH-148 |
| AC-A-14 | TC-AUTH-142, 146 |
| AC-A-15 | developer-only (boot-time route scan of missing `@Roles`/`@Public`); QA covers the runtime role matrix in TC-AUTH-180 |
| AC-A-16 | TC-AUTH-071, 149, 150, 165, 166 |
| AC-A-17 | TC-AUTH-063, 064 |
| AC-A-18 | TC-AUTH-065, 066, 072 |
| AC-A-19 | TC-AUTH-186, 200..203 |
| AC-A-20 | TC-AUTH-100 |
| AC-A-21 | TC-AUTH-030 |
| AC-A-22, 23 | TC-AUTH-120, 201 |
| AC-A-24 | TC-AUTH-046 |
| AC-A-25 | TC-AUTH-110 |
| AC-A-26 | TC-AUTH-200, 204 |
| AC-A-27 | TC-AUTH-182, 204 |
| AC-A-28 | TC-AUTH-070, 073 |
| AC-A-29 | TC-AUTH-011, 068 |
| AC-A-30 | TC-AUTH-032, 152 |
| Rules A-1..A-21 | A-1 TC-005, 142; A-2 dev-only (argon2id + pepper, dummy hash, rehash) with timing observation TC-042; A-3 TC-009, 012, 040..043; A-4 TC-020..029; A-5 TC-002, 018, 060, 084; A-6 TC-081..086; A-7 TC-010, 065..068; A-8 TC-061, 101, 151; A-9 TC-102..106, 223; A-10 TC-100, 108, 109; A-11 TC-140; A-12 TC-141..148; A-13 TC-160; A-14 TC-180; A-15 TC-149, 165; A-16 TC-200..202; A-17 TC-063; A-18 TC-045, 186; A-19 TC-070, 073; A-20 TC-030, 032, 152, 204; A-21 TC-182, 189, 204 |
| Edge cases EC-1..23 | EC-1 TC-061; EC-2 TC-040, 042; EC-3 TC-021; EC-4 TC-026; EC-5 TC-106; EC-6 TC-081; EC-7 TC-069, 083; EC-8 TC-065, 066, 072; EC-9 TC-166, 221; EC-10 TC-070, 073; EC-11 TC-119, 180; EC-12 TC-140, 151; EC-13 TC-104, 224; EC-14 TC-150; EC-15 TC-182, 183; EC-16 TC-148; EC-17 TC-116, 121; EC-18 TC-120; EC-19 TC-046; EC-20 TC-110; EC-21 TC-030, 032, 152; EC-22 TC-021, 204; EC-23 TC-142 |
| Frontend AC-F-1..20 | AC-F-1 TC-003; 2 TC-001; 3 TC-020; 4 TC-022; 5 TC-014; 6 TC-181; 7 TC-140; 8 TC-102; 9 TC-107; 10 TC-108; 11 TC-116 (session.locked within one render); 12 TC-071; 13 TC-106; 14 TC-112; 15 TC-080, 118; 16 TC-144; 17 TC-020; 18 TC-148; 19 TC-001; 20 TC-107, 116 |
| Requirement IDs | D12 TC-080..086; D15 TC-003; D28 TC-020..030, 060, 063, 102; N6 TC-180..188; N7 TC-200..203; E15 TC-080, 081; S10 TC-081..086; S11 TC-064; F-A1 (revocation) TC-071, 149, 150 |
| Developer-only (not run by QA) | `SessionGuard` order matrix, frozen-clock idle math, `RolesGuard` matrix test, argon2id parameters/pepper/rehash, atomic SQL increment, hash-only storage of the token in the DB, `Session` PK/raw SQL conventions, expiry purge after 7 days, layering lint |

---

## 14. Resolved decisions

All questions found while writing these cases are answered in `product-decisions.md` (section 3, "Auth", plus the global rules R1-R12). The expected results above already use them.

| ID | Decision | Affected cases |
|---|---|---|
| AUTH-Q1 | Device mismatch -> 401 `UNAUTHENTICATED` (never 403). `X-Device-Id` is `^[A-Za-z0-9-]{8,64}$` (R8); a malformed value on TA/Admin is ignored | TC-AUTH-010, 011, 065, 068, 121 |
| AUTH-Q2 | Change-credential revokes all other sessions and keeps the current one; UI says "Other devices were signed out" | TC-AUTH-147 |
| AUTH-Q3 | Server rule `^[a-z0-9._-]{3,32}$`, case-insensitive lookup; a wrong format at login is the same 401 as any wrong login (no format oracle); at user creation it is 422 | TC-AUTH-007, 046 |
| AUTH-Q4 | CSRF rejection -> 403 `FORBIDDEN` `details.reason:"csrf"`; not a failed login, not audited | TC-AUTH-182, 204 |
| AUTH-Q5 | Rate limits per R6 (login 20/min/IP, unlock and change-credential 10/min/user, others 300/min/user); a 429 never counts as a failed attempt | TC-AUTH-030, 032, 152, 204 |
| AUTH-Q6 | Unknown vs known username median response times within 20 % over 30 attempts | TC-AUTH-042 |
| AUTH-Q7 | Unlock with a malformed secret -> 401 `INVALID_CREDENTIALS`, counted | TC-AUTH-110 |
| AUTH-Q8 | LockScreen keypad re-enables by itself when the lockout countdown ends | TC-AUTH-108 |
| AUTH-Q9 | `POST /auth/lock` on a locked session -> 200, no change; `auth.session_locked` `meta.reason` is `manual` or `idle` | TC-AUTH-101, 120, 201 |
| AUTH-Q10 | Stolen cookie with another device id: 401, real session not revoked, `auth.device_mismatch` audit row (1/min/session) | TC-AUTH-066, 072 |
| AUTH-Q11 | Offline logout: client clears local state and retries the server logout once online; TTL and 10 min auto-lock are the accepted fallback | TC-AUTH-162 |
| AUTH-Q12 | Secrets are not trimmed; new password 10-128 chars with at least one non-space character; UI gets the 128 maximum | TC-AUTH-017, 142 |
| AUTH-Q13 | Attempts while locked (423) are not counted and not audited | TC-AUTH-021, 145, 200, 204 |
| AUTH-Q14 | A role change (TA <-> Admin) revokes the user's sessions; they log in again | TC-AUTH-070, 073 |
| (other modules) | GATE-Q10 (CSRF/device codes), USERS-Q5 (self-actions blocked, TC-AUTH-073, 150), USERS-Q10, REALTIME-Q1 (locked reconnect stays connected, TC-AUTH-116, 121), REALTIME-Q11 (lock is Security-only, TC-AUTH-119, 121), AUDIT-Q10 (attempts 1-4 `auth.login_failed`, 5th `auth.locked_out` only, TC-AUTH-200) | as listed |
