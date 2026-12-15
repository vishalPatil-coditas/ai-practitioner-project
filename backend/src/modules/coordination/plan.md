# coordination: module plan

**Layer:** L4 · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) tasks B14, B15 · **Screens:** [frontend coordination design](../../../../frontend/src/features/coordination/design.html)
**Status:** Built (B14, B15, 2026-12-13; wired in B20). Open items are in `tasks.md`.

## 1. Scope

The TA-side work between schedule and gate:
- The Ready flag and the automatic Late flag (`late-check` job).
- No-show confirm and undo, pull-forward suggestions and apply, contact notes.
- Resolving unscheduled arrivals: add to today, link to a visit, or turn away.
- Alerts. `AlertsService` is the only writer of `Alert`, with dedupe, shared acknowledgement, summary, the passes-full threshold and the reconcile job.

## 2. Boundaries

| | |
|---|---|
| Owns | `Alert`, `ContactNote` |
| Imports | `common`, `config`, `database`, `audit`, `auth`, `users`, `jobs`, `scheduling` (`transition`, `appendEvent`, `VisitsQueryService`, `createVisitTx`), `gate` (only `PassQueryService`, `UnscheduledService`) |
| Imported by | `reporting` (`AlertsService`), `admin` (`anonymiseContactNotes`) |
| Never | calls gate write services (`PassService`, `GateService`); imports `invites`, `reporting`, `admin`, `realtime` |

## 3. How it is built

| File | Responsibility |
|---|---|
| `services/ready.service.ts` | Ready mark and clear (idempotent, queue position kept) |
| `services/no-show.service.ts` | Confirm (only when Late, today) and undo with reason; Ready cleared |
| `services/pull-forward.service.ts` | Suggestions (same requirement, later today, not arrived, not Ready); apply with `SLOT_NOT_EARLIER`, `replacesVisitId`, `notifyCandidate` |
| `services/contact-notes.service.ts` | Notes bump `Visit.version`; `[removed]` for anonymised; text never in `VisitEvent` |
| `services/unscheduled-resolution.service.ts` | Matches; resolve `add_to_today`, `link_visit` (3 cases), `turn_away` in one transaction |
| `services/alerts.service.ts` | `ON CONFLICT` dedupe, resolve, ack (single, bulk, by filter), list, summary, snapshot feed, read-time projections and titles |
| `services/alert-listeners.service.ts` | Raise and resolve alerts from domain events (C-34) |
| `jobs/late-check.job.ts` | Office days, today only, one transaction, events |
| `jobs/alert-jobs.ts` | `passes-full-check` (no re-mint while unresolved), `alerts-reconcile` |
| `controllers/coordination.controller.ts`, `alerts.controller.ts` | Routes per SPEC §4.2 |

## 4. Rulings made during the build

- Pull-forward is audited only as the `pulled_forward` `VisitEvent`. `visit.*` never goes to `AuditLog` (audit R3 beats the C-17 wording).
- Events carry `ref` so realtime can fan them out.
- The passes-full alert is raised only if no unresolved one exists, keyed by episode start. It resolves when a pass frees (plan decision 1).
- `alerts-reconcile` back-fills `visit_late` and `visit_arrived` as well as unscheduled and blocked-pass alerts (`alert-jobs.ts`). The SPEC §11 item 3 still lists this as open: update the SPEC text.

## 5. Tests

- Integration: `backend/test/integration/coordination/coordination.int-spec.ts` (11 tests) and `alerts.int-spec.ts` (17 tests).
- Frontend: Playwright Flow B (late → ack → no-show → pull-forward).

## 6. Risks and open points

- The frontend has no contact-notes UI yet, and only a basic unscheduled resolution UI. The API is ready (see frontend coordination tasks).
- E9 (no-show turns up, TA undoes) is covered by backend tests. The undo Sheet is not covered by any browser test.

## 7. Changing this module

Every status change goes through a named `transition()` op. New alert types need four things: a dedupe key, a title (COORD-Q8), a resolve condition, a reconcile rule, and a test in `alerts.int-spec.ts`. Run `npm run test:int -- coordination`.
