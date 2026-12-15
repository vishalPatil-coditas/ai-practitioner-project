# scheduling: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:unit -- visit-state-machine && npm run test:int -- scheduling && npm run lint:deps`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| SCH-1 | Visit state machine and `transition()` with all named ops | B9 | [x] | `visit-state-machine.spec.ts`, `scheduling.int-spec.ts` |
| SCH-2 | Requirements CRUD and archive (`active=all`) | B9 | [x] | `scheduling.int-spec.ts` |
| SCH-3 | Visits create, edit, cancel, reschedule, list, day view, events | B9 | [x] | `scheduling.int-spec.ts` |
| SCH-4 | Duplicate check plus `uq_visit_date_phone` race backstop (PD2) | B1/B9 | [x] | `scheduling.int-spec.ts` |
| SCH-5 | Back-entry rule (> 60 s ⇒ `backEntered`, `BACKDATE_INVALID{reason}`) | B12 | [x] | `scheduling.int-spec.ts` |
| SCH-6 | `Visit.version` bump on requirement and candidate edits (PD5, scheduling half) | B9 | [x] | `requirements.service.ts`, `candidates.service.ts` |
| SCH-7 | Bulk import: CSV/XLSX parse, preview, commit, discard, expiry, templates | B10 | [x] | `import.int-spec.ts` |
| SCH-8 | Import-batch housekeeping task | B10 | [x] | `import.int-spec.ts` |
| SCH-9 | Sanctioned writes for other modules (`appendEvent`, `setInviteStatus`, `flagLateBatch`, `createVisitTx`, `rescheduleTx`, `anonymiseCandidate`) | B9/B15 | [x] | callers' integration suites |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| SCH-10 | Root `backend/SPEC.md` §3.2/§3.3: list `Visit.phoneE164` and `uq_visit_date_phone`; then mark PD2 `[x]` in root `task.md` | — | [ ] | Spec text only |
| SCH-11 | Dev seed fixtures for `db:seed:dev` (visits across states for local demos) | — | [ ] | Deferred in B1; owned with `database/seeds` |
| SCH-12 | QA seed `qa:seed -- past-visits` (PD1) | — | [ ] | Needed by gate and reporting QA cases for "yesterday" |

## Adding a task

Next free ID is `SCH-13`. Reference the SPEC rule (`R n`) or acceptance criterion (`AC n`).
