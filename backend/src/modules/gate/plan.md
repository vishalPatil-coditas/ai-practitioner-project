# gate: module plan

**Layer:** L3 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) tasks B12, B13 · **Screens:** [frontend gate design](../../../../frontend/src/features/gate/design.html)
**Status:** Built (B12, B13, 2026-12-13; wired in B20). Open items are in `tasks.md`.

## 1. Scope

Everything at the physical gate and everything that touches `Pass`:
- QR scan, search and match.
- The Security transitions: T1 arrive, T2 re-entry, T3 admit, T4 exit, T5 step-out, T6 left before admit, T14 close-open.
- `PassService`, the only writer of `Pass`: allocate, release, block, unblock, sync.
- Unscheduled arrivals.
- The gate snapshot and tabs, and the Security-safe `GateVisitDTO`.

## 2. Boundaries

| | |
|---|---|
| Owns | `Pass`, `UnscheduledArrival` |
| Imports | `common`, `config`, `database`, `audit`, `auth` (context only), `users` (names), `scheduling` (`transition`, `appendEvent`, `VisitsQueryService`) |
| Exports upward | `PassService` (admin), `PassQueryService` (coordination, reporting, admin), `UnscheduledService` (coordination), `toGateVisitDto` (reporting) |
| Never | imports `coordination`, `invites`, `reporting`, `admin`, `realtime`; changes `Visit.status` except through `transition()` |

## 3. How it is built

| File | Responsibility |
|---|---|
| `services/pass.service.ts` | Allocate (asserts the pool lock is held), release, block, unblock, `syncPassNumbers`; explicit `at` |
| `pass-pool-lock.ts` | `pg_advisory_xact_lock(7301)`, 3 s timeout ⇒ 503 |
| `services/gate.service.ts` | Arrive, admit, exit, step-out, left-before-admit, close-open. Lock order: pool lock → visit → pass; rollback if the pass write fails |
| `services/gate-query.service.ts` | Snapshot (weak ETag), tabs, search (prefix rank), `GateVisitDTO` with `actions[]` and `admitBlockedReason`; internal |
| `services/pass-query.service.ts` | Pass list and summary for other modules |
| `services/unscheduled.service.ts` | Record (same-phone dedupe, `ALREADY_SCHEDULED_TODAY`), list, `markResolved`, anonymise |
| `controllers/gate.controller.ts`, `unscheduled.controller.ts` | Routes per SPEC §4.2; Security requires `X-Device-Id` |

## 4. Rulings made during the build

- `left_before_admit` on a re-entry keeps invariant I6: a re-entry that leaves again is an `exited` event with `reEntryAbandoned`.
- Scan and search share the `GATE_SCAN` rate bucket (120/min/user).
- Pass classify race fixed in B15: `PASS_IN_USE` versus `POOL_FULL` is decided under the lock.
- `returned` ⇒ `pass.released`; `not_returned` / `lost` ⇒ one `pass.blocked` row.

## 5. Tests

- Integration: `backend/test/integration/gate/pass-admit.int-spec.ts` (14 tests, including 30-way contention ×3, same-pass, double admit, N lowered, sync versus admit) and `gate-api.int-spec.ts` (15 tests).
- End to end: `full-day.e2e-spec.ts`. Frontend: Playwright Flow A and B, gate side.

## 6. Risks and open points

- Admit storm under load (N3) has never been run with k6. Only integration contention tests cover it.
- Scan-to-arrived time on a real mid-range tablet (N2) has not been measured.
- Back-entry is supported by the API. The gate UI to enter a paper-log time is not built (E11, see frontend gate tasks).

## 7. Changing this module

Anything touching `Pass` must keep the lock order and go through `PassService`. Add a contention case to `pass-admit.int-spec.ts` for any new allocation path. Security-facing DTO changes must keep PII limited to `phoneLast4`. Run `npm run test:int -- gate`, then the `security-reviewer` and `code-reviewer` agents.
