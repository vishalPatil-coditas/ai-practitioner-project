# Frontend feature: `admin`

**Status:** v1.0 · **Date:** 2026-12-12 · **Conforms to:** `backend/SPEC.md` and the frontend root spec. Binding decisions: D16, D19, D23, D26, D28, D34, E7, E8, O17, O22. Admin-only (`/admin/*`).

## 1. Purpose

The Admin console: manage users and credentials, edit settings (pass pool, grace period, office hours, retention, invite email template with the privacy notice), unblock passes, view the audit log, correct a visit's status or timestamps with a mandatory reason, anonymise a candidate on request, and run the retention job on demand.

The backend is the authority on every rule below. Frontend validation is a convenience and the UI never assumes a write succeeded before the response arrives.

## 2. Requirements traced

| ID | Requirement | Covered by |
|---|---|---|
| F-A1 | Create, deactivate, reset password/PIN, assign role | `UsersPage`, user dialogs |
| F-A2 | Settings: pass pool and numbers, grace, retention, office hours | `SettingsPage` sections General, Passes, Retention |
| F-A3 | Correct status/timestamp with mandatory reason (audited) | `VisitCorrectionPanel` |
| F-A4 | View the audit log | `AuditPage` |
| F-I4 | Admin edits the email template (address, instructions) | Settings section "Invite email" |
| D16 / O17 | Retention default 6 months, anonymise in place | Retention section, `AnonymiseCandidatePanel`, `RunRetentionButton` |
| D19 | Separate Admin role manages users and settings | `RequireRole(['admin'])` on all routes |
| D23 | Pass states free / in_use / blocked; only Admin unblocks | `PassesPanel` |
| D26 | Invite template has an editable privacy notice block | Settings "Invite email" |
| D28 | PIN 6 digits, password 10+, lockout 5 / 15 min | User dialogs, unlock action |
| D34 | Defaults: N=15 (1-15), grace 15, Mon-Sat 09:00-19:00, EOD 19:30, passes-full 15 min | `settingsDefaults.ts` ("Restore defaults") |
| E7 | Blocked pass stays blocked until Admin clears it | `PassesPanel` |
| E8 | Lowering N while people are inside is allowed | Save confirmation (UX rule 14) |
| N7 / O22 | Audited changes; optimistic locking | Audit viewer; `If-Match` on edits |

## 3. Pages & routes

| Route | Roles | Page component | Notes |
|---|---|---|---|
| `/admin/users` | Admin | `pages/UsersPage.tsx` | List, create, edit, reset, unlock, deactivate/activate |
| `/admin/settings` | Admin | `pages/SettingsPage.tsx` | Tabs: General · Passes · Invite email · Retention, in the URL as `?tab=general\|passes\|invite\|retention`. Pass unblock lives in `?tab=passes` (F5) |
| `/admin/audit` | Admin | `pages/AuditPage.tsx` | Tabs: Log · Data tools. Tab and filters live in the URL: `?tab=log\|tools&entityType&entityId&actorId&action&from&to&visitId` |

The root route list is fixed, so visit correction, anonymise and retention run live in the **Data tools** tab of `/admin/audit?tab=tools` (F5) (they are data-governance actions that sit next to the log). Other features (reports) may deep-link by URL only: `/admin/audit?tab=tools&visitId=<id>` and `/admin/audit?tab=log&entityType=visit&entityId=<id>`.

## 4. Planned files

```
features/admin/
  index.ts                         exports route elements only
  pages/UsersPage.tsx
  pages/SettingsPage.tsx
  pages/AuditPage.tsx
  components/users/UserTable.tsx
  components/users/UserFormDialog.tsx          create + edit
  components/users/CredentialRevealDialog.tsx  shows initialCredential once
  components/settings/SettingsForm.tsx         RHF root, tab layout, dirty/conflict banners
  components/settings/GeneralSection.tsx
  components/settings/PassNumbersField.tsx
  components/settings/PassesPanel.tsx          pass states + unblock
  components/settings/InviteTemplateSection.tsx
  components/settings/PlaceholderPalette.tsx
  components/settings/TemplatePreviewDialog.tsx
  components/settings/RetentionSection.tsx
  components/settings/RunRetentionButton.tsx
  components/audit/AuditFilters.tsx
  components/audit/AuditTable.tsx
  components/audit/AuditDiff.tsx
  components/tools/VisitFinder.tsx             shared by correction and anonymise
  components/tools/VisitCorrectionPanel.tsx
  components/tools/AnonymiseCandidatePanel.tsx
  api.ts                           adminKeys (non-live keys) + hooks; live keys (`settingsPublic`) come from services/queryKeys.ts (F1)
  schemas.ts                       userSchema, settingsSchema, correctionSchema, anonymiseSchema
  settingsDefaults.ts              D34 defaults
  constants.ts                     audit action taxonomy, entity types, template placeholders
  hooks/useSettingsConflict.ts     VERSION_CONFLICT merge helper
```

## 5. Components

| Component | Props summary | Behaviour |
|---|---|---|
| `UserTable` | `filters, onAction` | `DataTable` with username, display name, role badge, status (Active / Deactivated / "Locked until HH:mm"), last login (IST). Row menu: Edit, Reset credential, Unlock (only when `lockedUntil` is in the future), Deactivate / Activate. |
| `UserFormDialog` | `user?` | Create: username, display name, role. Edit: display name, role (username read-only). Submits with `version` when editing. The role select on edit only offers roles in the same group: a Security account cannot become `ta`/`admin` and a staff account cannot become `security` (the server returns 422, R12); `ta` and `admin` are interchangeable. |
| `CredentialRevealDialog` | `username, role, credential` | Shown after create or reset. States the credential type (6-digit PIN for Security, temporary password for staff), "This is shown once", copy button, "I have noted it" button to close. The value lives in component state only. |
| `SettingsForm` | `settings` | One RHF form over the full `Settings` body (the PUT is a full replacement). Sticky footer: Save, Discard, "Restore D34 defaults" per section (fills fields, does not save). Shows dirty indicator, conflict banner, "changed elsewhere" banner. |
| `PassNumbersField` | RHF field | Text input accepting `1-15, 20, 22` (ranges and lists) rendered as chips; shows "N = 17 passes". Rejects duplicates, zero/negative, non-integers. |
| `PassesPanel` | none | Rendered in the Passes tab of `/admin/settings` (F5). Lists passes from `GET /gate/passes`: number, state badge, blocked reason (`not_returned`/`lost`), holder name, since. "Unblock" on blocked rows opens `ConfirmDialog` with an optional note. Summary "In use X · Free Y · Blocked Z of N". |
| `InviteTemplateSection` | RHF fields | Office name, address, reporting instructions, **privacy notice**, invite subject/body, cancellation subject/body. There is **one placeholder set for all templates** (L5): `{{candidateName}}`, `{{date}}`, `{{time}}`, `{{officeName}}`, `{{officeAddress}}`, `{{requirementTitle}}`, `{{reportingInstructions}}`, `{{qrImage}}`, `{{privacyNotice}}`. `PlaceholderPalette` shows the whole set for the invite fields and the set **without `{{qrImage}}`** for the cancellation fields. `{{privacyNotice}}` is **mandatory** in the invite body. Reschedule and updated invites reuse the invite template with a prefix line, so there is no separate field. |
| `TemplatePreviewDialog` | `values, kind: invite \| cancellation` | Calls the preview endpoint with the unsaved form values and `kind`. Tabs: HTML (in an iframe with `sandbox=""` and `srcdoc`) and Text; subject line on top. |
| `RetentionSection` | RHF field | `retentionMonths` input and a plain explanation: after N months personal fields are anonymised, aggregates kept. Hosts `RunRetentionButton`. |
| `RunRetentionButton` | none | Opens a typed-confirmation dialog (type `ANONYMISE`), then `POST /admin/retention/run` (202 `{data:{queued:true, jobId}}`, R14). Disabled while the settings form is dirty. |
| `AuditFilters` | URL state | Date range (IST, `from`/`to` are inclusive IST days, R11), source (`audit_log` or `visit_event`), entity type, entity id, actor, action (combobox over the taxonomy, free text allowed). |
| `AuditTable` | `rows, hasMore, onLoadMore` | Time (IST, seconds; `at`, which is `recordedAt` for `visit_event` rows, R11), actor (`actorName` from the row, R11), role, device (short id), action, entity (type + short id), reason; expandable row shows `AuditDiff` for before/after. |
| `AuditDiff` | `before, after` | Key-by-key diff of the JSON objects (changed keys highlighted). No PII is present by backend design (S3); values are rendered as text, never as HTML. |
| `VisitFinder` | `onSelect(visit)` | Search box (min 2 chars) plus date range over `GET /visits`. Shows name, date, slot, requirement, status. |
| `VisitCorrectionPanel` | `visitId?` | Loads the visit, shows current values and a form of the correctable fields, a live before/after preview and a mandatory reason. A `rescheduled` visit cannot be corrected (R13): the form is replaced by "Rescheduled visits can't be corrected. Use the reschedule flow." |
| `AnonymiseCandidatePanel` | none | Pick a visit through `VisitFinder`, confirm the person, enter a reason, typed confirmation, submit. On `409 INVALID_TRANSITION` with `details.reason="ACTIVE_VISITS"` it shows "This candidate has live or future visits. Close or cancel them first." (R14) |

## 6. Data / API usage

Query keys: `adminKeys = { users: (f) => ['admin','users',f], settings: ['admin','settings'], passes: ['admin','passes'], audit: (f) => ['admin','audit',f], visit: (id) => ['admin','visit',id], visitSearch: (f) => ['admin','visit-search',f] }`. Public settings use `liveKeys.settingsPublic()` from `services/queryKeys.ts` (F1). Writes use `apiClient(..., { version })` (F2), which sends `If-Match: "<version>"`; no admin action needs an `idempotencyKey`. All mutations use `networkMode:'always'` and `retry:0`.

| Hook | Endpoint | Key / invalidation |
|---|---|---|
| `useUsers(filters)` | `GET /users?role&active&q&page` | `adminKeys.users(f)`; `meta` for paging |
| `useCreateUser` | `POST /users` -> 201 `{user, initialCredential}` | invalidate `['admin','users']`; credential goes only to the reveal dialog |
| `useUpdateUser` | `PATCH /users/:id` `{displayName?, role?}` + `If-Match` | patch row in cache, invalidate list |
| `useResetCredential` | `POST /users/:id/reset-credential` -> `{initialCredential}` | invalidate list (sessions are revoked server-side) |
| `useUnlockUser` | `POST /users/:id/unlock` | patch row |
| `useSetUserActive` | `POST /users/:id/deactivate` / `/activate` | patch row, invalidate list |
| `useAdminSettings` | `GET /admin/settings` | `adminKeys.settings` |
| `useSaveSettings` | `PUT /admin/settings` (strict full body, R14) + `If-Match` | `setQueryData(settings)`; invalidate `liveKeys.settingsPublic()` and `adminKeys.passes` |
| `useTemplatePreview` | `POST /invites/template/preview` `{…fields, kind}` | no cache (mutation) |
| `usePasses` | `GET /gate/passes` -> `{summary, passes}` | `adminKeys.passes` (local; refreshed by a `passes.updated` handler, below) |
| `useUnblockPass` | `POST /admin/passes/:number/unblock` `{note?}` | invalidate `adminKeys.passes` |
| `useAuditFeed(filters)` | `GET /admin/audit?from&to&source&entityType&entityId&actorId&action&cursor&limit` | `useInfiniteQuery`, `getNextPageParam = meta.nextCursor`, `limit=50` |
| `useVisitSearch(filters)` | `GET /visits?q&dateFrom&dateTo&page` | `adminKeys.visitSearch` |
| `useVisit(id)` | `GET /visits/:id` | `adminKeys.visit(id)` |
| `useCorrectVisit` | `POST /admin/visits/:id/correct` `{reason, set:{...}}` + `If-Match` | `patchVisitCaches(visit)` (services/liveCache) and `setQueryData(adminKeys.visit(id))`; invalidate `['admin','audit']` and `adminKeys.passes`. Server-side this is `transition(op='correct')` (R13). |
| `useAnonymiseCandidate` | `POST /admin/candidates/:id/anonymise` `{reason}` -> 204; `409 INVALID_TRANSITION` with `details.reason="ACTIVE_VISITS"` when the candidate has live or future visits (R14) | invalidate `visitSearch`, `visit` |
| `useRunRetention` | `POST /admin/retention/run` -> 202 `{data:{queued:true, jobId}}` (R14) | none; toast "Retention job queued" with `jobId` and a link to `/admin/audit?tab=log&action=retention.run` |

**Live events consumed** (through `useLiveEvents`, rooms `staff:all`):

| Event | Handling |
|---|---|
| `settings.updated` `{settings}` | Invalidate `adminKeys.settings` (the shared `useLiveEvents` already patches `liveKeys.settingsPublic()`, F1). If the form is clean, reset it from the refetch; if dirty, show the "Settings were changed elsewhere" banner (UX rule 12). |
| `passes.updated` `{passes, changed[]}` | A `liveSocket.on('passes.updated', …)` subscription (`services/socket`; the `useLiveEvents` `handlers` option accepts only `session.*`, FL2) invalidates `adminKeys.passes` (no version logic of its own in this feature, F1). |

Users and audit are not live (no events). They refetch on mount and on explicit Refresh.

## 7. Forms & validation (Zod, mirrors backend)

**`userSchema`**
- `username`: trim, lowercase, `^[a-z0-9._-]{3,32}$` (create only; immutable afterwards).
- `displayName`: trim, 1-100 chars.
- `role`: `admin | ta | security`.

**`settingsSchema`** (all fields required; the PUT body is the full `Settings` shape without `id`/`updatedAt`/`updatedById`)

| Field | Rule |
|---|---|
| `passNumbers` | array of unique integers 1-9999, length 1-200 (N = length) (R14). Duplicates, <= 0, > 9999 or more than 200 entries are rejected, matching the backend 422. |
| `graceMinutes` | integer 0-240 |
| `retentionMonths` | integer 1-120 (R14) |
| `officeDays` | non-empty array of ISO weekdays 1-7, unique |
| `officeOpenTime`, `officeCloseTime`, `endOfDayTime` | `HH:mm` 24 h (`^([01]\d\|2[0-3]):[0-5]\d$`); `officeOpenTime < officeCloseTime` and `officeCloseTime <= endOfDayTime` (R14, hard error) |
| `passesFullAlertMinutes` | integer >= 1 |
| `officeName` | 1-150 |
| `officeAddress` | 1-500 |
| `reportingInstructions` | 1-2000 |
| `privacyNotice` | 1-2000, required (D26) |
| `inviteSubject`, `cancellationSubject` | 1-200 |
| `inviteBody`, `cancellationBody` | 1-5000. `inviteBody` must contain `{{privacyNotice}}` (R8, hard error; the server also returns 422). Only the placeholders in the single L5 set (section 5) are allowed; the cancellation fields may use any of them except `{{qrImage}}`, and any unknown placeholder is a blocking error. |

The PUT body is strict: exactly the fields above, no extras or omissions. There are no soft warnings left for these rules; they are all blocking, mirroring the 422.

**`correctionSchema`**
- `reason`: trim, 10-500 chars (mandatory).
- `set`: at least one changed field; only changed fields are sent. Keys: `status` (VisitStatus), `firstArrivedAt`, `arrivedAt`, `admittedAt`, `steppedOutAt`, `exitedAt` (ISO with `+05:30`), `passNumber` (positive int), `passOutcome` (`Visit.passOutcome`, `returned | not_returned | lost`, applied to the pass the visit releases, L1/R2), `ready`, `late`, `leftBeforeAdmit` (booleans), `slotStart`.
- R13 rules: `rescheduled` visits cannot be corrected; every timestamp must be <= now and on the visit's date; `exitedAt` is required when setting `status` to `exited`. A correction is recorded as a `corrected` event and does **not** set the back-entered flag.
- Client hints mirroring invariants I1-I6 (advisory; the server decides): `inside` needs `admittedAt` and `passNumber` and no `exitedAt`; `arrived_waiting` needs `arrivedAt`; `exited` needs `exitedAt`; `firstArrivedAt <= firstAdmittedAt <= exitedAt`; `ready` only with `scheduled`/`arrived_waiting`; `leftBeforeAdmit` only with `exited` and no admit time.

**`anonymiseSchema`**: `candidateId` uuid, `reason` trim 10-500, typed confirmation equals `ANONYMISE`.

**Audit filters**: `from <= to`; `entityId` free text <= 64; `action` free text <= 60.

## 8. UX rules

1. Every page shows a skeleton while loading, an `EmptyState` when there are no rows ("No users match", "No audit entries for these filters"), and an inline error with Retry on failure. Mutations disable their submit button while pending.
2. If a non-Admin reaches `/admin/*`, `RequireRole` blocks it. The nav hides "Admin" for TA and Security.
3. **Users.** The credential from create or reset appears only in `CredentialRevealDialog`, is never put in the query cache, URL, toast or console, and is dropped when the dialog closes. Reset and Deactivate use `ConfirmDialog` and state the consequence ("Signs the user out immediately").
4. Users: on your own row, Deactivate and role change are disabled (UI safeguard). `409 LAST_ADMIN` shows "At least one active Admin is required."; `409 USERNAME_TAKEN` becomes a field error on username.
5. Users: the "Locked until" badge shows only while `lockedUntil` is in the future; Unlock clears it and shows a toast.
6. **Settings.** The form is initialised from the server and `reset()` on every refetch while clean. Save is enabled only when dirty and valid. Each section header marks fields that differ from D34 defaults; "Restore defaults" fills the form only.
7. A field error appears under the field on blur and on submit. Server 422 `details[].path` maps onto the same fields (for example `passNumbers`).
8. **VERSION_CONFLICT (412)** on settings, user edit or correction: show a blocking banner "Someone else changed this." with two actions: "Load latest" (discard my edits, reset from `error.current`) and "Reapply my changes" (keep only the fields I edited, take everything else and the `version` from `error.current`, then require a second Save). A correction is never auto-retried.
9. Pass-number text input is parsed on blur into chips; invalid tokens are highlighted and block save with the message "Use whole numbers like 1-15, 20".
10. **Passes panel.** Only blocked passes show "Unblock". The dialog reads "Pass 7 is blocked (lost). Confirm it is back at the gate." The Security role has no UI here.
11. **Invite template.** Preview works on unsaved values. Template text is plain text with placeholders; the preview HTML renders only inside a sandboxed iframe. The privacy-notice field carries helper text "Shown in every invite (D26)."
12. If `settings.updated` arrives while the form is dirty, show a non-blocking banner "Settings were changed elsewhere. Save will ask you to reconcile." (the 412 flow then applies).
13. **Retention.** Helper text states that anonymisation is irreversible and keeps aggregate figures. "Run retention now" is disabled with the tooltip "Save your settings first" while dirty, because the job uses the saved value. After `202` show "Retention job queued" with a link to the audit log filtered to `retention.run` (the result is only visible there).
14. **Lowering N (E8).** If the saved pool shrinks, a `ConfirmDialog` appears before the PUT: "N goes from 15 to 10. 12 passes are in use now; new admissions stay blocked until fewer than 10 are in use. Passes you remove that are in use or blocked stay until returned or unblocked." The in-use figure comes from `usePasses`.
15. **Audit log.** Sorted `at` desc with keyset paging `(at, source, id)`, 50 rows per load, "Load more" button (cursor). Filters sync to the URL; a changed filter resets paging; `from`/`to` are inclusive IST days. Time is shown in IST with seconds. The actor column shows `actorName` (R11); `actorKind=system` shows "System"; a missing name shows the short actor id.
16. Audit rows for visit events link their entity id to `?entityType=visit&entityId=<id>`. A "Correct this visit" action (Admin) opens the Data tools tab with `visitId`.
17. **Visit correction (Data tools tab, F5).** The panel shows the current value and the new value side by side for each changed field. "Apply correction" stays disabled until at least one field changed and the reason is valid. Pass-related corrections warn "This will allocate or release pass N". Server 422 `CORRECTION_INVALID` (including a rescheduled visit, a future timestamp, a timestamp off the visit date, or a missing `exitedAt` for `exited`), 409 `PASS_IN_USE` and 409 `POOL_FULL` show their `message` in a banner on the panel without clearing the form. The client validates the same rules inline (timestamps <= now and on the visit date; `exitedAt` required for `exited`).
18. After a successful correction show a toast with a link "View audit trail" and refresh the panel from the response.
19. **Anonymise.** Confirmation text names the person and states "This cannot be undone." Submit stays disabled until the typed word and the reason are valid. On `204` show "Candidate anonymised" and refresh the search results (the name then reads "Anonymised"). On `409 INVALID_TRANSITION` with `details.reason="ACTIVE_VISITS"` show "This candidate has live or future visits" and keep the form (R14).
20. Dates and times in all inputs are IST. Inputs use a date-time control and are converted to ISO with `+05:30` before sending.

## 9. Edge cases

- Two Admins edit settings at once: the second save returns 412 and the merge banner appears (rule 8).
- An Admin saves settings that remove a pass currently in use: allowed; the pass stays in the panel until returned or unblocked (E8, backend 5.2). The panel shows it as "removed from pool" only if the DTO says `active=false`.
- Reset credential for a Security user shows a 6-digit PIN; for staff a longer temporary password, and the user must change it at next login.
- Deactivating a user who is signed in at the gate: the user's next request is rejected and `session.revoked` sends them to login.
- A visit found in search is already anonymised (name "Anonymised", no phone/email): `AnonymiseCandidatePanel` shows "Already anonymised" and disables submit.
- Visit corrected on a day that has since rolled over: no special handling; the server applies Admin rules for earlier days.
- Audit feed with thousands of rows: only loaded pages are in memory; filters should be narrowed (hint shown after 5 pages).
- Preview endpoint fails (422 or 5xx): show the message in the dialog; the form is unaffected.
- Template with a very long single line: the HTML preview scrolls inside the iframe.
- Deep link to `?tab=tools&visitId=...` for a visit that no longer exists (404): show `EmptyState` "Visit not found".

## 10. Acceptance criteria

1. Given an Admin on `/admin/users`, when they create a TA user, then `POST /users` is sent and the one-time password appears in the reveal dialog and nowhere else.
2. Given the list, when the Admin deactivates a user and confirms, then `POST /users/:id/deactivate` is sent and the row shows Deactivated.
3. Given the only active Admin, when deactivation is attempted, then the `LAST_ADMIN` message shows and the row is unchanged.
4. Given a stale user edit, when the server returns 412 with `current`, then the conflict banner offers Load latest and Reapply my changes.
5. Given `/admin/settings`, when the Admin edits grace minutes to 20 and saves, then `PUT /admin/settings` carries the full body and `If-Match` with the loaded version, and the public settings cache is invalidated.
6. Given pass numbers `1-15` changed to `1-10` while 12 passes are in use, when Save is pressed, then the E8 confirmation shows the numbers before any request is sent.
7. Given duplicate pass numbers typed, when blurred, then the field shows an error and Save is disabled.
8. Given the invite template, when Preview is pressed, then `POST /invites/template/preview` receives the unsaved values and the HTML renders in a sandboxed iframe.
9. Given an empty privacy notice, when Save is pressed, then validation blocks it (D26).
10. Given a blocked pass, when the Admin confirms Unblock, then `POST /admin/passes/:n/unblock` is sent and the pass shows Free.
11. Given the audit log, when the Admin filters by `entityType=visit` and an id, then the request carries those params and the URL reflects them.
12. Given 50 rows and a `nextCursor`, when "Load more" is pressed, then the next page is appended without duplicates.
13. Given a visit selected for correction, when no reason is entered, then the submit is disabled; with a 10+ char reason and one changed field, it is enabled and sends only the changed fields.
14. Given the server returns `CORRECTION_INVALID`, when handled, then its message shows and the entered values are preserved.
15. Given a candidate to anonymise, when the typed word does not match, then Submit is disabled; when it matches and the reason is valid, `POST /admin/candidates/:id/anonymise` is sent.
16. Given "Run retention now", when confirmed with the typed word, then `POST /admin/retention/run` is sent once, the 202 body carries `jobId`, and the queued toast links to the audit log.
17. Given a TA user, when they open `/admin/settings`, then no admin request is made and the Forbidden page shows.
18. Given pass numbers containing 10000, or 201 entries, or `retentionMonths` 121, or `officeCloseTime` later than `endOfDayTime`, when Save is pressed, then validation blocks it with a field error (R14).
19. Given an invite body without `{{privacyNotice}}`, or a cancellation body containing `{{qrImage}}`, or any body with an unknown placeholder such as `{{visitDate}}`, when Save is pressed, then validation blocks it (L5).
20. Given a candidate with a live or future visit, when anonymise is confirmed and the server returns 409 `INVALID_TRANSITION` with `details.reason="ACTIVE_VISITS"`, then the "live or future visits" message shows and the form is preserved.
21. Given a `rescheduled` visit selected for correction, when the panel loads, then no correction form shows; given an `exited` correction without `exitedAt`, then submit is blocked.
22. Given the audit feed, when rows render, then the actor column uses `actorName` and no `GET /users` call is made to resolve names.
23. Given `/admin/settings?tab=passes` and `/admin/audit?tab=tools`, when opened, then pass unblock and visit correction / anonymise / retention run are reachable there respectively (F5).
24. Given a Security user being edited, when the role select opens, then `ta` and `admin` are not offered (and a staff user cannot be switched to `security`).

## 11. Out of scope

Editing requirements (feature `scheduling`), alert handling, the gate pass counter, audit-log export or CSV, role/permission editing beyond the three roles, per-user session lists, SES/SPF configuration, charts, backup or restore tools, bulk user import, candidate un-anonymise (impossible by design).

## 12. Contract gaps

1. Resolved: F5. Correction, anonymise and retention run are in `/admin/audit?tab=tools`; pass unblock is in `/admin/settings?tab=passes`.
2. Resolved: R11 for actor names (`AuditFeedRow.actorName`). Entity labels are still not provided (id only); still open.
3. Resolved: R11. Audit sort is `at desc` with keyset `(at, source, id)`; `source` is `audit_log | visit_event`; `from`/`to` are inclusive IST days.
4. Resolved: R8/L5. One placeholder set for all templates (`{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`); the cancellation template may use any except `{{qrImage}}`; the preview takes a `kind`; unknown placeholders are a server 422.
5. Resolved: R8/L5. `{{privacyNotice}}` is mandatory in `inviteBody` (server 422 if missing).
6. Resolved: R14. `POST /admin/retention/run` returns 202 `{data:{queued:true, jobId}}`; the result is still only visible as the `retention.run` audit row.
7. Resolved: R14. Anonymise-on-request is rejected with 409 `INVALID_TRANSITION` (`details.reason="ACTIVE_VISITS"`) if the candidate has live or future visits.
8. There is no candidate search endpoint; the UI finds candidates through `GET /visits?q=`. `VisitDTO.candidate` has no `anonymisedAt`, so "already anonymised" is inferred from the name `Anonymised` and null contact fields.
9. Resolved: R14. `retentionMonths` is at most 120, pass numbers 1-9999 and at most 200 entries, and `officeCloseTime <= endOfDayTime`; all enforced by the server and mirrored as blocking validation.
10. `PUT /admin/settings` is a full replacement and `settings.updated` carries only `PublicSettings` (no `version`), so "changed elsewhere" is detected by refetching, not by comparing event versions.
