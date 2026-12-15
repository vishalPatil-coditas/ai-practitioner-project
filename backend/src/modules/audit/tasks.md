# audit: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- audit && npm run test:unit -- audit-sole-writer`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| AUD-1 | `AuditService.record` same-tx, actor from context, allow-lists, caps | B5 | [x] | `audit.int-spec.ts` |
| AUD-2 | `AuditDiff` and contact-text masking in `reason` (PD4) | B5 | [x] | `audit.int-spec.ts` |
| AUD-3 | `AuditQueryService` feed: keyset cursor, IST day filters, `INVALID_CURSOR` | B5 | [x] | `audit.int-spec.ts` |
| AUD-4 | Export filter sanitising for export rows | B5 | [x] | `reports.int-spec.ts` |
| AUD-5 | Immutability trigger in every environment (PD6) | B1 | [x] | `schema.int-spec.ts` (A16) |
| AUD-6 | Sole-writer guard test | B5 | [x] | `audit-sole-writer.spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| AUD-7 | "Former user" display name for anonymised staff (rule 14) | USR-7, Legal O17 | [!] | No `User.anonymisedAt` yet |
| AUD-8 | Legal confirmation of reason masking and staff names at read time | Legal | [!] | AUDIT-Q13/Q14; track only |

## Adding a task

Next free ID is `AUD-9`.
