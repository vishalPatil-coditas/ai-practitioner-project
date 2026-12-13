# invites — QA Test Cases

**Audience:** QA. **Level:** black-box, through the UI (TA `/schedule`, Admin `/admin/settings?tab=invite`, Mailpit inbox) and the API (Postman).
**Sources:** `backend/src/modules/invites/SPEC.md` (rules `R1`-`R91`, `AC1`-`AC44`, gaps `G1`-`G23`), `frontend/src/features/scheduling/SPEC.md` (UX rules `UX n` = its §8 numbered list, `AC-F-n` = its §10 numbered list), `frontend/src/features/admin/SPEC.md` (invite template section, §7 settings schema, §8 UX 11, `AC-A-n` = its §10 list), `backend/test/SPEC.md` (§4.2, §4.6, §4.8), `requirement.md` (F-I1..F-I4, W2, E14), `product-decisions.md` (global rules R1-R12 and `INVITES-Q1`..`INVITES-Q14`, accepted by the product owner; its decisions are final and are reflected in the expected results below).
Developers already cover the same rules with unit and integration tests (fake provider, frozen clock, fixture SNS certificate). This file is what QA does by hand, with a real inbox (Mailpit), real roles and real mistakes.

Legend: **Lvl** UI / API / UI+API. **Pri** P1 must pass before release, P2 important, P3 nice to have. **Type** `+` positive, `-` negative, `B` boundary, `S` security/role/privacy, `C` concurrency (needs two actors or two fast calls), `X` exploratory.
Trace column: `R12` = invites rule, `AC15` = invites acceptance, `UX 13` / `AC-F-11` = scheduling frontend, `AC-A-19` = admin frontend, `E14` / `W2.3` = requirement. **[dev-assist]** = QA needs a developer to flip a setting, stop a service, or run a job.

---

## 0. How to test the invites module

### 0.1 What invites is (in tester words)
Invites has **no screen of its own**. It is the "post office" of the system. Whenever TA saves, edits, reschedules, cancels or bulk-imports a visit, the system queues an **email to the candidate**: an **invite** (with a **QR code** and the privacy notice), an **updated invite**, a **reschedule** mail ("earlier QR codes no longer work"), or a **cancellation** (no QR). Mails are sent in the background (queue, throttle, retries) and the delivery result shows on the TA schedule row as **Pending / Sent / Delivered / Failed / Bounced / Complaint / n/a**. TA can **resend**. Admin edits the email **template** (with placeholders such as `{{candidateName}}`) and can **preview** it. A public **webhook** receives AWS SNS bounce/complaint/delivery notices and updates the status.
So you test it through: **Mailpit** (what the candidate gets), the **TA schedule row and visit drawer** (Invite status badge, Invite history table, Resend), the **Admin "Invite email" settings and Preview dialog**, the TA/Admin **visit timeline** (events `invite_sent`, `invite_failed`, `updated`/resend), and the **API**.
Local Mailpit **stops at Sent**: no Delivered, no Bounced. Delivery/bounce/complaint are tested by posting SNS payloads (section 8) or on staging with real SES.

### 0.2 Accounts and devices
| Need | Why |
|---|---|
| **TA** (two accounts, TA-1 and TA-2) | create/edit/cancel/reschedule/import visits, resend, concurrency |
| **Admin** | edit template, preview, anonymise, change office name/address, read audit |
| **Security** guard (PIN) with a device id | proves role limits, scans the QR from the email at `/gate` |
| Mailpit web UI (usually `http://localhost:8025`) | read mails: headers, HTML tab, Text tab, Attachments, "HTML source" (for `cid:`), save QR PNG |
| A phone + a second QR reader app | decode the QR from the PNG independently of the gate |
| Ability to **stop/start Mailpit** (docker/service) | forces send failures and retries **[dev-assist]** if you have no access |
| A browser for each of: TA, Admin | two sessions at once |

### 0.3 Tools
* UI: Chrome with DevTools (Network, WS tab for socket events `visit.upsert`).
* API: Postman/Bruno. Base `/api/v1`. Staff calls need session cookie. State-changing calls need `Origin` and `X-Requested-With: ivm`. Resend honours `Idempotency-Key`. The webhook is called **without** cookie, without `Origin`, without `X-Requested-With`, without `X-Device-Id`.
* Webhook calls: Postman, method POST, header `x-amz-sns-message-type: Notification`, body type **raw text** (SNS sends `text/plain` JSON).
* Bulk: a CSV/XLSX import file of 50 and of 500 rows with **unique e-mails** (all addressed to the Mailpit domain) for backlog and throttle tests. Download the template from the Import page.

### 0.4 Time, settings and "how do I make that happen" (QA cannot freeze the clock)
* **Backoff**: with Mailpit stopped, retries come about 30 s, 60 s, 120 s apart (`EMAIL_QUEUE_RETRY_DELAY_SEC` default 30, doubling). Total about 3.5-4 min until `failed`. Ask dev for the value in your environment; note `queuedAt/sentAt/failedAt` timestamps instead of using a stopwatch.
* **Backlog trick**: import 500 rows. The queue drains at a limited rate (about 2 minutes at 5 sends/s), so the **last rows stay `queued` for a while**. In that window edit, cancel or change e-mail of one of the late rows to test "changed after queued" behaviour (coalescing, send-time recipient, skip rules). Check the row's Invite history first: if it is already `sent` you were too slow; use a bigger file.
* **Reconcile job** (every 5 min) and **stuck rows** (`queued` more than 15 min, `sending` more than 10 min): ask dev to run `invites-reconcile` / remove the pg-boss job **[dev-assist]**.
* **Webhook**: on a local environment the RSA signature check may be switched off (`SNS_VERIFY_SIGNATURE=false`, only outside production); then unsigned payloads are accepted, but the `TopicArn`, `SigningCertURL` and `SubscribeURL` checks **still run** (INVITES-Q3). The 403 signature tests need an environment with verification **on** (QA/staging). On QA/staging use the **signed-SNS QA tool** (product rule R11e) to send validly signed Delivery/Bounce/Complaint notices; on staging with real SES you may also send to the SES mailbox simulator addresses.
* **Forced failures (QA/staging only, product rule R11d)**: a candidate e-mail on `fail-temp.example.test` always fails with a **retryable** error (4 attempts, then `failed`); `fail-perm.example.test` always fails with a **permanent** error (`failed` at attempt 1). No need to stop Mailpit.
* **Settings cache**: the mail builder reads Settings with a cache of at most 60 s (JOBS-Q4). After Admin saves a template, office name or address, **wait 60 s** before creating the test visit.
* **Timing targets** (product rule R12): first invite within 2 minutes of the save; a 100-row import fully sent within 10 minutes.
* **Sender/role notes**: Security needs `X-Device-Id` (without it 400 `DEVICE_ID_REQUIRED`); TA/Admin ignore a missing or malformed one. A CSRF failure is 403 `FORBIDDEN` with `details.reason:"csrf"`. A malformed id in a path is 404 `NOT_FOUND`. Unknown keys in a request body are 422 `VALIDATION_ERROR`.
* **Message ids for crafting webhooks**: `GET /visits/:id/invites` gives the `id` (use it as `mail.tags.emailMessageId`). `providerMessageId` is not shown in the API; ask dev for it or read it from the Mailpit/SES message headers if exposed.
* All dates and times in mails are **IST**.

### 0.5 Standard test data (create before each run)
| Code | State | How to get it |
|---|---|---|
| `I-NEW` | `scheduled` visit today or later, candidate e-mail `new1@<mailpit domain>`, invite `sent` | TA creates visit; check Mailpit |
| `I-SLOT-END` / `I-SLOT-NOEND` | visit with `slotStart` and `slotEnd` / only `slotStart` | create both |
| `I-FAIL` | invite `failed` (attempts 4) | create a visit while Mailpit is stopped, wait about 4 min, start Mailpit |
| `I-BOUNCE`, `I-COMPLAINT`, `I-DELIV` | visits whose invite is `sent`, used as webhook targets | create 3 visits; note each `emailMessageId` |
| `I-CXL` | `cancelled` visit, future date | TA cancels a `scheduled` visit |
| `I-RESCH-OLD` / `I-RESCH-NEW` | old (`rescheduled`) and new visit after a reschedule; both QR PNGs saved | TA reschedules to another date |
| `I-ARRIVED` / `I-INSIDE` / `I-EXITED` / `I-NOSHOW` | non-`scheduled` visits (resend must be refused) | drive via gate and TA |
| `I-UNSCH` | visit created from a walk-in ("Added at gate", `inviteStatus=n/a`) | Security records walk-in, TA "add to today" |
| `I-NOEMAIL` | candidate with no e-mail. E-mail is required on every new visit (A5), so this exists **only after Admin anonymisation** | Admin anonymises a candidate (INVITES-Q8) |
| `I-HOSTILE` | candidate names: `<script>alert(1)</script>`, `"><img src=x onerror=alert(1)>`, `A&B <b>bold</b>`, `Ravi%0D%0ABcc: x@y.com` (real CR LF via API), Hindi/accented, 150-char name | create via API |
| `I-BULK-50`, `I-BULK-500` | import files, unique e-mails | prepare once |
| `I-TPL-DEFAULT` | screenshot/copy of current template + Settings values | Admin copies before editing; restore after each run |
| Boundary strings | 1, 200, 201 chars (subjects); 1, 5000, 5001 chars (bodies); 1, 2000, 2001 (privacy notice; instructions 0, 2000, 2001); 150/151 (officeName); 500/501 (officeAddress) | generate |
| `I-FAIL-TEMP` / `I-FAIL-PERM` | visits whose candidate e-mail is on `fail-temp.example.test` / `fail-perm.example.test` (QA/staging only) | TA creates the visits |

Keep notes of each visit's `emailMessageId`, QR PNG and decoded token (a token is a secret: keep it out of tickets and screenshots).

---

## 1. Queue on save (which actions send which mail)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-001 | UI | P1 | + | Given TA on `/schedule`. When TA saves a new visit (valid e-mail on the Mailpit domain) | Toast "Visit added. Invite queued." Within 2 minutes of the save (product rule R12) Mailpit shows **one** mail to that address. Row badge goes Pending then **Sent** with no reload. Drawer Invite history: one row kind `invite`, status `sent`, attempts `1`. Timeline has event `invite_sent` | AC1, AC7, R1, R26, UX 8, W2.1 |
| TC-INV-002 | API | P1 | + | `POST /visits` (valid body), then immediately `GET /visits/:id/invites`, then again after 10 s | POST returns 201 quickly (it does not wait for mail). First GET: one item kind `invite`, status `queued` or `sending` or `sent`. Later GET: `sent`. Exactly one item | AC1, R5, R25 |
| TC-INV-003 | UI | P1 | - | Walk-in flow: Security records unscheduled arrival, TA "adds to today" as new visit (`I-UNSCH`) | No mail in Mailpit. Row shows `n/a`. `GET /visits/:id/invites` returns `[]`. Resend is hidden in the row menu | AC2, R1, UX 6 |
| TC-INV-004 | UI+API | P2 | - | Try to create a visit with no candidate e-mail (UI: leave e-mail empty or spaces; API: omit it / send `""`) | Not saved: UI shows the required-field error; API 422 `VALIDATION_ERROR` on `email`. No visit, no `EmailMessage`, no mail. (A visit without e-mail exists only after anonymisation, see TC-INV-086, 186) | AC2, R1, A5 |
| TC-INV-005 | UI | P1 | + | TA edits a scheduled visit (notes or panel text only), **no** "notify candidate", e-mail not changed | No new mail, no new row in Invite history | AC3, R2 |
| TC-INV-006 | UI | P1 | + | TA edits the slot time with "notify candidate" ticked | One new `updated_invite` row and one mail. Toast "Updated invite queued" | AC3, R2, UX 8 |
| TC-INV-007 | UI+API | P1 | + | TA changes the candidate e-mail from A to B (no notify tick) | One `updated_invite` goes to **B**. Nothing to A. Invite history shows the new row | AC3, R2, R24 |
| TC-INV-008 | UI | P2 | + | Dashboard **pull forward** with candidate notify on, then another pull forward with notify off | On: one `updated_invite`. Off: no mail | R2 |
| TC-INV-009 | API | P2 | - | `PATCH` a visit in `arrived_waiting` / `inside` / `exited` / `cancelled` with notify true (or an e-mail change), where the API allows the edit | No `EmailMessage` created; Mailpit empty. If the edit itself is refused, 409 `INVALID_TRANSITION` and nothing queued | R2 |
| TC-INV-010 | UI | P1 | + | TA reschedules a `scheduled` visit to tomorrow (`I-RESCH-OLD` to `I-RESCH-NEW`) | New visit gets **one** `reschedule` mail with a **new** QR. The old visit gets **no** mail (history unchanged). Dialog text before confirming: "A new visit is created for the new date, a new invite is sent and the old QR code stops working." | AC5, R3, UX 11, W2.3 |
| TC-INV-011 | API | P2 | - | Try to reschedule visits in status `arrived_waiting`, `inside`, `stepped_out`, `exited`, `cancelled`, `rescheduled` (the spec's "T12" path, a new visit created already `arrived_waiting`, is not reachable in the MVP and is out of QA scope) | 409 `INVALID_TRANSITION`; no new visit, no mail for any visit. Only `scheduled` and `no_show` visits can be rescheduled | AC5, R3 |
| TC-INV-012 | UI | P1 | + | TA cancels a `scheduled` visit dated today or later. Dialog text "The candidate will receive a cancellation email." | One `cancellation` mail. Row moves to "Show cancelled". Visit's `inviteStatus` badge value does **not** change because of the cancellation | AC6, R4, 4.3, UX 10, W2.3 |
| TC-INV-013 | UI+API | P3 | - | Cancel a visit dated earlier than today **[dev-assist]** (needs a seeded stale `scheduled` visit) | Cancellation message ends `failed`, `lastError` starts `skipped:past_date`, no mail in Mailpit, retries not used | AC6, R4, R23 |
| TC-INV-014 | UI | P1 | + | Bulk import 5 valid rows. Read the confirm dialog, commit | Dialog says invites are sent in the background, throttled. 5 mails, one per candidate, each to its own address; 5 `invite` rows | R7, UX 17 |
| TC-INV-015 | UI | P2 | X | Import a file whose 2 rows are invalid and tick "Skip problem rows" | Mails only for the valid rows. Nothing sent for skipped rows | R7 |
| TC-INV-016 | UI+API | P2 | + | TA reschedules a `no_show` visit to a future date | The new visit (status `scheduled`) gets **one** `reschedule` mail with a new QR; the old (`rescheduled`) visit gets none | AC5, R3 |
| TC-INV-017 | API | P2 | - | `PATCH` a `scheduled` visit with the values it already has (same slot, same e-mail, same notes) and `notifyCandidate: true` | 200 with the current data; no version bump, no audit row, no event; **no** new `EmailMessage`, no mail (nothing changed, product rule R5) | AC3, R2 |

---

## 2. Invite e-mail content, QR and attachments (check in Mailpit)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-020 | UI | P1 | + | Open the invite for `I-SLOT-END` in Mailpit (Overview/HTML/Text/Headers) | **From** = `<Settings officeName> <sender address>`; Reply-To present only if configured. Subject from the invite subject template. Body has: candidate name, date like `Monday, 14 December 2026`, time like `10:00 AM - 10:45 AM IST`, office address, reporting instructions, requirement title, privacy notice, QR image, line "Show this QR code to Security at the gate. It is valid only on <date>." and "If the code does not display, tell Security your name or phone number." | R21, R70-R74, W2.1 |
| TC-INV-021 | UI | P2 | B | Same for `I-SLOT-NOEND` (no end time) | Time renders as `10:00 AM IST` (no dash, no empty end). Date/time are in IST whatever timezone your PC/browser uses | R72 |
| TC-INV-038 | UI | P2 | B | Create visits with slots 9:30-10:15, 14:00-14:45 and 12:00-13:00 (and one with only `slotStart` 9:05); open the mails | Times read `9:30 AM - 10:15 AM IST`, `2:00 PM - 2:45 PM IST`, `12:00 PM - 1:00 PM IST`, `9:05 AM IST`: 12-hour clock, **no leading zero** on the hour (`9:30`, not `09:30`), AM/PM in capitals | AC43, R72 |
| TC-INV-022 | UI | P1 | + | Save the QR PNG from Mailpit. Decode with two different QR apps | Text is `IVM1.` followed by a token of 43 characters (letters, digits, `-`, `_`). Contains no name, phone, e-mail or date | AC27, R40, W2.2 |
| TC-INV-023 | UI | P1 | + | Mailpit Attachments tab and HTML source of the invite | PNG attachment named `visit-qr.png` **and** the HTML references it inline as `cid:qr@ivm`. Image is 360 x 360 px, black on white, with a clear white border (quiet zone) | AC27, R41 |
| TC-INV-024 | UI | P1 | S | Copy the decoded token. Search it in the mail's HTML source, Text tab, Headers, subject | Token text appears **nowhere** in the mail text or headers (only inside the image) | AC27, R40 |
| TC-INV-025 | UI | P1 | + | Cross-module: on the visit date, scan the decoded QR at `/gate` (Security) | Gate shows the candidate card (valid). Same QR for a visit of another date: "Scheduled for ..." (`QR_WRONG_DATE`). Not decided by invites | R42, W2.2 |
| TC-INV-026 | API | P2 | S | Look for any URL that serves the QR image: `GET /api/v1/visits/:id/qr`, `/qr`, `/api/v1/invites/qr`, with TA session and without | No endpoint returns a PNG (404/401/403). QR exists only in the mail | R41, root 6.4 |
| TC-INV-027 | UI | P1 | + | Mailpit shows both HTML and Text tabs for an invite and for a cancellation | Both exist and carry the same content (same facts, same privacy notice) | R76 |
| TC-INV-028 | UI | P2 | + | Template body written with several lines and a blank line (Admin edits, then create a visit) | HTML shows line breaks; Text tab keeps the lines | R71 |
| TC-INV-029 | UI+API | P1 | S | Create `I-HOSTILE` visits (script/img/ampersand/bold names). Open each mail in Mailpit HTML tab | Names show as **literal text**; no alert, no bold, no image; Mailpit preview executes nothing. Text tab shows the raw characters | AC28, R71 |
| TC-INV-030 | API | P1 | S | Candidate name containing a real CR LF + `Bcc: x@y.com` (if scheduling accepts it) | If accepted: subject is **one line**; Mailpit Headers show no extra `Bcc` or other injected header; no mail to `x@y.com`. If scheduling rejects the name, record that | AC28, R71 |
| TC-INV-031 | UI | P3 | X | Hindi/accented name, emoji in the requirement title, 150-char name | Mail readable (no garbled characters), long value wraps, no crash, QR still attached | R71 |
| TC-INV-032 | UI | P1 | S | Admin saves invite body containing `<b>x</b>`, `<a href="http://evil.test">click</a>`, `<script>alert(1)</script>`. Create a visit, open the mail | Tags appear as literal text; no clickable link, no script, no bold | R71, AC28 |
| TC-INV-033 | UI | P1 | + | Admin changes office address, reporting instructions, privacy notice, subject. Wait 60 s (settings cache, JOBS-Q4). Create a **new** visit; compare with an older already-sent mail | New mail shows new values. The older mail in Mailpit is unchanged | F-I4, R70 |
| TC-INV-034 | UI | P2 | C | Backlog trick: import 500 rows, then Admin changes office address while late rows are still `queued` | Mails sent more than 60 s after the save (settings cache, JOBS-Q4) show the **new** address (text is built at send time); early mails the old one. No mail is half old, half new | R6 reason, R24, R70 |
| TC-INV-035 | UI | P2 | + | Admin changes **office name**. Wait 60 s. Create a new visit | New mail From display name is the new office name | R21 |
| TC-INV-036 | UI | P2 | B | Admin sets office name `Acme, "Hiring" <HR>` (quotes, comma, angle brackets), then a name with a line break (via API) and then a 150-char name; wait 60 s; create a visit for each | Mail is sent each time. **From** display name has the CR/LF, quotes, angle brackets and commas **removed** (`Acme Hiring HR`), is at most **100 characters** (150-char name cut to 100), is RFC 2047 encoded if it has non-ASCII characters, and the From header is one valid line with the sender address intact. The body `{{officeName}}` still shows the full saved name (escaped) | AC40, R21, R31, R71 |
| TC-INV-037 | UI | P3 | + | If Reply-To is configured in your environment **[dev-assist]**: click Reply in Mailpit | Reply goes to the configured reply-to address; if not configured, no Reply-To header | R21 |

---

## 3. Updated invite, reschedule and cancellation mails

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-040 | UI | P1 | + | Same-date time edit with notify (`I-NEW`). Open the `updated_invite` | Subject starts `Updated: ` plus the invite subject. First line "Your interview details have been updated." Body uses the **invite** template and shows the **new** time. QR is attached | AC30, R75 |
| TC-INV-041 | UI | P1 | + | Decode the QR of the `updated_invite` and of the first invite. At the gate on the visit date, scan the **old** QR | Same token in both mails. Old QR **still works** (time-only or e-mail change keeps the token) | G4, R43 |
| TC-INV-042 | UI | P1 | + | Open the `reschedule` mail of `I-RESCH-NEW` | Subject starts `Rescheduled: `. First line "Your interview has been rescheduled. Earlier QR codes no longer work." Shows new date/time and a **new** QR (different token than the old mail) | AC5, AC30, R43, R75 |
| TC-INV-043 | UI+API | P1 | + | At the gate scan the old QR (`I-RESCH-OLD`) and the new QR | Old: "Invite replaced: candidate was rescheduled" (`QR_INVALIDATED`, reason `rescheduled`). New (on its date): valid | R42, W2.3 |
| TC-INV-044 | UI | P1 | + | Open the cancellation mail of `I-CXL` | Subject from the cancellation subject template. Body from the **cancellation** template, with the **cancelled** visit's date/time. **No** QR image, **no** `visit-qr.png`, **no** `cid:`, **no** "Show this QR code" line | AC6, AC30, R72, R74, R75 |
| TC-INV-045 | UI | P2 | + | Admin edits the cancellation body (add `{{candidateName}} {{date}} {{time}} {{officeName}}`). Cancel a new visit | Mail uses the new text with all four values filled. Invite template untouched | AC30, R75 |
| TC-INV-046 | UI+API | P1 | + | Scan the QR of `I-CXL` at the gate on its date | "Invite cancelled" (`QR_CANCELLED`) | R42, W2.3 |
| TC-INV-047 | UI | P1 | C | Backlog trick: import 500 rows, find a late row still `queued`, **cancel** it | Its invite row ends `failed` with `lastError` starting `skipped:visit_not_scheduled`, **no** invite mail in Mailpit. Candidate receives only the cancellation. Visit's Invite status badge is **unchanged** (not Failed) | AC11, R23, §8 |
| TC-INV-048 | UI | P2 | + | Create a visit while Mailpit is stopped (invite never sent), cancel it before the retries end, start Mailpit | Cancellation is still sent. No QR in it. Wording explains the slot is cancelled | §8 |
| TC-INV-049 | UI | P2 | + | Cancel `I-BOUNCE` (invite bounced earlier) | Cancellation mail is sent; row Invite status stays **Bounced** (cancellation never changes it) | 4.3 |
| TC-INV-050 | UI | P2 | - | Stop Mailpit, cancel a visit whose invite was `sent`; wait out the retries | Cancellation row ends `failed`. The visit's Invite status badge remains **Sent**, not Failed. No "needs attention" chip count for it | 4.3, R28 |
| TC-INV-051 | UI | P1 | C | Backlog trick: edit the **same** queued visit twice with notify (two different times) | Only **one** `updated_invite`/`invite` row for the visit while it was `queued` (second edit coalesced). The mail shows the **last** time | AC4, R6 |
| TC-INV-052 | UI+API | P1 | C | Backlog trick: change the candidate e-mail of a queued visit from A to B | Mail goes to **B** only; A receives nothing. Invite history shows only one row. `GET /visits/:id/invites` has no address fields | AC12, R24 |
| TC-INV-053 | UI | P1 | + | `I-BOUNCE` (status Bounced). TA corrects the e-mail (PATCH from the form) | New `updated_invite` queued; badge returns to **Pending** then **Sent** | R2, R12, §8 |
| TC-INV-054 | UI | P2 | + | Visit with `sent` invite; TA edits the slot **with** notify; watch the badge until the new mail is sent | Badge stays **Sent** while the new mail is queued (does not flip to Pending); after sending stays Sent | R12 |
| TC-INV-055 | UI | P3 | + | Cancel a visit twice in a row (double click / second tab) | At most one cancellation mail. Second request gets the "already cancelled/cannot be cancelled" message, no extra mail | R4, UX 10 |

---

## 4. Queue, throttling and retries (3 retries = 4 attempts)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-060 | UI | P1 | + | **[dev-assist]** if needed. Stop Mailpit. Create a visit. Watch Invite history; start Mailpit after attempt 2 | Row cycles `queued`/`sending`; `attempts` goes 1, 2 (then 3 after Mailpit is back). Retry gaps about 30 s, 60 s, 120 s. Ends `sent`, attempts 3. Visit badge **Sent**. **One** mail in Mailpit (no duplicates) | AC8, R20, R27 |
| TC-INV-061 | UI | P1 | - | Stop Mailpit, create `I-FAIL`, leave it stopped about 4 minutes | Row ends `failed` after exactly **4 attempts** (1 + 3 retries); no 5th attempt. `failedAt` set. `GET /visits/:id/invites` as **Admin**: `lastError` = short code + provider text, 500 chars max, **no e-mail address** in it; as **TA**: only the generic "Send failed permanently." (INVITES-Q14). Badge **Failed** with warning icon and tooltip "Phone the candidate"; timeline event `invite_failed`; row tinted; toolbar chip "N invites need attention" counts it | AC9, R28, R29, E14, W2.4, UX 13, AC-F-11 |
| TC-INV-062 | UI | P1 | + | While `I-FAIL` is being retried keep the schedule page open in a second browser | Badge changes to Failed live (no reload, and no manual refresh of the history needed to see Failed in the cell) | R28, §6, AC-F-11 |
| TC-INV-063 | UI+API | P1 | - | **Permanent** failure on QA/staging: create `I-FAIL-PERM` (e-mail on `fail-perm.example.test`). On staging with real SES sandbox an **unverified** recipient gives the same outcome | `failed` at attempts **1**, no retries; badge Failed; no mail in Mailpit | AC10, AC42, R27, R32, §8 |
| TC-INV-064 | UI | P1 | + | After a visit shows `sent`, wait at least 20 minutes (covers 5-min reconcile and stuck-row recovery) and re-check Mailpit | Still exactly **one** mail for that message; history shows no new row | AC14, R22, R61 |
| TC-INV-065 | UI | P1 | B | Import `I-BULK-500` (unique e-mails). Watch Mailpit count and timestamps; meanwhile TA creates/edits another visit and loads `/schedule` | Mailpit count rises steadily; never more than 10 mails in any one second (check timestamps); all 500 arrive (about 2 min at 5/s, slower if the provider is slow). 500 `invite` rows, none lost, none doubled. The UI stays responsive during the drain | AC13, R7, R25, N1, N4 |
| TC-INV-066 | API | P2 | B | Import 500 rows in the API (`POST` import commit) and time the commit response | Commit returns without waiting for mails (response in the normal range, not minutes) | R25 |
| TC-INV-067 | UI | P2 | X | **[dev-assist]** Restart the app/worker in the middle of a 500-row drain | After restart the remaining mails still go out. At most a very small number of **duplicate** mails (for mails in flight at the crash); no missing mail; no row stuck | R30, §8, R62 |
| TC-INV-068 | UI | P2 | + | During the drain use the Invite history of a late row | Status shown is one of queued/sending/sent; `attempts` is 0 or 1; no error text while healthy | 4.3 |
| TC-INV-069 | UI | P3 | X | Stop Mailpit for one minute and restart; do this during a 50-row import | Rows retried after the pause end `sent`; rows that failed 4 times show Failed; badge matches history for every row | R27, R28 |
| TC-INV-070 | UI | P1 | B | Import a 100-row file (unique e-mails); note the commit time; watch Mailpit | All 100 invites are in Mailpit within 10 minutes of the commit (the first within 2 minutes); one mail per row, none lost, none doubled | AC44, R25, product rule R12 |
| TC-INV-071 | UI+API | P2 | - | **Retryable failure on QA/staging.** Create `I-FAIL-TEMP` (e-mail on `fail-temp.example.test`). Read Invite history as TA and as Admin while it retries | Ends `failed` after exactly **4 attempts** (retry gaps about 30/60/120 s). While retrying the row is `queued`/`sending`. **TA** sees `lastError` "Send failed. Will retry." while retrying and "Send failed permanently." once `failed`; **Admin** sees the code plus provider text (no e-mail address). Badge Failed at the end | AC9, AC37, R20, R32, R33 |
| TC-INV-072 | API | P3 | - | **[dev-assist]** After `I-FAIL-TEMP` (TC-INV-071) has used up its retries, call `GET /api/health/ready` | `jobs.deadLetterCount` has gone up by 1 for the exhausted `email-send` job. A `fail-perm` failure (TC-INV-063) does **not** raise it (the job ends normally). No jobs screen exists in the MVP | R28, JOBS-Q5 |

---

## 5. Resend

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-080 | UI | P1 | + | TA opens the row menu of `I-NEW` (scheduled) and presses **Resend invite** | 202. Button disabled while sending and for 60 s. New mail in Mailpit. Invite history refetches and shows the new row. Timeline: an `updated` event by the TA's name with resend info | AC15, R13, UX 13, AC-F-12, W2.3 |
| TC-INV-081 | API | P1 | + | `POST /visits/:id/invites/resend` (no body) as TA | 202 `{emailMessageId}` (UUID). Then `GET /visits/:id/invites`: id is present, newest first | AC15, R13 |
| TC-INV-082 | API | P1 | - | Second resend for the same visit within 60 s, different `Idempotency-Key` | 429 `RATE_LIMITED` with `Retry-After` header. No new row. UI shows "Wait a minute before resending". After 60 s resend works again. The 429 applies **even while an earlier message is still `queued`** (throttle wins over coalescing, INVITES-Q1). No audit row for the 429 | AC15, R14, UX 13 |
| TC-INV-083 | API | P1 | + | Resend with an `Idempotency-Key`, repeat the same call with same key and body | Identical 202 replayed, **one** new message and **one** event only (`Idempotent-Replay` header) | root 6.7, R13 |
| TC-INV-084 | API | P1 | - | Resend for visits in status `cancelled`, `arrived_waiting`, `inside`, `stepped_out`, `exited`, `no_show`, `rescheduled` | 409 `INVITE_NOT_APPLICABLE`, `details.reason="not_scheduled"`; no mail, no event. UI: the menu item is **absent** for these rows | AC16, R10, UX 6 |
| TC-INV-085 | API | P1 | - | Resend for the walk-in visit `I-UNSCH` | 409 `INVITE_NOT_APPLICABLE`, `details.reason="unscheduled_origin"` | AC16, R10 |
| TC-INV-086 | API | P2 | - | Resend for a candidate who has no e-mail (`I-NOEMAIL`: only possible after Admin anonymisation, INVITES-Q8) | 409 `INVITE_NOT_APPLICABLE`: `details.reason="no_email"` when the visit is still `scheduled`, otherwise `not_scheduled`; no mail, no event, no audit row. UI toast "Invites are not sent for this visit" | AC16, R1, R10, UX 13 |
| TC-INV-087 | API | P2 | - | Resend with an unknown but well-formed UUID; with `abc`; with an empty/1000-char id; with a body `{"x":1}` | 404 `NOT_FOUND` for unknown **and** for malformed ids (`abc`, over-long); 422 `VALIDATION_ERROR` for a body with any key; an empty body is accepted; no 500, no stack trace | §4.1, R16 |
| TC-INV-088 | UI+API | P1 | + | `I-FAIL` (first invite failed, never sent). Mailpit is back. TA presses Resend | New row kind **`invite`** (not updated). Badge goes Failed to **Pending** to **Sent**. Mail subject has **no** `Updated: ` prefix | AC17, AC30a, R11, R12 |
| TC-INV-089 | UI+API | P1 | + | `I-NEW` (invite already `sent`). Press Resend | New row kind **`updated_invite`**; mail subject `Updated: ...`; first line "Your interview details have been updated." | AC30a, R11, UX 13 |
| TC-INV-090 | UI+API | P2 | + | Visit whose only invite is `queued` or `failed`, resend; then after it is `sent`, resend again (wait 60 s between) | First resend kind `invite`; second kind `updated_invite` | AC30a, R11 |
| TC-INV-091 | UI | P1 | C | Backlog trick: late row still `queued`, **no resend in the last 60 s**. TA presses Resend | 202 with the **id of the already queued message**; no second row; no new "resend" event; no audit row; one mail only. (If a resend was accepted less than 60 s earlier the answer is 429 instead, TC-INV-082) | R6, R13, R14, §8 |
| TC-INV-092 | UI | P2 | C | Double-click Resend very fast; also two TA browsers pressing together | Exactly one request is accepted (202) and the other gets **429** `RATE_LIMITED`; one message, one event, one audit row, one mail. UI button disabled after the first click | R13, R14, UX 13 |
| TC-INV-093 | UI | P2 | + | Resend on a visit whose invite status is `bounced` or `complaint` | Status goes back to **Pending**, then Sent; history shows the new row; the old bounced row stays in history | R12 |
| TC-INV-094 | UI | P2 | + | Resend when the invite is `sent` and the new mail is still queued | Badge remains **Sent** until the new mail is sent | R12 |
| TC-INV-095 | API | P1 | S | Call resend as: no session; Security **with** `X-Device-Id`; Security **without** it; Admin; TA | No session 401; Security with device id 403 `FORBIDDEN`; Security without it 400 `DEVICE_ID_REQUIRED`; TA 202; Admin 202 (or 409 for the state). TA/Admin with a missing or malformed `X-Device-Id` still 202 (ignored) | §4.1, product rules R1, R8 |
| TC-INV-096 | API | P2 | S | Resend for visits of **another TA's** requirement/date | Allowed (TA and Admin see all visits); no data from other visits in the response | §4.1 |
| TC-INV-097 | UI | P2 | + | Resend, then reload the page within the 60 s | Button disabled state after reload is not guaranteed by the spec; if enabled, the server answers 429 and the UI shows the "Wait a minute" message | UX 13, R14 |
| TC-INV-098 | UI+API | P1 | + | Resend as TA on `I-NEW`, then read the audit feed as Admin (`invite.resent`). Repeat with a coalesced 202 (TC-INV-091), a 429 (TC-INV-082) and a 409 (TC-INV-084) | The accepted resend writes **exactly one** audit row `invite.resent` (actor, visit, new `emailMessageId`, kind; **no e-mail address**). The coalesced 202, the 429 and the 409 write **none** | AC36, R15, AUDIT-Q7 |
| TC-INV-099 | API | P1 | S | Same visit with a failed/retrying message: read `GET /visits/:id/invites` as TA and as Admin (use `I-FAIL-TEMP` while retrying, then after `failed`) | TA: `lastError` is "Send failed. Will retry." (retrying) or "Send failed permanently." (`failed`), never provider text. Admin: code plus provider text, at most 500 chars, no e-mail address. `skipped:<reason>` codes (TC-INV-013, 047) show as stored for both | AC37, R23, R29, R33 |

---

## 6. Invite status on the TA screens

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-100 | UI | P1 | + | One visit in each state: Pending (queued), Sent, Delivered (webhook), Failed, Bounced, Complaint, n/a (walk-in) | Badges read exactly Pending, Sent, Delivered, Failed, Bounced, Complaint, "n/a". Failed/Bounced/Complaint have a warning icon and the tooltip "Phone the candidate" and the row is tinted. Row order stays by time | UX 13, `InviteStatusCell` |
| TC-INV-101 | UI | P1 | + | Day with 3 problem rows (Failed, Bounced, Complaint) and several OK rows. Click the chip "N invites need attention" | Chip says 3 and filters to exactly those rows; clicking again clears the filter. A Sent/Delivered/Pending/n/a row is never counted | UX 13, E14 |
| TC-INV-102 | API | P2 | + | `GET /visits?inviteStatus=failed`, then `bounced`, `complaint`, `pending`, `sent`, `delivered`, `not_applicable`, and an invalid value | Each returns only visits with that status; invalid value → 422; Security → 403 | root §6 |
| TC-INV-103 | UI | P1 | + | Open the drawer Invite history of a visit with several mails (invite, resend, updated) | Table newest first. Columns: kind, status, attempts, sent time, last error, bounce type. Kinds shown: invite, updated invite, cancellation (reschedule shows as its kind) | UX 13, `InviteHistory`, AC-F-11 |
| TC-INV-104 | API | P1 | S | `GET /visits/:id/invites` as TA and Admin; inspect raw JSON | Items newest first with **only** `id, kind, status, attempts, queuedAt, sentAt, deliveredAt, failedAt, lastError, bounceType`. No `toEmail`, `subject`, `providerMessageId`, token. `lastError` differs by role: Admin sees the sanitised provider text, TA only "Send failed. Will retry." / "Send failed permanently." (INVITES-Q14) | §4.1, R33, R91 |
| TC-INV-105 | API | P2 | - | `GET /visits/:id/invites` for unknown/malformed id; Security; no session | 404 `NOT_FOUND` for an unknown id and for a malformed id (product rule R2); Security with device id 403, without it 400 `DEVICE_ID_REQUIRED`; no session 401 | §4.1, R16 |
| TC-INV-106 | UI | P1 | + | Two browsers: TA-1 on `/schedule`, TA-2 resends or edits; watch TA-1 | TA-1's badge updates live without reload (socket `visit.upsert`). History of an open drawer refreshes when the cause is `invite_sent`/`invite_failed` | §6, UX 13, AC-F-9 |
| TC-INV-107 | UI | P2 | X | Webhook marks a message Delivered (or Bounced) while TA has the row and drawer open | Badge shows the new value live. A Delivered notice also emits `visit.upsert` with cause `invite_delivered` (no timeline event is written), so the open Invite history table refreshes without reload as well (INVITES-Q9) | AC41, R57, §6 |
| TC-INV-108 | UI | P2 | + | Toolbar chip count after a Failed row is fixed by a resend that succeeds | Chip decreases live; the row tint disappears | R12, UX 13 |
| TC-INV-109 | UI | P2 | S | Log in as Security; open `/gate` search, scan and tab lists; open DevTools Network | No invite status, no e-mail, no invite history anywhere on the gate. No API for it works for Security | gate G-24, §4.1 |
| TC-INV-110 | UI | P3 | X | Greyscale screenshot of Failed/Bounced/Complaint/Pending rows | Still distinguishable by text and icon, not by colour only | UX 13 |
| TC-INV-111 | UI | P2 | + | Row menu for a `scheduled` visit with status n/a (walk-in) vs normal `scheduled` | Resend appears only for `scheduled` and not `n/a` | UX 6 |

---

## 7. Template, placeholders and preview (Admin)

The nine allowed placeholders (one set for all templates): `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`. `{{qrImage}}` is **not** allowed in the cancellation subject/body. `{{privacyNotice}}` is **mandatory** in the invite body.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-112 | UI | P1 | + | Admin `Settings > Invite email`, press **Preview** with unsaved edits (invite) | Dialog shows subject, tabs HTML and Text, sample candidate and sample QR. HTML is shown in a sandboxed iframe (scripts do nothing). Nothing is saved: close dialog, reload Settings, edit is gone | AC29, AC-A-8, UX 11 |
| TC-INV-113 | API | P1 | + | `POST /invites/template/preview` with only `{}` | 200 `{subject, html, text}` built from the current saved Settings, kind defaults to invite. Compare with a real mail for the same template | AC29, §4.1 |
| TC-INV-114 | API | P1 | + | Preview with a body using **every** of the nine placeholders (kind invite) | 200; each placeholder replaced (name, date like `Monday, 14 December 2026`, time like `10:00 AM - 10:45 AM IST` (12-hour, no leading zero: a 9:30 slot reads `9:30 AM`), office name/address, title, instructions, QR block, privacy notice). Nothing like `{{...}}` left in output | AC28, AC43, R70, R72 |
| TC-INV-115 | API | P1 | + | Preview kind `cancellation` with every placeholder **except** `{{qrImage}}` | 200; all replaced; no QR in output | AC28, AC30, R70 |
| TC-INV-116 | API | P1 | - | Preview kind `cancellation`, `cancellationBody` contains `{{qrImage}}`; repeat with `cancellationSubject` | 422 `VALIDATION_ERROR`; the error path points to the field (`cancellationBody` / `cancellationSubject`) | AC28, R70 |
| TC-INV-117 | API | P1 | - | Preview with unknown placeholder `{{foo}}` in `inviteBody`, then in `inviteSubject`, `cancellationBody`, `cancellationSubject` | 422 each, path of the field | AC28, R70 |
| TC-INV-118 | API | P1 | - | Preview with the retired names `{{visitDate}}` and `{{slotStart}}` in any field | 422 on that field | AC28, R70, AC-A-19 |
| TC-INV-119 | API | P1 | - | Preview with `inviteBody` lacking `{{privacyNotice}}` | 422 (not silently completed). With `kind=cancellation` and a cancellation body without `{{privacyNotice}}` → 200 (cancellation does not force it) | AC28, R70, R73 |
| TC-INV-120 | API | P1 | + | Preview with `inviteBody` that omits `{{qrImage}}` | 200; the QR block and its two system lines are still in the output (appended after the body) | R72, R74 |
| TC-INV-121 | API | P2 | - | Preview with `privacyNotice: ""` (and with `"   "`) and an `inviteBody` containing the placeholder; also `reportingInstructions: ""` | `privacyNotice` is required (1-2000, ADMIN-Q3): 422 `VALIDATION_ERROR` on `privacyNotice` for both. `reportingInstructions: ""` is allowed (optional, 0-2000): 200 and it renders as nothing. Saving an empty notice in Settings is blocked the same way (next case) | AC28, R73, R78 |
| TC-INV-122 | UI | P1 | - | Admin saves Settings with empty privacy notice; with `inviteBody` lacking `{{privacyNotice}}`; with `{{qrImage}}` in cancellation body; with `{{visitDate}}` | Save is blocked with a visible error each time (client) and the server answers 422 for the same bodies via API `PUT`. Nothing is saved | AC-A-9, AC-A-19, R70, R73 |
| TC-INV-123 | API | P1 | S | Preview with candidate-like HTML in `officeName`/`officeAddress`/`reportingInstructions`: `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `A&B` | Output HTML has them **escaped** (visible as text); `text` part raw; the Admin dialog executes nothing | AC28, R71 |
| TC-INV-124 | API | P1 | S | Preview where `officeName` or `inviteSubject` contains CR/LF (`\r\n`, `%0d%0a`) | Returned `subject` is **one line**: no line break, no extra header text | AC28, R71 |
| TC-INV-125 | API | P2 | B | Subject lengths 1, 200, 201 chars; body 1, 5000, 5001; privacy notice 1, 2000, 2001; instructions 0/2000/2001; officeName 150/151; officeAddress 500/501 via Settings `PUT` **and** the same values in the preview body | Limits per Settings rules: boundaries accepted, +1 rejected with 422 on that field; an empty string in a field with minimum 1 is 422. The preview applies the **same** limits as the Settings `PUT` (INVITES-Q5) | admin §7, R78 |
| TC-INV-126 | API | P2 | + | Preview where body has line breaks | `html` uses `<br>` for new lines; `text` keeps them | R71, R76 |
| TC-INV-127 | API | P2 | B | Placeholder spelling variants: `{{ date }}`, `{{Date}}`, `{{CANDIDATENAME}}`, `{{{date}}}`, `{{date}`, `{date}`, empty `{{}}` | `{{ date }}` is accepted and renders like `{{date}}`. `{{Date}}` and `{{CANDIDATENAME}}` (case-sensitive), `{{{date}}}`, `{{date}` (unclosed) and `{{}}` are 422 `VALIDATION_ERROR` with the field path. `{date}` (single braces) is plain text and stays as typed. Whitespace-only fields are 422. Nothing leaks raw code or crashes | AC28, R70, R77 |
| TC-INV-128 | API | P2 | - | Preview body edge: unknown `kind` (`updated_invite`, `foo`, empty), unknown extra field, array instead of object, invalid JSON, 1 MB body, wrong content-type | Invalid `kind` (`updated_invite`, `foo`, empty) and an unknown extra body key: 422 `VALIDATION_ERROR`. Array instead of object, invalid JSON, wrong content-type: clean 4xx (400/415/422). 1 MB body: clean 4xx (413 or 422). Never 500 or stack trace. Valid `kind` values are `invite` and `cancellation` only | §4.1, R78 |
| TC-INV-129 | API | P1 | S | Preview as: no session; Security; TA; Admin. Also Admin without `X-Requested-With` and with a foreign `Origin` | No session 401; Security with `X-Device-Id` 403 `FORBIDDEN`, without it 400 `DEVICE_ID_REQUIRED`; **TA 403**; Admin 200. Missing CSRF header or foreign Origin → 403 `FORBIDDEN` with `details.reason:"csrf"` (not audited). Same for any staff session | AC29, §4.1, product rules R1, R8 |
| TC-INV-134 | API | P2 | - | Preview with whitespace-only text fields (`"   "` as subject, body, office name) and with leading/trailing spaces around valid text | Whitespace-only → 422 `VALIDATION_ERROR` on that field (trimmed, then empty). Valid text with surrounding spaces is accepted and trimmed in the output | R77, R78, ADMIN-Q10 |
| TC-INV-135 | API | P3 | B | **[dev-assist]** Admin calls the preview 61 times within one minute | The 61st call within the minute is 429 `RATE_LIMITED` (Admin-only route limit 60/min/user); no audit row for the 429; works again next minute | §4.1, product rule R6 |
| TC-INV-130 | API | P2 | + | Preview then check the audit feed and Settings | No audit row, no change to Settings or any visit (preview is outside audit) | §4.1, AC29 |
| TC-INV-131 | UI | P1 | + | Admin saves a valid new invite template, creates a visit, compares Mailpit mail with the earlier Preview | Mail equals the preview output except the real candidate, real date/time and real QR | AC29, R70 |
| TC-INV-132 | UI | P2 | + | Preview for a template with a very long single line (no spaces) | HTML tab scrolls inside the iframe; dialog layout intact | admin §9 |
| TC-INV-133 | UI | P2 | + | Preview kind selector: switch between invite and cancellation tabs/dialogs with unsaved edits | Each uses its own fields; unsaved edits of both are used; cancellation preview has no QR | admin UX 11, R75 |

---

## 8. SNS webhook: bounce, complaint, delivery (`POST /webhooks/ses`)

Send raw-text JSON bodies. Build notifications with `Type: "Notification"`, a `Message` string that is itself JSON (`eventType` or `notificationType` = `Bounce` / `Complaint` / `Delivery`, `mail.messageId`, `mail.timestamp`, `mail.tags.emailMessageId`). Tests 140-150 need an environment where **signature checks are ON** (QA/staging); tests 151-170 need valid payloads: the **signed-SNS QA tool** (QA/staging), real SES notifications, or dev fixtures with the RSA check **off** (see 0.4). With `SNS_VERIFY_SIGNATURE=false` only the RSA check is skipped: topic, certificate-URL and `SubscribeURL` checks (TC-INV-141, 142, 148, 171) still run.

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-140 | API | P1 | S | Unsigned Notification (no `Signature`); `Signature` = garbage; real signature with one character of `Message` changed | 403 `WEBHOOK_SIGNATURE_INVALID` each. Mail status and visit badge unchanged. No row, no event | AC23, R51 |
| TC-INV-141 | API | P1 | S | `TopicArn` of another topic (valid structure) | 403 `WEBHOOK_SIGNATURE_INVALID`, no side effects | AC23, R51 |
| TC-INV-142 | API | P1 | S | `SigningCertURL`: `http://` instead of https; host `evil.example.com`; `https://sns.us-east-1.amazonaws.com.evil.com/x.pem`; path not ending `.pem`; URL that redirects | 403 each; no outbound fetch to the foreign host (check with a request catcher URL as `SigningCertURL`: it receives **zero** hits) | AC23, R51 |
| TC-INV-143 | API | P1 | S | `SignatureVersion` 3, 0, missing, "abc" | 403 | R51 |
| TC-INV-144 | API | P1 | S | Malformed bodies: not JSON, empty body, `{}`, JSON array, 10 MB body, JSON with missing `Type`/`Message` | 403 `WEBHOOK_SIGNATURE_INVALID` for structural failures (not JSON, empty, `{}`, array, missing `Type`/`Message`); the 10 MB body is a clean 4xx (413 or 403); never 500, no stack trace | R51 |
| TC-INV-145 | API | P2 | - | Header `x-amz-sns-message-type` missing, empty, `Foo`, lower/upper case variants | 400 `VALIDATION_ERROR` for a missing, empty or unrecognised message type (INVITES-Q4); no side effects, no outbound fetch | AC38, R50 |
| TC-INV-146 | API | P1 | S | Compare response bodies and headers of the 403 failures in 140-144 (145 is the separate 400 of R50) | They look **identical** (no hint which check failed: no "wrong topic", no "bad cert host") | R60 |
| TC-INV-147 | API | P1 | S | Call the webhook with and without cookie, `Origin`, `X-Requested-With`, `X-Device-Id`; also with a TA cookie | Accepted/rejected only on the SNS signature, never on cookie/CSRF/device. With a TA cookie a bad payload is still 403 | §4.1, R50 |
| TC-INV-148 | API | P1 | S | Valid `SubscriptionConfirmation` whose `SubscribeURL` is `https` on an `amazonaws.com` host, then one pointing to `http://`, to `evil.example.com`, to `https://x.amazonaws.com.evil.com` | Valid: 200, URL requested once. Other three: nothing requested (request catcher shows no hit), no side effects | AC24, R53 |
| TC-INV-149 | API | P2 | + | Valid `UnsubscribeConfirmation` | 200, no data change | R53 |
| TC-INV-150 | UI+API | P1 | S | **[dev-assist]** Start a **production-mode** build with signature verification off | The application **refuses to boot**. Normal local/dev with it off starts | AC26, R52 |
| TC-INV-151 | UI+API | P1 | + | `Delivery` for `I-DELIV` (message `sent`), identified by `mail.tags.emailMessageId` | 200. History row `delivered`, `deliveredAt` set. Badge **Delivered**. **No** new timeline event | AC18, R56, R57 |
| TC-INV-152 | UI+API | P1 | + | `Bounce` type `Permanent` for `I-BOUNCE` | 200. Row `bounced`, `bounceType=Permanent`; badge **Bounced** (warning icon, "Phone the candidate"); timeline event `invite_failed` with the bounced status; chip count +1 | AC19, R56, R57, E14 |
| TC-INV-153 | API | P2 | + | `Bounce` types `Transient` and `Undetermined` on two other visits | Both become `bounced` with the type stored (`Transient`/`Undetermined`) | R56, G6 |
| TC-INV-154 | UI+API | P1 | + | `Complaint` for `I-COMPLAINT` | `complaint`, `bounceType="Complaint"`; badge **Complaint**; timeline event `invite_failed` | AC20, R56, R57 |
| TC-INV-155 | API | P1 | + | Order: `Bounce` first, then a `Delivery` for the same message | Stays `bounced` (late Delivery ignored). Badge stays Bounced. Response 200 | AC21, R56 |
| TC-INV-156 | API | P1 | + | Same `Delivery` posted 3 times | First applies; next two 200 and no change (no second `deliveredAt` change, no extra event) | AC21, R56, R59 |
| TC-INV-157 | API | P2 | B | `Complaint` after `Delivery`; `Bounce` after `Delivery`; `Complaint` after `Bounce`; `Bounce` after `Complaint` | `Complaint` after `Delivery` → `complaint`; `Bounce` after `Delivery` → `bounced`. **Complaint outranks Bounce** (INVITES-Q12): `Complaint` after `Bounce` **upgrades** the message to `complaint` (visit badge Complaint if it is the latest invite, new `invite_failed` event with `inviteStatus=complaint`); `Bounce` after `Complaint` is ignored (stays `complaint`, 200) | AC20, R56, 4.3 |
| TC-INV-158 | UI+API | P1 | + | Visit with two invite-class mails (older and newest). Post `Bounce` for the **older** message | Older row becomes `bounced`; the visit badge does **not** change (it follows the newest mail only) | AC22, 4.3 |
| TC-INV-159 | UI+API | P1 | + | Post `Bounce` for a **cancellation** message | That row becomes `bounced`; the visit's Invite status is unchanged | 4.3 |
| TC-INV-160 | API | P2 | + | Notification types other than Bounce/Complaint/Delivery (`Send`, `Open`, `Click`, `Reject`) | 200, no change | R54 |
| TC-INV-161 | API | P2 | + | Same event using `notificationType` instead of `eventType` | Handled identically | R54 |
| TC-INV-162 | API | P2 | + | Identify the message by `mail.messageId` only (no tag) with the known `providerMessageId` **[dev-assist]**; then with an unknown tag but known messageId | Found by the available key; tag wins when present | R55 |
| TC-INV-163 | API | P1 | - | Unknown `emailMessageId`/`messageId` with `mail.timestamp` **older than 2 minutes** | 200, no change | AC25, R58 |
| TC-INV-164 | API | P2 | - | Unknown id with `mail.timestamp` = now (within 2 min) | 503 (so SNS retries). Post again after the mail exists and is `sent` → applied | AC25, R58 |
| TC-INV-165 | API | P2 | - | `Message` field not JSON; JSON without `mail`; `mail` without id/tag; extremely long strings | Clean 200 (ignored) or clean 4xx; no 500; no data change | R54, R59 |
| TC-INV-166 | API | P2 | S | Payload whose notification claims extra fields (`toEmail`, `status`, `visitId`, `inviteStatus`) | Only the documented fields are used; none of the extras change data | R59 |
| TC-INV-167 | API | P2 | - | `Delivery`/`Bounce` for a message that is `failed` (never sent) | 200, **ignored and logged** (we gave up sending, so it cannot be ours); the message stays `failed`, badge unchanged, no event, no 500 | AC39, R63, 4.3 |
| TC-INV-168 | UI | P1 | + | After `I-BOUNCE`: TA corrects the e-mail, new mail is sent; then a **Delivery** for the new mail is posted | Badge Pending, Sent, Delivered. The old row stays `bounced` in history | R12, 4.3 |
| TC-INV-169 | API | P2 | C | Post the same `Bounce` from two clients at the same moment; also `Delivery` and `Bounce` for one message at once | One consistent end state (`bounced` wins over `delivered`); one `invite_failed` event only; no 500 | R56, R57 |
| TC-INV-170 | UI | P3 | + | Staging with real SES: send invites to the SES mailbox simulator addresses (success, bounce, complaint) | Delivered, Bounced, Complaint appear on the row within a few minutes without manual posting | F-I3, E14, W2.4 |
| TC-INV-171 | API | P1 | S | **[dev-assist]** Local build with `SNS_VERIFY_SIGNATURE=false`: post an **unsigned** Notification with (a) a correct `TopicArn`, (b) a wrong `TopicArn`, (c) a `SigningCertURL` on a foreign host, (d) a `SubscriptionConfirmation` with a foreign `SubscribeURL` | (a) accepted (RSA check skipped) and applied; (b), (c), (d) 403 `WEBHOOK_SIGNATURE_INVALID`, no side effects, no outbound request. Only the signature check is skipped (INVITES-Q3) | AC23, AC24, R52 |

---

## 9. Reconcile and stuck messages (jobs, **[dev-assist]**)

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-175 | UI | P2 | + | Ask dev to delete the queued job and message of a fresh visit (simulate a lost event), wait more than 2 minutes, ask dev to run `invites-reconcile` | Exactly **one** new `invite` mail is queued and sent for that visit. A second run adds nothing | AC31, R61 |
| TC-INV-176 | UI | P2 | + | Run reconcile for a visit whose invite is already `sent`/`delivered`, for a `cancelled` visit, a past-date visit and a walk-in (`n/a`) | No new mail for any of them | R61 |
| TC-INV-177 | UI | P3 | + | Ask dev to leave a message `queued` for more than 15 minutes (stop worker), then run reconcile | Its job is re-enqueued once and it is sent **once**; no duplicate mail | AC32, R62 |
| TC-INV-178 | UI | P3 | + | A row stuck in `sending` for more than 10 minutes, then reconcile | It returns to `queued` and is sent once | R62 |

---

## 10. Privacy: PII in mails, responses, logs, retention

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-180 | UI | P1 | S | Read every mail kind produced in this run | Each mail contains only that candidate's data: no other candidate, no internal ids, no notes, no TA name, no phone number of others. Invite-class mails contain the privacy notice | W2.1, R73, N8, F-I4 |
| TC-INV-181 | API | P1 | S | Search every JSON response of the invite endpoints (success **and** error: resend 404/409/429/403, preview 422, webhook 403) for `@`, a full phone number, the candidate name, the token or a `Bearer`/cookie value | None present. `lastError` never has an e-mail address (Admin: sanitised provider text; TA: generic text). 409 `details` only has `reason` | R29, R33, R91, S3 |
| TC-INV-182 | API | P1 | S | Make a send fail with a recipient-like address (e.g. Mailpit stopped, or `I-FAIL-TEMP`); read `lastError` as **Admin** and as **TA** | Admin: text is short, with code and message, with the address **removed**; at most 500 characters. TA: only the generic "Send failed. Will retry." / "Send failed permanently." (provider text is for Admin and logs only, INVITES-Q14) | AC37, R29, R33, N8 |
| TC-INV-183 | API | P2 | S | **[dev-assist]** Ask dev to read the app log and the pg-boss job rows (`email-send`) after a test run containing `I-HOSTILE` and bulk imports | Only ids (`emailMessageId`): no e-mail, no name, no token, no QR data, in logs and payloads | AC34, R91, N8 |
| TC-INV-184 | UI+API | P2 | S | Failed webhook calls (140-146) and the logs **[dev-assist]** | A `warn` line per rejected call, **without** the body | R51 |
| TC-INV-185 | UI | P2 | + | Admin anonymises a candidate (reason, typed confirmation) who had several mails | In Invite history: `lastError` empty; counts per status and kinds unchanged. Visit timeline unchanged. `GET /visits/:id/invites` has no address/subject. Scanning that candidate's old QR at the gate gives `QR_UNKNOWN` ("QR not recognised", GATE-Q3) | AC33, R90 |
| TC-INV-186 | API | P3 | + | After anonymisation try Resend for that visit | 409 `INVITE_NOT_APPLICABLE` (`no_email` or `not_scheduled`) | R10, R23 |
| TC-INV-187 | UI | P2 | S | Browser storage and DevTools: open drawer Invite history, Import page, Admin preview; check localStorage/sessionStorage, console | No e-mail list, no token, no template output saved in storage; no PII in console | admin §8, R91 |
| TC-INV-188 | UI | P2 | S | Open the Mailpit mail's **Headers** | Headers contain no internal ids except the provider-visible ones documented (message id); no candidate phone | R21, R91 |

---

## 11. Roles, sessions, CSRF per route

Routes of this module: **R-A** `POST /visits/:id/invites/resend` (TA, Admin), **R-B** `GET /visits/:id/invites` (TA, Admin), **R-C** `POST /invites/template/preview` (Admin only), **R-D** `POST /webhooks/ses` (public, signature).

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-190 | API | P1 | S | Role matrix: call R-A, R-B, R-C, R-D with no session, Security (with valid `X-Device-Id`), TA, Admin | R-A/R-B: 401 / 403 / OK / OK. R-C: 401 / 403 / **403** / OK. R-D: not session based; decided only by signature (cookie never helps or hurts). Security **without** `X-Device-Id` on R-A/R-B/R-C: 400 `DEVICE_ID_REQUIRED` (checked before the role, product rule R1); Security with a mismatching device id: 401 `UNAUTHENTICATED` | §4.1, rbac-matrix, product rules R1, R8 |
| TC-INV-191 | API | P1 | S | R-A and R-C without `X-Requested-With`; with `Origin: http://evil.test` | 403 `FORBIDDEN` with `details.reason:"csrf"`; nothing queued; no audit row (CSRF rejections are not audited) | N6, product rule R7 |
| TC-INV-192 | API | P2 | S | R-A and R-B with an expired/locked session (Security locked, TA after logout) | 401 / 423 `SESSION_LOCKED` as per auth; nothing queued | auth |
| TC-INV-193 | UI | P1 | S | Log in as Security: open `/schedule`, `/admin/settings?tab=invite`, a visit drawer URL | Redirect/403; no resend, no template, no invite history ever visible to Security | UX 21, admin UX 2 |
| TC-INV-194 | UI | P1 | S | Log in as TA: open `/admin/settings?tab=invite` | Blocked/redirect. TA still sees invite badge, history and Resend on the schedule | admin UX 2, UX 21 |
| TC-INV-195 | UI | P2 | S | Admin opens Schedule and resends/cancels | Same behaviour as TA (Admin ⊇ TA) | UX 21 |
| TC-INV-196 | API | P2 | S | Deactivate/disable the TA account while it has the drawer open; press Resend | 401/403; no mail queued | auth |

---

## 12. Concurrency, double-tap, stale data, offline

| ID | Lvl | Pri | Type | Scenario | Expected | Trace |
|---|---|---|---|---|---|---|
| TC-INV-200 | UI | P1 | C | TA-1 cancels a visit while TA-2 presses Resend on the same row (backlog trick for a queued invite) | No mail contradicting the final state: invite skipped (`visit_not_scheduled`) or already sent, cancellation sent; Resend either 202 (then skipped) or 409 `INVITE_NOT_APPLICABLE` (`not_scheduled`). Never an invite with a valid QR for a cancelled visit | R23, R10, AC11 |
| TC-INV-201 | UI | P1 | C | TA-1 reschedules while the old visit's invite is still queued | Old visit's invite is skipped; new visit gets the `reschedule` mail; the old QR does not work | R3, R23, W2.3 |
| TC-INV-202 | API | P1 | C | Two parallel `POST resend` with **different** `Idempotency-Key`s | Exactly one request gets 202 and the other **429** `RATE_LIMITED` (the throttle is atomic per visit); one new message, one `resend_requested` event, one `invite.resent` audit row | R13, R14, R15 |
| TC-INV-203 | API | P1 | C | Two parallel `POST resend` with the **same** `Idempotency-Key` | One execution; the other replays or gets `IDEMPOTENCY_IN_PROGRESS` | root 6.7 |
| TC-INV-204 | UI | P2 | C | Edit with notify in two browsers at once (same version) | One save wins; the other gets "This visit was changed by someone else" (412). Only the winner queues mail | R2, UX 12 |
| TC-INV-205 | UI | P2 | C | Admin changes the template while a bulk import is draining | No mail is broken or half-rendered; each mail is wholly old or wholly new; no mail fails because of the change | R6, §8 |
| TC-INV-206 | UI | P2 | X | TA with the schedule open goes offline, presses Resend, comes back | Clear error/disabled while offline; after reconnect the page refreshes; no resend is replayed automatically, so Mailpit gets 0 or 1 mail (not 2) | UX 13 |
| TC-INV-207 | UI | P2 | X | Stale tab: TA keeps the drawer open for an hour, visit meanwhile cancelled by another TA; press Resend | UI shows "Invites are not sent for this visit" or the cancelled state; no mail | R10, UX 13 |
| TC-INV-208 | UI | P3 | X | Press browser Back/Refresh while Resend is in flight; throttle the network to slow 3G | One request at most per click; one mail; after reload the history shows the real state | R13 |

---

## 13. Exploratory charters (30-45 min each, note bugs and questions)

1. **"Mail storm."** Import 500 rows; during the drain edit, cancel, reschedule and resend a dozen rows. After the drain, compare Mailpit with every Invite history: one mail per intended message, correct kind, correct QR, correct recipient.
2. **"Dead mail server."** Stop Mailpit at different moments (before create, between retries, during bulk). Restart. Track every visit: attempts, failed vs sent, badge, chip, events, no duplicates.
3. **"Template vandal."** As Admin, break the template in every way: unknown placeholder, missing privacy notice, QR in cancellation, huge text, HTML, script, CR/LF, unicode, empty values. Then verify **no** broken or unsafe mail ever reaches Mailpit.
4. **"Forged webhook."** With signature checks on, throw payloads at the webhook: wrong topic, foreign cert host, replays, huge bodies, odd headers, delivery-after-bounce. Nothing may change; responses must reveal nothing.
5. **"Candidate's inbox."** Read every mail kind as the candidate would: can they find date, time, address, QR, privacy notice? Old QR after reschedule: is the message clear? Cancelled mail: does it say what to do?
6. **"QR zoo" (with gate).** Scan QR from the first invite, the updated invite, the reschedule and the cancellation (old and new). Check every combination on the visit date and another date.
7. **"PII hunt."** Look for e-mail, phone, name or token in API responses, error bodies, socket frames, Mailpit headers, browser storage and logs.
8. **"Resend pressure."** Resend in every visit status, rapidly, from two TA accounts, with and without Idempotency-Key, around the 60-second mark.

---

## 14. Traceability (spec acceptance → test cases)

| Spec | Test cases |
|---|---|
| AC1, 2 | TC-INV-001..004, 014 |
| AC3 | TC-INV-005..009, 017 |
| AC4 | TC-INV-051, 091 |
| AC5 | TC-INV-010, 011, 016, 042, 043, 201 |
| AC6 | TC-INV-012, 013, 044 |
| AC7 | TC-INV-001, 002 |
| AC8, 9, 10 | TC-INV-060..063, 071 |
| AC11 | TC-INV-047, 200 |
| AC12 | TC-INV-007, 052 |
| AC13 | TC-INV-065, 066 |
| AC44 | TC-INV-001, 070 |
| AC14 | TC-INV-064, 177 |
| AC15, 16, 17 | TC-INV-080..090 |
| AC18, 19, 20, 21, 22 | TC-INV-151..159, 168, 169 |
| AC23, 24, 25, 26 | TC-INV-140..150, 163, 164, 171 |
| AC27 | TC-INV-022..024 |
| AC28, 29, 30 | TC-INV-040..045, 112..135 |
| AC30a | TC-INV-088..090 |
| AC31, 32 | TC-INV-175..178 |
| AC33, 34 | TC-INV-183, 185 |
| AC35 | TC-INV-001, 020..023 (Mailpit stops at Sent) |
| AC36 (resend audit) | TC-INV-098, 202 |
| AC37 (`lastError` by role) | TC-INV-071, 099, 104, 182 |
| AC38 (webhook header 400) | TC-INV-145 |
| AC39 (failed message ignored) | TC-INV-167 |
| AC40 (From sanitising) | TC-INV-036 |
| AC41 (delivered upsert) | TC-INV-107, 151 |
| AC42 (QA fail domains) | TC-INV-063, 071 |
| AC43 (time format) | TC-INV-038, 114 |
| Rules R1-R8 (queue) | TC-INV-001..017, 047..055 |
| Rules R10-R16 (resend, audit) | TC-INV-080..099, 202 |
| Rules R20-R33 (job, retries, From, fault injection, `lastError`) | TC-INV-036, 060..072, 099 |
| Rules R40-R43 (QR) | TC-INV-022..026, 041..043 |
| Rules R50-R60, R63-R64 (webhook) | TC-INV-140..171 |
| Rules R61-R62 (reconcile) | TC-INV-175..178 |
| Rules R70-R78 (template, placeholder syntax, preview validation) | TC-INV-020..038, 112..135 |
| Rules R90-R91 (privacy) | TC-INV-104, 180..188 |
| Frontend AC-F-9, 11, 12 (scheduling) | TC-INV-061, 062, 080, 100..108 |
| Frontend AC-A-8, 9, 19 (admin template) | TC-INV-112, 122 |
| Requirements F-I1..F-I4, W2.1-W2.4, E14 | TC-INV-001, 010, 012, 061, 100, 101, 112 |
| Developer-only (QA does not repeat) | Layering and sanctioned-API rules (G1, section 7); `SnsCertFetcher` fixture tests; exact RSA/SHA verification maths; throttle token-bucket unit tests; SES error classification table R27 (QA sees only the outcome); idempotent entry query R22 and `singletonKey` (QA sees "no duplicate mail"); `EmailMessage` DB constraints; R30 at-least-once duplicate (accepted risk, observed only in TC-INV-067); log redaction lint |

---

## 15. Resolved decisions

All questions found while writing these cases were answered and accepted by the product owner. Full text: `product-decisions.md` section 6 (Invites) and section 1 (global rules R1-R12).

| ID | Decision | Affected cases |
|---|---|---|
| INVITES-Q1 | The 429 throttle wins over coalescing: within 60 s of the last resend always 429; after 60 s, if a queued message exists, 202 with that existing id (no duplicate). | TC-INV-082, 091, 092, 098, 202 |
| INVITES-Q2 | QA tooling (rule R11): fail-temp / fail-perm test recipient domains and a signed-SNS tool, on QA/staging only. | TC-INV-060, 061, 063, 071, 151..169 (0.4) |
| INVITES-Q3 | `SNS_VERIFY_SIGNATURE=false` skips only the RSA signature check; topic ARN, cert-URL and SubscribeURL checks always run; production refuses to boot with it off. | TC-INV-141, 142, 148, 150, 171 |
| INVITES-Q4 | Missing or unrecognised `x-amz-sns-message-type` gives 400 `VALIDATION_ERROR`. | TC-INV-145, 146 |
| INVITES-Q5 | Preview uses the same limits as the Settings PUT; invalid `kind` and empty-string fields are 422. | TC-INV-121, 125, 128, 134 |
| INVITES-Q6 | Placeholders are case-sensitive; spaces inside braces are tolerated; `{{{x}}}`, unclosed `{{` and unknown names are 422. | TC-INV-127, 134 |
| INVITES-Q7 | Delivery/Bounce/Complaint for an already `failed` message is ignored and logged. | TC-INV-167 |
| INVITES-Q8 | E-mail is required on every visit (A5); `no_email` is reachable only after anonymisation. | TC-INV-004, 086, 186 |
| INVITES-Q9 | Delivered emits `visit.upsert` (cause `invite_delivered`) so open screens refresh, with no VisitEvent row. | TC-INV-107, 151 |
| INVITES-Q10 | T12 is not reachable in the MVP (defensive branch), out of QA scope. | TC-INV-011, 016 |
| INVITES-Q11 | `officeName` is sanitised for the From header (CR/LF, quotes, angle brackets, commas removed; max 100 chars; RFC 2047). | TC-INV-036 |
| INVITES-Q12 | Complaint outranks Bounce (rank 5 vs 4); a Bounce after a Complaint is ignored; a Complaint after a Bounce upgrades. | TC-INV-157 |
| INVITES-Q13 | 12-hour time without a leading zero: `9:30 AM`, `2:00 PM`, `10:00 AM`. | TC-INV-020, 021, 038, 114 |
| INVITES-Q14 | TA sees a generic `lastError` ("Send failed. Will retry." / "Send failed permanently."); provider text is for Admin and logs only. | TC-INV-061, 071, 099, 104, 181, 182 |
| Other modules' decisions applied | R1/R8 order of checks and `X-Device-Id` (TC-INV-095, 105, 129, 190); R2 strict body, malformed id 404 (TC-INV-087, 105, 128); R5 no-op save (TC-INV-017); R6 rate limits (TC-INV-135); R7 not audited (TC-INV-098, 191); R12 timing (TC-INV-001, 070); ADMIN-Q3 privacyNotice required (TC-INV-121); AUDIT-Q7 `invite.resent` (TC-INV-098); JOBS-Q4 settings cache 60 s (0.4, TC-INV-033..035); JOBS-Q5 health dead letters (TC-INV-072); GATE-Q3 `QR_UNKNOWN` after anonymisation (TC-INV-185). | see listed cases |
