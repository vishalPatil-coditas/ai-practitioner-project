# admin: module plan

**Layer:** L5 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) task B18 · **Screens:** [frontend admin design](../../../../frontend/src/features/admin/design.html)
**Status:** Built (B18, 2026-12-13; wired in B20). Open items are in `tasks.md`.

## 1. Scope

The Admin-only control surface:
- Write `Settings`, and serve `GET /settings/public` to every role.
- The audit viewer.
- Visit corrections (status and timestamps, with a reason).
- Pass unblock.
- Candidate anonymisation on request.
- The retention purge, both on a schedule and on demand.

## 2. Boundaries

| | |
|---|---|
| Owns | `Settings` (sole writer; `config.SettingsService` only reads and caches) |
| Imports | `common`, `config`, `database`, `audit`, `users`, `jobs`, `scheduling`, `gate` (`PassService`, `PassQueryService`, anonymise), `coordination` (`anonymiseContactNotes` only), `invites` (`anonymiseEmailMessages` only) |
| Imported by | nothing |
| Never | writes another module's table. Visit changes go through `transition(op='correct')`, passes through `PassService`, scrubbing through each owner's `anonymise*` |

## 3. How it is built

| File | Responsibility |
|---|---|
| `services/settings-admin.service.ts` | Strict full-body PUT, bounds, template placeholders, `If-Match` order 428 → 422 → 412, no-op detection, pass-number sync under the pool lock, `AuditDiff`, `settings.updated` |
| `services/visit-correction.service.ts` | Corrections via `transition(correct)` plus pass release/allocate; invariant checks |
| `services/privacy.service.ts` | On-request anonymisation (owners scrub their own rows) and retention: calendar-month cut-off, skips live and pass-holding visits, one `retention.run` audit row, idempotent on the job id |
| `jobs/retention-purge.job.ts` | Cron and manual runs share `singletonKey='retention-purge'` |
| `controllers/admin.controller.ts` | Settings, audit viewer, corrections, unblock, anonymise, `POST /admin/retention/run` (202) |

## 4. Rulings made during the build

- The correction matrix cells T-A…T-E cannot be derived from the specs. The invariant-based subset is built:
  - `rescheduled` visits are refused (422 `CORRECTION_INVALID`).
  - The `exitedAt`, `passNumber` and `passOutcome` rules are enforced.
  - No-op corrections are detected.
  - The other cells stay TBD.
- Anonymise-on-request is refused with 409 `INVALID_TRANSITION{reason:"ACTIVE_VISITS"}` while the candidate has live or future visits.
- `idleLockMinutes` is environment-only. It is not an Admin setting and is not in public settings.

## 5. Tests

- Integration: `backend/test/integration/admin/admin.int-spec.ts` (11 tests). Settings cache behaviour: `test/integration/config/settings.int-spec.ts`.

## 6. Risks and open points

- The correction matrix T-A…T-E is still "TBD engineering" (E6 is only partly specified).
- PD5: admin must tell `reporting` to drop cached past-day metrics after a correction or anonymisation. The cache does not exist yet (REP-8).
- A retention dry run on production-shaped data is still open (RELEASE_CHECKLIST §5).
- The frontend admin console covers settings, users and the audit log. Corrections, unblock, anonymise, retention run and template preview are not built yet (see frontend admin tasks).

## 7. Changing this module

Settings fields need a migration, bounds in SPEC rule 2, the audit allow-list (`audit-field-allowlist.ts`), the public/admin DTOs, and the frontend Settings form. Run `npm run test:int -- admin`, then the `security-reviewer` agent (Admin-only routes).
