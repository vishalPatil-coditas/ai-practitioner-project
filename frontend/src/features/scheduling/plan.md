# scheduling (frontend): feature plan

**Contract:** [SPEC.md](SPEC.md) · **Design:** [design.html](design.html) (also `layout.html#s-schedule`) · **Work items:** [tasks.md](tasks.md)
**QA suite:** [backend scheduling test-cases](../../../../backend/src/modules/scheduling/test-cases.md) (`/schedule`, `/schedule/import`, `/requirements`) and [invites test-cases](../../../../backend/src/modules/invites/test-cases.md) (invite status and resend)
**Backend:** [scheduling](../../../../backend/src/modules/scheduling/plan.md), [invites](../../../../backend/src/modules/invites/plan.md) · **Global plan:** [plan.md](../../../../plan.md) task F6
**Status:** Basic version built (F6, 2026-12-13): day view, add visit, new requirement, cancel and resend. Import, requirements management, edit, reschedule and the detail drawer are not built yet. The backend API for all of them exists.

## 1. Scope

TA's planning workspace:
- Maintain job requirements.
- Add and edit visits, with duplicate detection.
- Reschedule and cancel.
- See the day grouped by requirement.
- Watch invite delivery and resend.
- Bulk-import a day from CSV/XLSX, with a row-level preview before anything is created.

## 2. Spec versus build

| Spec | Built today (`SchedulePage.tsx`, 142 lines) | Gap |
|---|---|---|
| `/schedule` day view grouped by requirement (server order), date in URL | Built; invalid `?date=` falls back to today | URL not rewritten (AC 29) |
| Add visit dialog with Zod form, E.164 phone, duplicate notice on blur | "Add visit" sheet; `DUPLICATE_VISIT` from the server shown after save | No pre-save duplicate check (AC 3, 21); phone normalisation to check (AC 34) |
| Edit visit, name/phone change confirmation, `ConflictBanner` on 412 | Not built | Missing (AC 8, 31) |
| `RescheduleDialog` | Not built | Missing (AC 7) |
| Cancel with reason and `If-Match`; hidden for arrived visits | Cancel sheet with optional reason | Check the AUDIT-Q13 hint (AC 35) |
| `InviteStatusCell`, resend with 60 s disable, `InviteHistory` in a detail drawer | Status column and Resend | No drawer or history (AC 12) |
| `/schedule/import` page: template download, dropzone, preview table, skip problem rows, commit, discard | Not built | Missing (AC 13–17, 22–24, 33, 36) |
| `/requirements` page: list, show archived, edit (code read-only), archive | "New requirement" sheet only | Missing (AC 18, 19, 26, 30) |
| Past date: no add, reschedule or cancel; link to End of day | Check | AC 28 |

## 3. Approach for the remaining work

1. Split `SchedulePage` into the SPEC §4 components and add `api.ts` and `schemas.ts` (Zod mirrors backend R-rules: code `^[A-Z0-9._-]{2,40}$`, India-only phone).
2. Build `VisitFormDialog` for create and edit, with `useDuplicateCheck` (debounced, `excludeVisitId`) and `ConflictBanner` / `useConflictMerge` for 412.
3. Build `RescheduleDialog` and `VisitDetailDrawer` with `InviteHistory`.
4. Build `ImportPage` as a stepper: upload → preview → commit / discard, with `?batch=` kept across reloads.
5. Build `RequirementsPage`.
6. Add Vitest tests for the schemas and hooks. Add a Playwright flow for the import happy path.

## 4. Rules that must not regress

- `slotStart` is sent as ISO `+05:30`; phone as E.164.
- New visit, import commit and resend carry an `Idempotency-Key`.
- Live updates invalidate `liveKeys.scheduleDay(date)`; a lower `version` never overwrites a newer one.

## 5. Verify

`cd frontend && npm run typecheck && npm run lint && npm test`. Then run the `ui-reviewer` and `ux-reviewer` agents.
