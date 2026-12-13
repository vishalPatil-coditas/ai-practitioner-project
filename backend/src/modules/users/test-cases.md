# users — QA Test Cases

**Audience:** QA. **Level:** black-box, UI (Admin console `/admin/users`) and API.
**Sources:** `backend/src/modules/users/SPEC.md` (rules `U-n` = its §5 numbered rules, `EC-n` = §8 edge cases, `AC-U-n` = §9 acceptance), `frontend/src/features/admin/SPEC.md` (user-management parts only: UX rules `UX n` = §8, `AC-F-n` = §10 list, `FE-§n` = other sections), `backend/SPEC.md` (error codes, §10.1 credentials/lockout, §6.3 user routes), `backend/test/SPEC.md` §4.2 and §4.8 (R1, R12, L4 coverage), `product-decisions.md` (accepted answers `USERS-Q1`..`USERS-Q14`, global rules R1-R12, and related AUTH/AUDIT decisions; cited as `PD R<n>` / `PD USERS-Q<n>`).
Developers already cover the same rules with unit and integration tests (frozen clock, hashing, 5-way parallel failed-login updates, DB constraints). This file is what QA does by hand, with real roles, real browsers and real mistakes. Settings, passes, audit viewer, data tools belong to the admin module's file; here the audit viewer is only used as a *tool* to observe user events.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role, `C` concurrency (needs two actors), `X` exploratory.
Trace column: `U-6` = backend rule, `EC-3` = backend edge case, `AC-U-7` = backend acceptance, `UX 4` / `AC-F-3` = frontend rule / acceptance.

---

## 0. How to test users

### 0.1 What users is (in tester words)
The **Admin** creates and manages the login accounts of the three staff roles: **Security** (gate guards, 6-digit PIN), **TA** (recruiters) and **Admin**. Nobody picks a credential: the **system generates** the first PIN (Security) or temporary password (TA/Admin) and shows it **once** to the Admin in a dialog. After that the only way to get a new one is **Reset credential**. An Admin can edit display name and role (only `ta` and `admin` are interchangeable; Security can never switch; a role change signs the user out), **deactivate** and re-**activate** (accounts are never deleted), **unlock** a locked account, and list/filter users. The system must never lose the last active Admin, and an Admin cannot reset, deactivate or change the role of their **own** account (blocked with `SELF_ACTION`). Candidates are not users. TA and Security can never use these screens or routes.
The module has no screens of its own outside `/admin/users`; effects on other modules (login, forced password change, gate session ending, audit feed) are checked through those modules' screens.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **ADM-1**, **ADM-2**, (optional **ADM-3**) Admin accounts | actor, second actor for races, last-admin tests |
| **TA-1**, **TA-2** accounts | target users, role/permission tests, forced-password-change flow |
| **SEC-A**, **SEC-B** Security accounts | gate login with PIN, session revoke, PIN reset |
| Browser profile 1 (Admin 1), profile 2 (Admin 2), profile 3 (TA or Security) | two-actor races, "user is logged in while Admin acts" |
| Gate tablet (or a third profile with a device id) | Security login needs `X-Device-Id` |
| Mailpit | not used by this module (no email is sent on create/reset); confirm nothing arrives |

### 0.3 Tools
* UI: Chrome, Edge, Safari. DevTools: Network (to see calls, go offline, throttle, search all responses for a string), Application (check Local/Session storage), Console, WS frames (for `session.revoked`).
* API: Postman/Bruno. Base path `/api/v1`. Session cookie `ivm_sid`. Mutating calls need `Origin` and `X-Requested-With: ivm`. Security calls need `X-Device-Id` (8-64 chars `A-Za-z0-9-`). `PATCH` needs `If-Match: "<version>"` (copy the number from `version` or the `ETag` of `GET /users/:id`).
* Races: Postman Runner / small script for parallel calls, or two real browsers clicking together.
* To read an audit entry: Admin UI `/admin/audit?tab=log&entityType=user&entityId=<userId>` or `GET /admin/audit`.

### 0.4 Time and settings (QA cannot freeze the clock)
* Lockout is **5 failed logins then locked 15 minutes** (`LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`). To test expiry either wait 15 minutes (run other cases meanwhile) or ask dev to set `LOGIN_LOCK_MINUTES=1` on the QA environment.
* To get a locked user: 5 wrong logins for that username from the login page or `POST /auth/login`.
* Session times (8 h / 12 h / 10 min idle) belong to the auth module; here a session ends only because of deactivate or reset.
* All times shown in the UI are IST. `lockedUntil`/`lastLoginAt` in the API are ISO timestamps.
* Seed admin behaviour needs a fresh database: ask dev to run the seed twice on a throw-away environment (TC-USR-215).

### 0.5 Standard test data (create before each run)
| Code | Description | How to get it |
|---|---|---|
| `adm.one`, `adm.two` | active Admins (ADM-1, ADM-2) | seed + create |
| `ta.one`, `ta.two` | active TA users | create via UI, note the temporary password |
| `sec.a`, `sec.b` | active Security users, PIN noted | create via UI |
| `ta.off` | deactivated TA | create then deactivate |
| `sec.locked` | Security user locked now | 5 wrong PINs |
| `qa.bulk01`..`qa.bulk30` | 30 users (mix of roles, names containing "Ravi", "Sharma", "Ünal", one with `<b>x</b>` display name) | Postman Runner loop on `POST /users` |
| Username table | `ab` (2), `abc` (3), 32-char `a`x32, 33-char, ` Ravi.K ` (spaces), `RAVI.K`, `r.k_x-9`, `ravi k`, `ravi@k`, `rávi`, `ravi!`, emoji, empty | typed per case |
| Display name table | empty, `   `, 1 char, 100 chars, 101 chars, `<script>alert(1)</script>`, `Ravi'; DROP TABLE "User";--`, Hindi `रवि कुमार`, emoji | typed per case |
| Role values | `admin`, `ta`, `security`, `ADMIN`, `superadmin`, `manager`, empty, null, number 1 | typed per case |
| Ids | a real user id, a random valid UUID, `abc`, empty, 500 chars | per case |

Keep a note of each user's id, `version`, and the credential shown at creation (it cannot be seen again).

---

## 1. Create user

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-001 | UI | P1 | + | Admin on `/admin/users` → Create user: username `Ravi.K`, display name "Ravi Kumar", role TA → Submit | Request `POST /users` sent once. Reveal dialog opens with username, role, a 16-character temporary password, text that it is shown once. After "I have noted it" the list shows a new row `ravi.k`, role TA badge, status Active, last login empty | AC-F-1, AC-U-2, UX 3, U-1 |
| TC-USR-002 | UI | P1 | + | Create role Security `sec.new` | Dialog says "6-digit PIN" and shows exactly 6 digits; row appears Active | AC-U-1, UX 3, U-7 |
| TC-USR-003 | UI | P1 | + | Create role Admin `adm.new` | Dialog shows temporary password (16 chars); row role Admin | U-1, U-7 |
| TC-USR-004 | API | P1 | + | `POST /users {username:"Ravi.K", displayName:"Ravi", role:"security"}` as Admin | 201, `Location` header to the new user, body `{data:{user, initialCredential}}`. `user.username="ravi.k"`, `role="security"`, `active=true`, `mustChangeCredential=false`, `version=1`, `lockedUntil=null`, `lastLoginAt=null`. `initialCredential` matches `^\d{6}$`. Header `Cache-Control: no-store` | AC-U-1, U-1, §4 |
| TC-USR-005 | API | P1 | + | Same call with role `ta`, then role `admin` | 201 each; `initialCredential` is 16 chars from letters and digits 2-9 only; `mustChangeCredential=true` | AC-U-2, U-1, U-7 |
| TC-USR-006 | API | P1 | - | Create with username that exists differing only in case (`ravi.k` exists, send `RAVI.K` and `Ravi.k`) | 409 `USERNAME_TAKEN`. No second user in list. UI: error appears as a **field error under username**, dialog stays open with values kept | AC-U-4, EC-1, UX 4 |
| TC-USR-007 | UI+API | P2 | - | Create with the username of the deactivated `ta.off` | 409 `USERNAME_TAKEN` (accounts are never deleted, name stays taken) | U-1, U-5 |
| TC-USR-008 | API | P1 | B | Usernames: `ab` (2), `abc` (3), 32 chars, 33 chars | 2 and 33 → 422 `VALIDATION_ERROR` with `details[{path:"username"}]`; 3 and 32 → 201 | AC-U-4, §4 field rules |
| TC-USR-009 | API | P1 | - | Usernames with illegal characters: `ravi k`, `ravi@k`, `rávi`, `ravi!`, emoji, `ravi/k`, empty string, only spaces | All 422, no user created, no 500 | AC-U-4, §4 |
| TC-USR-010 | API | P2 | + | Username ` Ravi.K ` (leading/trailing spaces) and `r.k_x-9` | Trimmed and lowercased: `ravi.k`, `r.k_x-9`, both 201 | §4 field rules |
| TC-USR-011 | API | P1 | B | Display name: empty, `   `, 1 char, 100 chars, 101 chars | Empty and whitespace-only → 422; 1 and 100 → 201 (stored trimmed); 101 → 422 | §4 field rules |
| TC-USR-012 | API | P1 | - | Role values: `ADMIN`, `superadmin`, `manager`, empty, null, number 1, missing field | 422 for all. Only `admin`, `ta`, `security` accepted | §4 field rules |
| TC-USR-013 | API | P1 | S | Mass assignment on create: extra fields `active:false`, `id`, `version`, `password`, `credential`, `initialCredential`, `mustChangeCredential:false`, `createdById`, `lockedUntil` | 422 for every unknown property (strict schema); no user created. A client can never choose a credential | U-1, §3 dto strict, Admin cannot choose PIN |
| TC-USR-014 | API | P2 | - | Bad bodies: invalid JSON, empty body, array instead of object, wrong types (`displayName:123`), wrong `Content-Type`, 1 MB body | Clean 4xx (`MALFORMED_REQUEST` 400 or 422); no 500; no stack trace | S |
| TC-USR-015 | UI | P1 | + | In the create form type `  Ravi.K  ` and a display name with spaces around, submit | Created as `ravi.k`; the list shows the lowercase name and trimmed display name | §4, FE-§7 |
| TC-USR-016 | UI | P2 | - | Form validation: submit empty form; 2-char username; username with space; display name 101 chars | Inline field errors (blur and submit); no request sent while invalid (Network tab) | FE-§7 `userSchema`, UX 1 |
| TC-USR-017 | UI | P1 | - | Click Submit twice quickly (also Enter key twice) | Exactly one `POST /users` request; submit disabled while pending; one user created; no spurious "username taken" error | UX 1, EC-2 |
| TC-USR-018 | UI | P2 | - | Hostile display name `<script>alert(1)</script>` and `<b>x</b>`; username only plain | Stored; appears as plain text in table, reveal dialog, confirm dialogs and audit view; no script runs, no bold rendering | S, UX (text only) |
| TC-USR-019 | UI | P2 | + | Unicode display name `रवि कुमार`, accented, emoji | Accepted (1-100 chars), displayed correctly in list and dialogs | §4 |
| TC-USR-020 | UI | P2 | - | Offline: DevTools → Offline, submit create | Clear error, no queued request, after going online nothing was created (refresh list); no credential dialog shown | UX 1, FE-§6 (`networkMode:'always'`, `retry:0`) |
| TC-USR-021 | UI | P1 | + | After create, close the dialog and open the list on another browser (Admin 2) | New row visible on Admin 2's list after the window regains focus or within 60 s (refetch; users are not live, no Refresh button) | FE-§6 last para, PD USERS-Q8 |

---

## 2. Initial credentials: reveal, secrecy, quality

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-030 | UI | P1 | + | Create a user, inspect the reveal dialog | States credential type (6-digit PIN for Security, temporary password for staff), "This is shown once", a Copy button, and an "I have noted it" button | UX 3, FE-§5 CredentialRevealDialog |
| TC-USR-031 | UI | P2 | + | Click Copy, paste into a text field | Pasted value equals the displayed credential exactly (no spaces/newline) | FE-§5 |
| TC-USR-032 | UI | P1 | S | After create: reload page, press Back/Forward, reopen `/admin/users`, open the user's Edit dialog, use the row menu | Credential cannot be found anywhere. Dialog does not reopen on reload. Only way to get a new one is Reset | UX 3, EC-8 |
| TC-USR-033 | UI | P1 | S | During create and reset, check: URL, toasts, browser console, Local/Session storage, IndexedDB, page title | The credential appears nowhere except inside the dialog | UX 3 |
| TC-USR-034 | API | P1 | S | After create, call `GET /users`, `GET /users/:id`, the audit feed for that user, and trigger a 409 and a 412 on that user | None of the responses (including error bodies, `current`) contains the credential, `credentialHash`, `$argon2`, `failedAttempts` | AC-U-1, U-10 |
| TC-USR-035 | API | P1 | S | In DevTools Network, search all responses for the credential string after a create | It appears in exactly one response (`POST /users`) | U-10, §4 |
| TC-USR-036 | API | P2 | S | Check response headers of `POST /users` and `POST /users/:id/reset-credential` | `Cache-Control: no-store` on both; no `ETag` that could cache the body | §4 |
| TC-USR-037 | API | P1 | X | Create 30+ Security users (Runner loop) and reset one user's PIN 30+ times; collect all PINs | Every value is exactly 6 digits; none is all-equal (`000000`..`999999`) or a straight run (`123456`, `654321`, `012345`, `987654`...); values vary (not a counter or a fixed value) | U-7, AC-U-1 |
| TC-USR-038 | API | P1 | X | Create 30+ TA/Admin users and resets; collect passwords | All 16 chars; only letters and digits 2-9 (never `0`, `1`, `I`, `l`, `O`, symbols or spaces); all different | U-7, AC-U-2 |
| TC-USR-039 | UI | P2 | + | Admin loses the credential: after "I have noted it" (the only way to close the dialog), forget it, then Reset | Old credential is dead; Reset shows a new one; there is no "show again" | EC-8, PD USERS-Q12 |
| TC-USR-040 | UI+API | P1 | + | Log in as the new user with the shown credential (Security with PIN and device id; TA with password) | Login works. TA/Admin: only change-credential, me, logout allowed until password changed (`403 CREDENTIAL_CHANGE_REQUIRED` on other routes). Security goes straight to the gate | U-1, §10.1 first login |
| TC-USR-041 | UI | P1 | S | In the reveal dialog (after create, and after reset) press Esc, click outside the dialog, and try any other close control except the button | Dialog cannot be dismissed by Esc or an outside click; only "I have noted it" closes it. A Copy button is present. Reload does not bring the dialog back | PD USERS-Q12, UX 3 |

---

## 3. List, search, filter, sort, paging

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-050 | UI | P1 | + | Open `/admin/users` with the standard users | Skeleton first, then a table: username, display name, role badge, status (Active / Deactivated / "Locked until HH:mm" IST), last login (IST). Active row menu: Edit, Reset credential, Unlock (only if locked now), Deactivate. Deactivated row menu: Activate only. Reset is disabled on your own row. Default status filter is Active; 25 rows per page with a pager | FE-§5 UserTable, UX 1, PD USERS-Q5, Q8 |
| TC-USR-051 | API | P1 | S | `GET /users` and `GET /users/:id` raw JSON | Each user has exactly: `id, username, displayName, role, active, lockedUntil, lastLoginAt, version, mustChangeCredential`. No `credentialHash`, `failedAttempts`, `createdById`, `deactivatedAt`. Response envelope `{data, meta:{page,pageSize,total}}` | §4, U-10, AC-U-14 |
| TC-USR-052 | API | P1 | + | `GET /users?role=security`, then `ta`, then `admin` | Only users of that role; `meta.total` equals the number of rows over all pages | AC-U-15 |
| TC-USR-053 | API | P1 | + | `GET /users?active=true`, then `active=false` | Only active / only deactivated (`ta.off` appears only in the second) | AC-U-15 |
| TC-USR-054 | API | P1 | + | `GET /users?q=ra`, `q=RA`, `q=sharma`, part of a username, part of a display name | Case-insensitive partial match on username or display name; both fields searched | AC-U-15, §4 |
| TC-USR-055 | API | P1 | B | `q` length: empty, 1 char, 2 chars, 100 chars | 1 char (after trim) → 422 `VALIDATION_ERROR`. 2 chars works. Empty, whitespace-only (`q=%20%20`) or absent = no filter (200, all users). `q=" ra "` behaves as `ra` (trimmed) | EC-13, §4, U-22, PD USERS-Q9 |
| TC-USR-056 | API | P2 | - | Hostile `q`: `%`, `_`, `'`, `"; DROP TABLE`, `<script>`, emoji, very long (1000 chars) | No 500, no error page; treated as text; `%` and `_` are literal characters (`q=%25` matches only names containing a real `%`, `q=__` only names containing `__`), not wildcards; the table remains intact afterwards | S, U-22, PD USERS-Q9 |
| TC-USR-057 | API | P1 | + | `GET /users?role=security&active=true&q=ra&page=1` | Only users matching all three; `meta.total` correct; `lockedUntil` is `null` for locks already expired | AC-U-15 |
| TC-USR-058 | API | P2 | B | Paging with 30+ users: `page=1`, `page=2`, last page, one past the last, `page=0`, `page=-1`, `page=abc`, `pageSize` 1, 0, 1000 | No `pageSize` → 25 rows. Pages do not overlap or skip users; sum of rows = `meta.total`. `pageSize=100` works; `pageSize` 101, 0, 1000, `page=0`, `page=-1`, `page=abc` → 422 `VALIDATION_ERROR`; one past the last page → 200 with `data:[]` and the real `meta.total`. Never 500 | §4, U-22, EC-23, PD R4, USERS-Q1 |
| TC-USR-059 | API | P2 | + | `sort=username`, `displayName`, `lastLoginAt`, no sort | Default is `username` ascending; each sort orders correctly ascending; `-username`, `-displayName`, `-lastLoginAt` order descending. Users with `lastLoginAt = null` come last in both directions (see TC-USR-066) | §4, U-22, PD R4, USERS-Q1 |
| TC-USR-060 | API | P2 | - | `sort=role`, `sort=password`, `sort=-role`, `role=boss`, `active=maybe` | 422 `VALIDATION_ERROR`; no 500 | §4 (422), U-22 |
| TC-USR-061 | UI | P1 | + | Use the Users page controls: role filter (All/Security/TA/Admin), status filter (Active default, Deactivated, All), search box, pager (25 per page) | Table shows the same users as the matching API call; EmptyState "No users match" when none. There is no Refresh button | UX 1, FE-§6 `useUsers`, PD USERS-Q8 |
| TC-USR-062 | UI | P2 | + | Block the network and reload the page | Inline error with Retry; Retry loads the list | UX 1 |
| TC-USR-063 | UI | P2 | + | Log in as `sec.a` on the gate, then check the row of `sec.a` | `lastLoginAt` shows the login time in IST (after refresh); a failed login does not change it | FE-§5, U-14 |
| TC-USR-064 | UI | P2 | X | Admin 1 has the list open; Admin 2 creates/deactivates a user | Admin 1's list does **not** change live (no socket events); it changes after the window regains focus or within 60 s (automatic refetch); there is no Refresh button | FE-§6 last para, PD USERS-Q8 |
| TC-USR-065 | UI | P3 | + | Row "Locked until" badge for a locked user | Shows "Locked until HH:mm" in IST while the lock is in the future. On an open page it updates on refetch (focus or 60 s), not live | UX 5, FE-§5, PD USERS-Q11 |
| TC-USR-066 | API | P2 | B | `GET /users?sort=lastLoginAt` and `sort=-lastLoginAt` with some users never logged in (`lastLoginAt` null) | Ascending: oldest login first; descending: newest first; users with null `lastLoginAt` are last in **both** directions; equal values keep a stable order across pages | U-22, PD R4, USERS-Q1 |
| TC-USR-069 | API | P3 | B | `GET /users?foo=1&role=ta`; then `GET /users?role=ta&active=` | Unknown param `foo` ignored (200); a known param with a bad value (empty `active`) → 422 | U-20, PD R2 |

---

## 4. Get one user

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-070 | API | P1 | + | `GET /users/:id` of an existing user | 200 user object; header `ETag: "<version>"` equals `version` in body | U-16, §4 |
| TC-USR-071 | API | P1 | - | Random valid UUID; id `abc`; empty id; 500-char id | Unknown UUID → 404. Malformed id (`abc`, 500 chars) → 404 `NOT_FOUND` (never 422). No 500, no stack trace | §4 (404), U-20, PD R2, USERS-Q4 |
| TC-USR-072 | API | P2 | + | Re-read ETag after each of: edit, deactivate, activate, reset, unlock; also after a failed login of that user | ETag/`version` +1 after each Admin action that changes something. After a failed or successful **login**, and after a no-op (unlock of a not-locked user, repeated deactivate/activate, PATCH with unchanged values), it does **not** change | U-14, U-16, U-19, EC-14, PD R5 |
| TC-USR-073 | API | P2 | S | As Admin call `GET`, `PATCH` (with `If-Match: "1"` and valid body), `reset-credential`, `unlock`, `deactivate`, `activate` on `/users/abc`; then the same as TA | Admin: 404 `NOT_FOUND` for every route. TA: 403 `FORBIDDEN` (role check comes before the id check). No 500 | U-20, EC-19, PD R1, R2, USERS-Q4 |

---

## 5. Edit user (display name, role) and optimistic locking

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-080 | UI | P1 | + | Row menu → Edit `ta.one`, change display name, Save | `PATCH /users/:id` sent with `If-Match: "<loaded version>"`; row shows the new name; version +1; username field was read-only | FE-§5 UserFormDialog, FE-§6 |
| TC-USR-081 | API | P1 | + | `PATCH {displayName:"New"}` with `If-Match` = current version (3) | 200 `UserDTO`, `version=4` | AC-U-5, U-3, U-16 |
| TC-USR-082 | API | P1 | - | `PATCH` without `If-Match` | 428 `PRECONDITION_REQUIRED`; user unchanged | AC-U-5, EC-6 |
| TC-USR-083 | API | P1 | - | `PATCH` with stale `If-Match "2"` on a version-3 user | 412 `VERSION_CONFLICT` with `error.current` = full current user object (no credentials); user unchanged | AC-U-5, EC-5 |
| TC-USR-084 | API | P3 | B | `If-Match` unquoted `3`, weak `W/"3"`, `abc`, empty, `*`, huge number | `W/"3"` (weak) is accepted like `"3"` (200 when it matches the current version). Unquoted `3`, `abc`, empty header value, `*` → 422 `VALIDATION_ERROR`. A well-formed but huge/stale number (`"99999999"`) → 412. Header absent → 428 (see TC-USR-082). No 500 | S8, U-20, PD R3, USERS-Q3 |
| TC-USR-085 | API | P1 | + | `ta.one` → `PATCH {role:"admin"}`; then `adm.new` → `{role:"ta"}` while another active Admin exists | 200 both. Audit `user.updated` with before/after role. `mustChangeCredential` unchanged | AC-U-6, U-3, U-11 |
| TC-USR-086 | API | P1 | - | Security user → `{role:"ta"}` and `{role:"admin"}`; TA/Admin → `{role:"security"}` | 422 `VALIDATION_ERROR`, `details[{path:"role", message:"Cannot switch between security and staff; create a new user"}]`. User unchanged, no audit row | AC-U-6, EC-7, U-3 |
| TC-USR-087 | UI | P1 | - | Edit a Security user: open the role select. Then a TA user, then an Admin | Security: only Security offered (`ta`/`admin` not offered). TA and Admin: `ta` and `admin` offered, `security` not | AC-F-24, FE-§5 |
| TC-USR-088 | API | P1 | S | `PATCH` with `username`, `active`, `password`, `credential`, `version`, `id`, `{}` (empty body), unknown key | 422 `VALIDATION_ERROR` for each (username is immutable; every unknown body key is rejected; "at least one field" rule). No change, no audit row | U-3, U-20, §4, §3 strict, PD R2 |
| TC-USR-089 | API | P2 | B | `PATCH displayName` empty, whitespace, 1, 100, 101 chars, HTML text | Same boundaries as create (empty/101 → 422); text stored as text | §4 |
| TC-USR-090 | API | P2 | - | `PATCH` unknown UUID with valid body and `If-Match` | 404 | §4 |
| TC-USR-091 | API | P2 | B | `PATCH` with the same values the user already has (no real change), with valid `If-Match` | 200 with the current `UserDTO`; `version` unchanged (same ETag); no `user.updated` audit row; no event | U-19, AC-U-18, PD R5, USERS-Q2 |
| TC-USR-092 | API | P2 | + | `PATCH` display name of a **deactivated** user | Allowed: 200, `version` +1, one `user.updated` audit row; user stays deactivated | U-19, EC-17, PD USERS-Q2 |
| TC-USR-077 | API | P1 | S | As Admin (with another active Admin present) `PATCH` your **own** id with `{role:"ta"}` (valid `If-Match`); then with `{displayName:"New name"}` | Role change: 409 `INVALID_TRANSITION` with `details.reason="SELF_ACTION"`; no change, no audit row, session intact. Display name only: 200, `version` +1, audit row | U-17, AC-U-16, PD USERS-Q5 |
| TC-USR-093 | UI | P1 | C | Admin 1 and Admin 2 open Edit on the same user. Admin 2 saves a new display name; then Admin 1 saves a different change | Admin 1 gets 412; blocking banner "Someone else changed this." with **Load latest** and **Reapply my changes**; nothing saved yet | AC-F-4, UX 8, EC-5 |
| TC-USR-094 | UI | P1 | C | From TC-USR-093 click **Load latest** | Form is reset from `error.current` (Admin 2's values), my edits discarded; saving now works with the new version | UX 8 |
| TC-USR-095 | UI | P1 | C | From TC-USR-093 click **Reapply my changes** | Only the fields I edited are kept; all other fields and the `version` come from the current server data; a **second Save** is required and then succeeds (version +1 from the new one) | UX 8 |
| TC-USR-096 | UI | P1 | C | Admin 1 has Edit open on `sec.a`; Admin 2 deactivates (or resets, or unlocks) `sec.a`; Admin 1 saves | 412 conflict banner (those actions bump `version`); no data overwritten | U-16, UX 8 |
| TC-USR-097 | UI+API | P1 | + | Admin has Edit open on `ta.one`; meanwhile `ta.one` fails a login or logs in successfully; Admin saves | No 412: login counters and `lastLoginAt` do not change `version` | EC-14, U-14, AC-U-12 |
| TC-USR-098 | UI | P1 | S | On **your own** row: open the row menu | Deactivate disabled; **Reset credential disabled**; role in the Edit form cannot be changed; Edit display name still available and saves. The API rejects the same actions (TC-USR-077, 112, 136, 160) | UX 4, U-17, PD USERS-Q5, Q7 |
| TC-USR-099 | UI+API | P1 | + | Role change ends the user's sessions: (a) `ta.one` logged in, Admin promotes to Admin; `ta.one` calls `GET /users`. (b) `adm.two` logged in, demoted to TA; `adm.two` calls `GET /users` | The user's next request is 401 and the app sends them to login (no stale navigation). After logging in again: (a) `GET /users` 200 and Admin nav visible, (b) 403 `FORBIDDEN` and no Admin nav | U-3, U-18, AC-U-17, EC-21, PD USERS-Q10, AUTH-Q14 |

---

## 6. Deactivate and activate

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-100 | UI | P1 | + | Row menu → Deactivate on `ta.one` | ConfirmDialog states the consequence ("Signs the user out immediately"); on Confirm `POST /users/:id/deactivate`; row shows Deactivated | AC-F-2, UX 3 |
| TC-USR-101 | UI | P2 | - | Open the Deactivate confirm and Cancel / close it | No request sent; row unchanged | UX 3 |
| TC-USR-102 | UI+API | P1 | + | `ta.one` is logged in in another browser; Admin deactivates | `ta.one`'s next request is rejected (401) and the app sends them to login; `ta.one` cannot log in again: 403 `ACCOUNT_DEACTIVATED` | U-5, FE-§9 |
| TC-USR-103 | UI | P1 | + | `sec.a` logged in on the gate tablet; Admin deactivates `sec.a` | WebSocket frame `session.revoked` (DevTools WS) and the tablet goes to login within a few seconds; API calls from the old cookie fail | U-5, §6 events, FE-§9 |
| TC-USR-104 | API | P1 | + | `POST /users/:id/deactivate` on an active user | 200 `UserDTO` with `active=false`, `version` +1. Audit feed shows one `user.deactivated` row | AC-U-8, U-5 |
| TC-USR-105 | API | P1 | + | Repeat the same deactivate call 3 times | Each returns 200 `active=false`; no new audit row (still exactly one), no new `session.revoked` | AC-U-8, U-5 idempotent |
| TC-USR-106 | API | P1 | + | `POST /users/:id/activate` on the deactivated user | 200 `active=true`; Admin can see user as Active; **old credential works again**; `mustChangeCredential` unchanged; one `user.activated` audit row | AC-U-9, U-6 |
| TC-USR-107 | API | P2 | + | Activate an already active user (twice) | 200 `UserDTO`, no extra audit row (idempotent) | U-6 |
| TC-USR-108 | UI | P1 | + | Row menu on a Deactivated user | Offers **Activate only** (no Edit, Reset, Unlock or Deactivate); after Activate the row shows Active. (Visible with the status filter Deactivated or All) | FE-§5, PD USERS-Q8 |
| TC-USR-109 | API | P1 | - | Deactivate/activate unknown UUID | 404 | §4 |
| TC-USR-110 | UI+API | P1 | + | History survives: `ta.one` created a visit and was audited; Admin deactivates `ta.one` | User still listed (filter Deactivated); visit shows the creator; audit viewer shows display name of the deactivated user; the user is not deleted | U-5, EC-10 |
| TC-USR-111 | API | P2 | - | `DELETE /users/:id`, `PUT /users/:id`, `POST /users/:id` (no action) | Not allowed (404/405), never deletes; no 500. There is no delete, rename or self-service profile route | §10 out of scope, U-2 |
| TC-USR-112 | API | P1 | - | Admin A (with another active Admin present) calls `POST /users/<A's id>/deactivate` | 409 `INVALID_TRANSITION` with `details.reason="SELF_ACTION"`; A stays active, `version` unchanged, session still valid, no audit row, no `session.revoked` | U-17, AC-U-16, PD USERS-Q5 |
| TC-USR-113 | UI+API | P2 | + | `sec.locked` is locked and then deactivated; Admin activates the user; check `lockedUntil` and try the correct PIN | Activate does **not** clear the lock: `lockedUntil` is unchanged and login still returns 423 until the lock expires or Admin unlocks. The "Locked until" badge updates on the next refetch (focus or 60 s) | U-6, EC-22, PD USERS-Q11 |

---

## 7. Last-admin protection and self-actions

Setup: for single-admin cases deactivate all admins but `adm.one` (keep `ta.*` and `sec.*`). Use the API for self-actions, because the UI disables them. Self-actions (deactivate, role change, reset on your own account) are rejected with 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}` **before** the last-admin guard, so `LAST_ADMIN` is reached in practice only when two Admins act on each other at the same time (TC-USR-127, 128).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-120 | API | P1 | - | Only one active Admin (`adm.one`) calls `POST /users/<own id>/deactivate` | 409 `INVALID_TRANSITION` `details.reason="SELF_ACTION"` (not `LAST_ADMIN`); account still active, `version` unchanged, session still valid, no audit row, no `session.revoked` | AC-U-7, EC-3, U-4, U-17, PD USERS-Q5, Q7 |
| TC-USR-121 | API | P1 | - | Same admin calls `PATCH {role:"ta"}` on self with correct `If-Match` | 409 `SELF_ACTION`; role unchanged, no audit row | AC-U-7, U-4, U-17 |
| TC-USR-122 | API | P1 | - | Two admins exist but `adm.two` is **deactivated**; `adm.one` deactivates/demotes self; then `adm.one` demotes the deactivated `adm.two` to TA | Self-actions: 409 `SELF_ACTION`. Demoting the inactive `adm.two`: 200 (no active Admin is lost; inactive admins never count toward the guard) | U-4, U-17, U-19 |
| TC-USR-123 | API | P1 | + | Two active Admins: `adm.one` demotes `adm.two` to TA | 200; `adm.two`'s sessions end (next call 401). Then `adm.one` is the only active Admin and cannot remove self (TC-USR-120 state: `SELF_ACTION`) | AC-U-7, U-4, U-18 |
| TC-USR-124 | API | P1 | + | Two active Admins: `adm.one` deactivates `adm.two` | 200; `adm.two`'s sessions are revoked (next call 401); `adm.one` remains active and can keep working. Calling the same on own id is TC-USR-112 (409) | U-4, U-5, EC-3 |
| TC-USR-125 | API | P2 | + | Last-admin guard does not apply to non-admins | Deactivating or editing TA/Security users works while only one Admin exists | U-4 |
| TC-USR-126 | API | P2 | + | Recovery: with `adm.two` inactive, `adm.one` activates `adm.two` | Succeeds; both active again, protection lifts | U-6, U-4 |
| TC-USR-127 | UI | P1 | C | Two Admins A and B in two browsers, each opens the list; A clicks Deactivate on B and B clicks Deactivate on A at the same moment; repeat 5-10 times with reactivation in between | Exactly one succeeds; the other shows "At least one active Admin is required." (409 `LAST_ADMIN`; or a login redirect if its session was already ended) and the row is unchanged. Never both deactivated | AC-F-3, UX 4, EC-4, AC-U-7 |
| TC-USR-128 | API | P1 | C | Parallel API: A demotes B to TA while B demotes A to TA (and A deactivates B while B demotes A) | Exactly one 200 and one 409 `LAST_ADMIN`; at least one active Admin always remains | AC-U-7, EC-4 |
| TC-USR-129 | API | P2 | - | After every `LAST_ADMIN` and `SELF_ACTION` rejection: read the user, version, audit feed | Nothing changed, no audit row (atomic) | U-4, U-11, U-17 |
| TC-USR-160 | API | P1 | S | Self-action matrix as Admin A with another active Admin present: `reset-credential`, `deactivate`, `PATCH {role}` on A's own id; then the same three as TA on the TA's own id; then A changes own password via `POST /auth/change-credential` | A: all three → 409 `INVALID_TRANSITION` `details.reason="SELF_ACTION"`, nothing changes, no audit rows. With stale `If-Match` the PATCH → 412 first (412 before 409). TA: 403 `FORBIDDEN`. Own password change works | U-17, U-20, AC-U-16, PD R1, USERS-Q5 |

---

## 8. Reset credential

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-130 | UI | P1 | + | Row menu → Reset credential on `sec.a` | ConfirmDialog states "Signs the user out immediately"; after Confirm the reveal dialog shows a new 6-digit PIN with "shown once" | UX 3, AC-F-1 |
| TC-USR-131 | UI | P1 | + | Reset on `ta.one` | Reveal dialog with temporary password (16 chars); user list: `mustChangeCredential=true` (API); user must change it at next login | FE-§9, U-8 |
| TC-USR-132 | UI+API | P1 | + | After reset, log in with the **old** credential, then the new one | Old → 401 `INVALID_CREDENTIALS`; new → success (staff then forced to change password) | AC-U-11, U-8 |
| TC-USR-133 | UI+API | P1 | + | `sec.a` logged in on the tablet; Admin resets their PIN | Session revoked: tablet goes to login; old cookie gets 401; audit feed has `user.credential_reset` and an `auth.session_revoked` row | AC-U-11, R1, U-8 |
| TC-USR-134 | UI+API | P1 | + | `sec.locked` (5 wrong PINs, locked). Admin resets | Lock cleared at once: login with the new PIN works, `lockedUntil` null, failed counter back to 0 (a wrong PIN shows 4 attempts remaining) | EC-9, U-8 |
| TC-USR-135 | API | P2 | + | Reset on the deactivated `ta.off` | 200 with new credential; user still cannot log in (403 `ACCOUNT_DEACTIVATED`) until activated, then the new credential works, old one not | U-8 |
| TC-USR-136 | UI+API | P1 | - | Admin tries to reset **their own** credential (UI: own row; API: `POST /users/<own id>/reset-credential`) | UI: Reset is disabled on the own row. API: 409 `INVALID_TRANSITION` `details.reason="SELF_ACTION"`; no credential issued, own session intact, no audit row. The Admin changes their own password via change-credential | EC-11, U-8, U-17, PD USERS-Q5 |
| TC-USR-137 | API | P1 | S | Reset response and audit | `{data:{initialCredential}}` only; audit row `user.credential_reset` has `meta.mustChangeCredential` and no credential or hash; `version` +1 | U-8, U-10, U-11 |
| TC-USR-138 | API | P1 | S | Admin tries to choose a credential: `POST /users/:id/reset-credential` with `{"credential":"123456"}`, `{"secret":"123456"}`, `{"newSecret":"..."}` | 422 `VALIDATION_ERROR` (unknown body key); no credential is changed, so the chosen value never works | §10.1 first login, L4, U-20, PD R2, USERS-Q13 |
| TC-USR-139 | API | P1 | S | `sec.a` calls `POST /auth/change-credential`; `sec.a` calls `POST /users/<own id>/reset-credential` | Both 403 `FORBIDDEN`. A guard can never change their own PIN | EC-15, R12 |
| TC-USR-140 | API | P1 | - | Reset on unknown UUID | 404 | §4 |
| TC-USR-141 | UI | P1 | + | Reset for a Security user vs a staff user | Security PIN 6 digits, `mustChangeCredential=false`; staff temporary password, `mustChangeCredential=true` | U-8, AC-U-11 |
| TC-USR-142 | UI+API | P1 | + | `ta.one` logs in with the reset temporary password | Forced to change password; other routes `403 CREDENTIAL_CHANGE_REQUIRED` until changed; new password must be 10+ characters | U-8, §10.1 |

---

## 9. Unlock and lockout

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-150 | UI+API | P1 | + | Enter a wrong PIN 5 times for `sec.a` (login screen). Then try the correct PIN | 5th failure locks: 423 `ACCOUNT_LOCKED` with `retryAfterSeconds` ~900; correct PIN also refused while locked. Admin list shows "Locked until HH:mm" about 15 min ahead (IST) | §10.1, UX 5 |
| TC-USR-151 | UI | P1 | + | Row menu on locked vs unlocked users | **Unlock** appears only while `lockedUntil` is in the future | FE-§5, UX 5 |
| TC-USR-152 | UI+API | P1 | + | Click Unlock on `sec.a` | `POST /users/:id/unlock` → 200 `UserDTO` with `lockedUntil=null`; toast shown; badge gone; `sec.a` logs in with the **unchanged** PIN; audit `user.unlocked` with `before.lockedUntil` and `before.failedAttempts` | AC-U-10, U-9, UX 5 |
| TC-USR-153 | API | P2 | + | Unlock a user who is not locked (twice) | 200 current `UserDTO`; `version` unchanged; no audit row; no event; no credential change | U-9, U-19, AC-U-18, PD R5, USERS-Q2 |
| TC-USR-154 | API | P2 | - | Unlock unknown UUID | 404 | §4 |
| TC-USR-155 | UI+API | P1 | + | Lock expiry (wait 15 min, or `LOGIN_LOCK_MINUTES=1`): refresh list | `lockedUntil` is `null` in API for the past lock; badge gone; login works without Admin action. First wrong PIN afterwards shows 4 attempts remaining (counter restarts at 1) | §4, AC-U-12 |
| TC-USR-156 | API | P2 | C | Fire 10 wrong logins for one user **in parallel**, then check `lockedUntil`; send 5 more wrong logins while locked | Locked after the 5th counted failure; `lockedUntil` = first lock time + 15 min and is **not pushed further** by later failures; `version` unchanged | AC-U-12, U-14 |
| TC-USR-157 | API | P2 | + | 4 wrong logins, then 1 correct login, then 4 wrong | Success resets the counter; the second series does not lock (needs 5 consecutive) | §10.1, U-14 |
| TC-USR-158 | UI | P3 | X | Unlock a user while their lock expires at the same moment (use `LOGIN_LOCK_MINUTES=1`) | No error; state ends unlocked | U-9 |
| TC-USR-159 | API | P2 | + | Unknown username logins (5x) | Same 401 shape as real users; no user is created or locked in the list | L10 (auth) |

---

## 10. Roles, permissions, security

Routes of this module (8): `GET /users`, `POST /users`, `GET /users/:id`, `PATCH /users/:id`, `POST /users/:id/reset-credential`, `POST /users/:id/unlock`, `POST /users/:id/deactivate`, `POST /users/:id/activate`.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-170 | API | P1 | S | Call all 8 routes with **no session** (also with a garbage cookie) | 401 for every route; body contains no user data | AC-U-3, U-2 |
| TC-USR-171 | API | P1 | S | Call all 8 routes as **TA** (valid body and `If-Match` where needed) | 403 `FORBIDDEN` for every route; nothing changes | AC-U-3, U-2 |
| TC-USR-172 | API | P1 | S | Call all 8 routes as **Security** with a valid `X-Device-Id` | 403 `FORBIDDEN` for every route; nothing changes. The same Security session **without** `X-Device-Id` → 400 `DEVICE_ID_REQUIRED` on every route (device check comes before the role check) | AC-U-3, U-2, U-20, PD R1, USERS-Q6 |
| TC-USR-173 | API | P1 | + | Call all 8 routes as **Admin** with valid data | All succeed with the documented codes (200/201) | U-2 |
| TC-USR-174 | API | P1 | S | As TA and as Security (valid device id): `GET /users/<random UUID>`, `PATCH` with invalid body, `POST` with duplicate username | Always 403, never 404/422/409 (no information leak about existing users or usernames) | U-2 |
| TC-USR-175 | UI | P1 | S | Log in as TA, then as Security. Look at navigation and open `/admin/users` directly | "Admin" is hidden in the nav; direct URL shows Forbidden/redirect; **no** `/users` request leaves the browser (Network tab) | UX 2, AC-F-17 |
| TC-USR-176 | API | P1 | S | Privilege escalation by TA: `PATCH /users/<own id> {role:"admin"}`; `POST /users {role:"admin"}`; reset own credential | All 403. There is no self-service profile edit for anyone but Admin | U-2 |
| TC-USR-177 | API | P1 | S | Mutating calls without `X-Requested-With: ivm`, and with a foreign `Origin`, as a valid Admin | 403 `FORBIDDEN` with `details.reason="csrf"`; nothing changes; no audit row | N6 (CSRF), PD GATE-Q10, R7 |
| TC-USR-178 | API | P1 | S | Use the cookie of a **deactivated** Admin; use a cookie after logout; a tampered cookie | 401 for all; no data returned | U-5, §6 |
| TC-USR-179 | API | P2 | S | SQL/NoSQL probes: `q=' OR 1=1--`, id `1;DROP TABLE "User"`, username `a' OR '1'='1` | No 500; no extra rows; 404/422 as appropriate; list unchanged afterwards | S |
| TC-USR-180 | API | P1 | S | Search every response and **error** body of this module for `credentialHash`, `$argon2`, `pepper`, `failedAttempts`, `password`, a known credential, stack trace lines (`at `, file paths) | None present | U-10, AC-U-14 |
| TC-USR-181 | API | P2 | S | Admin hammers `GET /users` 310 times within a minute | The 301st request within the minute (and later) → 429 `RATE_LIMITED` with `Retry-After` (300/min/user); normal use never throttled; the 429 is not a failed login and writes no audit row | root §6.1 rate limits, U-21, PD R6, USERS-Q14 |
| TC-USR-182 | API | P2 | S | Security session used with a **different** `X-Device-Id` on a `/users` route | 401 `UNAUTHENTICATED` (device mismatch) and no data. The real session is not revoked; an `auth.device_mismatch` audit row is written (throttled to 1/min/session) | S10 / R12, PD GATE-Q10, AUTH-Q1, AUTH-Q10 |
| TC-USR-183 | UI | P3 | S | Log out in Admin tab 1; in tab 2 click any user action | Request fails with login redirect; no action applied; no credential dialog | §10.1 |
| TC-USR-184 | API | P2 | S | As Admin send 11 `POST /users` (distinct usernames) within a minute; repeat with `reset-credential` (different target users) and `unlock`; then 11 `GET /users/:id` | The 11th call of each sensitive write → 429 `RATE_LIMITED` with `Retry-After`; calls 1-10 succeed; no audit row and no user/credential change for the 429; the GETs are not limited (default 300/min). After the minute the limit resets | U-21, AC-U-20, PD R6, R7, USERS-Q14 |
| TC-USR-185 | API | P2 | S | Check order on `PATCH /users/:id` as Admin: (a) unknown UUID, no `If-Match`, invalid body; (b) known id, no `If-Match`, invalid body; (c) known id, `If-Match` stale, invalid body; (d) known id, `If-Match` stale, valid body; (e) own id, stale `If-Match`, role change | (a) 404; (b) 428; (c) 422; (d) 412; (e) 412 (stale version wins over `SELF_ACTION` 409). Business rules (`SELF_ACTION`, `LAST_ADMIN`) answer only after all of these pass | U-20, PD R1, USERS-Q6 |
| TC-USR-186 | API | P2 | S | As Admin call `GET /users` with no `X-Device-Id`, with `X-Device-Id: short`, with `X-Device-Id: ab cd!!`, and with a valid 36-char UUID | All 200: for Admin/TA the device id is optional and a malformed value is ignored (not rejected). Audit rows of mutating calls made with a malformed id carry no device id | U-20, AC-U-19, PD R8 |
| TC-USR-187 | API | P2 | - | `reset-credential`, `unlock`, `deactivate`, `activate`: send (a) no body and no `Content-Type`, (b) `{}`, (c) `{"x":1}` | (a) and (b) behave identically (normal success/no-op responses); (c) 422 `VALIDATION_ERROR`, nothing changes | U-20, AC-U-19, PD R2, USERS-Q13 |

---

## 11. Audit trail (observed through Admin audit viewer or `GET /admin/audit`)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-190 | UI+API | P1 | S | Perform one of each: create, edit display name, edit role, deactivate, activate, reset, unlock. Filter audit by `entityType=user` and the user id | Exactly **one** row per action: `user.created`, `user.updated` (x2), `user.deactivated`, `user.activated`, `user.credential_reset`, `user.unlocked`; each with actor name (the acting Admin), role, device short id, time (IST seconds) | AC-U-14, U-11, UX (audit) |
| TC-USR-191 | UI | P1 | S | Open the expanded rows | `user.created` after = `{username, role, active:true}`; `user.updated` before/after only for the changed fields among `displayName`, `role`; `user.credential_reset` `meta.mustChangeCredential`; `user.unlocked` before has `lockedUntil` and `failedAttempts` | U-11 |
| TC-USR-192 | UI+API | P1 | S | Read all those rows (UI diff and raw JSON) | No credential, no `credentialHash`; `failedAttempts` appears **only** as `before.failedAttempts` of the `user.unlocked` row (a count, allow-listed) and nowhere else; no full PIN/password anywhere | AC-U-14, U-10, U-11, PD AUDIT-Q11 |
| TC-USR-193 | API | P1 | S | Failed and no-op calls: 403, 409 `USERNAME_TAKEN`, 409 `LAST_ADMIN`, 412, 422, 428, repeated deactivate of an inactive user, activate of an active user, unlock of an unlocked user, PATCH with unchanged values, 409 `SELF_ACTION`, 429 | **No** audit row is written for any of them | U-5, U-6, U-9, U-11, U-19, U-21, AC-U-8, AC-U-18, PD R5, R7 |
| TC-USR-194 | UI | P2 | + | Audit row for a user action done by an Admin that is later deactivated | Actor column still shows that Admin's display name | EC-10, UX (audit) |
| TC-USR-195 | UI | P2 | + | After a reset, deactivate or `ta ↔ admin` role change of a logged-in user | Audit also has `auth.session_revoked` for that user (not `auth.logout`) | R1, U-18, PD AUTH-Q14 |

---

## 12. Cross-module effects

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-210 | UI | P1 | + | Admin creates `sec.new`; guard logs in on the gate tablet (device id present) with the shown PIN; performs an arrive; Admin looks at audit feed | Login works with no forced change; the arrive is attributed to `sec.new` (individual accounts) | D12, E15, U-1 |
| TC-USR-211 | UI | P1 | + | Shift change: `sec.a` and `sec.b` both exist; `sec.a` logged in on the tablet; `sec.b` logs in on the same tablet. Admin deactivates `sec.a` | Actions are attributed to each guard; deactivating `sec.a` does not disturb `sec.b` | E15, U-5 |
| TC-USR-212 | UI | P1 | + | `ta.one` promoted to Admin while logged in; `ta.one` clicks anything; logs in again; opens Admin pages and edits a user | After promotion `ta.one`'s next request sends them to login (sessions ended). After a fresh login the Admin nav is visible, the pages work, and the user appears as Admin in the list | U-3, U-18, PD USERS-Q10, AUTH-Q14 |
| TC-USR-213 | UI | P2 | + | TA creates a visit, then Admin deactivates the TA | Existing visits, dashboards and history still show the TA's name; the TA can no longer log in | EC-10 |
| TC-USR-214 | UI | P2 | + | After create or reset check Mailpit | No email is sent (credentials are only shown to the Admin) | §6, N6 |
| TC-USR-215 | UI+API | P2 | + | (Ask dev) fresh database, run the seed twice; log in as the seed admin | Exactly one Admin exists; `mustChangeCredential=true` so the first login forces a password change; the second seed run did not change the password or add a user; audit shows one system-actor `user.created` | AC-U-13, EC-12, U-15 |
| TC-USR-216 | UI | P2 | X | User created as TA, then `PATCH` to admin, then reset | Newly issued password works; role Admin; old sessions gone | U-3, U-8 |
| TC-USR-217 | UI+API | P1 | + | `adm.two` has the Admin console open (WS frames visible); `adm.one` changes `adm.two` to TA | A `session.revoked` socket frame reaches `adm.two`'s tab (or the next call is 401) and the app goes to login; audit feed has `user.updated` (role before/after) and `auth.session_revoked` for `adm.two`; exactly one `user.role_changed`-driven revocation | U-18, AC-U-17, PD USERS-Q10, AUTH-Q14 |

---

## 13. Connectivity and UI behaviour

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-230 | UI | P2 | - | Go offline and try: edit, reset, deactivate, activate, unlock | Each shows an error and nothing is queued or replayed after reconnect (check list and audit afterwards). A reset that fails shows no credential | FE-§6 (`networkMode:'always'`, `retry:0`) |
| TC-USR-231 | UI | P1 | X | Reset: cut the network **after** the click but before the response; reconnect and reload | Either the reset happened once (new credential unknown, so reset again) or not at all; never a shown credential that is not valid. Check audit row count = 1 or 0 | U-8 |
| TC-USR-232 | UI | P2 | X | Throttle to slow 3G; click Create, Reset, Deactivate, Unlock twice each | Submit button disabled while pending; one request per action; no double audit rows | UX 1 |
| TC-USR-233 | UI | P2 | + | Pending state on the list during actions | Buttons disabled while pending; list refreshes (invalidated) after create, deactivate, reset; row patched after unlock | FE-§6 |
| TC-USR-234 | UI | P3 | + | Keyboard: tab through dialogs, Enter submits, Esc closes confirm dialogs, focus trapped | Dialogs usable by keyboard; every button has a name | FE-§5 |
| TC-USR-235 | UI | P3 | X | Browsers: Chrome, Edge, Safari; window widths desktop and narrow | Table and dialogs usable; Copy works (clipboard permission); times IST | FE-§5, UX 20 |
| TC-USR-236 | UI | P2 | X | Mid-edit, let Admin's own session expire (or log out elsewhere), then Save | Redirect to login; no partial change; unsaved text may be lost, no error loops | §10.1 |

---

## 14. Concurrency: two actors (repeat each 5-10 times)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-250 | API | P1 | C | Two parallel `POST /users` with the same username (and with `RAVI` vs `ravi`) | Exactly one 201 and one 409 `USERNAME_TAKEN`; one user in the list; one `user.created` audit row | EC-2, AC-U-4 |
| TC-USR-251 | API | P1 | C | Two Admins `PATCH` the same user with the same `If-Match` at once | One 200, other 412 `VERSION_CONFLICT` with `current`; no lost update | AC-U-5, U-16 |
| TC-USR-252 | API | P1 | C | `PATCH` race with another action: Admin 1 PATCH with version N while Admin 2 deactivates/resets/unlocks the same user | PATCH gets 412 if the other action committed first; otherwise the other action succeeds and version moves on; never both applied with the same base version | U-16 |
| TC-USR-253 | API | P2 | C | 3 parallel `deactivate` calls for one user | All return 200; exactly one `user.deactivated` audit row; one `session.revoked` for the user | AC-U-8, U-5 |
| TC-USR-254 | API | P2 | C | 2 parallel `reset-credential` for one user | Both 200 with different credentials; **only one** of the two works at login (the later write); no 500; two `user.credential_reset` rows | U-8, U-19, EC-16, PD USERS-Q2 |
| TC-USR-255 | API | P1 | C | Mutual deactivate/demote of two Admins | See TC-USR-127/128: exactly one succeeds | AC-U-7, EC-4 |
| TC-USR-256 | UI+API | P1 | C | While Admin edits a user, that user fails and succeeds logins | No 412 on save (counters do not bump `version`) | EC-14, AC-U-12 |
| TC-USR-257 | API | P2 | C | Parallel `deactivate` and `activate` on the same user | Consistent final state (either active or inactive, matching the last committed audit row); no 500 | U-5, U-6 |
| TC-USR-258 | API | P2 | C | 20 parallel creates of different usernames | 20 distinct 201 responses with 20 different credentials; 20 audit rows | U-1, U-11 |

---

## 15. Usability

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-USR-270 | UI | P2 | X | Give a non-technical admin only the goal "give a new guard access to the gate and hand over the PIN". No help | Completes create and copying the PIN without confusion; understands it is shown once; note unclear words | D12, UX 3 |
| TC-USR-271 | UI | P2 | X | Goal: "A guard forgot the PIN and is locked out" | Finds Reset (new PIN) or Unlock (same PIN) and knows when to use which; messages clear | EC-15, UX 5 |
| TC-USR-272 | UI | P3 | X | Read all texts (confirm dialogs, errors, badges) | Plain language, consequences stated ("Signs the user out immediately"), no raw error codes visible to the Admin | UX 3, 4 |

---

## 16. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Credential leak hunt."** Create, reset, fail, refresh, go back, open DevTools everywhere (Network, storage, console, WS frames), try to find any credential or hash after the dialog closes.
2. **"Locked out Admin."** Try every way (UI, API, races, two browsers, role changes, deactivate, demote) to end up with zero active Admins or an Admin who cannot log in.
3. **"Stale Admin screen."** Keep two Admin browsers open on the list and edit dialogs; change the same users from both; check conflict banners, rows, versions, audit.
4. **"Guard on shift."** With a guard logged in on the gate, change their account (deactivate, reset, role attempts, unlock) and watch the tablet and the audit feed.
5. **"Naming zoo."** Usernames and display names with case, spaces, Unicode, HTML, SQL, extreme lengths; check list, dialogs, audit and search all behave.
6. **"Role bleed."** As TA and Security try every URL, route, header trick and response search for anything from the Admin console.
7. **"Lock and time."** Locks, expiry, repeated failures, unlock, reset during a lock, activation of a locked user (the lock stays, PD USERS-Q11).

---

## 17. Traceability (spec acceptance and rules → test cases)

| Spec | Test cases |
|---|---|
| AC-U-1 (create Security) | TC-USR-002, 004, 034, 037 |
| AC-U-2 (create TA, credential form) | TC-USR-001, 005, 038; hash verify/DB column differs from plaintext is developer-only |
| AC-U-3 (403/401) | TC-USR-170..176 |
| AC-U-4 (username) | TC-USR-006..010, 250 |
| AC-U-5 (If-Match) | TC-USR-081..084, 251 |
| AC-U-6 (role switch) | TC-USR-085..087 |
| AC-U-7 (last admin; self-action blocked first) | TC-USR-112, 120..129, 160, 255 |
| AC-U-8 (deactivate) | TC-USR-100..105, 253 |
| AC-U-9 (activate) | TC-USR-106..108 |
| AC-U-10 (unlock) | TC-USR-150..153 |
| AC-U-11 (reset) | TC-USR-130..137 |
| AC-U-12 (registerFailedLogin, 5 concurrent, frozen clock) | developer-only at unit level; QA version TC-USR-097, 155, 156, 256 |
| AC-U-13 (seed twice) | TC-USR-215 (needs dev) |
| AC-U-14 (audit) | TC-USR-051, 180, 190..193 |
| AC-U-15 (list filters) | TC-USR-052..057 |
| AC-U-16 (self-actions: SELF_ACTION) | TC-USR-077, 098, 112, 120, 121, 136, 160 |
| AC-U-17 (role change ends sessions) | TC-USR-099, 195, 212, 217 |
| AC-U-18 (no-op saves) | TC-USR-072, 091, 092, 105, 107, 153, 193 |
| AC-U-19 (check order, ids, If-Match, unknown keys, device id) | TC-USR-073, 084, 088, 138, 172, 185, 186, 187 |
| AC-U-20 (rate limits) | TC-USR-181, 184 |
| AC-U-21 (list paging, sort, `q`) | TC-USR-055, 056, 058, 059, 060, 066, 069 |
| Rules U-17..U-22 | U-17: TC-USR-077, 112, 120, 136, 160; U-18: TC-USR-099, 217; U-19: TC-USR-091, 092, 153; U-20: TC-USR-073, 084, 185..187; U-21: TC-USR-181, 184; U-22: TC-USR-055, 058, 059, 066 |
| Rules U-12, U-13 (hashing, policy), pepper, argon2 parameters, `needsRehash`, DB column checks | developer-only; QA covers "never visible" (TC-USR-034, 180) and login with new credential (TC-USR-040, 132) |
| Rule U-14 (auth counters) | TC-USR-072, 097, 156, 157 |
| Rule U-16 (version/ETag) | TC-USR-070, 072, 251 |
| Layering (users ↔ auth import), UUID default, event bus at-most-once | developer-only |
| Frontend AC 1-4, 17, 24 | AC-F-1: TC-USR-001, 130; AC-F-2: TC-USR-100; AC-F-3: TC-USR-127; AC-F-4: TC-USR-093..095; AC-F-17: TC-USR-175; AC-F-24: TC-USR-087 |
| UX 1-5, 8 | TC-USR-016, 017, 030..033, 098, 100, 127, 151..152, 093..096 |
| Edge cases EC-1..23 | EC-1 TC-006; EC-2 TC-250; EC-3 TC-120; EC-4 TC-127, 128; EC-5 TC-083, 093; EC-6 TC-082; EC-7 TC-086; EC-8 TC-039; EC-9 TC-134; EC-10 TC-110, 194, 213; EC-11 TC-136, 160; EC-12 TC-215; EC-13 TC-055; EC-14 TC-097, 256; EC-15 TC-139; EC-16 TC-254; EC-17 TC-092; EC-18 TC-091, 153; EC-19 TC-071, 073; EC-20 TC-172, 182; EC-21 TC-099, 212, 217; EC-22 TC-113; EC-23 TC-058 |
| Decision-driven cases (frontend) | PD USERS-Q8: TC-USR-021, 050, 061, 064, 108; PD USERS-Q12: TC-USR-039, 041 |

---

## 18. Resolved decisions

All questions raised earlier are answered in `product-decisions.md` (accepted 2026-12-13). Expected results in this file already use the decided outcomes.

| ID | Decision | Affected cases |
|---|---|---|
| USERS-Q1 | List: default `pageSize` 25, max 100; `page`/`pageSize` < 1, non-numeric or `pageSize` > 100 → 422; page past the last → 200 empty; `-field` = descending; null `lastLoginAt` last in both directions (PD R4) | TC-USR-058, 059, 060, 066 |
| USERS-Q2 | No-op PATCH / unlock of a not-locked user: 200, no version bump, no audit row, no event (PD R5). PATCH on a deactivated user is allowed. Two resets racing: last write wins, both audited | TC-USR-072, 091, 092, 153, 254 |
| USERS-Q3 | `If-Match` `"<n>"` or `W/"<n>"`; missing 428; `*`, unquoted, empty, `abc` 422; stale 412 (PD R3) | TC-USR-084, 185 |
| USERS-Q4 | Malformed id in the path → 404 `NOT_FOUND` (PD R2) | TC-USR-071, 073 |
| USERS-Q5 | Self-actions blocked: reset, deactivate, role change on your own account → 409 `INVALID_TRANSITION{reason:"SELF_ACTION"}`; Reset disabled on the own row | TC-USR-077, 098, 112, 120, 121, 122, 136, 160 |
| USERS-Q6 | Security without `X-Device-Id` → 400 `DEVICE_ID_REQUIRED`; with a device id → 403; mismatching device id → 401; TA/Admin device id optional (PD R1, R8) | TC-USR-172, 174, 182, 185, 186 |
| USERS-Q7 | Superseded by USERS-Q5; last-admin protection stays (reachable only by concurrent mutual actions) | TC-USR-098, 120..124, 127, 128 |
| USERS-Q8 | Users page: role filter, status filter (Active default), search, 25 per page pager, no Refresh button (refetch on focus and every 60 s). Active row menu: Edit, Reset, Unlock (locked only), Deactivate; Deactivated row: Activate only | TC-USR-021, 050, 061, 064, 108 |
| USERS-Q9 | Empty `q` = no filter; `q` trimmed; `%` and `_` literal | TC-USR-055, 056 |
| USERS-Q10 | A `ta ↔ admin` role change ends the user's sessions (PD AUTH-Q14); they log in again | TC-USR-099, 195, 212, 217 |
| USERS-Q11 | Activate does not change a lock; "Locked until" updates on refetch, not live | TC-USR-065, 113, charter 7 |
| USERS-Q12 | Credential reveal dialog cannot be dismissed by Esc or an outside click; only "I have noted it"; Copy button | TC-USR-030, 039, 041 |
| USERS-Q13 | Unknown body keys → 422; missing body on `{}` routes treated as `{}` (PD R2) | TC-USR-138, 187 |
| USERS-Q14 | 300/min default; 10/min for create, reset and unlock; a 429 is not audited (PD R6, R7) | TC-USR-181, 184 |
| (related) AUDIT-Q11 | `before.failedAttempts` on `user.unlocked` is allow-listed (count, not personal data) | TC-USR-152, 192 |
| (related) GATE-Q10, AUTH-Q1, AUTH-Q10 | Device mismatch → 401; CSRF rejection → 403 `details.reason="csrf"`; mismatch writes a throttled `auth.device_mismatch` audit row | TC-USR-177, 182 |
