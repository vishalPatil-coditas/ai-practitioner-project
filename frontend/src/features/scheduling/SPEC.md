# Frontend feature: `scheduling`

**Status:** v1.0 · **Date:** 2026-12-12 · **Conforms to:** `backend/SPEC.md` and the frontend root spec. Binding decisions: D3, D8, D9, D21, D24, D26, D31, O22. Roles: TA and Admin (Admin implies TA).

## 1. Purpose

TA's planning workspace: maintain job requirements, add and edit candidate visits (with duplicate detection), reschedule and cancel, see the day's schedule grouped by requirement and time, watch invite delivery and resend invites, and bulk-import a day's visits from a CSV/XLSX file with a row-level preview before anything is created.

Live status (arrived, ready, late, no-show) is owned by the `dashboard`/`coordination` features. This feature only shows status as a read-only badge on the day view.

## 2. Requirements traced

| ID | Requirement | Covered by |
|---|---|---|
| F-S1 | Create, edit, archive requirements | `RequirementsPage`, `RequirementFormDialog` |
| F-S2 | Add, edit, reschedule, cancel a visit | `VisitFormDialog`, `RescheduleDialog`, cancel via `ReasonDialog` |
| F-S3 | Bulk import with row validation and preview, commit and discard (R7) | `ImportPage` |
| F-S4 / D21 | Duplicate (same email or phone, same date) detected and blocked; `excludeVisitId` keeps an edited visit from matching itself (R7) | `useDuplicateCheck`, `DuplicateNotice` |
| F-S5 | Day view grouped by requirement and time | `SchedulePage`, `DayGroup` |
| F-I1 | Invite on schedule; resend on demand | `InviteStatusCell`, resend action |
| F-I2 | Updated invite on reschedule, cancellation email on cancel | `notifyCandidate` option, confirmation text |
| F-I3 / E14 | Delivery status per visit; failed/bounced visible | `InviteStatusCell`, `InviteHistory` |
| D24 | Cancel only while `scheduled` | Row action availability |
| D26 | CSV contains PII; import data kept only in memory | Import UX rules |
| O22 | Optimistic locking, reject stale write | `If-Match` and VERSION_CONFLICT handling |
| N10 | All times IST | `utils` IST formatting everywhere |

## 3. Pages & routes

| Route | Roles | Page component | Notes |
|---|---|---|---|
| `/schedule` | TA, Admin | `pages/SchedulePage.tsx` | Day view. URL: `?date=YYYY-MM-DD` (default today IST), `?q`, `?status`, `?requirementId`. An invalid `?date=` (not a real calendar date, or later than today + 366 days) silently falls back to today and the URL is rewritten (SCHED-Q12); invalid `?status` / `?requirementId` values are dropped |
| `/schedule/import` | TA, Admin | `pages/ImportPage.tsx` | URL: `?batch=<batchId>` keeps a previewed batch across reloads (24 h) |
| `/requirements` | TA, Admin | `pages/RequirementsPage.tsx` | List with "Show archived" toggle: off = active only, on = active and archived together (SCHED-Q13) |

The add/edit/reschedule forms are dialogs opened from `/schedule`; there are no separate routes.

## 4. Planned files

```
features/scheduling/
  index.ts
  pages/SchedulePage.tsx
  pages/ImportPage.tsx
  pages/RequirementsPage.tsx
  components/DayToolbar.tsx
  components/DayGroup.tsx
  components/VisitRow.tsx
  components/VisitRowMenu.tsx
  components/VisitFormDialog.tsx
  components/DuplicateNotice.tsx
  components/RescheduleDialog.tsx
  components/InviteStatusCell.tsx
  components/InviteHistory.tsx
  components/VisitDetailDrawer.tsx
  components/RequirementTable.tsx
  components/RequirementFormDialog.tsx
  components/import/TemplateDownload.tsx
  components/import/FileDropzone.tsx
  components/import/ImportPreviewTable.tsx
  components/import/ImportSummary.tsx
  components/ConflictBanner.tsx
  api.ts                      schedulingKeys (non-live keys only) + hooks; live keys come from services/queryKeys.ts (F1)
  schemas.ts                  requirementSchema, visitSchema, rescheduleSchema, cancelSchema, importFileSchema
  hooks/useDuplicateCheck.ts  debounced duplicate query
  hooks/useConflictMerge.ts   VERSION_CONFLICT reapply helper
  constants.ts                invite status labels, import columns
```

## 5. Components

| Component | Props summary | Behaviour |
|---|---|---|
| `DayToolbar` | `date, onDateChange, filters` | Prev/next day, "Today", date picker (latest selectable date: today + 366 days, the live-subscription limit, REALTIME-Q3), search (name/phone, client side), status and requirement filters, "Add visit" and "Import" buttons. Shows "Closed day" note when the date's weekday is not in `officeDays`. |
| `DayGroup` | `requirement, visits` | Header: code, title, count, "Add visit for this requirement" (prefills requirement). Groups are shown in the order the server returns (earliest slot first, then requirement title; SCHED-Q2); rows inside a group are sorted by `slotStart`. |
| `VisitRow` | `visit, readOnly` | Slot (`HH:mm` or `HH:mm-HH:mm` IST), name, masked phone, panel text, `StatusBadge`, `FlagChips` (late, ready, back-entered, source), `InviteStatusCell`, row menu. Click opens `VisitDetailDrawer`. |
| `VisitRowMenu` | `visit` | Actions by status (see UX rule 6). |
| `VisitFormDialog` | `mode: "create" \| "edit"`, `visit?`, `defaults?` | RHF + Zod form (section 7). Runs the duplicate check on blur. Submits create or PATCH. In edit mode, when the name or phone differs from the candidate's saved record, Save first shows a `ConfirmDialog` (UX rule 22, SCHED-Q7). |
| `DuplicateNotice` | `duplicates, selfId?` | Red inline block: "A visit for this email/phone already exists on 14 Dec at 10:30 (Scheduled)" with "Open it" (jumps to that visit's date and drawer). Blocks submit (D21). |
| `RescheduleDialog` | `visit` | New date (>= today, not the same date), new slot; duplicate check on the new date; checkbox is not offered because the reschedule email is always sent by the backend. |
| `InviteStatusCell` | `visit` | Badge: Pending, Sent, Delivered, Failed, Bounced, Complaint, or "n/a" (`not_applicable`). Failed/Bounced/Complaint show a warning icon and the tooltip "Phone the candidate". Resend button in the row menu and drawer. |
| `InviteHistory` | `visitId` | Table from `GET /visits/:id/invites`: kind, status, attempts, sent time, last error, bounce type. |
| `VisitDetailDrawer` | `visitId` | Full phone (copy, `tel:` link), email, notes, requirement, timings, `InviteHistory`, event timeline (`GET /visits/:id/events`, cursor, load more). |
| `RequirementTable` | `rows` | Code, title, hiring manager, default panel, status (Active/Archived), actions: Edit, Archive/Unarchive. |
| `RequirementFormDialog` | `requirement?` | Create or edit. |
| `FileDropzone` | `onFile` | Accepts `.csv` / `.xlsx`, max 2 MB. Rejects early with a message. |
| `ImportPreviewTable` | `rows, filter` | `DataTable` of preview rows shaped `{rowNumber, status: valid \| invalid \| duplicate, errors: [{field, code, message}], data}` (R7): row number, status chip, the parsed `data` columns, and each error's `message` next to its `field`. `rowNumber` is the spreadsheet row (header = row 1, first data row = row 2), so it matches what the user sees in Excel; the column is headed "Row". Error `code` is one of `REQUIRED`, `INVALID_FORMAT`, `DUPLICATE_IN_FILE`, `DUPLICATE_VISIT`, `UNKNOWN_REQUIREMENT`, `PAST_DATE` (SCHED-Q4); the server `message` is shown, and the code is kept as a tooltip and a `data-code` attribute. `duplicate` counts as invalid. |
| `ImportSummary` | `preview` | Chips: total, valid, errors (duplicates included in errors). `total` is the server's `totalRows`, which does not count blank rows (SCHED-Q4). Each entry of the preview's `warnings[]` (for example `EXTRA_COLUMNS`: "Extra columns were ignored: ...") is shown as a non-blocking notice above the table; warnings never disable Import. Commit control with the skip-invalid checkbox, and a "Discard import" button (`DELETE /imports/visits/:batchId`, R7). |
| `ConflictBanner` | `current, onLoadLatest, onReapply` | Shared 412 UI (UX rule 12). |

## 6. Data / API usage

Query keys: live-synced data uses `services/queryKeys.ts` `liveKeys` (F1): the day view is `liveKeys.scheduleDay(date)`, a single visit is `liveKeys.visit(id)`, public settings are `liveKeys.settingsPublic()`. Feature-local (non-live) keys: `schedulingKeys = { requirements: (f) => ['requirements', f], requirement: (id) => ['requirement', id], events: (id) => ['scheduling','visitEvents', id], invites: (id) => ['scheduling','visitInvites', id], importBatch: (id) => ['import', id] }`. All writes pass the `version` option to `apiClient` (sends `If-Match`) where the backend requires it. Visit create, import commit and invite resend also pass `idempotencyKey: true` (F2). All mutations use `networkMode:'always'` and `retry:0`. Mutation responses are written into `liveKeys.visit(id)` with `patchVisitCaches` (version-guarded) and the affected `scheduleDay` keys are invalidated.

| Hook | Endpoint | Key / invalidation |
|---|---|---|
| `useRequirements(f)` | `GET /requirements?active=true\|all&q&page&pageSize` (`pageSize` default 25, max 100, R4). "Show archived" off sends `active=true`; on sends `active=all` (active and archived together, SCHED-Q13) | `requirements(f)` |
| `useCreateRequirement` | `POST /requirements` | invalidate `['requirements']` |
| `useUpdateRequirement` | `PATCH /requirements/:id` + `If-Match`; the body never contains `code` (immutable, a PATCH with `code` is 422, SCHED-Q1) | patch cache, invalidate list |
| `useArchiveRequirement` | `POST /requirements/:id/archive` / `/unarchive` | patch cache, invalidate list |
| `useDaySchedule(date)` | `GET /schedule/day?date` | `liveKeys.scheduleDay(date)`; `staleTime` 30 s; invalidated (debounced) by `visit.upsert`, not patched. Returns **all statuses**; the UI filters (R7) |
| `useCreateVisit` | `POST /visits` -> 201 `VisitDTO`, `idempotencyKey: true` (F2) | `patchVisitCaches(visit)`; invalidate `scheduleDay(visit.visitDate)` |
| `useUpdateVisit` | `PATCH /visits/:id` + `If-Match`; body holds only the changed fields from the schema (the server rejects unknown keys with 422, R2) and never a `slotStart` on another date (422, SCHED-Q15). Name and phone belong to the candidate, so the change applies to all of that candidate's visits (SCHED-Q7) | `patchVisitCaches(visit)`; invalidate the day (and the candidate's other days when the response says so) |
| `useDuplicateCheck` | `POST /visits/duplicate-check` `{email?, phone?, visitDate, excludeVisitId?}` | no cache (`useQuery` keyed on the inputs, `staleTime` 0, enabled when email or phone is valid and date set). `excludeVisitId` is the visit being edited or rescheduled (R7) |
| `useRescheduleVisit` | `POST /visits/:id/reschedule` -> 201 `{old, new}` | `patchVisitCaches` for both visits; invalidate `scheduleDay(oldDate)` and `scheduleDay(newDate)` |
| `useCancelVisit` | `POST /visits/:id/cancel` `{reason?}` + `If-Match` | `patchVisitCaches(visit)`; invalidate the day |
| `useResendInvite` | `POST /visits/:id/invites/resend` -> 202, `idempotencyKey: true` (F2) | invalidate `invites(id)`; the visit's `inviteStatus` returns via live event. The server picks the kind (R8): `invite` until an invite has reached `sent` or `delivered`, then `updated_invite`; the client sends no kind |
| `useVisitInvites(id)` | `GET /visits/:id/invites` | `invites(id)` |
| `useVisit(id)` | `GET /visits/:id` | `liveKeys.visit(id)` |
| `useVisitEvents(id)` | `GET /visits/:id/events` (cursor) | `events(id)`, infinite query |
| `usePublicSettings` | `GET /settings/public` | `liveKeys.settingsPublic()`; `staleTime` 10 min; `officeDays`, office hours |
| `useDownloadTemplate` | `GET /imports/visits/template?format=csv\|xlsx` | none; blob download via the CSV/file download util |
| `usePreviewImport` | `POST /imports/visits/preview` (multipart `file`) -> 201 `{batchId, totalRows, validRows, errorRows, rows[], warnings[]}` (`totalRows` excludes blank rows; `warnings[]` holds non-blocking notices such as `EXTRA_COLUMNS`; a header-only file is 422 `IMPORT_INVALID` with `reason: empty_file`, shown as "The file has no data rows."; only comma-separated CSV and `.xlsx` are read, SCHED-Q4) with `rows[]` as `{rowNumber, status: valid\|invalid\|duplicate, errors: [{field, code, message}], data}` (R7) | `setQueryData(importBatch(batchId))`; `batchId` written to the URL |
| `useImportBatch(id)` | `GET /imports/visits/:batchId` | `importBatch(id)`; 410 `IMPORT_EXPIRED` (or 404) resets the page. A batch that is already `committed` returns 200 as a read-only summary: the page shows the result panel (UX rule 18) and no Import or Discard control (SCHED-Q9) |
| `useCommitImport` | `POST /imports/visits/:batchId/commit` `{skipInvalid}` -> `{created, skipped, visitIds[]}`, `idempotencyKey: true` (F2) | remove `importBatch(id)`; invalidate `scheduleDay(date)` for every date in the batch. With invalid rows and `skipInvalid=false` the server returns **409 `IMPORT_HAS_ERRORS`** (R7): the UI refreshes the preview and shows "The file still has problem rows. Fix it or skip them." |
| `useDiscardImport` | `DELETE /imports/visits/:batchId` (R7) | sets the batch to `discarded`; remove `importBatch(id)`, clear `?batch`, return to step 2. Also called, best effort, when a new upload replaces a previewed batch. `409 INVALID_TRANSITION{status:"committed"}` (a commit won the race) shows "This import was already committed" and loads the read-only summary; `404` (expired, already discarded or unknown) is treated as success: the page returns to step 2 (SCHED-Q9) |

**Live events consumed** (the shared `useLiveEvents`, room `staff:{date}`; the page passes the shown date through its `dates` option, which subscribes via `subscribe {date}` for non-today dates, at most 3 extra, F1/R12; the server acks with `ok:false` and a code such as `SUBSCRIPTION_LIMIT` or `INVALID_DATE`, which the shared hook turns into a generic toast while the page stays usable, REALTIME-Q3/Q4). The feature has no patch logic of its own (no `useDayCachePatch`):

| Event | Handling |
|---|---|
| `visit.upsert` `{visit, cause}` | `useLiveEvents` calls `patchVisitCaches` (version-guarded) for `liveKeys.visit(id)` and invalidates `liveKeys.scheduleDay(visit.visitDate)` with a 500 ms debounce, so a new, moved or edited visit appears in its requirement group after the refetch. The feature also invalidates `invites(id)` on `cause` of `invite_sent` / `invite_failed`. Invite delivery changes arrive this way. |
| `server.day_changed` | Reset the date param if it was "today", refetch. |

Requirements have no live events; they refetch on mount and on window focus.

## 7. Forms & validation (Zod, mirrors backend)

**`requirementSchema`**: `code` trim, **upper-cased** (the field uppercases as the user types), must match `^[A-Z0-9._-]{2,40}$` (2-40 characters; SCHED-Q1), create only and read-only after create (the server upper-cases it and it is immutable, R7; an edit never sends `code`); `title` 1-150; `hiringManager` optional <= 150; `panelText` optional <= 200 (default panel text). Server `409 CODE_TAKEN` becomes a field error on `code`.

**`visitSchema`** (create and edit)

| Field | Rule |
|---|---|
| `candidate.name` | trim, 1-120 |
| `candidate.email` | trim, lowercase, valid email, <= 254 |
| `candidate.phone` | India-only in the MVP (R9, same rule as the API): strip spaces and dashes; accept a 10-digit mobile starting 6-9, optionally prefixed `+91`, `0091` or `0`; sent as E.164 `+91XXXXXXXXXX`. Anything else is a field error "Enter a 10-digit Indian mobile number" |
| `requirementId` | uuid, must be an active requirement (archived ones are not offered; an archived one already on the visit stays selectable but read-only) |
| `visitDate` | `YYYY-MM-DD`, today or later (IST), must be an office day: weekday in `officeDays` (read from public settings; server-enforced, R7). Edit mode: read-only (use Reschedule) |
| `slotStart` | time `HH:mm` combined with `visitDate` and sent as ISO `+05:30`. Required; must fall within office hours (public settings; server-enforced, R7) |
| `slotEnd` | optional, must be later than `slotStart`, same date. Not checked against office hours by the server: a `slotEnd` after closing time shows a non-blocking warning "Ends after office hours (19:00)" and Save stays enabled (SCHED-Q14) |
| `panelText` | optional <= 200; prefilled from the requirement's `panelText` until the user edits it |
| `notes` | optional <= 1000 |
| `notifyCandidate` | edit only; checkbox, default off. Forced on and disabled when the email changed |

Edit constraints enforced in the UI: `slotStart`, `slotEnd`, `email`, `requirementId` editable only when `status = scheduled` (same date); `panelText` and `notes` editable in any status.

**`rescheduleSchema`**: `visitDate` >= today, different from the current `visitDate`, office day; `slotStart` required; `slotEnd` optional after `slotStart`.

**`cancelSchema`**: `reason` optional <= 300, trimmed (whitespace-only counts as empty). The reason field shows the hint "Don't enter phone numbers or emails" (AUDIT-Q13; the server also masks such values in the audit row). The same hint is shown under every other free-text reason field in this feature.

**`importFileSchema`** (client pre-check): extension `.csv` or `.xlsx`, size <= 2 MB (2,097,152 bytes). Row count (<= 500) and header validity are checked by the server (`422 IMPORT_INVALID`). File content format (R7), stated beside the template download: slot time `HH:mm`, date as an IST `YYYY-MM-DD`, phone as an Indian mobile (10 digits starting 6-9, optional `+91`/`0091`/`0` prefix; the server normalises to E.164, R9); candidates match by e-mail only. Only comma-separated CSV and `.xlsx` are accepted (a `;`-separated file fails the header check with `IMPORT_INVALID`); Excel time cells and `HH:mm` text are both accepted; extra columns are ignored with a warning; blank rows are skipped and not counted; a file with a header only is rejected (`empty_file`). Row numbers in the preview are spreadsheet rows (header = 1, first data row = 2) (SCHED-Q4).

## 8. UX rules

1. `/schedule` shows skeleton rows while loading. An empty day shows `EmptyState` "No visits on Sat 12 Dec" with an "Add visit" button. A fetch error shows an inline error with Retry. When filters hide everything: "No visits match these filters" with Clear.
2. The day view groups by requirement in the order the server returns the groups (earliest slot first, then requirement title; SCHED-Q2; the client does not re-sort groups) and sorts rows within a group by `slotStart`. Each group header shows the visit count. Cancelled and rescheduled visits are hidden by default behind a "Show cancelled" toggle.
3. Past dates are read-only: no Add, Reschedule, Cancel or slot edits. Notes/panel edits remain. Cleaning up an old visit that was never resolved (a past `scheduled` visit) is not done here: TA/Admin cancel it from the End-of-day / carry-over screen (`/reports/eod`, W8.3, SCHED-Q3). A past-date day view shows a one-line hint with a link "Resolve old visits in End of day".
4. Phone numbers in lists are masked (last 4 digits); the full number appears in the drawer with a copy button. Names are never truncated to initials.
5. Every row shows `StatusBadge` and `FlagChips`. Late is flagged `late=true`; ready, back-entered and `source=unscheduled` ("Added at gate") chips come from the DTO. No status can be changed from this page.
6. Row actions by status and date: Edit (always; limited fields unless `scheduled`); Reschedule (`scheduled` or `no_show`, today or future); Cancel (`scheduled` only, D24; for any other status the item is hidden, not disabled); Resend invite (`scheduled` and `inviteStatus` not `not_applicable`).
7. **Duplicate check.** On blur of email, phone, and on date change, call the duplicate check (debounced 400 ms), sending `excludeVisitId` when editing or rescheduling so the visit never matches itself (R7); the client does not filter results. Any duplicate returned shows `DuplicateNotice` and disables Save (D21: blocked, not just warned). The server's `409 DUPLICATE_VISIT` (`details.existingVisitId`) shows the same notice and is the final authority.
8. Submitting the visit form: button disabled while pending; on success close, toast "Visit added. Invite queued." (edit: "Visit updated"; with notify: "Updated invite queued"), and the new row flashes briefly.
9. Server error mapping: `REQUIREMENT_ARCHIVED` field error on requirement; `VISIT_DATE_INVALID` field error on date ("Not an office day or in the past"); a slot outside office hours comes back as a `VALIDATION_ERROR` on `slotStart` (R7); a `VALIDATION_ERROR` on `slotStart` saying to use Reschedule (a PATCH that moved the slot to another date, SCHED-Q15) is shown on that field; any `VALIDATION_ERROR` for an unknown key is a client bug (bodies are strict, R2) and shows the generic error; `VALIDATION_ERROR` `details[].path` onto fields; `INVALID_TRANSITION` shows "This visit can no longer be changed" and refetches the visit.
10. **Cancel.** `ReasonDialog` (reason optional, <= 300, with the hint "Don't enter phone numbers or emails", AUDIT-Q13) with text "The candidate will receive a cancellation email." Only offered for `scheduled`. `409 INVALID_TRANSITION` (candidate arrived meanwhile) shows "Candidate has already arrived. Cancel is no longer possible." and refetches.
11. **Reschedule.** Dialog states "A new visit is created for the new date, a new invite is sent and the old QR code stops working." On success: toast with "Go to 14 Dec" action. The old visit shows `rescheduled` and moves under "Show cancelled".
12. **VERSION_CONFLICT (412).** `ConflictBanner` appears in the open dialog: "This visit was changed by someone else." with two actions: "Load latest" (reset form to `error.current`, new `version`) and "Reapply my changes" (keep only the fields I edited, take the rest and the `version` from `error.current`, require a second Save). Applies to visit edit, reschedule, cancel and requirement edit. No silent retries.
13. **Invite status.** `InviteHistory` kinds are `invite`, `updated_invite` and cancellation; Resend's kind is chosen by the server (R8). Failed, Bounced and Complaint rows are tinted; row order stays by time. The day toolbar shows a clickable chip "N invites need attention" that filters to those rows. Resend: button disabled during the request and for 60 s after (backend allows 1 per minute); `429 RATE_LIMITED` shows "Wait a minute before resending"; `409 INVITE_NOT_APPLICABLE` shows "Invites are not sent for this visit".
14. **Requirements.** Archive uses `ConfirmDialog`: "Archived requirements can't get new visits. Existing visits are unchanged." With "Show archived" off the list shows active requirements only (`active=true`); with it on, active and archived requirements appear together (`active=all`), the archived ones greyed with Unarchive (SCHED-Q13). Requirement codes are shown monospaced.
15. **Import flow.** Steps are shown as a stepper: Download template, Upload, Review, Import. Template buttons (CSV, XLSX) download immediately. The dropzone rejects wrong type or size before upload. The file format (comma-separated CSV or `.xlsx`; HH:mm slot time; IST `YYYY-MM-DD` date; Indian mobile number) is stated next to the template buttons.
16. Preview: show summary chips and the table. If errors exist (`invalid` or `duplicate` rows), default filter is "Problems only" with a toggle to see all. Each problem row lists its `errors[].message` next to the offending `errors[].field`, under the "Row" number that matches the spreadsheet row (header = 1). `warnings[]` (for example `EXTRA_COLUMNS`) show as notices above the table. The user fixes the file and uploads again (there is no in-table editing; a new upload creates a new batch, discards the old one best effort, and replaces the displayed one). "Discard import" calls `DELETE /imports/visits/:batchId` and returns to step 2.
17. Commit: if `errorRows = 0` the button reads "Import N visits" and sends `skipInvalid:false`. Otherwise it is disabled until "Skip N problem rows" is ticked, then reads "Import N valid visits, skip M". If a commit with `skipInvalid=false` still returns `409 IMPORT_HAS_ERRORS`, the preview is refreshed and the problem rows are shown. A `ConfirmDialog` states how many invites will be queued ("sent in the background, throttled").
18. After commit show a result panel: created, skipped, a per-date count with links to `/schedule?date=...`. The batch is removed from the URL. A second commit of the same batch is impossible from the UI; reloading `?batch=` for a committed batch shows this same panel read-only (SCHED-Q9). If Discard and Commit race, the loser gets `409` and the page shows the state the server holds.
19. `410 IMPORT_EXPIRED` (older than 24 h) or reload with a stale `?batch`: show "This preview expired. Upload the file again." and return to step 2.
20. Imported row data contains personal data; it stays in the query cache only (never localStorage, never logged) and is dropped when leaving the import page (`gcTime: 0` for `importBatch`).
21. Role gating: TA and Admin see the same screens. Security never reaches these routes (`RequireRole`). Buttons for actions not allowed by status are hidden rather than disabled with a tooltip, except Save while the form is invalid.
22. **Candidate record warning (SCHED-Q7).** Name and phone belong to the candidate, so saving a changed name or phone in edit mode changes them on all of that candidate's visits. When either differs from the saved record, Save opens a `ConfirmDialog`: "This differs from the saved record for this email. Update?" with Update and Cancel; Update sends the PATCH, Cancel returns to the form.
23. **Office-hours warnings (SCHED-Q14).** A `slotEnd` after closing time (and, in the form's hint, any slot outside office hours) shows a visible warning. Only `slotStart` outside office hours blocks Save (server-enforced); `slotEnd` is never blocked.
24. Dates in the URL, and bodies sent: an invalid `?date=` falls back to today (SCHED-Q12); all request bodies carry only documented keys (R2) and phones are sent as E.164 (R9).

## 9. Edge cases

- Same email and phone typed with different case or spacing: normalised before the duplicate check, so they still match.
- Candidate exists with the same email under a different name or phone: the backend uses the existing candidate record. In edit mode the UI warns before saving a changed name or phone ("This differs from the saved record for this email. Update?", rule 22) because the change applies to all of that candidate's visits. A create form has no lookup of the saved record (open gap 11).
- Archive a requirement while a visit form for it is open: Save returns `REQUIREMENT_ARCHIVED`, handled by rule 9.
- Another TA adds a visit to the date being viewed: it appears through `visit.upsert` without a refresh.
- Two TAs edit the same visit: the second save gets 412 and uses rule 12.
- Cancel clicked just as Security marks the candidate arrived: 409 handling in rule 10; the row updates itself to Arrived via the live event.
- Reschedule target is a date with an existing visit for that candidate: `DUPLICATE_VISIT` shows `DuplicateNotice` with "Open it".
- Reschedule to the same date is blocked client-side; a time-only change uses Edit (scheduled) or the dashboard's pull-forward.
- Slot outside office hours: the form shows an error on `slotStart` ("Outside office hours (09:00-19:00)") and Save is blocked; the server enforces the same rule (R7). A `slotEnd` outside office hours only shows a warning (SCHED-Q14).
- `?date=not-a-date` or a date more than 366 days ahead: the page shows today and rewrites the URL (SCHED-Q12).
- A past-dated `scheduled` visit that was never resolved is not cancellable here (read-only day); it appears on the End-of-day / carry-over screen, where TA/Admin cancel it (SCHED-Q3).
- Imported file has blank rows, extra columns, or only a header: blank rows are skipped and not counted, extra columns give a warning, a header-only file is rejected with "The file has no data rows." (SCHED-Q4).
- A committed batch reopened through `?batch=`: read-only result panel; Discard returns `409` and is not offered (SCHED-Q9).
- Visit created for today with a slot already past the grace period: accepted; the Late flag is applied by the backend and shows through the live event.
- Preview contains 500 rows: table virtualises or paginates (50 per page) so the page stays responsive.
- File saved from Excel with a BOM or a `;` separator: only comma-separated CSV and `.xlsx` are supported, so a `;` file fails the header check and the UI shows `IMPORT_INVALID`'s message.
- Import contains a visit for a candidate already in the system on that date: row status `duplicate`, counted as invalid and non-importable. Candidates are matched by e-mail only (R7).
- Session lost during upload: `UNAUTHENTICATED` redirect; the user starts again (files are not stored).

## 10. Acceptance criteria

1. Given TA on `/schedule`, when the page loads, then `GET /schedule/day?date=<today IST>` is called and visits appear grouped by requirement, sorted by slot time.
2. Given a valid form, when TA saves a new visit, then `POST /visits` is sent with `slotStart` as ISO `+05:30` and E.164 phone, and the row appears in the correct group.
3. Given an email already used on that date, when the field blurs, then `DuplicateNotice` shows and Save is disabled.
4. Given the server returns `DUPLICATE_VISIT`, when handled, then the same notice shows with a link to the existing visit.
5. Given a `scheduled` visit, when TA cancels with a reason, then `POST /visits/:id/cancel` is sent with `If-Match` and the row moves to the hidden cancelled list.
6. Given a visit in status `arrived_waiting`, when the row menu opens, then Cancel is absent (D24).
7. Given a `scheduled` visit, when TA reschedules to tomorrow, then `POST /visits/:id/reschedule` is sent and the new visit shows on tomorrow's day view.
8. Given a stale edit, when the server returns 412 with `current`, then `ConflictBanner` shows both actions, and "Reapply my changes" keeps only the user-edited fields.
9. Given another TA adds a visit for the viewed date, when `visit.upsert` arrives, then `liveKeys.scheduleDay(date)` is invalidated and the visit appears after the refetch without any user action.
10. Given an incoming `visit.upsert` with a lower `version` than cached, when handled, then `liveKeys.visit(id)` is unchanged.
11. Given `inviteStatus=failed`, when the row renders, then the status cell shows Failed with the "Phone the candidate" hint and the toolbar chip counts it.
12. Given Resend is pressed, when the request returns 202, then the button is disabled for 60 s and the invite history refetches.
13. Given a `.pdf` file, when dropped on the import page, then it is rejected before any request.
14. Given a valid file, when uploaded, then the preview table lists every row with its status and `?batch=` is set.
15. Given a preview with 3 error rows, when the page renders, then Import is disabled until "Skip 3 problem rows" is ticked, and commit sends `{skipInvalid: true}`.
16. Given a clean preview, when TA confirms, then commit sends `{skipInvalid: false}` and the result panel shows `created`.
17. Given `410 IMPORT_EXPIRED`, when the batch is fetched, then the expired message shows and the upload step is restored.
18. Given an archived requirement, when TA opens the visit form, then it is not in the requirement dropdown.
19. Given TA creates a requirement with a code that already exists, when the server returns `CODE_TAKEN`, then the error appears under the code field.
20. Given a Security user, when they open `/schedule`, then access is denied and no scheduling request is made.
21. Given an edit of a visit with email e, when the duplicate check runs, then the body carries `excludeVisitId` of that visit and the visit does not match itself.
22. Given a preview, when rows are returned, then each is `{rowNumber, status, errors:[{field, code, message}], data}`; `duplicate` rows count in `errorRows` and are shown as problems.
23. Given a preview with problem rows and `skipInvalid=false`, when commit returns `409 IMPORT_HAS_ERRORS`, then the preview refreshes and problem rows show.
24. Given a previewed batch, when TA clicks "Discard import", then `DELETE /imports/visits/:batchId` is sent, `?batch` is cleared and the upload step returns.
25. Given a new visit, an import commit or a resend, when sent, then each request carries an `Idempotency-Key` (F2).
26. Given a requirement is edited, when the form opens, then `code` is read-only; given a create with code "java-sr", then it is shown and sent upper-cased "JAVA-SR"; given a 1-character code or a 41-character code, then the form blocks Save (2-40 allowed, SCHED-Q1); given an edit, then the PATCH body has no `code`.
27. Given the server returns groups out of title order (earliest slot first), when the day renders, then the groups appear in the server's order and rows inside each group are sorted by slot (SCHED-Q2).
28. Given a past date, when the day view opens, then no Add, Reschedule or Cancel is offered and a link to End of day is shown (SCHED-Q3).
29. Given `/schedule?date=garbage`, when the page loads, then `GET /schedule/day?date=<today IST>` is called and the URL shows today (SCHED-Q12).
30. Given "Show archived" is switched on, when the list loads, then `GET /requirements` is sent with `active=all` and archived rows appear greyed among the active ones; switched off, it sends `active=true` (SCHED-Q13).
31. Given an edit that changes the name or phone, when Save is pressed, then a dialog "This differs from the saved record for this email. Update?" appears and the PATCH is sent only after Update (SCHED-Q7).
32. Given a `slotEnd` after closing time, when the form is edited, then a warning shows and Save stays enabled (SCHED-Q14).
33. Given a preview response with `warnings:[{code:"EXTRA_COLUMNS"}]` and a problem on spreadsheet row 7, when rendered, then the notice shows above the table and the problem row is labelled "Row 7" (SCHED-Q4).
34. Given the phone `98765 43210`, `+91 98765-43210` or `098 7654 3210`, when saved, then `+919876543210`-style E.164 is sent; given `12345` or a number starting with 5, then a field error shows and nothing is sent (R9).
35. Given the cancel dialog, when it opens, then the hint "Don't enter phone numbers or emails" is shown under the reason (AUDIT-Q13).
36. Given a reload on `?batch=` of a committed batch, when `GET` returns 200, then the read-only result panel shows without Import or Discard (SCHED-Q9).

## 11. Out of scope

Ready/no-show/pull-forward/unscheduled decisions (coordination), the live dashboard and alerts, the gate, reports and CSV export, a separate candidate-management screen (name and phone are edited through a visit and then apply to all of that candidate's visits, SCHED-Q7), multi-requirement visits (D21), calendar views or drag-and-drop, in-table editing of import rows, SMS/WhatsApp, an ATS or calendar sync, email-template editing (admin), deleting visits or requirements.

## 12. Contract gaps

1. Resolved: R7. Import files use `HH:mm` slot time and an IST `YYYY-MM-DD` date.
2. Resolved: R7. `POST /visits/duplicate-check` accepts `excludeVisitId`.
3. Resolved: R7. Preview rows are `{rowNumber, status: valid|invalid|duplicate, errors:[{field, code, message}], data}`; `duplicate` counts as invalid; commit with invalid rows and `skipInvalid=false` is 409 `IMPORT_HAS_ERRORS`.
4. Resolved: R7. `DELETE /imports/visits/:batchId` discards a batch (status `discarded`).
5. Resolved: R7. `GET /schedule/day` returns all statuses; the UI filters.
6. Resolved: R7 and R9. Phone is an Indian mobile only in the MVP (10 digits starting 6-9, optional `+91`/`0091`/`0`, spaces and dashes stripped), normalised to E.164; anything else is rejected in UI and API.
7. Resolved: R7. Requirement `code` is upper-cased and immutable after create.
8. Resolved: F2. `apiClient` has `version` and `idempotencyKey` options; create, import commit and resend use the key.
9. The `subscribe {date}` ack's "snapshot cursor" is still undefined and ignored; this spec relies on the REST day fetch plus version-guarded `visit.upsert` events. The ack's `ok` / `code` are now read by the shared hook (REALTIME-Q3/Q4). Still open (root §20 G7) for the cursor only.
10. Resolved: R7. The visit date must be an office day and the slot within office hours (server-enforced); `slotEnd` stays optional.
11. Open: the create form cannot compare name/phone with the candidate's saved record because no endpoint returns the candidate by email; the SCHED-Q7 warning is implemented for edit mode only. Needs a backend lookup (or the duplicate-check response carrying the saved name/phone) for create mode.
12. Resolved: SCHED-Q1. Requirement code `^[A-Z0-9._-]{2,40}$`; immutable, a PATCH with `code` is 422.
13. Resolved: SCHED-Q2. Day-view groups follow the server order (earliest slot, then title); rows by `slotStart`.
14. Resolved: SCHED-Q3. Day view stays read-only for past dates; clean-up cancel of old `scheduled` visits is done from the End-of-day / carry-over screen (`reports`).
15. Resolved: SCHED-Q4. Preview rows use spreadsheet row numbers (header = 1); `errors[].code` in `REQUIRED, INVALID_FORMAT, DUPLICATE_IN_FILE, DUPLICATE_VISIT, UNKNOWN_REQUIREMENT, PAST_DATE`; `warnings[]` (for example `EXTRA_COLUMNS`) shown; header-only file `empty_file`; comma CSV and `.xlsx` only; blank rows not counted.
16. Resolved: SCHED-Q7 (edit-mode warning, see gap 11), SCHED-Q9 (discard/commit races, committed batch read-only), SCHED-Q10 (Idempotency-Key is optional on every mutating route; the client sets it where F2 says), SCHED-Q12 (bad `?date=` falls back to today), SCHED-Q13 (`active=all`), SCHED-Q14 (slot warnings), SCHED-Q15 (slot on another date is 422, Reschedule is the way), R2 (strict bodies), R4 (requirements `pageSize` default 25, max 100), R9 (India-only phone), AUDIT-Q13 (reason hint).
