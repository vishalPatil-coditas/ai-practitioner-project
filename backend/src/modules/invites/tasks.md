# invites: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- invites && npm run test:unit -- email-composer`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| INV-1 | Queue invites from visit events with coalescing | B11 | [x] | `invites.int-spec.ts` |
| INV-2 | Composer for four kinds, privacy notice, QR PNG inline, sanitised From | B11 | [x] | `email-composer.spec.ts` |
| INV-3 | `email-send` job: skip checks, retry classification, QA fault domains (PD1 part) | B11 | [x] | `invites.int-spec.ts` |
| INV-4 | Resend with 1/min throttle, audit `invite.resent`, event | B11 | [x] | `invites.int-spec.ts` |
| INV-5 | SNS webhook: verifier, precedence, 503 window | B11 | [x] | `invites.int-spec.ts` |
| INV-6 | `invites-reconcile` for stuck queued/sending rows | B11 | [x] | `invites.int-spec.ts` |
| INV-7 | `anonymiseEmailMessages` for admin | B11/B18 | [x] | `admin.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| INV-8 | Signed-SNS QA tool for staging (PD1, R64) | — | [ ] | QA cannot simulate bounces without it |
| INV-9 | SNS end-to-end test variant and Mailpit tag | — | [ ] | Deferred in B20 |
| INV-10 | Verified SES sender, SPF/DKIM, SNS subscription | servers, O9 | [!] | Release blocker outside engineering |

## Adding a task

Next free ID is `INV-11`.
