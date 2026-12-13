# invites — Module Specification

**Parent contract:** `backend/SPEC.md` (v1.0) and the binding resolutions R4, R8, R15 (`reconciliation.md`, which win over any conflicting text here). In this file `R1`-`R91` inside the rule tables are this module's own rule numbers; binding resolutions are written "resolution Rn". Names of models, fields, enums, endpoints, events and jobs are the root's. The accepted product decisions in `product-decisions.md` (global rules written "product rule R1-R12", and the answers `INVITES-Q1`..`INVITES-Q14`) are final and are applied in this file.

## 1. Purpose

Layer **L2** (imports L0, L1, and `scheduling` read-only queries plus the sanctioned scheduling write methods `setInviteStatus` and `appendEvent`, root §1.3 rule 6 / resolution R4; see section 7).

Owns:
- Table `EmailMessage` (the delivery log, F-I3).
- The `EmailProvider` port with two adapters: AWS SES (production) and SMTP/Mailpit (local) (D31).
- Composition of the four e-mail kinds `invite`, `updated_invite`, `reschedule`, `cancellation` from the editable template in `Settings`, including the privacy notice block (D26, F-I4).
- The QR payload format `IVM1.<qrToken>` and PNG rendering (W2.2).
- Queueing and the `email-send` and `invites-reconcile` job handlers, throttling and retries (D31, O20).
- The signature-verified SES/SNS webhook that records delivered, bounced and complaint (F-I3, O25).
- Resend and the delivery-status read endpoint.

Does not own: `Visit.qrToken` / `qrInvalidatedAt` / `inviteStatus` writes (scheduling writes them; invites asks via `setInviteStatus`), pg-boss wiring (`jobs`), scheduling rules, scan validation (`gate`; the gate strips the `IVM1.` prefix before lookup, resolution R3), the settings write endpoint (`admin`), the template placeholder whitelist and template Zod schema (they live in `common/`, resolution R4).

## 2. Requirements traced

| ID | Where it lands |
|---|---|
| F-I1 | queue-on-save (R1-R3), `email-send` (R20-R30), resend (R10-R13) |
| F-I2 | reschedule and cancellation kinds (R4-R6, R8), QR invalidation (R40-R42) |
| F-I3, E14 | `EmailMessage` lifecycle, webhook (R50-R62), `GET /visits/:id/invites` |
| F-I4, D26, O18 | template rendering, privacy block, preview endpoint (R70-R76) |
| D9 | e-mail only, no other channel |
| D31, O20, O25 | provider adapter, per-visit queue, throttle, 3 retries with exponential backoff, signed webhook |
| W2.1-W2.4 | invite content, token opacity, resend/reschedule/cancel behaviour, failure visible on the row |
| N8, S3, D16/O17 | no PII in logs/job payloads, anonymisation of `EmailMessage` (R90) |
| N7 | resend and status changes leave a `VisitEvent` (R13, R28) |
| N1, N4 | bulk of 500 invites drains without blocking the API (R25) |
| O9 | sender from env, display name from `Settings.officeName` (R21) |
| D29, D35 | pg-boss queue use; this file |
| Product decisions (`product-decisions.md`) | INVITES-Q1..Q14 and product rules R1-R12 land in R2, R3, R13-R16, R21, R25, R28, R31-R33, R50-R57, R63-R64, R70-R78, section 4.1/4.3 and AC36-AC44 |

## 3. Planned files

Under `backend/src/modules/invites/`:

| File | Role |
|---|---|
| `invites.module.ts` | Wiring; selects the provider by `EMAIL_PROVIDER`; exports `InvitesService` |
| `controllers/invites.controller.ts` | `POST /visits/:id/invites/resend`, `GET /visits/:id/invites`, `POST /invites/template/preview` |
| `controllers/ses-webhook.controller.ts` | `POST /webhooks/ses` (public, raw body) |
| `services/invites.service.ts` | `queue(visitId, kind, requestedBy?)`, `resend`, `list`, `reconcile()`, `anonymiseEmailMessages(tx, visitIds)` |
| `services/email-composer.service.ts` | Template rendering to `{subject, html, text, attachments}` with escaping and header-injection guard |
| `services/qr.service.ts` | `encodePayload(token)`, `parsePayload`, `renderPng(token)` |
| `services/send-throttle.service.ts` | In-process token bucket (`SES_MAX_SEND_RATE`) |
| `providers/email-provider.port.ts` | Interface `EmailProvider.send(OutboundEmail) -> {providerMessageId}`; error type `EmailSendError{retryable, code}` |
| `providers/ses-email.provider.ts` | SES adapter (config set, tags, SES error classification) |
| `providers/smtp-email.provider.ts` | SMTP adapter (Mailpit `SMTP_HOST`/`SMTP_PORT`) |
| `services/sns-signature-verifier.service.ts` | SNS signature, cert URL and topic checks; cert cache. Fetches the signing certificate through the `SnsCertFetcher` provider (resolution R15) |
| `providers/sns-cert-fetcher.port.ts` | Overridable provider `SnsCertFetcher.fetch(url) -> pem` (default: HTTPS GET with the R51 limits); tests override it with a fixture certificate (resolution R15) |
| `services/delivery-status.service.ts` | Applies Bounce/Complaint/Delivery to `EmailMessage` and `Visit.inviteStatus` with precedence rules |
| `listeners/visit-events.listener.ts` | Reacts to `visit.created/updated/rescheduled/cancelled/pulled_forward` |
| `jobs/email-send.job.ts` | `email-send` handler |
| `jobs/invites-reconcile.job.ts` | `invites-reconcile` handler |
| `events/invite-status-changed.event.ts` | `invite.status_changed` |
| `dto/*.ts` | Zod: `EmailMessageDTO`, template preview body, SNS envelope; the shared template schema and placeholder whitelist are imported from `common/` (resolution R4) |
| `*.spec.ts` | Unit tests (composer, signature verifier with fixtures and an overridden `SnsCertFetcher`, precedence table, error classification, throttle) |

## 4. Data / API contracts

### 4.1 Endpoints owned

| Method + path | Roles | Request / response | Errors |
|---|---|---|---|
| `POST /visits/:id/invites/resend` | T, A | no body (a missing body is `{}`; any key in a body is 422, product rule R2). 202 `{emailMessageId}`. Throttle 1/min/visit, and the 429 wins over coalescing (R14) | 404 (unknown or malformed id); 409 `INVITE_NOT_APPLICABLE` (`details.reason`: `not_scheduled`, `unscheduled_origin`, `no_email`); 422 `VALIDATION_ERROR` (body key); 429 `RATE_LIMITED` + `Retry-After` |
| `GET /visits/:id/invites` | T, A | `EmailMessageDTO[]` newest first: `id, kind, status, attempts, queuedAt, sentAt, deliveredAt, failedAt, lastError, bounceType`. `lastError` is role-dependent (R33): Admin sees the sanitised provider text, TA sees only a generic message | 404 (unknown or malformed id) |
| `POST /invites/template/preview` | A | body: any of `inviteSubject, inviteBody, cancellationSubject, cancellationBody, privacyNotice, officeName, officeAddress, reportingInstructions`, plus optional `kind` (`invite`\|`cancellation`, default `invite`). Missing fields fall back to current `Settings`. Same limits as the Settings `PUT` (R78). Not persisted. Response `{subject, html, text}` with a sample candidate and sample QR as a data URI | 422 `VALIDATION_ERROR` (unknown placeholder or bad placeholder syntax R77, an `inviteBody` without `{{privacyNotice}}` resolution R8, a limit or empty-string violation, an invalid `kind`, an unknown body key R78) |
| `POST /webhooks/ses` | public, authenticated by SNS signature | SNS envelope (`text/plain` JSON body); always 200 once accepted | 400 `VALIDATION_ERROR` (missing or unrecognised `x-amz-sns-message-type`, R50); 403 `WEBHOOK_SIGNATURE_INVALID`; 503 only per R58 |

Header notes: the webhook is exempt from the cookie session and from the CSRF header/Origin rule (an SNS caller cannot send them); it is reachable without `X-Device-Id`. Resend honours `Idempotency-Key` (root 6.7); it is optional (SCHED-Q10). The staff routes follow the global order of checks (product rule R1: 401, 400 `DEVICE_ID_REQUIRED` for Security only, 403 role, 404, 422, 409); Security with a device id gets 403, without it 400 `DEVICE_ID_REQUIRED`; a device-id mismatch is 401 `UNAUTHENTICATED`; a CSRF rejection is 403 `FORBIDDEN` with `details.reason:"csrf"` and is not audited. TA/Admin ignore a missing or malformed `X-Device-Id` (product rule R8). Rate limits (product rule R6): default 300/min/user for the staff routes; the Admin-only preview is limited to 60/min/user; a 429 is logged, never audited. The preview is a POST but mutates nothing, so it is outside the audit-completeness test. Resend is a mutation and writes one `invite.resent` audit row (R15).

### 4.2 Prisma models

| Model | Access |
|---|---|
| `EmailMessage` | read + write (sole writer) |
| `Visit`, `Candidate`, `JobRequirement` | read via `VisitsQueryService`; `Visit.inviteStatus` only via `VisitsService.setInviteStatus` |
| `Settings` | read via `SettingsService` (template, office fields) |

### 4.3 State of an `EmailMessage`

`queued -> sending -> sent -> delivered`; `sent|delivered -> bounced|complaint`; `sending -> queued` (retryable failure); `sending -> failed` (retries exhausted, permanent error, or skipped). Precedence rank for out-of-order webhooks: `queued 0 < sending 1 < sent 2 < delivered 3 < bounced 4 < complaint 5` (INVITES-Q12: a Complaint outranks a Bounce); `failed` is outside the ranking and is never set by SNS. A status update is applied only if the new rank is higher than the stored rank; a replay of the same status is a no-op. So a Bounce or Complaint after Delivery applies, a Complaint after a Bounce upgrades the message to `complaint`, and a Bounce after a Complaint is ignored. A Delivery, Bounce or Complaint arriving for a message already `failed` is ignored and logged (R63).

Mapping to `Visit.inviteStatus` (invite-class kinds `invite`, `updated_invite`, `reschedule` only, and only when the message is the **latest** invite-class message of the visit by `queuedAt`): `queued/sending -> pending` (see R12), `sent -> sent`, `delivered -> delivered`, `failed -> failed`, `bounced -> bounced`, `complaint -> complaint`. `cancellation` messages never change `Visit.inviteStatus`.

## 5. Business rules

### 5.1 Queueing

| # | Rule |
|---|---|
| R1 | Listener `visit.created` (any source except `unscheduled`) queues kind `invite`. Visits with `inviteStatus=not_applicable` or a null candidate e-mail are never queued. A candidate e-mail is required whenever a visit is created (A5, INVITES-Q8), so a null e-mail (reason `no_email`) occurs only after anonymisation. |
| R2 | `visit.updated` queues `updated_invite` iff `notifyCandidate` or `emailChanged`, and the visit is `scheduled`. `visit.pulled_forward` queues `updated_invite` iff `notifyCandidate`. A save that changes nothing (product rule R5) emits no event, so nothing is queued even when `notifyCandidate` is ticked. |
| R3 | `visit.rescheduled` queues kind `reschedule` for the **new** visit only if the new visit is `scheduled` and not `not_applicable`; the old visit gets no e-mail. Only `scheduled` and `no_show` visits can be rescheduled, so the new visit is always created `scheduled`. The root's T12 branch (new visit created `arrived_waiting`) is a defensive branch that is not reachable in the MVP (INVITES-Q10); if it ever fired, nothing would be sent. |
| R4 | `visit.cancelled` queues kind `cancellation` for that visit unless `visitDate < today` (IST) or the e-mail is null. |
| R5 | `queue()` inserts an `EmailMessage(status=queued, provider=<env>, toEmail=current e-mail, createdById=requester|null)` in its own short transaction, then enqueues pg-boss job `email-send` with `{emailMessageId}` and `singletonKey=email:{id}`. Listeners run after commit and are idempotent. |
| R6 | **Coalescing.** If the visit already has a `queued` (not yet `sending`) invite-class message, `queue()` returns it instead of inserting another. `cancellation` is never coalesced. Reason: the body is rendered at send time from current data, so one send covers both changes. |
| R7 | **Bulk import.** 500 `visit.created` events produce 500 messages and 500 jobs; throttling (R25) paces them. No batching into one e-mail. |
| R8 | A cancellation or invite queued for a visit that is later anonymised before sending is skipped (R23). |

### 5.2 Resend and status display

| # | Rule |
|---|---|
| R10 | Resend requires `status=scheduled`, `source != unscheduled`, and a non-null candidate e-mail; otherwise 409 `INVITE_NOT_APPLICABLE`. |
| R11 | Resend kind is `invite` until an invite-class message of the visit has reached `sent` or `delivered`, then `updated_invite` (resolution R8, gap G3). |
| R12 | When queuing an invite-class message while `Visit.inviteStatus` is `failed`, `bounced` or `complaint`, set it back to `pending` via `setInviteStatus`; if it was `sent`/`delivered` leave it until the new send finishes. |
| R13 | Resend writes `VisitEvent(type=updated, actor=user, data={invite:'resend_requested', emailMessageId, kind})` through `VisitsService.appendEvent` in the same tx as the `EmailMessage` insert (N7). If a `queued` invite-class message exists (and the R14 throttle does not apply), resend returns its id (202) and writes no new message, no new event and no audit row (product rule R5). |
| R14 | Throttling (INVITES-Q1): 1 resend/min/visit (root 6.1), counted from the last accepted resend (202) of that visit; the check is atomic per visit, so of two simultaneous resends one gets 202 and the other 429. **The 429 throttle wins over coalescing**: within 60 s of the last resend the answer is always 429 `RATE_LIMITED` + `Retry-After`, even if a `queued` message exists. After 60 s, if a `queued` invite-class message already exists the answer is 202 with that existing message id (no duplicate). A replay with the same `Idempotency-Key` returns the stored 202 before the throttle is evaluated. The endpoint also uses the default 300/min/user (product rule R6). A 429 is not audited. |
| R15 | Audit (AUDIT-Q7, AUDIT-Q8): an accepted resend that creates a message writes exactly one `AuditLog` row `invite.resent` (actor, visit id, new `emailMessageId`, kind; no e-mail address), in the same request as the R13 event. 404, 409, 422 and 429 answers and a coalesced 202 write no audit row. |
| R16 | Body and ids: resend takes no body; a missing body is `{}`, any key is 422 `VALIDATION_ERROR` (product rule R2). A malformed visit id (not a UUID) is 404 `NOT_FOUND` on both visit routes (product rule R2). |

### 5.3 The `email-send` job

| # | Rule |
|---|---|
| R20 | Job options (root 8): `retryLimit=EMAIL_QUEUE_RETRY_LIMIT` (3), `retryDelay=EMAIL_QUEUE_RETRY_DELAY_SEC` (30), `retryBackoff=true` (about 30/60/120 s), `localConcurrency=1`. Up to 4 attempts total (1 + 3 retries). |
| R21 | Sender: `From = "<sanitised Settings.officeName> <EMAIL_FROM>"` (display name sanitised and encoded per R31), `Reply-To = EMAIL_REPLY_TO` when set. SES sends use `SES_CONFIGURATION_SET`, and tags `emailMessageId`, `kind`. All templates plain-text stored, HTML generated. |
| R22 | **Idempotent entry.** Load message; if status is `sent`, `delivered`, `bounced`, `complaint` or `failed`, return success without sending. Otherwise set `sending` and increment `attempts` in a conditional `UPDATE ... WHERE status IN ('queued','sending')`. |
| R23 | **Skip checks** at send time, each ending the message as `failed` with `lastError='skipped:<reason>'` (not retried, and `Visit.inviteStatus` unchanged): invite-class kinds when visit status is not `scheduled` (`visit_not_scheduled`) or `qrInvalidatedAt` is set (`qr_invalidated`); any kind when the candidate e-mail is null/anonymised (`no_email`); `cancellation` when `visitDate < today` (`past_date`). |
| R24 | **Recipient.** The address is re-read from `Candidate.email` at send time; if it differs from `EmailMessage.toEmail`, the row is updated to the current address first. The QR token is likewise read at send time. |
| R25 | **Throttle.** Each attempt first acquires a token from an in-process bucket (rate `SES_MAX_SEND_RATE`, default 10/s, burst 1 s). With `localConcurrency=1` the effective ceiling is the lower of the bucket rate and the serial latency of the provider; a 500-invite import completes in about 2 minutes at 5 sends/s. The API never waits on the queue. Response-time targets (product rule R12): the first invite e-mail is sent within 2 minutes of the save, and a 100-row import is fully sent within 10 minutes. |
| R26 | **Success.** One transaction: `EmailMessage` -> `sent` (`sentAt`, `providerMessageId`, `subject`, clear `lastError`); for invite-class latest messages call `VisitsService.setInviteStatus(tx, visitId, 'sent', ...)` (appends `invite_sent`). After commit publish `invite.status_changed`. The SMTP adapter (Mailpit) stops at `sent`; there is no delivery webhook locally. |
| R27 | **Failure classification** (`EmailSendError.retryable`). Retryable: network/timeout, SES `Throttling`, `ThrottlingException`, `TooManyRequests`, `ServiceUnavailable`, 5xx. Permanent: `MessageRejected`, `MailFromDomainNotVerified`, `ConfigurationSetDoesNotExist`, invalid address, authentication errors. Retryable -> status back to `queued`, `lastError` stored, throw so pg-boss retries. Permanent -> straight to `failed` (no retries), job returns normally. |
| R28 | **Final failure** (permanent, or retries exhausted): `EmailMessage.status=failed`, `failedAt`, `lastError`; for invite-class latest messages `setInviteStatus(..., 'failed')` (appends `invite_failed`); publish `invite.status_changed` so the row shows delivery failed (E14). The final pg-boss failure (retries exhausted) is also logged at `error` as `job.failed_final` (see jobs spec) and counted in `jobs.deadLetterCount` of `/api/health/ready` (JOBS-Q5; there is no jobs UI in the MVP). |
| R29 | `lastError` holds a short code plus provider message, truncated to 500 chars, with any e-mail address removed (S3, logs redaction). |
| R30 | At-least-once: a crash between provider acceptance and the DB commit can cause one duplicate e-mail on retry. Accepted (SES offers no idempotency key); documented. |
| R31 | **From display name** (INVITES-Q11). `Settings.officeName` is sanitised before it is used in the `From` header: CR and LF, double and single quotes, `<`, `>` and commas are removed; the result is cut to at most 100 characters; non-ASCII characters are encoded per RFC 2047. The header is always one valid line. The full `officeName` (up to the Settings limit of 150) is still used in the body via `{{officeName}}` (escaped, R71). |
| R32 | **QA mail fault injection** (product rule R11d, INVITES-Q2). On QA/staging only, never production: a recipient on the domain `fail-temp.example.test` makes the send fail with a retryable `EmailSendError` (full retry cycle R20, ends `failed` after 4 attempts), and a recipient on `fail-perm.example.test` makes it fail with a permanent `EmailSendError` (R27: `failed` at attempt 1, no retry). The check sits in front of both adapters, so it works with Mailpit and with SES. In production these domains are treated like any other address. |
| R33 | **`lastError` exposure** (INVITES-Q14). The stored `lastError` (R29) keeps the sanitised code plus provider text. In `GET /visits/:id/invites` and in socket payloads: **Admin** sees the stored text; **TA** sees only a generic message: "Send failed. Will retry." on a `queued` message that failed a retryable attempt, "Send failed permanently." on a `failed` message. The `skipped:<reason>` codes of R23 are internal and are shown to TA and Admin as stored. Provider error text is also in the logs (without e-mail addresses). |

### 5.4 QR

| # | Rule |
|---|---|
| R40 | Payload string is `IVM1.<qrToken>` where `qrToken` is the visit's random 256-bit base64url token. It holds no personal data and no date. |
| R41 | Image: PNG 360x360 px, error correction level M, quiet zone 4 modules, black on white. Embedded inline with Content-ID `qr@ivm` and also attached as `visit-qr.png`. Never exposed by an HTTP endpoint (root 6.4). |
| R42 | Validity is evaluated at scan time by `scheduling` (`resolveQr`): valid only on `visitDate` and while `qrInvalidatedAt` is null. This module does not decide validity; it guarantees every invite-class e-mail contains the QR of the **current** token and that cancellation e-mails contain none. |
| R43 | Reschedule e-mail text states that earlier QR codes no longer work. A same-date slot change or e-mail change keeps the token (gap G4). |

### 5.5 Webhook

| # | Rule |
|---|---|
| R50 | Route is `@Public()`; body is read raw (`text/plain` and `application/json`). Header `x-amz-sns-message-type` must be `SubscriptionConfirmation`, `Notification` or `UnsubscribeConfirmation`; a missing, empty or unrecognised value is rejected with 400 `VALIDATION_ERROR` before any other check, with no side effects (INVITES-Q4). |
| R51 | **Verification order** (cheap first): structural parse; `TopicArn == SNS_TOPIC_ARN` (only the configured topic); `SignatureVersion` in {1, 2}; `SigningCertURL` is `https`, host matches `^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$`, path ends `.pem`, no redirects, 3 s timeout, response cached per URL for 1 h; RSA PKCS#1 v1.5 verify (SHA-1 for v1, SHA-256 for v2) over the canonical string built per message type in the AWS-specified field order. Any failure -> 403 `WEBHOOK_SIGNATURE_INVALID`, no side effects, `warn` log without body. |
| R52 | `SNS_VERIFY_SIGNATURE=false` is honoured only when `NODE_ENV != production`; the application refuses to boot in production with it off. It skips **only** the RSA signature check (INVITES-Q3): the `TopicArn`, `SigningCertURL` and `SubscribeURL` checks of R51/R53 always run, in every environment. |
| R53 | `SubscriptionConfirmation`: after verification, `SubscribeURL` must be `https` on an `amazonaws.com` host; it is requested once; response 200. `UnsubscribeConfirmation`: log and 200. |
| R54 | `Notification` `Message` is parsed as JSON. Event type is `eventType` (SES event publishing) else `notificationType` (SES notifications); supported: `Bounce`, `Complaint`, `Delivery`; others ignored with 200. |
| R55 | Message lookup: `mail.tags.emailMessageId` when present, else `EmailMessage.providerMessageId = mail.messageId` (indexed). |
| R56 | `Delivery` -> `delivered`, `deliveredAt`. `Bounce` (types Permanent, Transient, Undetermined) -> `bounced`, `bounceType` stored. `Complaint` -> `complaint`, `bounceType='Complaint'`. Application follows 4.3 precedence (Complaint outranks Bounce: a Bounce after a Complaint is ignored; a Complaint after a Bounce upgrades the message and, for the latest invite-class message, the visit status, with a new `invite_failed` event `data.inviteStatus='complaint'`). |
| R57 | Visit propagation per 4.3 via `VisitsService.setInviteStatus` (actor system; `bounced`/`complaint` append `invite_failed` with `data.inviteStatus`; `delivered` appends no `VisitEvent` row), then `invite.status_changed`. A `delivered` change also emits `visit.upsert` with cause `invite_delivered` so open screens refresh, although no `VisitEvent` is written (INVITES-Q9). Processing of one notification is one transaction. |
| R58 | Unknown message id: respond 200 and log `warn`, except when `mail.timestamp` is within the last 2 minutes, then respond 503 so SNS retries (covers the window before our `sent` commit). |
| R59 | Replays are harmless (R56 no-ops). The module never trusts any field of the notification other than those above. |
| R60 | The webhook never reveals which check failed: all signature, topic, certificate and structural failures return the same 403 `WEBHOOK_SIGNATURE_INVALID` body and headers. (The R50 header rejection is a different, 400, answer.) |
| R63 | A `Delivery`, `Bounce` or `Complaint` for a message that is already `failed` is ignored and logged at `warn` (no id of a person, no body), answer 200 (INVITES-Q7): we gave up sending, so the notification cannot be ours. |
| R64 | QA tooling (product rule R11e): on QA/staging a QA tool sends validly signed SNS notifications (Delivery, Bounce, Complaint, SubscriptionConfirmation) so the webhook can be exercised with `SNS_VERIFY_SIGNATURE` on. Not available in production. |

### 5.6 Reconcile

| # | Rule |
|---|---|
| R61 | `invites-reconcile` (cron `*/5 * * * *`): for visits with `status=scheduled`, `visitDate >= today`, `inviteStatus=pending`, not `not_applicable`, `createdAt` older than 2 minutes, and **no** invite-class `EmailMessage` in `queued/sending/sent/delivered`: call `queue(visitId, invite)`. |
| R62 | Same run: `EmailMessage` rows `queued` for more than 15 minutes get their `email-send` job re-enqueued with the same `singletonKey` (no duplicate). `sending` rows older than 10 minutes are reset to `queued` and re-enqueued. Both are bounded to 200 rows per run. |

### 5.7 Template and privacy notice

| # | Rule |
|---|---|
| R70 | Template fields come from `Settings` (read through `SettingsService`, cache at most 60 s, so a template change applies to mails sent more than 60 s after the save, JOBS-Q4): `inviteSubject`, `inviteBody`, `cancellationSubject`, `cancellationBody`, `officeName`, `officeAddress`, `reportingInstructions` (optional, 0-2000), `privacyNotice` (required, 1-2000, ADMIN-Q3). Allowed placeholders come from the whitelist in `common/` (resolution R4), one set for **all** templates (L5; replaces the R8 `{{visitDate}}`/`{{slotStart}}` names): `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`; the cancellation fields (`cancellationSubject`, `cancellationBody`) may use any of them except `{{qrImage}}`. An unknown placeholder (or `{{qrImage}}` in a cancellation field) fails validation (422, path of the field) in the preview endpoint; the same shared schema is reused by `admin` (gap G5). `{{privacyNotice}}` is **mandatory** in the invite body: an `inviteBody` without it is a 422 in preview and in `admin`'s settings `PUT` (resolution R8). |
| R71 | Values are HTML-escaped; body text is plain text, newlines become `<br>`; no HTML, links or scripts from the template are interpreted. Subjects are single-line: CR/LF are stripped from rendered values (header injection). |
| R72 | `{{date}}` renders like `Monday, 14 December 2026`; `{{time}}` like `10:00 AM - 10:45 AM IST` (or `10:00 AM IST` without `slotEnd`); always IST. Times use the 12-hour clock with no leading zero on the hour (INVITES-Q13): `9:30 AM`, `2:00 PM`, `10:00 AM`, range `9:30 AM - 10:15 AM IST`. In the cancellation template `{{date}}`/`{{time}}` are those of the cancelled visit. `{{requirementTitle}}` is the requirement title (escaped); `{{qrImage}}` marks where the system QR block of R74 is placed (the block is appended after the body if the invite body omits it; it renders nothing in the cancellation template). |
| R73 | Invite-class kinds always contain the privacy notice because `{{privacyNotice}}` is mandatory in `inviteBody` (R70, resolution R8; the server rejects a template without it with 422, so the composer never has to append it). `privacyNotice` itself is required (1-2000), so an empty one is a 422 in preview and in Settings (ADMIN-Q3); only an empty optional `reportingInstructions` renders nothing. Cancellation e-mails do not force it. |
| R74 | System-owned blocks that Admin cannot remove: the QR image with the line "Show this QR code to Security at the gate. It is valid only on `<date>`." and the fallback line "If the code does not display, tell Security your name or phone number." |
| R75 | `updated_invite` and `reschedule` reuse the invite template (and its placeholders) with subject prefix `Updated: ` / `Rescheduled: ` and a first line "Your interview details have been updated." / "Your interview has been rescheduled. Earlier QR codes no longer work." (resolution R8, gap G2). Only `cancellation` uses its own template (same placeholder set as the invite, minus `{{qrImage}}`, L5). |
| R76 | Every message has an HTML part and a plain-text part with the same content. |
| R77 | **Placeholder syntax** (INVITES-Q6, ADMIN-Q10). Names are case-sensitive: `{{date}}` is valid, `{{Date}}` and `{{CANDIDATENAME}}` are unknown. Spaces inside the braces are tolerated: `{{ date }}` = `{{date}}`. `{{{date}}}`, an unclosed `{{` (for example `{{date}`) and `{{}}` or any unknown name are 422 `VALIDATION_ERROR` with the path of the field. A single-brace `{date}` is plain text, not a placeholder. Text fields are trimmed and a whitespace-only field counts as empty (product rule R2). |
| R78 | **Preview validation** (INVITES-Q5). The preview applies the same limits as the Settings `PUT` (subjects 1-200, bodies 1-5000, `privacyNotice` 1-2000, `reportingInstructions` 0-2000, `officeName` 1-150, `officeAddress` 1-500). An empty (or whitespace-only) string in a field whose minimum is 1 is 422; an invalid `kind` (anything but `invite` or `cancellation`) is 422; an unknown body key is 422 (product rule R2). Failures use `VALIDATION_ERROR` with the path of the field. |

### 5.8 Privacy and logging

| # | Rule |
|---|---|
| R90 | `anonymiseEmailMessages(tx, visitIds)` (called only by admin's `AnonymisationService`, which orchestrates each owner's `anonymise*`, resolution R4) nulls `toEmail`, `subject`, `lastError`; keeps kind, status, timestamps, attempts. |
| R91 | Job payloads and logs contain ids only; no e-mail, name, token or QR (root 10.5). Provider errors are sanitised (R29). |

## 6. Events

| Direction | Event | Detail |
|---|---|---|
| Consumed | `visit.created`, `visit.updated`, `visit.rescheduled`, `visit.cancelled`, `visit.pulled_forward` | Rules R1-R4, listeners idempotent via R6 coalescing and `singletonKey` |
| Emitted | `invite.status_changed` `{visitId, emailMessageId, inviteStatus}` | After commit of R26, R28, R57; `realtime` re-reads the visit and sends `visit.upsert` |
| Socket (indirect) | `visit.upsert` on `staff:{date}` (cause `invite_sent` / `invite_failed` where a `VisitEvent` was written; cause `invite_delivered` for Delivered, where no `VisitEvent` is written, INVITES-Q9) | TA row shows sent/failed/bounced/delivered live and an open Invite history refreshes (F-I3) |

Lost listener events are repaired by `invites-reconcile` (R61).

## 7. Dependencies

| Allowed | Use |
|---|---|
| `common` | `EventBus`, `Clock`, `RequestContext`, `AppError`, template placeholder whitelist and template Zod schema (resolution R4, gap G5) |
| `config` | `AppConfig`, `SettingsService` |
| `database` | `PrismaService`, `TxClient` |
| `jobs` (L1) | `JobsService.register/enqueue` |
| `audit` (L1) | only for the resend route: one `invite.resent` row per accepted resend (R15, AUDIT-Q7); e-mail state changes (send, fail, bounce) stay in `VisitEvent` |
| `scheduling` | `VisitsQueryService` (read); `VisitsService.setInviteStatus` and `appendEvent` (the only two writes, sanctioned by root §1.3 rule 6 / resolution R4, gap G1) |

Forbidden: `gate`, `coordination`, `reporting`, `admin`, `realtime`, and `scheduling` internals. Imported by: `admin` (only `InvitesService.anonymiseEmailMessages`, resolution R4). `invites-reconcile` has no cron in `NODE_ENV=test`; tests call `runJob('invites-reconcile')` (resolution R15). Third-party: a MIME/SMTP library, the AWS SES client, a QR library, an RSA/X.509 verifier from Node `crypto`.

## 8. Edge cases

| Case | Handling |
|---|---|
| SES sandbox / unverified recipient | `MessageRejected` is permanent: `failed` immediately, TA sees delivery failed. |
| SES throttling mid-import | Retryable; backoff retries; bucket keeps the rate. |
| Visit cancelled while its invite is queued | R23 skips the invite (`visit_not_scheduled`); the cancellation e-mail is separate and also queued; the candidate may receive only the cancellation. |
| Cancel immediately followed by nothing else, invite never sent | Cancellation still sent; wording explains the slot is cancelled. |
| E-mail corrected after a hard bounce | PATCH sets `emailChanged`; R2 queues `updated_invite`; R12 returns status to `pending`; on send -> `sent`. |
| Late "Delivery" notification after a "Bounce" | Ignored (precedence, R56). |
| "Bounce" after a "Complaint" / "Complaint" after a "Bounce" | Bounce ignored; Complaint upgrades the message and (if latest) the visit status (4.3, R56, INVITES-Q12). |
| Delivery, Bounce or Complaint for a message already `failed` | Ignored, logged, 200 (R63). |
| Reschedule path where the new visit would be `arrived_waiting` (T12) | Not reachable in the MVP; defensive branch, nothing sent (R3). |
| Resend 30 s after the last resend while a message is `queued` | 429, not the queued id (R14). |
| "Bounce" for an old message after a newer one was sent | Updates that `EmailMessage`; `Visit.inviteStatus` unchanged because it is not the latest invite-class message. |
| Duplicate SNS delivery | No-op (R56, R59). |
| Webhook race before commit of `sent` | 503 within 2 minutes, then SNS retries (R58). |
| Forged webhook, wrong topic, certificate URL on a foreign host | 403, no DB writes (R51). |
| Candidate anonymised before send | `no_email` skip (R23). |
| `inviteBody` saved or previewed without `{{privacyNotice}}` | 422 (R70, R73) |
| Mailpit in dev | Status stops at `sent`; developers can post a fixture with `SNS_VERIFY_SIGNATURE=false` to exercise the webhook (only the RSA check is skipped; topic, certificate URL and `SubscribeURL` checks still run, R52). On QA/staging the signed-SNS tool (R64) and the fail domains (R32) give valid notifications and failures. |
| Resend before any invite reached `sent`/`delivered` | Kind `invite`; after the first `sent`/`delivered`, kind `updated_invite` (R11) |
| Resend spam by double click | The 1/min throttle: first click 202, second 429 (R14); coalescing (R6, R13) applies only after 60 s. |
| Process restart mid-send | pg-boss expires and retries the job; R30 duplicate possible; `sending` stuck rows recovered by R62. |
| Two instances later | Bucket is per process; set `SES_MAX_SEND_RATE` to the per-instance share (see jobs spec). |

## 9. Acceptance criteria

| # | Given / When / Then |
|---|---|
| AC1 | Given a created manual visit with e-mail, when `visit.created` fires, then one `EmailMessage(kind=invite, status=queued)` and one `email-send` job with `singletonKey=email:{id}` exist (R1, R5). |
| AC2 | Given an `unscheduled`-source visit or a null e-mail, then nothing is queued (R1). |
| AC3 | Given `visit.updated` without `notifyCandidate` and `emailChanged=false`, then nothing is queued; with either true, one `updated_invite`; a PATCH that changes nothing queues nothing even with `notifyCandidate` (R2, product rule R5). |
| AC4 | Given a visit with a `queued` invite and a subsequent edit with `notifyCandidate`, then no second message is created and the sent e-mail shows the edited slot (R6, R24). |
| AC5 | Given a reschedule of a `scheduled` visit, then the new visit gets kind `reschedule` containing its new QR, and the old visit gets no e-mail; the same holds when a `no_show` visit is rescheduled; the T12 path is not reachable in the MVP (R3). |
| AC6 | Given a cancelled visit with future date, then one `cancellation` e-mail with no QR is sent; given `visitDate < today` it is skipped (R4, R23). |
| AC7 | Given the fake provider succeeds, when `email-send` runs, then message `sent`, `Visit.inviteStatus=sent`, an `invite_sent` `VisitEvent` exists and `invite.status_changed` is published (R26). |
| AC8 | Given the provider throws a retryable error three times then succeeds, then attempts are 4 with delays of about 30/60/120 s and the final status is `sent` (R20, R27). |
| AC9 | Given a retryable error on every attempt, then after the last retry status is `failed`, `Visit.inviteStatus=failed`, an `invite_failed` event exists (R28). |
| AC10 | Given a permanent error (`MessageRejected`), then no retry occurs and the message is `failed` at attempt 1 (R27). |
| AC11 | Given a visit cancelled before send, when the invite job runs, then the message is `failed` with `skipped:visit_not_scheduled` and `Visit.inviteStatus` is unchanged (R23). |
| AC12 | Given the candidate e-mail changed after queueing, when the job runs, then the e-mail goes to the current address and `toEmail` is updated (R24). |
| AC13 | Given 500 queued messages and `SES_MAX_SEND_RATE=10`, when processed, then the provider never receives more than 10 sends in any second and the API stays responsive (R25). |
| AC14 | Given a message already `sent`, when its job runs again, then no provider call is made (R22). |
| AC15 | Given a scheduled visit, when TA resends, then 202 with an id, a `VisitEvent(updated, data.invite='resend_requested')` with actor, and a second resend within a minute gives 429 with `Retry-After`, even while a `queued` message exists; after 60 s with a `queued` invite-class message the answer is 202 with that existing id and no new row, event or audit row (R13-R14). |
| AC16 | Given `cancelled`, `arrived_waiting` or `unscheduled` visits, or a null e-mail, when TA resends, then 409 `INVITE_NOT_APPLICABLE` with `details.reason` (R10). |
| AC17 | Given a visit whose first invite failed, when TA resends, then the kind is `invite`, `inviteStatus` returns to `pending`, then `sent` (R11-R12). |
| AC18 | Given a valid SNS Delivery for a `sent` message, then `delivered`, `deliveredAt` set, `Visit.inviteStatus=delivered`, and no `VisitEvent` is added (R56-R57). |
| AC19 | Given a Permanent Bounce, then `bounced`, `bounceType=Permanent`, `Visit.inviteStatus=bounced`, an `invite_failed` event with `data.inviteStatus='bounced'` (R56-R57). |
| AC20 | Given a Complaint, then `complaint` and `Visit.inviteStatus=complaint` (R56); given a Complaint after a Bounce, then the message and the (latest) visit status are upgraded to `complaint` with a new `invite_failed` event; given a Bounce after a Complaint, then state is unchanged (4.3, R56). |
| AC21 | Given a Delivery arriving after a Bounce, or a duplicate Delivery, then state is unchanged (R56, R59). |
| AC22 | Given a bounce for a message that is not the latest invite-class message, then the message changes and `Visit.inviteStatus` does not (4.3). |
| AC23 | Given (with `SnsCertFetcher` overridden by a fixture) a tampered body, an invalid signature, a `SigningCertURL` on another host or over `http`, or a wrong `TopicArn`, then 403 `WEBHOOK_SIGNATURE_INVALID` and no rows change (R51); the topic, certificate-URL and `SubscribeURL` checks still apply when `SNS_VERIFY_SIGNATURE=false` outside production (R52). |
| AC24 | Given a valid `SubscriptionConfirmation`, then the `SubscribeURL` is requested once and 200 returned; given an unverifiable one, nothing is requested (R53). |
| AC25 | Given an unknown `messageId` older than 2 minutes then 200; given one within 2 minutes then 503 (R58). |
| AC26 | Given `NODE_ENV=production` and `SNS_VERIFY_SIGNATURE=false`, then the app fails to boot (R52). |
| AC27 | Given a visit with qr token T, then the QR PNG decodes to `IVM1.T`, is attached inline, and the e-mail HTML contains no token text (R40-R41). |
| AC28 | Given a template with an unknown placeholder (or `{{qrImage}}` in a cancellation field, or the retired `{{visitDate}}`/`{{slotStart}}` names in any field), then the preview returns 422 on that field; given every placeholder of the L5 set (`{{qrImage}}` excluded for cancellation) in its template, then the preview renders without error; given `inviteBody` without `{{privacyNotice}}`, then 422 (not silently appended); given `{{ date }}` then it renders like `{{date}}`, and given `{{Date}}`, `{{{date}}}`, `{{date}` or `{{}}` then 422 (R77); given `privacyNotice` empty, then 422 (R73); given a candidate named `<script>` or a subject value containing CR/LF, then output is escaped and the subject stays one line (R70-R73). |
| AC29 | Given a preview request, then `{subject, html, text}` use sample data, nothing is persisted, and Security/TA callers get 403 (R70, section 4.1); given a field over its Settings limit, an empty string in a field with minimum 1, an invalid `kind` or an unknown body key, then 422 (R78). |
| AC30 | Given the reschedule kind, then the body states earlier QR codes no longer work and the invite template is reused with the `Rescheduled: ` prefix; given the cancellation kind, then the cancellation template is used with the shared L5 placeholder set (any placeholder except `{{qrImage}}`, e.g. `{{candidateName}} {{date}} {{time}} {{officeName}}`) (R43, R75). |
| AC30a | Given a visit whose invites are all `failed` or `queued`, when TA resends, then kind `invite`; given one invite-class message at `sent` or `delivered`, then kind `updated_invite` (R11). |
| AC31 | Given a pending visit with no message older than 2 minutes, when `invites-reconcile` runs (via `runJob`, no cron in tests, resolution R15), then exactly one `invite` message is queued; a second run adds none (R61). |
| AC32 | Given a message stuck in `queued` for 16 minutes, then reconcile re-enqueues its job without creating a duplicate (R62). |
| AC33 | Given anonymisation, then `toEmail`, `subject`, `lastError` are null and counts per status are unchanged (R90). |
| AC34 | Given logs and job rows after a test run, then no e-mail address, name or token appears (R91). |
| AC35 | Given Mailpit as provider, then the message arrives with a QR attachment and status stops at `sent` (R26). |
| AC36 | Given an accepted resend, then exactly one `AuditLog` row `invite.resent` exists; given a 429, 409, 422 or a coalesced 202, then none (R15). |
| AC37 | Given a message that failed a retryable attempt, then TA sees `lastError` "Send failed. Will retry." and Admin sees the sanitised provider text; given `failed`, TA sees "Send failed permanently."; no e-mail address in either (R29, R33). |
| AC38 | Given a webhook call with a missing, empty or unrecognised `x-amz-sns-message-type`, then 400 `VALIDATION_ERROR` and no side effects (R50). |
| AC39 | Given a Delivery, Bounce or Complaint for a `failed` message, then 200, no change and a `warn` log (R63). |
| AC40 | Given `officeName` containing CR/LF, quotes, `<`, `>`, commas or more than 100 characters, then the `From` header is one valid line, without those characters, at most 100 characters of display name, RFC 2047 encoded where needed (R31). |
| AC41 | Given a Delivery applied to a message, then `invite.status_changed` leads to a `visit.upsert` with cause `invite_delivered` and no `VisitEvent` row is written (R57). |
| AC42 | Given QA/staging, a recipient `@fail-temp.example.test` ends `failed` after 4 attempts and `@fail-perm.example.test` ends `failed` at attempt 1 (R32). |
| AC43 | Given slots at 9:30, 14:00 and 10:00, then `{{time}}` renders `9:30 AM`, `2:00 PM`, `10:00 AM` (R72). |
| AC44 | Given a saved visit, then its first invite is sent within 2 minutes; given a 100-row import, then all invites are sent within 10 minutes (R25). |

## 10. Out of scope

- SMS, WhatsApp, calendar (`.ics`) invites, day-of reminders (D9, later phases).
- Per-candidate unsubscribe or marketing consent; open/click tracking.
- Reading the template back from Admin UI and saving it (`admin` writes `Settings`); this module only validates and renders.
- QR validation at the gate (`gate`), QR image over HTTP, Apple/Google Wallet passes.
- E-mail alerts to TA (D17: in-app only).
- SES suppression-list management, DKIM/SPF setup (IT, O9).
- Multi-instance send-rate coordination (single instance, D29).

## 11. Contract gaps

| # | Gap and decision |
|---|---|
| G1 | Resolved: R4. Invites (L2) may call the scheduling write methods; the two used are `VisitsService.setInviteStatus` and `appendEvent` (see scheduling G1). |
| G2 | Resolved: R8. `updated_invite` and `reschedule` reuse the invite template with a prefix line (R75); the cancellation template is a separate template that shares the one L5 placeholder set (minus `{{qrImage}}`); no new Settings columns. |
| G3 | Resolved: R8. Resend kind is `invite` until an invite has reached `sent` or `delivered`, then `updated_invite` (R11). |
| G4 | Root invalidates the QR on cancel/reschedule only. Decision: e-mail or same-date slot edits keep the token. |
| G5 | Resolved: R4. The placeholder whitelist and template Zod schema live in `common/` and are used by both `admin` and `invites`; `{{privacyNotice}}` is mandatory in `inviteBody` (resolution R8). Resolved: L6 (root §1.3 lists the allowed downward import admin (L5) → invites (L2) for `InvitesService.anonymiseEmailMessages`). Resolved: L5 (one placeholder set for all templates). |
| G6 | Unspecified in root, decided here: coalescing of queued invites (R6), skip rules (R23), recipient re-read at send time (R24), webhook 503 retry window (R58), `bounceType` Transient/Undetermined treated as `bounced`, optional `kind` on the preview body, reconcile of stuck `queued`/`sending` rows (R62), `Visit.inviteStatus` mapped from the latest invite-class message only (4.3). |
| G7 | Statuses `delivered`/`pending` have no `VisitEventType`; `invite_failed` is reused for bounce and complaint with `data.inviteStatus`, and resend is recorded as `updated` with `data.invite='resend_requested'` (R13). |
| G8 | `EmailMessage.provider` is `ses` or `smtp` per root; local SMTP gives no delivery or bounce feedback. |
| G9 | Resolved: INVITES-Q1. The 1/min/visit 429 throttle wins over coalescing; after 60 s a queued message gives 202 with its existing id (R13, R14). Closes the R13/R14 ordering gap. |
| G10 | Resolved: INVITES-Q2 (product rule R11). QA fault-injection domains `fail-temp.example.test` / `fail-perm.example.test` (R32) and a signed-SNS tool (R64), QA/staging only. |
| G11 | Resolved: INVITES-Q3. `SNS_VERIFY_SIGNATURE=false` skips only the RSA check; topic, cert-URL and `SubscribeURL` checks always run (R52). |
| G12 | Resolved: INVITES-Q4. Missing or unrecognised `x-amz-sns-message-type` gives 400 `VALIDATION_ERROR` (R50, section 4.1). |
| G13 | Resolved: INVITES-Q5. Preview uses the Settings `PUT` limits; invalid `kind` and empty-string fields are 422 (R78). Also ADMIN-Q3 (`privacyNotice` required, so empty is 422, R73) and product rule R2 (unknown body keys 422). |
| G14 | Resolved: INVITES-Q6 and ADMIN-Q10. Placeholder syntax rules (R77). |
| G15 | Resolved: INVITES-Q7. Delivery/Bounce/Complaint for a `failed` message is ignored and logged (R63, section 4.3). |
| G16 | Resolved: INVITES-Q8. E-mail is required on every visit (A5); `no_email` occurs only after anonymisation (R1). |
| G17 | Resolved: INVITES-Q9. Delivered emits `visit.upsert` cause `invite_delivered` without a `VisitEvent` (R57, section 6). Needs matching changes in `realtime` (cause list) and the scheduling frontend (refresh Invite history on that cause). |
| G18 | Resolved: INVITES-Q10. T12 is not reachable in the MVP; defensive branch (R3). |
| G19 | Resolved: INVITES-Q11. From display name sanitised, max 100 chars, RFC 2047 (R31). |
| G20 | Resolved: INVITES-Q12. Complaint (rank 5) outranks Bounce (rank 4) (section 4.3, R56). |
| G21 | Resolved: INVITES-Q13. 12-hour time without leading zero (R72). |
| G22 | Resolved: INVITES-Q14. TA sees a generic `lastError`, Admin sees the provider text (R33). |
| G23 | Resolved: AUDIT-Q7 / AUDIT-Q8 (resend writes one `invite.resent` row, R15), JOBS-Q4 (settings cache at most 60 s, R70), JOBS-Q5 (dead letters in `/api/health/ready`, R28), product rules R1, R2, R5, R6, R8, R12 (section 4.1, R2, R14, R25). |
