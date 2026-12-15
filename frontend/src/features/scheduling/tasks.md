# scheduling (frontend): tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd frontend && npm run typecheck && npm run lint && npm test`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| FSCH-1 | Day view grouped by requirement, date in URL | F6 | [x] | `SchedulePage.tsx`; axe test |
| FSCH-2 | Add visit sheet; `DUPLICATE_VISIT` message from the server | F6 | [x] | `SchedulePage.tsx` |
| FSCH-3 | New requirement sheet (create) | F6 | [x] | `SchedulePage.tsx` |
| FSCH-4 | Cancel visit with optional reason and `If-Match` | F6 | [x] | `SchedulePage.tsx` |
| FSCH-5 | Invite status column, "Invite failed" banner, resend | F6 | [x] | Checked in Chrome (RELEASE_CHECKLIST E14) |

## Open

| ID | Task | Spec AC | Depends on | Status | Notes |
|---|---|---|---|---|---|
| FSCH-6 | Split into SPEC §4 components; `api.ts`, `schemas.ts` (code rule, India phone, E.164) | 26, 34 | — | [ ] | Pure refactor first |
| FSCH-7 | `VisitFormDialog` create + edit; `useDuplicateCheck` on blur with `excludeVisitId` | 2, 3, 21, 31, 32 | FSCH-6 | [ ] | |
| FSCH-8 | `ConflictBanner` + `useConflictMerge` for 412 (Reload latest / Reapply my changes) | 8 | FSCH-7 | [ ] | |
| FSCH-9 | `RescheduleDialog` | 7 | FSCH-6 | [ ] | |
| FSCH-10 | `VisitDetailDrawer` with `InviteHistory`; resend disabled 60 s; refetch on `invite_delivered` | 11, 12 | FSCH-6 | [ ] | |
| FSCH-11 | `/schedule/import` page: template, dropzone, preview, skip problem rows, commit, discard, `?batch=` | 13–17, 22–24, 33, 36 | FSCH-6 | [ ] | New route in `app/` |
| FSCH-12 | `/requirements` page: list, show archived (`active=all`), edit (code read-only), archive | 18, 19, 26, 30 | FSCH-6 | [ ] | New route in `app/` |
| FSCH-13 | Past date read-only with link to End of day; invalid `?date=` rewrites the URL | 28, 29 | — | [ ] | |
| FSCH-14 | Cancel dialog hint "Don't enter phone numbers or emails"; Cancel absent once arrived | 6, 35 | — | [ ] | |
| FSCH-15 | Vitest for schemas and hooks; Playwright import happy path | — | FSCH-11 | [ ] | |
| FSCH-16 | Design review follow-ups (PR #7): date navigation, Show cancelled, invite filter chip; edit form duplicate sample, missing fields, change confirm; import stepper, dropzone, commit confirm, result panel; archive confirm; reschedule date picker | review | — | [ ] | UX/UI review of design.html, 2026-12-15 |

## Adding a task

Next free ID is `FSCH-17`.
