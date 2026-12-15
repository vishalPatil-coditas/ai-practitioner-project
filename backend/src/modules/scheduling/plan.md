# scheduling: module plan

**Layer:** L2 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) tasks B9, B10 · **Screens:** [frontend scheduling design](../../../../frontend/src/features/scheduling/design.html)
**Status:** Built (B9, B10, 2026-12-13). Open items are in `tasks.md`.

## 1. Scope

Requirements, candidates and visits (create, edit, reschedule, cancel), the duplicate check, the day view, bulk CSV/XLSX import with preview and commit, and **the visit state machine**. `VisitsService.transition()` is the only writer of `Visit.status`. Other modules read visits only through `VisitsQueryService` and write only through the sanctioned methods (`transition`, `appendEvent`, `setInviteStatus`, `flagLateBatch`, `createVisitTx`, `anonymiseCandidate`).

## 2. Boundaries

| | |
|---|---|
| Owns | `JobRequirement`, `Candidate`, `Visit`, `VisitEvent`, `ImportBatch` |
| Imports | `common`, `config`, `database`, `audit` |
| Imported by | `invites`, `gate`, `coordination`, `reporting`, `admin` |
| Never | imports `invites`, `gate`, `coordination`, `reporting`, `admin`, `realtime`, `jobs`; writes `Pass`, `Alert`, `EmailMessage`; emits socket events |

## 3. How it is built

| File | Responsibility |
|---|---|
| `visit-state-machine.ts` | Transition table (T1–T15) and guards; pure |
| `services/visits.service.ts` | `transition(tx, id, op, ctx)` with named ops, visit create/edit/cancel/reschedule, back-entry 60 s rule, `appendEvent`, `flagLateBatch`, `createVisitTx`, `rescheduleTx`, `silentBackdate`, `resolveQr` |
| `services/visits-query.service.ts` | Read model, day view, search and match helpers, DTO mappers |
| `services/candidates.service.ts` | Candidate upsert by email; name/phone edits bump `Visit.version` (PD5) |
| `services/requirements.service.ts` | Requirements CRUD, archive; edits bump `Visit.version` (PD5) |
| `services/duplicate-check.service.ts` | Same email or phone on the same date; `uq_visit_date_phone` backstop (PD2) |
| `services/import.service.ts` | CSV (BOM, comma only) and XLSX parsing, per-row validation shared by preview and commit, batch lifecycle |
| `controllers/visits.controller.ts`, `requirements.controller.ts`, `imports.controller.ts` | REST routes per SPEC §4 |

## 4. Rulings made during the build

- A transaction-guarded UPDATE uses a row lock (`FOR UPDATE`) plus a status and version guard, not a status-only conditional UPDATE.
- `transition()` publishes no events and never writes `Pass`. Callers run `PassService` and queue events after commit in the same transaction.
- A discard racing a commit is resolved by the batch row lock. A commit after a completed discard is 410, not 409.
- Prisma `contains` does not escape `%`/`_`. `escapeLike` is applied to requirement and visit search (found in B17).
- `unscheduled_link` / `add` are composed by gate and coordination from `createVisitTx(initialStatus=arrived_waiting)` plus the arrive, no-show undo and reschedule ops.

## 5. Tests

- Integration: `backend/test/integration/scheduling/scheduling.int-spec.ts` (25 tests) and `import.int-spec.ts` (10 tests).
- Unit: `visit-state-machine.spec.ts`.
- End to end: `backend/test/e2e/full-day.e2e-spec.ts`.

## 6. Risks and open points

- `requirement.md` E10: two requirements on one day for one candidate is rejected (one visit per candidate per day, O5 decided). If that changes, the duplicate check, the pass counting and the `uq_visit_date_phone` index all change.
- `task.md` still shows PD2 as `[~]`. The column, index and duplicate-check use of `phoneE164` are in the code. Root `backend/SPEC.md` §3.2/§3.3 does not list them yet.
- The frontend has not built the import, requirements management, edit, reschedule or invite history screens yet (see the frontend scheduling tasks).

## 7. Changing this module

Any new status change must be a named op in `visit-state-machine.ts`, with a test in `visit-state-machine.spec.ts` and an integration test for the caller. New visit fields need a migration (never edit an applied one), a DTO mapper update, and a check of what `reporting` and `realtime` read. Run `npm run test:unit -- visit-state-machine`, `npm run test:int -- scheduling`, `npm run lint:deps`.
