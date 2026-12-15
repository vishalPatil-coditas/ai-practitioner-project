# invites: module plan

**Layer:** L2 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) task B11 · **Screens:** invite status and resend live in the [scheduling design](../../../../frontend/src/features/scheduling/design.html); the template editor is in the [admin design](../../../../frontend/src/features/admin/design.html)
**Status:** Built (B11, 2026-12-13; wired in B20). Open items are in `tasks.md`.

## 1. Scope

The `EmailMessage` delivery log, the `EmailProvider` port (SES in production, SMTP/Mailpit locally), composing the four email kinds (`invite`, `updated_invite`, `reschedule`, `cancellation`) from the Settings template with the privacy notice, the QR payload `IVM1.<token>` and its PNG, queueing with throttling and retries, the signed SES/SNS webhook, resend, and delivery status.

## 2. Boundaries

| | |
|---|---|
| Owns | `EmailMessage` |
| Imports | `common`, `config`, `database`, `jobs`, `audit` (resend only), `scheduling` (`VisitsQueryService`, `setInviteStatus`, `appendEvent`) |
| Imported by | `admin` (`anonymiseEmailMessages` only) |
| Never | writes `Visit` fields directly; imports `gate`, `coordination`, `reporting`, `admin`, `realtime` |

## 3. How it is built

| File | Responsibility |
|---|---|
| `services/invites.service.ts` | Queue from visit events (coalescing), resend, list, `anonymiseEmailMessages` |
| `services/email-composer.service.ts` | Template rendering (R70–R76), escaped placeholders, sanitised From |
| `services/qr.service.ts` | `IVM1.` payload and inline PNG |
| `services/send-throttle.service.ts` | 1 resend per minute per visit (429 wins over coalescing) |
| `services/delivery-status.service.ts` | Status precedence (complaint > bounce > delivered …) |
| `services/sns-signature-verifier.service.ts` | Topic, cert URL and RSA checks; cert-fetcher port |
| `providers/` | nodemailer SMTP and SES v2 adapters; QA fault-injection domains |
| `jobs/invite-jobs.ts` | `email-send` (retry classification) and `invites-reconcile` |
| `listeners/` | React to `visit.created/updated/rescheduled/cancelled` |
| `controllers/invites.controller.ts`, `ses-webhook.controller.ts` | Resend, list, preview; SNS webhook |

## 4. Rulings made during the build

- `AppError` gained an optional `status` override: webhook header rejection is 400 `VALIDATION_ERROR` (R50).
- Three retries means four attempts, with delays of about 30, 60 and 120 s (plan decision 8).
- TA sees a generic `lastError`; Admin sees the provider text.
- Delivered emits `visit.upsert` with cause `invite_delivered` and no `VisitEvent`.

## 5. Tests

- Integration: `backend/test/integration/invites/invites.int-spec.ts` (16 tests).
- Unit: `services/email-composer.spec.ts` and the verifier and throttle units (6 tests).

## 6. Risks and open points

- No real email has been sent: SES sender, SPF/DKIM and the SNS subscription need servers (O9, release blocker).
- The signed-SNS QA tool (PD1, R64) and an SNS end-to-end variant are not built.
- Local SMTP gives no delivery or bounce feedback (gap G8).

## 7. Changing this module

Template or placeholder changes start in `common/templates` (shared with `admin`) and both SPECs. New email kinds need composer tests and an `invites.int-spec.ts` case using `FakeEmailProvider`. Run `npm run test:int -- invites`, then the `security-reviewer` agent (email output is user-facing HTML).
