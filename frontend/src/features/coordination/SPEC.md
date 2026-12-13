# Feature spec: `coordination` (TA decisions, contact notes, unscheduled resolution, alerts)

**Status:** v1.0 · **Date:** 2026-12-12 · **Sources:** `requirement.md` §2, §14 (D21–D35 binding), §4, §5 W4/W6/W7, §6.4, §8, §9; `backend/SPEC.md` (canonical API, enums, errors, Socket.IO).
Conventions (fixed, shared with the frontend root spec): feature layout `pages/ components/ api.ts schemas.ts hooks/`; **features never import other features**; shared code only from `services/`, `hooks/`, `components/`, `types/`, `utils/`.

## 1. Purpose

Everything TA/Admin **does** about the live day, as reusable panels, drawers and dialogs: mark/unmark **Ready to admit**, confirm **No-show** (only when Late) and undo it with a reason, **pull-forward** suggestions and apply (new slot, optional email), **contact notes** after phoning a candidate, **resolving unscheduled arrivals** (add to today / link to a match / turn away), and the **alerts** panel (`AlertsPanel`: list, acknowledge single/all, passes-full) plus the headless `AlertsListener` (toast + sound once). The bell and its badge are the shared `components/AlertBell`, not part of this feature (F3). The feature has no page of its own: its components are composed into the dashboard through the app layer (section 3.2). Security never sees these controls.

## 2. Requirements traced

| ID | Requirement (short) | Where satisfied |
|---|---|---|
| F-T1 / D5 / D22 | Mark and unmark Ready; step-out clears it | `VisitRowActions` (ready toggle) |
| F-T2 / D6 | Late flag (system) drives No-show availability | `NoShowDialog` gated on `late` |
| F-T3 / E9 | Confirm No-show; undo with reason | `NoShowDialog`, `UndoNoShowDialog` |
| F-T4 / D7 / E13 / O6 | Pull-forward suggestions (same requirement, same day), apply, optional email | `PullForwardDrawer` |
| F-T5 / W6.3 | Contact notes (outcome enum) | `ContactNoteDialog`, `VisitContactNotes` |
| F-T6 / D13 / D25 / W7 | Resolve unscheduled arrival; other-date match warning W7.3 | `UnscheduledResolutionDialog`, `PendingUnscheduledStrip` |
| F-T7 / D17 / D27 | Alerts: toast, badge, sound; ack shared, no repeat | `AlertsPanel`, `AlertsListener`; badge = shared `components/AlertBell` fed by `hooks/useAlertSummary` (F3) |
| E5 / D34 | Passes-full alert (critical) | alert type `passes_full` |
| §4.2 | Admin/TA same permissions (admin implies ta) | role gate `ta` or `admin` |
| N1 | Alerts/badge update <= 3 s | socket `alert.*`, resync on reconnect |
| O22 | Stale writes rejected | `VERSION_CONFLICT` handling |

## 3. Pages & routes

No routes. Public API only (`features/coordination/index.ts`), consumed by the app layer for `/dashboard` (and `AlertsListener` mounted in the staff layout for every TA/Admin route).

### 3.2 Composition contract with `dashboard` (decided; identical text in `features/dashboard/SPEC.md`)

1. `DashboardPage` lives in `features/dashboard/pages`, imports nothing from coordination, and receives coordination UI through a typed `slots` prop (`DashboardSlots`: `alertsPanel`, `belowCounters`, `renderRowActions(visit, {readOnly,isToday})`, `renderDrawerExtras(visit, {readOnly})`).
2. `features/coordination/index.ts` is the **only** import surface other code may use. It exports:

| Export | Props | Used as |
|---|---|---|
| `AlertsPanel` | `onOpenVisit?(visitId)` | `slots.alertsPanel`: panel content (tabs, list, ack actions); hosted by the dashboard when the URL has `panel=alerts` (the shared `AlertBell` in `StaffLayout` links there). **Coordination exports no bell** (F3) |
| `PendingUnscheduledStrip` | none | `slots.belowCounters` |
| `VisitRowActions` | `visit: VisitDTO`, `readOnly` | `slots.renderRowActions`; owns the dialogs/drawer it opens |
| `VisitContactNotes` | `visit: VisitDTO`, `readOnly` | `slots.renderDrawerExtras` |
| `AlertsListener` | none | headless; mounted in `StaffLayout` by the app layer; toast + sound once per alert (F3) |

3. `app/routes/DashboardRoute.tsx` is the only file that imports both features and passes these as slots; `onOpenVisit` navigates to `/dashboard?focus=<visitId>`.
4. Coordination imports `VisitDTO`, `AlertDTO`, enums from `types/api.ts` / `types/enums.ts`, never from `features/dashboard`. Visit cache updates go through the version-guarded `patchVisitCaches` exported by `services/liveCache.ts` (F1); live data is read and written only under `services/queryKeys.ts` `liveKeys`.

## 4. Planned files

```
features/coordination/
  SPEC.md
  index.ts                         // public API (3.2)
  api.ts                           // hooks (section 6); live data via liveKeys, only non-live keys are local (F1)
  schemas.ts                       // Zod: noShow, undoNoShow, contactNote, pullForward, resolveUnscheduled
  components/
    VisitRowActions.tsx  ReadyToggleButton.tsx  NoShowDialog.tsx  UndoNoShowDialog.tsx
    PullForwardDrawer.tsx  PullForwardSuggestionCard.tsx  ContactNoteDialog.tsx  VisitContactNotes.tsx
    UnscheduledResolutionDialog.tsx  MatchList.tsx  PendingUnscheduledStrip.tsx
    AlertsPanel.tsx  AlertItem.tsx  AlertsListener.tsx
  hooks/
    useAlertFeed.ts  useAlertToasts.ts  useCoordinationLive.ts  useVisitPermissions.ts
```
Shared components used: `ConfirmDialog`, `ReasonDialog`, `FlagChips`, `StatusBadge`, `EmptyState`, `components/ui/*` (Sheet, Dialog, Form, Select, Toast), shared hooks `useAlertSound`, `useNow`.

## 5. Components

| Component | Props (summary) | Behaviour |
|---|---|---|
| `VisitRowActions` | `visit`, `readOnly` | Compact action cell: primary = Ready toggle; overflow menu (all keyboard accessible): Confirm no-show, Undo no-show, Pull someone forward, Log contact. Renders nothing when `readOnly`. Mounts the dialogs/drawer on demand; owns their open state |
| `ReadyToggleButton` | `visit` | "Mark ready" when `ready=false`, "Ready (undo)" when true. Visible for `scheduled`/`arrived_waiting` on today; for `stepped_out` shows a disabled "Mark ready" with the hint "Mark ready again after they return" (D22, COORD-Q13); hidden otherwise |
| `NoShowDialog` | `visit`, `onConfirmed(visit)` | `ConfirmDialog` with candidate name, slot and "Late since HH:mm". Reminder text: "Check the live view and ask Security first". Optional note (<= 500, trimmed; hint "Don't enter phone numbers or emails", AUDIT-Q13). Offered only when `status=scheduled && late && today`. After success shows a second step "No-show confirmed. Find a replacement?" [Pull someone forward] [Close] |
| `UndoNoShowDialog` | `visit` | `ReasonDialog`, reason 5-500 chars after trim, whitespace-only rejected (R2, COORD-Q5); hint under the field "Don't enter phone numbers or emails" (AUDIT-Q13); copy "They will return to Scheduled. Security must mark arrived." Offered for `no_show` on today |
| `PullForwardDrawer` | `vacatedVisit`, `onClose` | Right drawer listing suggestions (5.2); opened from the no-show success step or "Pull someone forward" on a `no_show` row |
| `PullForwardSuggestionCard` | `suggestion`, `vacatedVisit` | Name, full phone with `tel:` link, requirement, current slot, panel text, last contact outcome badge; buttons "Log call" and "Pull forward". "Pull forward" is **disabled with a reason** when the earliest allowed time (now rounded up to the next 5 minutes) is not earlier than the candidate's current slot: "No earlier time available: their slot is 10:30 and it is already 10:35" (COORD-Q1) |
| `ContactNoteDialog` | `visit`, `presetOutcomes?` | Shows candidate name + full phone (`tel:`, copy button), previous notes, form (outcome, ETA minutes, note). For an anonymised candidate the form is replaced by "Candidate data was removed. Notes can't be added." (COORD-Q6) |
| `VisitContactNotes` | `visit`, `readOnly` | Notes list (author, time, outcome, ETA, text; notes of an anonymised candidate read "[removed]") + "Add note" for the dashboard drawer (hidden for an anonymised candidate) |
| `UnscheduledResolutionDialog` | `unscheduledId`, `onResolved` | Three-option dialog (5.3) |
| `MatchList` | `matches`, `selectedId`, `onSelect` | Matches with `matchedOn` chips (phone/email/name), date, status; other-date matches carry the W7.3 warning |
| `PendingUnscheduledStrip` | none | Horizontal strip of `pending_ta` records for today (name, `..last4`, "waiting Nm"), button "Resolve"; hidden when none; live |
| `AlertsPanel` | `onOpenVisit?` | Panel content only (the dashboard supplies the side sheet and close, bound to `panel=alerts`): tabs "Open" (default) and "History"; type filter chips; header "Acknowledge all (n)" (ConfirmDialog). **Scope (COORD-Q14):** it acknowledges **all open alerts that match the active type filter**, ignoring pagination; n is the count of those alerts returned by the server (the dialog text states the count and the filter, for example "Acknowledge 12 passes-full alerts?"). List of `AlertItem`; shows sound toggle |
| `AlertItem` | `alert`, `onAck`, `onOpenVisit?` | Icon + severity colour + text (5.4) + relative time (`useNow`); actions: Acknowledge (`!acknowledgedAt` and not resolved-by-system-and-acked; shown for every type including `visit_arrived`, COORD-Q16), Open visit (`alert.visit`), Resolve (type `unscheduled_arrival`, opens resolution dialog); acknowledged items show "Acknowledged by X, HH:mm" |
| `AlertsListener` | none | Subscribes to `alert.created` with `liveSocket.on` (services/socket; the `useLiveEvents` `handlers` option accepts only `session.*`, FL2); toast + sound once per alert (UX 19-20). Renders nothing. Mounted once in `StaffLayout` (F3) |

### 5.1 Row action availability (all require role `ta`/`admin` and the viewed date = today)

| Visit state | Ready toggle | Confirm no-show | Undo no-show | Pull forward | Log contact |
|---|---|---|---|---|---|
| `scheduled`, not late | yes | no | no | no | yes |
| `scheduled`, `late` | yes | **yes** | no | no | yes |
| `arrived_waiting` | yes | no | no | no | yes |
| `inside`, `exited`, `cancelled`, `rescheduled` | no | no | no | no | yes (notes remain readable) |
| `stepped_out` | disabled (D22) | no | no | no | yes |
| `no_show` | no | no | **yes** | **yes** | yes |

### 5.2 Pull-forward drawer content

Header "Replace <name> (slot 10:30, Java Sr)". List from `GET .../pull-forward-suggestions` (same requirement, same day, later slot, not ready, slot asc, limit 10). Each card expands to the apply form: new slot time (HH:mm, **default = now rounded up to the next 5 minutes**, never earlier than now, and not the vacated slot, COORD-Q1; it must be earlier than the candidate's current slot and not before now; a time outside office hours is allowed with a non-blocking warning, COORD-Q4), checkbox "Email updated invite" (default off), confirm button "Move to <chosen time>" (for example "Move to 10:35"). "Log call" opens `ContactNoteDialog` with `agreed_earlier_slot` / `declined_earlier_slot` first. If the default time is not earlier than the candidate's slot, the "Move to" button is disabled with the reason (no valid time exists). The vacated slot is shown in the header only as context. Empty state: "No later candidates for <requirement> today." Candidates already logged `declined_earlier_slot` show a "Declined" badge (E13) but stay selectable.

### 5.3 Unscheduled resolution dialog

Header: recorded name, phone, note, time, recorded by. Body: radio group with 3 options, default per D25: exactly one match with `matchedOn` containing `phone` -> "Link"; no matches -> "Add"; otherwise none preselected.
- **Link to a match** (`link_visit`): `MatchList`. Linkable: any-date `scheduled` or `no_show` visit. Other date: banner "Scheduled 14 Dec. This moves them to today (new visit, old invite QR invalidated)" and the confirm label "Reschedule to today and mark arrived" (W7.3). Today `no_show`: "Undo no-show and mark arrived". Matches already `arrived_waiting`/`inside`/`exited`/`cancelled`: disabled with reason.
- **Add to today's schedule** (`add_to_today`): requirement select (active requirements, required), slot time (default arrival time, editable), panel text (optional). Result: they become Waiting, **not Ready**.
- **Turn away** (`turn_away`): optional reason (<= 300, trimmed; hint "Don't enter phone numbers or emails", AUDIT-Q13); danger-styled confirm.
The request body carries only the fields allowed for the chosen action (R2, COORD-Q15): `add_to_today` sends `requirementId`, `slotStart`, `panelText?`; `link_visit` sends `linkVisitId`; `turn_away` sends `reason?`. An unknown `requirementId` or `linkVisitId` returns 404 (for example the requirement was archived meanwhile): the dialog shows "That option is no longer available" and reloads the requirements / matches. A field not allowed for the action (422) is a client bug and is never sent.
Success toast with "Mark ready now" for add/link results.

### 5.4 Alert item text

| `type` | Severity | Text (from the typed `AlertDTO.payload`, R11; no read-time join) | Ack |
|---|---|---|---|
| `visit_arrived` | info | "<candidateName> arrived (slot HH:mm)" from `payload {visitId, candidateName, slotStart}` | optional: an **Acknowledge** button is shown (COORD-Q16); no badge. The alert resolves by itself ("Condition cleared") when that visit is admitted or exits |
| `visit_late` | warning | "<candidateName> is late (slot HH:mm)" from the same payload shape + Log contact shortcut | required |
| `unscheduled_arrival` | warning | "Unscheduled arrival at the gate: <name> (..<phoneLast4>)" from `payload {unscheduledId, name, phoneLast4}` + Resolve (opens the dialog for `payload.unscheduledId`) | required |
| `passes_full` | critical | "All passes in use since HH:mm (<inUse> of <total>). Ready candidates cannot be admitted" from `payload {since, inUse, total}` | required |
| `pass_not_returned` | warning | "Pass #<passNumber> not returned" from `payload {passNumber, visitId}` + Open visit (`payload.visitId`). Raised only by an exit or step-out with outcome `not_returned`; a pass the guard blocks manually raises no alert (COORD-Q7) | required |
| `eod_open_items` | warning | Same type, two titles told apart by `payload.kind` (COORD-Q8): end of day "End of day: <count> open items"; carry-over (next morning) "Carried over: <count> open items from earlier days". Payload `{date, count, kind}` | required |

## 6. Data / API usage

All calls use `services/apiClient.ts`. Visit-targeting mutations pass the apiClient `version` option (`If-Match`) where the backend requires it (pull-forward, resolve) and may pass it elsewhere (F2). None of these actions needs an `idempotencyKey` (F2 limits it to visit create, import commit, invite resend and gate actions). All mutations use `networkMode:'always'` and `retry:0`.

| Hook | Endpoint | Query key | Optimistic? / invalidation |
|---|---|---|---|
| `useMarkReady(visit)` | `POST /visits/:id/ready` | mutation | **Optimistic**: `patchVisitCaches` sets `ready=true, readyAt=now` (same version); rollback on error; response (new `version`) replaces it |
| `useUnmarkReady(visit)` | `DELETE /visits/:id/ready` | mutation | **Optimistic**, same pattern |
| `useConfirmNoShow` | `POST /visits/:id/no-show {note?}` | mutation | Not optimistic (conditional on `late`, drives pull-forward). Response patches caches |
| `useUndoNoShow` | `POST /visits/:id/no-show/undo {reason}` | mutation | Not optimistic. Patches caches |
| `usePullForwardSuggestions(visitId)` | `GET /visits/:id/pull-forward-suggestions?limit=10` | `['coordination','pullForward',visitId]` | enabled when drawer open; refetch on window focus and on `visit.upsert` for suggested visits |
| `usePullForward` | `POST /visits/:id/pull-forward {slotStart, slotEnd?, replacesVisitId, notifyCandidate}` | mutation | Not optimistic. On success patch visit cache and invalidate the suggestions key. `slotStart` is >= now (server rule stays) and earlier than the candidate's slot; `slotEnd` (if sent) is not before `slotStart` (422); a Ready target is rejected with 409 `INVALID_TRANSITION` (COORD-Q4); `INVALID_TRANSITION` shows the toast of UX 11 |
| `useContactNotes(visitId)` | `GET /visits/:id/contact-notes` | `['coordination','contactNotes',visitId]` | |
| `useAddContactNote` | `POST /visits/:id/contact-notes {outcome, etaMinutes?, note?}` | mutation | `409 INVALID_TRANSITION` with `details.reason="ANONYMISED"` shows "Candidate data was removed. Notes can't be added." and closes the dialog (COORD-Q6). Append to notes cache; the server bumps `Visit.version` and emits `visit.upsert` (R1 `visit.contact_noted`), so `lastContactOutcome` reaches the visit caches through `patchVisitCaches` (the 201 response may patch it too); invalidate suggestions key |
| `usePendingUnscheduled(date)` | `GET /unscheduled-arrivals?date=&status=pending_ta` | `liveKeys.unscheduledPending(date)` | Live-synced via `patchUnscheduled` (items are `UnscheduledArrivalDTO`, R10) |
| `useUnscheduledMatches(id)` | `GET /unscheduled-arrivals/:id/matches` | `['coordination','unscheduled','matches',id]` | enabled when dialog open |
| `useResolveUnscheduled` | `POST /unscheduled-arrivals/:id/resolve {action, requirementId?, slotStart?, panelText?, linkVisitId?, reason?}` + `If-Match` | mutation | Not optimistic. Removes the record from the pending cache, patches/inserts the returned `visit` via `patchVisitCaches`. For `link_visit` to an other-date visit the returned `visit` is **today's** visit (R11) |
| `useActiveRequirements` | `GET /requirements?active=true` | `['coordination','requirements','active']` | dialog only; `staleTime` 5 min |
| `useAlertSummary` (shared `hooks/useAlertSummary`) | `GET /alerts/summary` | `liveKeys.alertsSummary()` | `unacked` feeds the shared `AlertBell` badge; the "Acknowledge all (n)" count comes from the server for the active type filter (COORD-Q14); no counter arithmetic in this feature |
| `useAlerts(params)` | `GET /alerts?state=open\|all&type&page&limit` (`limit` 1-50, default 20; COORD-Q11) | Open tab: `liveKeys.alertsOpen()` (live, `patchAlert`); History tab: `['coordination','alerts','history',params]` (local, read-only) | |
| `useAckAlert` | `POST /alerts/:id/ack` | mutation | **Optimistic** via `patchAlert` (marks acked; the cached summary is reconciled by the summary refetch); rollback on error; idempotent server (already acked = success) |
| `useAckAll` | `POST /alerts/ack` scoped by the active `type` filter (acts on **all** open alerts that match it, not only the loaded page; COORD-Q14; exact body per the backend alerts spec, the earlier `{ids}` chunking at 100 is dropped) | mutation | The confirm dialog count comes from the server for the same filter. **Optimistic** for the matching cached alerts; on partial failure refetch summary and list |

**Live events consumed:**
- `staff:all`: `alert.created` (`patchAlert` into the open list; the shared summary hook refetches the count; `AlertsListener` triggers toast + sound once, UX 19), `alert.updated` (`patchAlert` iff `version`/`updatedAt` newer; shared ack state, system resolve), `settings.updated` (no-op except refetch summary). All patching is done by `useLiveEvents` through `services/liveCache` (F1).
- `staff:{today}`: `unscheduled.upsert` (`patchUnscheduled`: insert/update/remove in pending cache; if status leaves `pending_ta`, close a resolution dialog open for it with "Already resolved by <name>"), `visit.upsert` (via shared `useLiveEvents`: row state for actions, suggestions staleness).
- `server.hello` / reconnect: refetch `['coordination','alerts',*]` and pending-unscheduled. Alerts fetched on resync get no per-alert toast or sound, but if **new** alerts (ids not seen before the disconnect) were raised while the client was offline, show **one summary toast** "N new alerts" and play the sound **once** (REALTIME-Q13; critical tone if any is critical). While disconnected, the shared 3 s poll plus a 3 s refetch of the alert summary keeps the badge fresh.

## 7. UX rules (numbered, testable)

**Ready**
1. "Mark ready" is available only for `scheduled`/`arrived_waiting` on today, including before arrival (W4.1); toggling updates the row immediately and rolls back with a toast on failure.
2. For `stepped_out` the button is disabled with the hint "Mark ready again after they return" (D22, COORD-Q13; this is the only copy used for that hint); after return the visit shows Waiting without READY.
3. `INVALID_TRANSITION` on ready (candidate already inside/closed): toast "Status changed: <status>", row refreshed from `error.current`/event. Unmarking Ready on a visit that is not Ready is a harmless success (200, unchanged, COORD-Q2).

**No-show / undo**
4. "Confirm no-show" appears only when `late === true`, status `scheduled`, date today; before Late it is hidden (no early no-show, S6).
5. The confirm dialog names the candidate and slot, reminds TA to check the live view and ask Security, and accepts an optional note; confirm button is disabled while the request is pending.
6. After success the dialog offers "Pull someone forward" (opens the drawer for that visit). If the server returns `INVALID_TRANSITION` (candidate arrived meanwhile) the dialog shows "This candidate is now <status>" and closes with the row refreshed; `INVALID_TRANSITION` for "not late any more" (grace raised or slot moved) shows "This candidate is not late (any more)"; `VISIT_NOT_TODAY` shows "This visit is not for today" (the server checks 404, then `VISIT_NOT_TODAY`, then the status, then not-late, COORD-Q3).
7. Undo requires a reason of 5-500 characters after trim (Zod; whitespace-only is rejected, COORD-Q5); on success the row is Scheduled (late flag kept); copy states Security must mark arrived.

**Pull-forward**
8. Suggestions are exactly the server list (same requirement, later slot, not ready). The UI never adds other candidates.
9. The new slot input accepts `HH:mm` on the same date, must be earlier than the candidate's current slot (client check mirrors `SLOT_NOT_EARLIER`) and not before now (the server rule stays), shows IST labels, and defaults to **now rounded up to the next 5 minutes** (never earlier than now; for example 10:07 becomes 10:10), **not** the vacated slot (COORD-Q1). When that default is not earlier than the candidate's current slot, the "Pull forward" / "Move to" button is disabled with the reason. A time outside office hours shows a non-blocking warning (COORD-Q4); `slotEnd` earlier than `slotStart` is blocked inline.
10. "Email updated invite" is unchecked by default; when checked, `notifyCandidate=true`.
11. On success: toast "Moved K. Das to 10:35" (the chosen time), the suggestion list refreshes, the dashboard row updates through `visit.upsert`. `VERSION_CONFLICT` (412): "This candidate was just changed. Review and retry" with the card refreshed from `error.current`. `INVALID_TRANSITION` (for example the candidate became Ready or arrived meanwhile): toast "This candidate's status changed" and the suggestion list refreshes (COORD-Q10). E13: "Log call" with `declined_earlier_slot` changes nothing else and the list keeps the next candidate on top.

**Contact notes**
12. Outcome select uses `ContactOutcome` labels: `running_late` "Running late", `not_reachable` "Not reachable", `withdrawn` "Withdrawn", `agreed_earlier_slot` "Agreed to come earlier", `declined_earlier_slot` "Declined earlier slot", `other` "Other". ETA minutes (1-480) is shown only for `running_late`; note (<= 500) is required for `other`.
13. Full phone is shown only in the contact dialog, suggestion cards and drawer (TA/Admin), with a `tel:` link and a copy button; the dashboard table keeps it masked.
14. After saving `withdrawn` or `not_reachable` on a late visit the dialog shows an inline hint "Confirm no-show?" button (opens `NoShowDialog`).
14a. A note on an anonymised candidate is not possible: the form is hidden, existing notes read "[removed]", and a `409 INVALID_TRANSITION` `ANONYMISED` from the server shows the same message (COORD-Q6).

**Unscheduled arrivals**
15. The strip and alert both open the same dialog; matches load on open (loading skeleton, error retry). Resolving needs one selected option; the confirm button names the outcome.
16. For an other-date match the W7.3 banner and explicit confirm label are always shown; the result is a new visit today and the old one is closed (backend T12).
17. If another TA resolved the record first (`INVALID_TRANSITION`, 412 or `unscheduled.upsert`), the dialog shows "Already resolved" and closes without error styling. `DUPLICATE_VISIT` on add shows the existing visit as a pre-selected Link option.

**Alerts**
18. The shared `AlertBell` badge = `unacked` from `GET /alerts/summary` via `hooks/useAlertSummary` (only `requiresAck` alerts); `visit_arrived` never increments it. The summary is re-read after `alert.created`/`alert.updated`, so any user's acknowledge updates every open screen within 3 s. Clicking the bell goes to `/dashboard?panel=alerts` (F3).
19. On `alert.created` received over the socket (not from a snapshot/resync): one toast (auto-hides after 6 s; critical 10 s) and **one** sound via `useAlertSound` (distinct tone for critical; several alerts within 1 s share one sound). There is no repeat; `alert.updated` never re-toasts (D27). On a resync after being offline, alerts that arrived meanwhile produce **one** summary toast "N new alerts" and **one** sound, never one per alert (REALTIME-Q13).
20. Sound unlock: browsers block audio before a user gesture (`useAlertSound().needsGesture`), so the panel shows a "Sound off until you click" hint until the first click anywhere; a sound toggle in the panel persists in `localStorage` (local preference only); a mute never suppresses the toast or the badge.
21. "Acknowledge" on an item and "Acknowledge all (n)" (confirm dialog; acts on **all open alerts matching the active type filter**, ignoring pagination, with n supplied by the server, COORD-Q14) update optimistically; the server ack is idempotent so double clicks and races are harmless; failed ack rolls back with a toast.
22. Open tab lists unacked + unresolved infos newest first; resolved-by-system alerts still show until acknowledged ("Condition cleared"). History tab is paginated (`page`), read-only.
23. Passes-full alert is pinned to the top of the panel with critical styling; it auto-shows "Resolved" when passes free up but still needs acknowledgement. An acknowledged but unresolved passes-full alert stays listed and no second alert appears until the condition clears and repeats (JOBS-Q3). The alert time threshold is Admin-configurable (Settings, "Alerts & operations", 1-240 minutes, COORD-Q12).
24. Loading: skeleton list; empty Open tab: EmptyState "No open alerts"; error: retry; offline: actions disabled with `OfflineBanner` from the host page, which reads "You are offline. Data may be out of date." for staff (REALTIME-Q8).

**Roles**
25. All controls render only for `ta`/`admin`; a `403` shows "Not allowed" and refetches. `readOnly` (past/future date) hides row actions but alerts remain usable (they are global).

**Requests**
26. Request bodies are strict (R2): send only the documented keys and trim text before sending; unknown keys are a 422. A `429` (300/min per user, R6) shows "Too many requests. Wait N seconds." (`retryAfterSec`), rolls back any optimistic change, and keeps dialog input.
27. Free-text reason and note fields in this feature (undo-no-show reason, no-show note, turn-away reason) show "Don't enter phone numbers or emails" (AUDIT-Q13); the server masks email- and phone-like text in the audit row. The shared `ReasonDialog` must render the same hint when it is given a free-text field.

## 8. Edge cases

| # | Handling |
|---|---|
| E1 early arrival, TA marks ready before slot | Ready toggle allowed on `arrived_waiting` and `scheduled` (UX 1) |
| E5 passes full, several Ready | Passes-full critical alert (UX 23); Ready queue order is the gate's concern |
| E9 no-show turns up | Undo with reason (UX 7) |
| E10 | Not applicable (D21) |
| E13 pulled-forward cannot come earlier | Log declined, try next suggestion (UX 11) |
| E14 invite bounce | Not an alert in the MVP; dashboard chip; contact dialog is the follow-up action |
| D14/D22 step-out then return | Ready disabled until return, then TA marks again (UX 2) |
| W6.2 candidate already waiting but unmatched | Resolution dialog link option (UX 15-16), phone match preselected |
| Two TAs act at once | `VERSION_CONFLICT`/`INVALID_TRANSITION` handled per action; alert ack and ready toggle are safe to repeat |
| Socket reconnect | Refetch; no replayed per-alert toasts. If alerts were raised while offline: one "N new alerts" toast and one sound (UX 19, REALTIME-Q13) |
| Pull-forward when "now" is not earlier than the candidate's slot | Button disabled with the reason; the candidate stays in the list (UX 9, COORD-Q1) |
| Contact note on an anonymised candidate | Form hidden, notes show "[removed]" (UX 14a, COORD-Q6) |
| E2, E3, E4, E6, E7, E8, E11, E12, E15 | Gate/admin concerns |

## 9. Acceptance criteria

1. Given a Waiting candidate, when TA clicks "Mark ready", then the row shows READY immediately and Security's Ready queue lists the candidate within 3 s; if the server rejects it, the row reverts and a toast explains.
2. Given a Scheduled candidate who is not Late, when TA opens the row menu, then "Confirm no-show" is not offered.
3. Given a Late candidate, when TA confirms no-show, then the visit becomes No-show and the dialog offers "Pull someone forward".
4. Given a No-show visit, when TA clicks Undo with the reason "Arrived at gate", then it returns to Scheduled; with a 3-character reason the submit is blocked by validation.
5. Given the drawer for a vacated 10:30 Java slot, when opened, then it lists only later Scheduled non-Ready Java candidates for today in slot order; when it is 10:07, the form defaults to 10:10 (now rounded up to the next 5 minutes, not the vacated 10:30); picking a candidate whose slot is 11:00, keeping 10:10 and leaving email unchecked moves their slot to 10:10 without sending an email.
6. Given a suggestion is changed by another TA, when TA applies the pull-forward, then they see the conflict message with refreshed data and no slot change from the stale request.
7. Given TA logs "Running late, ETA 30 min", when saved, then the note appears in the list with the outcome and the dashboard row shows that last outcome.
8. Given an unscheduled arrival with a phone match scheduled for 14 Dec, when TA opens the dialog, then the Link option is preselected with the "Scheduled 14 Dec, reschedule to today?" warning, and confirming creates an arrived visit for today that is not Ready.
9. Given an unscheduled arrival without matches, when TA chooses "Turn away", then the record leaves the pending strip for every TA within 3 s and no visit is created.
10. Given a candidate goes Late, when the `alert.created` event arrives, then the shared bell badge increments (after the summary refetch), one toast shows and one sound plays; given the socket reconnects with no new alerts, then no toast or sound repeats for existing alerts; given 3 alerts were raised while the client was offline, then after the resync exactly one "3 new alerts" toast shows and one sound plays.
11. Given an unacked alert is acknowledged by TA A, when TA B has the panel open, then within 3 s the item shows "Acknowledged by A" and B's badge decrements.
12. Given 30 open alerts of which 12 are `passes_full` and the page shows 20, when TA filters by `passes_full` and chooses "Acknowledge all", then the dialog shows the server count 12, and after confirming all 12 open `passes_full` alerts are acknowledged server-side (pagination is ignored) and alerts of other types are untouched.
13. Given all passes are in use for 15 minutes, when the `passes_full` alert arrives, then a critical toast and sound occur once, and the alert stays pinned and unacked until acknowledged.
14. Given a `visit_arrived` alert, when it arrives, then it toasts and sounds, the badge does not change, and an Acknowledge button is shown; when that visit is later admitted or exits, then the alert shows "Condition cleared" without any TA action (COORD-Q16).
15. Given the viewed date is a past day, when TA looks at a row, then no coordination actions render.
16. Given the coordination `index.ts`, when its exports are listed, then they are exactly `AlertsPanel`, `AlertsListener`, `PendingUnscheduledStrip`, `VisitRowActions`, `VisitContactNotes` (plus prop types) and there is no `AlertsBell`.
17. Given an alert payload `{passNumber: 7, visitId}` of type `pass_not_returned`, when listed, then it reads "Pass #7 not returned" and "Open visit" goes to that visit.
18. Given `link_visit` on an other-date match succeeds, when the response arrives, then the returned `visit` is today's visit and is inserted into the visit caches via `patchVisitCaches`.
19. Given a contact note is saved, when `visit.upsert` (from `visit.contact_noted`) arrives, then the dashboard row's last-outcome updates through `patchVisitCaches` without a local override.
20. Given the pull-forward drawer for a vacated slot at 10:30 and now is 10:36 (rounded default 10:40), when a candidate's slot is 10:40 or earlier, then "Pull forward" is disabled with the reason; for a candidate at 11:00 it is enabled with default 10:40.
21. Given the pull-forward `POST` returns `INVALID_TRANSITION` (the candidate became Ready), when handled, then the toast "This candidate's status changed" shows and the suggestion list refetches.
22. Given a `stepped_out` visit, when its row renders, then the Ready button is disabled and the only hint text is "Mark ready again after they return".
23. Given an `eod_open_items` alert with `kind` carry-over and count 4, when listed, then it reads "Carried over: 4 open items from earlier days"; with kind end-of-day and count 2 it reads "End of day: 2 open items".
24. Given an anonymised candidate, when TA opens the visit's contact notes, then existing notes read "[removed]" and "Add note" is not offered.
25. Given `add_to_today` is chosen, when submitted, then the body contains only `requirementId`, `slotStart` and optional `panelText`; a 404 for an unknown `requirementId` shows "That option is no longer available" and reloads the list.

## 10. Out of scope

Dashboard layout, counters and table (dashboard feature); scheduling, rescheduling, cancel, resend invite (scheduling feature); the gate actions (gate feature); Admin corrections, pass unblock, alert settings (admin feature); email or SMS alerts (D17); alert repeat/escalation (D27); telephony integration (A4); editing or deleting contact notes; interviewer access.

## 11. Contract gaps

1. Resolved: F1. `patchVisitCaches` is exported from `services/liveCache.ts`; live keys come from `services/queryKeys.ts` `liveKeys`.
2. Resolved: R1. `POST /visits/:id/contact-notes` bumps `Visit.version` and emits `visit.upsert` (`visit.contact_noted`).
3. Resolved: R11. `AlertDTO.payload` is typed per alert type (unscheduled name and phone last 4 are in the payload; no client-side join).
4. `GET /unscheduled-arrivals` for T/A has no stated default for `status`/`date`; this spec passes both explicitly.
5. Resolved: R11. `link_visit` to an other-date visit returns the resulting **today** visit.
6. Resolved: R11. `etaMinutes` is 1-480, server-validated; the client check mirrors it.
7. Resolved: FL1. Root §5.7 lists `liveKeys.alertsOpen()` and `liveKeys.unscheduledPending(date)` (patched by `patchAlert` / `patchUnscheduled`).
8. Resolved: FL5. The dashboard slot is `slots.alertsPanel`, opened by `?panel=alerts`; the shared `AlertBell` sits in `StaffLayout`; there is no `headerAlerts` slot.
9. Resolved: COORD-Q1 (pull-forward default is now rounded up to the next 5 minutes; button disabled when it is not earlier than the candidate's slot; server rule new slot >= now stays), COORD-Q4 (Ready target 409, `slotEnd` < `slotStart` 422, outside-office-hours warning), COORD-Q10 (drawer `INVALID_TRANSITION` toast and list refresh).
10. Resolved: COORD-Q12 (passes-full minutes in Admin Settings "Alerts & operations", 1-240, default 15), COORD-Q13 (single hint "Mark ready again after they return"), COORD-Q14 (Acknowledge all acts on all open alerts for the active type filter; server supplies the count), COORD-Q16 (Acknowledge on `visit_arrived`, auto-resolved on admit or exit), COORD-Q8 (EOD and carry-over alert titles by `kind`), COORD-Q7 (no `pass_not_returned` for a manual block), COORD-Q6 (anonymised candidate: no notes, "[removed]"), COORD-Q15 (strict per-action resolve bodies, 404 on unknown ids), COORD-Q5/R2 (trimmed 5-500 reasons), COORD-Q11 (alerts `limit` 1-50, default 20), COORD-Q2 (unmark is idempotent), COORD-Q3 (error precedence), REALTIME-Q13 (one summary toast and one sound after resync), REALTIME-Q8 (staff offline banner copy), JOBS-Q3 (acknowledged passes-full still dedupes), AUDIT-Q13 (reason hint).
11. Open: the exact request shape of the filter-scoped "Acknowledge all" (`POST /alerts/ack` body or query) and the `kind` values of `eod_open_items` are defined in the backend coordination/alerts spec; this spec names the behaviour only. The shared `ReasonDialog` (not owned here) must render the AUDIT-Q13 hint.
