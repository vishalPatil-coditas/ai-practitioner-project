# audit: module plan

**Layer:** L1 (leaf) · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) task B5 · **Screens:** [frontend admin design](../../../../frontend/src/features/admin/design.html) (Audit log tab)
**Status:** Built (B5, 2026-12-13). Open items are in `tasks.md`.

## 1. Scope

The single writer of `AuditLog`, plus the read model over the `audit_feed` view (`AuditLog` ∪ `VisitEvent`). It makes "who, when, old → new, device" (N7) a same-transaction, context-stamped write, and keeps PII out of audit data (N8). It has no controller: `admin` serves `GET /admin/audit` through `AuditQueryService`.

## 2. Boundaries

| | |
|---|---|
| Owns | `AuditLog` (append-only); reads `audit_feed` |
| Imports | `common`, `config`, `database` only |
| Imported by | `auth`, `users`, `scheduling`, `invites`, `gate`, `coordination`, `reporting`, `admin` |
| Never | imported by `jobs` (job handlers live in their owning modules and write audit there) |

## 3. How it is built

| File | Responsibility |
|---|---|
| `services/audit.service.ts` | `record(tx, …)`: actor from `RequestContext`, allow-lists, masking, size caps |
| `services/audit-diff.ts` | `AuditDiff`: before/after of allow-listed fields only |
| `services/audit-query.service.ts` | Feed over `audit_feed`: keyset cursor `(at, source, id)`, IST day filters, `INVALID_CURSOR` |
| `audit-actions.ts` | Action and entity taxonomy |
| `audit-field-allowlist.ts` | Per-entity value fields allowed in `before/after` |
| `audit-mask.ts` | Masks email- and phone-like text in `reason` (`maskContactText`) |
| `audit-export-filters.ts` | `sanitizeExportFilters` for export audit rows |
| `audit-sole-writer.spec.ts` | Unit guard: no other module writes `AuditLog` |

The UPDATE/DELETE immutability trigger is a database migration (`20261212000400_audit_immutability_triggers`, PD6), active in every environment.

## 4. Rulings made during the build

- Whole-value ISO dates and UUIDs are exempt from phone masking, because a date has 8 digits.
- `visit.*` changes are never `AuditLog` rows. They appear in the feed as `VisitEvent`s, so nothing is doubled.
- Denied, failed, locked-out, CSRF-rejected and throttled requests are not audited.

## 5. Tests

- Integration: `backend/test/integration/audit/audit.int-spec.ts` (18 tests).
- Unit: `audit-sole-writer.spec.ts`. Triggers are tested in `test/integration/database/schema.int-spec.ts` (A16).

## 6. Risks and open points

- The "Former user" label for anonymised staff is not built, because `User` has no anonymised marker (see users USR-7).
- Masking free text and reading staff names at read time both need Legal confirmation (AUDIT-Q13/Q14, O17).

## 7. Changing this module

A new action needs four changes: add it to `audit-actions.ts`, allow-list any value fields in `audit-field-allowlist.ts`, add it to the SPEC taxonomy table, and cover it in the owning module's integration test. Never add an update or delete path. Run `npm run test:int -- audit` and `npm run test:unit -- audit-sole-writer`.
