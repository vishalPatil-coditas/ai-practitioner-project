# Feature spec: `gate` (Security tablet gate screen)

**Status:** v1.0 · **Date:** 2026-12-12 · **Sources:** `requirement.md` §2, §14 (D21–D35 binding), §4, §5 W3–W5/W7/W8, §6.3, §7.2, §8 N1/N2/N5/N12, §9; `backend/SPEC.md` (canonical API: paths, enums, DTOs, error codes, Socket.IO).
Conventions (fixed, shared with the frontend root spec): feature layout `pages/ components/ api.ts schemas.ts hooks/`; **features never import other features**; shared code only from `services/`, `hooks/`, `components/`, `types/`, `utils/`.

## 1. Purpose

The Security guard's single-screen tool on the shared gate tablet (PWA, D33). The guard scans the invite QR or searches by name/phone, sees a result card, and records **arrive / admit (pass number) / exit (pass outcome) / step out / left before admit** in <= 2 taps (F-G7), records **unscheduled arrivals** with auto-suggested matches (D25), watches the live ready queue and pass counter, and closes end-of-day open items for **today** (D23). Security never schedules, marks Ready, or admits an unscheduled person (anti-goal 1.4): Ready and No-show are TA actions (coordination feature). The screen is built for non-technical staff (N12): large touch targets, plain language, one primary action per card, and a hard block when offline (D32).

## 2. Requirements traced

| ID | Requirement (short) | Where satisfied |
|---|---|---|
| F-G1 / D8 / N2 | Camera QR scan; scan to card <= 5 s | ScanButton, QrScannerSheet, `useScan`; UX 1-6 |
| F-G2 / E3 / E4 | Name/phone partial search; disambiguate same names | GateSearchBox, SearchResultsList (phone last 4, requirement, slot); UX 8-9 |
| F-G3 / W3-W5 | Arrive, admit + pass number, exit, step out, pass outcome (`returned \| not_returned \| lost`, F7/R2) | VisitResultCard, PassPickerSheet, ExitOutcomeSheet |
| F-G4 / W4.4 / N3 | Admit blocked unless Ready + free pass; "0 of N passes free" | `admitBlockedReason`, UX 12-14 |
| F-G5 | Live "passes free X of N" + ready queue | PassCounter, GateTabs (Ready queue) |
| F-G6 / D13 / D25 | Unscheduled arrival with auto-suggest matches | UnscheduledArrivalSheet, MatchSuggestions |
| F-G7 | Any gate action <= 2 taps after scan/search | UX 10-11 |
| E12 / D24 | Left before admit; Left counter semantics | `left_before_admit` action |
| W8 / D23 / E6 / E7 | End-of-day close-open (today); mark pass not returned/lost | EndOfDaySheet (F5), CloseOpenDialog, BlockPassDialog |
| D14 / D22 | Step-out clears Ready; return goes through arrive again | arrive label "Mark returned", UX 15 |
| D12 / D28 / E15 | Individual PIN login, 10 min idle auto-lock, shift change (`LockScreen` from `auth`, F4) | UX 22-24 |
| D32 / N5 / E11 | Offline: banner + block actions, paper fallback | UX 20-21 |
| N1 | Live updates <= 3 s | `useGateLive` (socket + 3 s snapshot poll) |
| N12 | Large touch targets, usable after 10 min training | UX 25-27 |
| X-Device-Id | Required for Security (400 `DEVICE_ID_REQUIRED`) | UX 24, `apiClient` |

## 3. Pages & routes

| Route | Page | Roles | Notes |
|---|---|---|---|
| `/gate` | `pages/GatePage.tsx` | `security` only (TA/Admin are redirected to `/dashboard`) | Home: header, scan/search, tabs, list, all sheets/dialogs, including the end-of-day sheet |

There is no `/gate/end-of-day` route (the root route list is fixed): Security end-of-day resolution is `EndOfDaySheet`, opened from the gate header "End of day" button (F5, FL4).

`features/gate/index.ts` exports `GatePage` for the lazy route in `app/`. Scan card, pass picker, exit sheet, end-of-day sheet and unscheduled form are overlays on `/gate` (no route change, so a stray back-swipe cannot lose state). `LockScreen` is provided by the `auth` feature and mounted by `GateLayout` (`app/`); gate only reacts to it (UX 22).

## 4. Planned files

```
features/gate/
  SPEC.md
  index.ts                      // exports GatePage
  api.ts                        // TanStack hooks (section 6); live data uses liveKeys from services/queryKeys.ts, only non-live keys (search, match, eod) are local (F1)
  schemas.ts                    // Zod: scanPayload, searchQuery, unscheduledArrival, closeOpen, blockPass, backEntryTime
  pages/GatePage.tsx
  components/
    GateHeader.tsx  GateConnectionChip.tsx  ScanButton.tsx  QrScannerSheet.tsx
    GateSearchBox.tsx  SearchResultsList.tsx  GateTabs.tsx  GateVisitRow.tsx
    VisitResultCard.tsx  ScanProblemCard.tsx  PassPickerSheet.tsx  ExitOutcomeSheet.tsx
    BackEntryTimeField.tsx  UnscheduledArrivalSheet.tsx  MatchSuggestions.tsx
    PendingUnscheduledSheet.tsx  PassesSheet.tsx  BlockPassDialog.tsx  CloseOpenDialog.tsx  EndOfDaySheet.tsx
  hooks/
    useGateSnapshot.ts  useGateTabs.ts  useScanFlow.ts  useCameraPermission.ts
    useGateActivity.ts  useGateActionsEnabled.ts  useGateLive.ts
```
Shared components consumed: `PassCounter`, `StatusBadge`, `FlagChips`, `ConfirmDialog`, `OfflineBanner`, `EmptyState`, `components/ui/*` (Sheet, Dialog, Tabs, Button, Input, Form).

## 5. Components

### 5.1 Layout (landscape tablet, 1024x768; portrait stacks the right pane under the list)

```
+--------------------------------------------------------------------------------+
| [!] Offline: use the paper log. Actions are disabled.        (OfflineBanner)   |
+--------------------------------------------------------------------------------+
| IVM Gate   Guard: R. Patil [Switch]   (o Live)   Passes free  4 of 15  [Passes]|
|                                          [Unscheduled 2] [End of day] [Lock]   |
+------------------------------------+-------------------------------------------+
|  +------------------------------+  |  [ Ready queue 3 | Waiting 7 | Inside 11 |
|  |      [ camera ]  SCAN QR     |  |    Expected 9 | Stepped out 1 ]           |
|  +------------------------------+  |  1  A. Sharma   Java Sr  10:00  wait 12:04 |
|  [ Search name or phone...  (x) ]  |     ..4821  READY                [ Admit ] |
|  A. Sharma ..4821 Java Sr 10:00    |  2  R. Iyer     QA       10:30  wait 03:10 |
|  A. Sharma ..7710 QA      11:30    |     ..0093  READY                [ Admit ] |
|  (results: tap a row = card)       |  !  K. Das      Java Sr  10:30  LATE       |
|                                    |  ...                                       |
+------------------------------------+-------------------------------------------+
Result card (bottom sheet / right pane), min height 40% of screen:
+----------------------------------------------------------------+
| A. Sharma            ..4821        [Waiting] [READY] [LATE]     |
| Java Sr - slot 10:00 - arrived 09:48 - waited 12:04             |
| Passes free: 4 of 15                                            |
| [        ADMIT  (pick pass)        ]   [ Left before admit ]    |
+----------------------------------------------------------------+
Pass picker (sheet):  "Pick the pass you hand over"
 [ 1 ] [ 2 ] [ 3 ] [ 5 ] [ 6 ] [ 8 ] ...   only free passes, 64x64 px
Exit sheet:  [ Pass returned ] [ Pass NOT returned ] [ Pass lost ]   (+ "Set earlier time")   -> sends passOutcome
```

### 5.2 Component table

| Component | Props (summary) | Behaviour |
|---|---|---|
| `GateHeader` | `user`, `passes: PassSummary`, `pendingUnscheduled: number`, `eodOpenCount` | Guard name + Switch (logout), `PassCounter` ("Passes free X of N"; red at 0), buttons: Passes, Unscheduled (n), End of day (badge with open count after `officeCloseTime`), Lock (`POST /auth/lock`) |
| `GateConnectionChip` | `state: live\|reconnecting\|polling\|offline` | One copy set (REALTIME-Q8): green "Live"; amber "Reconnecting…" while the socket is re-connecting; amber "Updating every 3 s" when the socket is down and the 3 s snapshot poll keeps data fresh (degraded, non-blocking); red "Offline" (blocking, UX 20). The offline banner stays "Offline: use paper log." |
| `ScanButton` | `onOpen`, `disabled` | Full-width, >= 96 px high, label "Scan QR". Opens `QrScannerSheet` |
| `QrScannerSheet` | `onDecoded(payload)`, `onClose` | Full-screen sheet, rear camera (`facingMode: environment`), viewfinder, torch toggle when supported, "Search instead" link. Library wrapped behind this component (default `barcode-detector`, fallback `@zxing/browser`, F6). Stops camera tracks on decode, close, lock, tab hidden |
| `GateSearchBox` | `value`, `onChange` | 56 px input, clear (x), debounce 250 ms, min 2 chars (`searchQuerySchema`) |
| `SearchResultsList` | `results: GateVisitDTO[]`, `onPick` | Rows show name, `..phoneLast4`, requirement, slot, status badge; same-name rows are visually distinct via phone/slot/requirement (E4). Empty: "No match today. Record unscheduled arrival" button |
| `GateTabs` | `tab`, `counts`, `onChange` | `ready_queue`, `waiting`, `inside`, `expected_next_hour`, `stepped_out`; counts on labels; selected tab persisted in `sessionStorage` |
| `GateVisitRow` | `visit`, `position?`, `onOpen` | Min 72 px row; Late = amber background + "LATE" chip (not colour alone); READY chip; `source=unscheduled` chip "Walk-in"; back-entered icon; live wait timer from the DTO `asOf` plus `useNow` (F6, R11); queue position number on Ready queue. Primary quick-action button (Admit / Arrive / Exit) opens the card or sheet directly |
| `VisitResultCard` | `visitId \| visit`, `onDone` | Renders by state (5.3). Reads from snapshot cache by id (live), falls back to the scan/search response |
| `ScanProblemCard` | `error: ApiError`, `onRecordUnscheduled(prefill)` | Messages for `QR_WRONG_DATE`, `QR_INVALIDATED`, `QR_CANCELLED`, `QR_UNKNOWN`, non-IVM payload; buttons "Record unscheduled arrival", "Scan again", "Search by name". An anonymised visit has no QR token, so its QR is simply `QR_UNKNOWN` ("QR not recognised"); there is no anonymised sub-case (GATE-Q3). For `QR_WRONG_DATE` (valid, other date), `QR_CANCELLED` (visit cancelled) and `QR_INVALIDATED` (`details.reason` is `rescheduled`) it reads `error.details` `{visitId, candidateName, visitDate, slotStart, phoneLast4}` (R3, L3) and passes `{name: candidateName, phoneLast4, suspectedVisitId: visitId}` to the unscheduled form |
| `PassPickerSheet` | `visit`, `passes: PassDTO[]`, `summary`, `onSelect(n, occurredAt?)` | Grid of **free + active** passes only, ascending, no pre-selection. Tapping a number submits admit immediately (tap 2). If `summary.free === 0` the Admit button is disabled upstream and the sheet cannot open |
| `ExitOutcomeSheet` | `mode: exit\|step_out`, `visit`, `onSelect(passOutcome: PassOutcome, occurredAt?)` | The `passOutcome` picker (F7; required, no default, L1): three 72 px buttons: Pass returned (primary, `returned`) / Pass NOT returned (`not_returned`) / Pass lost (`lost`). `not_returned` and `lost` block the pass (R2). Shows the pass number being returned |
| `BackEntryTimeField` | `visitDate`, `onChange` | Collapsed "Set earlier time (paper log)"; time input <= now; sends `occurredAt` (S12) |
| `UnscheduledArrivalSheet` | `initialQuery?`, `prefill?: {name?, phoneLast4?, suspectedVisitId?}`, `onRecorded` | RHF + Zod form (name, phone, note) with live `MatchSuggestions` (5.4). Phone is an Indian mobile (R9, GATE-Q6): 10 digits starting 6-9, optionally prefixed `+91`, `0091` or `0`; spaces and dashes are stripped; the form sends the normalised `+91XXXXXXXXXX`; anything else shows "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9". Under the note field: "Don't enter phone numbers or emails" (AUDIT-Q13). `prefill` comes from the `error.details` of a QR error (R3): name filled, "phone ends 4821" hint shown (the full number is not known), `suspectedVisitId` sent on submit |
| `MatchSuggestions` | `q`, `onPickToday(visitId)`, `onPickOther(match)` | `GET /gate/match` results; see UX 17-19 |
| `PendingUnscheduledSheet` | none | Read-only list of today's `pending_ta` records (name, phone, time), "Waiting for TA". Name and phone are shown as the guard entered them (REALTIME-Q5) |
| `PassesSheet` | `passList` | Grid of all passes: free / in use (holder name) / blocked (reason). Free pass tile has "Mark lost / not returned" -> `BlockPassDialog`. Unblock is Admin-only and not shown |
| `BlockPassDialog` | `pass`, `onConfirm` | Reason `not_returned\|lost`, note <= 300 (hint "Don't enter phone numbers or emails", AUDIT-Q13), `POST /gate/passes/:n/block` |
| `CloseOpenDialog` | `visit`, `onConfirm` | Actual exit time (default now, <= now), mandatory reason (>= 5 chars, trimmed; hint under it "Don't enter phone numbers or emails", AUDIT-Q13), `passOutcome` picker (`returned\|not_returned\|lost`), **required** (no default; L1/R2) |
| `EndOfDaySheet` | `open`, `onOpenChange` | Full-height sheet opened from the header (F5). Sections from `GET /reports/eod` (today, R9): Inside, Stepped out, Passes blocked. `passesBlocked[]` and `passNotReturned[]` may overlap and are de-duplicated by `passNumber`. `scheduledNoArrival` and `carriedOver` are always `[]` for Security (R9), so those sections are not rendered; a static line says "Earlier days and no-shows are resolved by TA/Admin". "Close" button only on today's inside/stepped_out rows |

### 5.3 Result card states

| State (source) | Display | Actions |
|---|---|---|
| Today, `scheduled` (scan ok / search) | Name, slot, requirement, `..last4`, early/late note (E1: "Early by 1h 50m. Wait outside until TA marks Ready") | **Mark arrived** (primary) |
| Today, `stepped_out` | "Stepped out at 11:02. TA must mark Ready again after return" (D22) | **Mark returned** (= `arrive`) |
| Today, `arrived_waiting` | Wait timer, READY or "Waiting for TA to mark Ready" | **Admit** (enabled only when `admitBlockedReason === null`), Left before admit |
| Today, `inside` | Pass #N, time inside | **Exit**, **Step out** |
| Today, `no_show` | "TA marked this person as no-show. Ask TA" | Record unscheduled arrival (TA decides, D25) |
| Today, `exited` / `cancelled` | "Visit finished" / "Cancelled" | none (Scan again) |
| Scan error `QR_WRONG_DATE` | "Scheduled for Mon 14 Dec" (`details.visitDate`) | Record unscheduled arrival, Scan again |
| Scan error `QR_CANCELLED` | "Invite cancelled" | Record unscheduled arrival, Scan again |
| Today, visit becomes `cancelled` / `rescheduled` while the card is open (`visit.upsert`) | "Cancelled" / "Rescheduled: this invite was replaced"; the row disappears from every gate tab (UX 29) | none (Scan again) |
| Scan error `QR_INVALIDATED` | `details.reason=rescheduled`: "Invite replaced: candidate was rescheduled" (L3) | Record unscheduled arrival, Scan again |
| Scan error `QR_UNKNOWN` / non-IVM QR | "QR not recognised" (also the result for the QR of an anonymised visit, GATE-Q3) / "Not an interview invite" | Search by name, Scan again |

Buttons shown are exactly `GateVisitDTO.actions` (server-decided); the UI never derives action availability itself except to disable Admit with the reason text.

## 6. Data / API usage

All calls go through `services/apiClient.ts` (envelope unwrap, CSRF header, `X-Device-Id`, `ApiError`). Gate mutations pass `version` (apiClient option, sent as `If-Match`, optional per S8) and `idempotencyKey: true` (apiClient option, sent as `Idempotency-Key`) for every gate action: a fresh key per user action, reused when that same action is retried by the user (F2). All gate mutations set `networkMode:'always'` and `retry:0`. Request bodies are strict (R2): send only the documented keys and omit optional keys that have no value (an unknown key is a 422); `If-Match` is quoted (R3). The gate only ever asks for today: Security gets `403 FORBIDDEN` for `GET /gate/visits` or `GET /unscheduled-arrivals` with any other date, like the snapshot (GATE-Q5). Close-open is Security and Admin only (GATE-Q9).

| Hook | Endpoint | Query key | Notes |
|---|---|---|---|
| `useGateSnapshot` | `GET /gate/snapshot` | `liveKeys.gateSnapshot()` | Source of truth for tabs, counters, passList, `unscheduledPending` (`UnscheduledArrivalDTO[]`, R10), `settings`. `staleTime` Infinity; kept fresh by sockets + 3 s ETag poll while disconnected. Tabs are **derived client-side** (`useGateTabs`, R10); `GET /gate/visits?tab=` exists for parity and tests and is not used by the UI |
| `useGateSearch(q)` | `GET /gate/search?q=` | `['gate','search',q]` (local, not live-patched) | enabled when `q.length >= 2`; `staleTime` 0; keeps previous data while typing. Status and actions of each result row are overlaid from `liveKeys.gateSnapshot()` by visit id, so an open list stays current without a local live key |
| `useGateMatch(q)` | `GET /gate/match?q=` | `['gate','match',q]` | unscheduled form only; debounce 250 ms |
| `useScan` | `POST /gate/scan {token}` | mutation | `token` is the **full decoded string `IVM1.<token>`** (R3; the server strips the prefix). Success -> card + `patchVisitCaches` (version-guarded). Errors map to `ScanProblemCard`; `QR_WRONG_DATE` / `QR_INVALIDATED` (reason `rescheduled` only) / `QR_CANCELLED` carry `details` used to prefill the unscheduled form (R3, L3). A missing or empty `token` is a 422 (never sent, the client validates first); a well-formed but unknown token is 404 `QR_UNKNOWN` (GATE-Q4). Limit 120/min/user shared with search (R6) |
| `useArrive` | `POST /gate/visits/:id/arrive {occurredAt?}` | mutation | T1/T2. No optimistic update (server-authoritative); response patches snapshot cache. `409 INVALID_TRANSITION` with `details.status=arrived_waiting` is treated as "already done" |
| `useAdmit` | `POST /gate/visits/:id/admit {passNumber, occurredAt?}` | mutation | No optimistic update (race-critical, N3). On success: patch visit + `passes` summary + pass in snapshot |
| `useExit` / `useStepOut` | `POST .../exit`, `.../step-out {passOutcome, occurredAt?}` | mutation | `passOutcome: returned \| not_returned \| lost` (the `PassOutcome` enum, **required on both, no default**; it is stored on `Visit.passOutcome` and replaces `passReturned`, L1/R2). `not_returned` and `lost` block the pass |
| `useLeftBeforeAdmit` | `POST .../left-before-admit` | mutation | after ConfirmDialog |
| `useRecordUnscheduled` | `POST /unscheduled-arrivals {name, phone, note?, suspectedVisitId?}` | mutation | 201; `patchUnscheduled` into `liveKeys.gateSnapshot()`. `409 ALREADY_SCHEDULED_TODAY` handled (UX 19) |
| `useEodReport` | `GET /reports/eod?date=today` | `['gate','eod']` (local) | Security gets today only; `scheduledNoArrival` and `carriedOver` come back `[]` (R9). Invalidated by `liveSocket.on('passes.updated' / 'visit.upsert', …)` subscriptions (`services/socket`; the `useLiveEvents` `handlers` option accepts only `session.*`, FL2) while the sheet is open |
| `useCloseOpen` | `POST /gate/visits/:id/close-open {exitedAt, reason, passOutcome}` | mutation | T14; `passOutcome` is **required when the visit is `inside`** (no default); omitted for `stepped_out`, whose outcome was recorded at step-out (L1/R2, backend T14); today only: a past day returns `409 VISIT_NOT_TODAY` (read-only copy; Admin uses correction instead, L9) |
| `useBlockPass` | `POST /gate/passes/:number/block {reason, note?}` | mutation | only from `free` (`409 PASS_IN_USE`/`PASS_BLOCKED` handled) |
| `usePublicSettings` | `GET /settings/public` | `liveKeys.settingsPublic()` | `officeCloseTime`, `passTotal` (not `idleLockMinutes`: the idle window comes from `GET /auth/me`); patched by `settings.updated` |
| `useActivityPing` | `POST /auth/activity` | mutation | <= 1 per 60 s on touch (`useGateActivity`); `423 SESSION_LOCKED` handled by `LockScreen` |

**Cache invalidation:** mutations patch caches from their responses through `services/liveCache` (`patchVisitCaches`, `patchPasses`, `patchUnscheduled`); they invalidate `liveKeys.gateSnapshot()` only on unexpected errors (409/412/423) to resync. The gate defines no patch logic and no live query key of its own (F1).

**Live events consumed (`/live`, room `gate:{today}` + `gate:all`):** `server.hello` (then snapshot fetch, buffer events during fetch, S13), `server.tick` (liveness, skew), `visit.upsert` (GateVisitDTO, apply iff `version >=`; a visit whose status is `cancelled` or `rescheduled` is **removed** from every gate tab, REALTIME-Q6), `passes.updated` (summary + changed passes), `unscheduled.upsert`, `settings.updated`, `server.day_changed` (refetch snapshot, close overlays), `session.locked` / `session.revoked` (UX 22-23). While disconnected: poll `GET /gate/snapshot` every 3 s with `If-None-Match`; immediate refetch on `visibilitychange` visible and `online`. The shared `useLiveEvents` (mounted by `GateLayout`) applies these events through `liveCache`; `useGateLive` only registers the gate's extra handlers through its `handlers` option (`session.*`, `server.day_changed` overlay cleanup, EOD invalidation) (F1).

## 7. UX rules (numbered, testable)

**Scan and search**
1. Tapping Scan QR requests the camera (`getUserMedia`); states: `prompt` (explain "Allow camera to scan invites"), `denied` (instructions + "Search instead"), `no camera` / insecure context (message + search), `in use` (retry). The scan button remains usable after a denial once permission is granted in settings.
2. A decoded string is validated with `scanPayloadSchema` (`^IVM1\.[A-Za-z0-9_-]+$`) before any network call; non-matching shows "Not an interview invite" with no API call. The full validated string (prefix included) is sent as `token` (R3); the prefix is never stripped client-side.
3. Only one scan request is in flight; the same payload decoded again within 3 s is ignored (no duplicate arrive, backend returns `INVALID_TRANSITION` anyway).
4. Skeleton card appears on decode; the result card is visible <= 5 s after the camera first sees a readable QR (N2). The app records `performance.mark('scan_decoded'/'card_visible')` and logs scans > 5 s (dev console / telemetry hook).
5. After decode the camera stops and the card opens; "Scan next" on the card reopens the scanner with one tap. Camera also stops on lock, tab hidden, route change.
6. Scan errors show `ScanProblemCard` with the server `details` (`visitId`, `candidateName`, `visitDate`, `slotStart`, `phoneLast4`, R3). For `QR_WRONG_DATE`, `QR_INVALIDATED` (invite replaced after a reschedule) and `QR_CANCELLED` the "Record unscheduled arrival" button opens the unscheduled form prefilled with the candidate name and `suspectedVisitId=details.visitId` (F7). The QR of an anonymised visit returns `QR_UNKNOWN` ("QR not recognised") with no prefill (GATE-Q3).
7. Tabs, counters and passes counter always render from the snapshot; Ready queue is ordered `readyAt` asc then `slotStart` asc (W4.2) and numbered; the Expected tab lists `scheduled` visits with slot in [now, now+60 min] **and every `late` scheduled visit** (late first, amber), so Security can look for them outside. Visits that become `cancelled` or `rescheduled` leave every tab at once (REALTIME-Q6). The Ready queue is a recommendation, not a rule (GATE-Q1): the first Ready person is highlighted "Next", but every Ready row keeps its Admit button and the guard may admit any Ready candidate with no extra confirmation. This matches the server's `expected_next_hour` definition, which includes late not-yet-arrived visits (R10); the tab is still derived client-side from `GET /gate/snapshot`.
8. Search matches partially on name or phone (>= 2 chars, today only); results always show `..phoneLast4`, requirement and slot so two "A. Sharma" are distinguishable (E4). Full phone numbers of scheduled candidates are never displayed or fetched on the gate; the only full number shown is the one the guard typed for a walk-in (unscheduled record), shown as entered (REALTIME-Q5).
9. Search loading shows an inline spinner in the input; no matches shows EmptyState with "Record unscheduled arrival"; error shows retry.

**Actions (F-G7: <= 2 taps after scan/search)**
10. Arrive = 1 tap ("Mark arrived"). Admit = tap Admit + tap pass number. Exit/Step out = tap + tap a `passOutcome` (returned / not returned / lost). Left before admit = tap + confirm. No other confirmation steps exist for these actions.
11. While a request is pending, the pressed button shows a spinner and all card actions are disabled (prevents double taps). Success replaces the card body with a 4 s confirmation ("Admitted with pass #4") and a "Scan next" button; if the response `actions` now contains an enabled `admit` (TA already marked Ready), the primary button becomes Admit immediately.
12. Admit button states from `admitBlockedReason`: `not_ready` -> disabled, "Waiting for TA to mark Ready"; `pool_full` -> disabled, "0 of N passes free" (using `passes.free`/`passes.total`); `null` -> enabled.
13. The pass picker shows only `state=free && active` passes and is also blocked when `summary.free === 0` (covers E8 where raw free cards exceed the allowed count).
14. Admit race errors, all keeping the guard on the card with fresh data: `POOL_FULL` -> "No passes free (0 of N). Try again when one is returned"; `PASS_IN_USE` / `PASS_BLOCKED` -> picker reopens with the refreshed free list and the message "Pass #7 is no longer free"; `NOT_READY_TO_ADMIT` -> "TA removed Ready. Wait for TA"; `INVALID_TRANSITION` -> "Already <status>" + card refresh; `VISIT_NOT_TODAY` -> clear message; `PASS_INVALID` -> reload settings. Snapshot is refetched after any of these.
15. Arrival for `stepped_out` shows "Mark returned" and a hint that TA must mark Ready again (D22); a stepped-out visit never shows Admit.
16. `VERSION_CONFLICT` (412): replace the card with `error.current`, show "This visit changed. Check and try again", and do not auto-retry.
17. Unscheduled form: typing name or phone calls `GET /gate/match`; suggestions list candidate name, `..last4`, date, requirement, status. Picking a **today + `scheduled`** match closes the form and opens that visit's card (normal Arrive; no unscheduled record, D25).
18. Picking a match that is another date, or today with status `no_show`, keeps the form open, shows "Scheduled for 14 Dec. TA will decide" and submits with `suspectedVisitId`. Picking a today visit that is already `arrived_waiting`/`inside` opens its card instead.
19. Submitting with no suggestion creates a `pending_ta` record; confirmation "Recorded. TA has been alerted". `409 ALREADY_SCHEDULED_TODAY` opens `details.visitId`'s card with "Already on today's list". The form validates name (2-120 chars, trimmed) and phone (Indian mobile, R9: 10 digits starting 6-9, optional `+91` / `0091` / `0` prefix, spaces and dashes stripped, sent as `+91XXXXXXXXXX`; any other value is blocked with "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9") and never offers an Admit option.

**Connectivity, lock, role**
20. When `useOnlineStatus()` is false (navigator offline or network errors), `OfflineBanner` reads "Offline: use paper log"; Scan, search, all card actions, EOD actions and the unscheduled form are disabled, sheets in progress show "Not sent" and keep entered text. "Switch" (logout) still works offline: local state is cleared and the server logout is retried once when back online (AUTH-Q11). A `reconnecting` socket with working REST shows only the amber chip and does not block (poll keeps data < 3 s old).
21. No offline queueing or sync (D32). After reconnect the snapshot is refetched before actions re-enable. The service worker caches the app shell only, never API responses, and never reloads mid-action.
22. On `session.locked` or any `423 SESSION_LOCKED`: stop the camera, close sheets/dialogs, discard in-flight UI state, show `LockScreen`; no action is auto-retried. The server disconnects the socket on lock (R12); after PIN unlock the socket reconnects and the snapshot is refetched. `useGateActivity` sends `/auth/activity` on touch (<= 1/min); the 10 min idle lock (D28) is server-enforced.
23. On `session.revoked` or `401`, route to login. A different guard logging in on the same device (E15, S10) starts with a clean UI (no card, default tab), and the header shows the current guard's display name.
24. `X-Device-Id` is generated once (a UUID; the format is `^[A-Za-z0-9-]{8,64}$`, R8), stored in `localStorage`, and **never regenerated on logout**. A Security session must match this id on every request (R12); a mismatch returns 401 `UNAUTHENTICATED` (GATE-Q10) and routes to login. If it cannot be read or written, a blocking screen explains the device cannot be used. `400 DEVICE_ID_REQUIRED` shows the same screen with "Reload".
25. Role hiding: the gate has no TA controls (Ready/No-show/pull-forward/reschedule/cancel), no email, notes, invite status or full phone of a scheduled candidate (walk-in records show the phone the guard typed, REALTIME-Q5); Admin-only pass unblock and earlier-day corrections are not shown.
26. Touch targets: primary buttons >= 56 px high, other tappable controls and list rows >= 48 px (rows 72 px), pass tiles 64x64 px, spacing >= 8 px, body text >= 16 px, `touch-action: manipulation`, no hover-only or long-press-only interactions, works in portrait and landscape.
27. Status is never colour-only: Late/Ready/Waiting use text chips plus icon. `navigator.wakeLock` is requested (best effort) so the screen does not sleep on the gate page.
28. Loading: skeleton list on first snapshot; error: full-width retry card with last-known data kept; empty tab: EmptyState with the tab name ("Nobody is waiting outside").
29. **Cancelled / rescheduled rows (REALTIME-Q6).** A `visit.upsert` with status `cancelled` or `rescheduled` removes that visit's row from every gate tab and from search results; if its card is open, the card shows "Cancelled" / "Rescheduled: this invite was replaced" with only "Scan next".
30. **Rate limits (R6).** Scan and search share 120 requests per minute per user. On `429` show "Too many requests. Wait a few seconds." (uses `retryAfterSec`), keep the entered text, and do not clear the card; a 429 is never shown as a failed scan.
31. **Free-text fields (AUDIT-Q13).** Every free-text reason or note on the gate (close-open reason, block-pass note, unscheduled note) shows "Don't enter phone numbers or emails" beneath it.
32. **Socket errors (REALTIME-Q4).** `TOO_MANY_CONNECTIONS` shows "Too many open tabs. Close others." and the client stops retrying; `ORIGIN_NOT_ALLOWED` shows a blocking error screen; a room-subscribe `ok:false` shows a generic toast and the screen stays usable.

## 8. Edge cases

| # | Handling |
|---|---|
| E1 early arrival | Arrive allowed; card note "Early by N"; stays in Waiting until TA marks Ready (UX 7, 12) |
| E2 wrong date / cancelled QR | `ScanProblemCard` + unscheduled option (UX 6) |
| E3 no email / no phone | Search by name or phone (UX 8) |
| E4 same name | Phone last 4, requirement, slot on every result (UX 8) |
| E5 all passes in use, many Ready | Numbered ready queue; Admit disabled "0 of N passes free"; first in queue highlighted as "next" (UX 7, 12) |
| E6 forgot to record exit | `EndOfDaySheet`, close-open with actual time + reason + `passOutcome` (today only) |
| E7 pass lost / not returned | Exit `passOutcome` picker (R2), `BlockPassDialog`, PassesSheet shows blocked passes; unblock is Admin-only (Admin Settings, Passes tab, F5) |
| E8 N lowered below in-use | Pool-full rule uses `passes.free` from the server (UX 13) |
| E9 no-show appears | Card says "TA marked no-show"; offers unscheduled arrival so TA can undo (section 5.3) |
| E11 gate offline | Banner + block (UX 20-21) |
| E12 left before admit | `left_before_admit` action; counted under Left by the dashboard |
| E15 shift change | Lock/switch guard, per-user attribution, clean state (UX 23) |
| E10, E13, E14 | Not gate concerns (D21 blocks duplicates; pull-forward and invite bounce are TA-side) |

## 9. Acceptance criteria

1. Given a scheduled visit today and a valid QR, when the guard scans, then within 5 s a card shows name/slot/requirement with one "Mark arrived" button, and one tap sets the status to Waiting and TA's dashboard shows it within 3 s.
2. Given a QR for 14 Dec, when scanned on 12 Dec, then the card reads "Scheduled for Mon 14 Dec" and offers "Record unscheduled arrival", and no arrive call is made.
3. Given a cancelled invite QR, when scanned, then the card reads "Invite cancelled" and offers the unscheduled option.
4. Given two "A. Sharma" visits today, when the guard searches "sharma", then both rows show different `..last4`, requirement and slot.
5. Given a Waiting candidate who is Ready and 4 of 15 passes free, when the guard taps Admit and then pass 5, then status becomes Inside with pass #5 and the counter shows "3 of 15".
6. Given a Waiting candidate not marked Ready, when the card opens, then Admit is disabled with "Waiting for TA to mark Ready".
7. Given 0 passes free, when the card opens for a Ready candidate, then Admit is disabled with "0 of 15 passes free" and the picker cannot open.
8. Given two guards admit onto the same last pass, when the second request returns `POOL_FULL` or `PASS_IN_USE`, then the second guard sees a plain message, the card refreshes, and no duplicate pass is shown.
9. Given an Inside candidate, when the guard taps Exit then "Pass NOT returned", then `POST .../exit` carries `passOutcome:"not_returned"`, the visit is Exited and the pass appears blocked in PassesSheet. With "Pass lost" the body carries `passOutcome:"lost"` and the pass is blocked likewise.
10. Given an Inside candidate, when the guard taps Step out then "Pass returned" (`passOutcome:"returned"`), then the pass becomes free and the visit shows Stepped out; on return the card shows "Mark returned" with the Ready-again hint.
11. Given the device loses network, when offline for 3 s, then the banner "Offline: use paper log" shows and Scan, search and every action are disabled; on reconnect the snapshot refreshes before they re-enable.
12. Given the guard types "Rahul 98" in the unscheduled form and a today-scheduled match exists, when they pick it, then the form closes and the normal Arrive card opens without creating an unscheduled record.
13. Given no match, when the guard submits name and phone, then a `pending_ta` record is created, the form closes with "TA has been alerted", and the guard cannot admit that person.
14. Given 10 minutes idle, when the server locks the session, then the camera stops, sheets close, and `LockScreen` appears; after unlock the socket reconnects, the snapshot is current and no earlier action was replayed.
15. Given a request without `X-Device-Id` support (storage blocked), when the gate loads, then a blocking explanation is shown and no Security request is sent.
16. Given end of day with one Inside and one Stepped out visit from today, when the guard opens `EndOfDaySheet` and closes each with time, reason and a `passOutcome`, then they leave the list. The sheet shows no scheduled-no-arrival or carried-over sections (the server returns `[]` for Security).
17. Given a QR for another date, when scanned, then the scan sends the full `IVM1.<token>` string, the server returns `QR_WRONG_DATE` with `details`, and "Record unscheduled arrival" opens the form prefilled with the candidate name and `suspectedVisitId`.
18. Given an Inside visit, when the guard uses close-open without choosing a `passOutcome`, then the form cannot be submitted; for a Stepped out visit the picker is hidden and no `passOutcome` is sent (L1, backend T14).
19. Given no `/gate/end-of-day` route, when the guard taps "End of day", then `EndOfDaySheet` opens on `/gate` with the URL unchanged.
20. Given the QR of an anonymised visit, when scanned, then the server returns `QR_UNKNOWN` and the card reads "QR not recognised" with "Search by name" and "Scan again"; there is no "Invite no longer valid" card.
21. Given a `QR_INVALIDATED` with `details.reason="rescheduled"`, when scanned, then the card reads "Invite replaced: candidate was rescheduled" and offers the prefilled unscheduled form.
22. Given the unscheduled form, when the phone is `98765 43210`, `+91-98765-43210`, `09876543210` or `0091 9876543210`, then it is accepted and sent as `+919876543210`; when it is `5876543210`, a 9-digit number or a landline, then the form shows the Indian-mobile message and sends nothing.
23. Given a Ready queue of three, when the guard taps Admit on the second Ready row, then the normal admit flow runs with no extra confirmation; the first row is highlighted "Next" but not enforced.
24. Given a visit shown in the Waiting tab, when a `visit.upsert` with status `cancelled` (or `rescheduled`) arrives, then its row disappears from every tab, and an open card for it shows "Cancelled" (or "Rescheduled") with only "Scan next".
25. Given the socket drops while REST works, when 3 s pass, then the chip reads "Updating every 3 s" (after "Reconnecting…"), actions stay enabled; when REST also fails the chip reads "Offline" and the banner "Offline: use paper log." shows.
26. Given the guard taps "Switch" while offline, when pressed, then the guard returns to `/login` at once and the server logout is retried once when the connection returns.
27. Given a 429 on scan or search, when handled, then the "Too many requests" message shows and the typed text and open card are kept.
28. Given a walk-in recorded by the guard, when `PendingUnscheduledSheet` lists it, then the name and phone are shown as entered, while scheduled candidates still show only `..last4`.

## 10. Out of scope

Offline queue/sync (D32); Ready/No-show/pull-forward/scheduling (coordination, scheduling features); the PIN login and lock screens (auth feature); Admin pass unblock, status corrections and carried-over item resolution (admin feature); ID verification (O4); sounds/alerts on the gate; history beyond today; printing.

## 11. Contract gaps

1. Resolved: R2/F7/L1. Exit, step-out and close-open take `passOutcome: returned | not_returned | lost`, no default, required on exit and step-out and on close-open only for `inside` visits (stored on `Visit.passOutcome`); no interim close-open workaround.
2. Resolved: R3/F7. Scan sends the full `IVM1.<token>` string.
3. Resolved: R3/F7/L3, amended by GATE-Q3. `QR_WRONG_DATE` / `QR_INVALIDATED` (`details.reason` is `rescheduled` only; the anonymised sub-case is removed, an anonymised visit's QR returns `QR_UNKNOWN`) / `QR_CANCELLED` (visit cancelled) carry `details: {visitId, candidateName, visitDate, slotStart, phoneLast4}`, used to prefill the unscheduled form.
4. Resolved: R10. `expected_next_hour` includes late not-yet-arrived visits; tabs are still derived client-side from `GET /gate/snapshot`; `GET /gate/visits?tab=` stays for parity and tests.
5. Resolved: R10. `snapshot.unscheduledPending` is `UnscheduledArrivalDTO[]`.
6. Resolved: F2. `apiClient` has the `idempotencyKey` option; `useOnlineStatus` is defined in `hooks/SPEC.md`.
7. Resolved: GATE-Q1 (ready queue is a recommendation; any Ready candidate can be admitted), GATE-Q2/R6 (scan and search 120/min, 429 handling), GATE-Q3 (anonymised QR is `QR_UNKNOWN`), GATE-Q4 (missing token 422, unknown token 404), GATE-Q5 (other-date requests are 403; the gate only asks for today), GATE-Q6/R9 (Indian mobile validation, `+91` E.164), GATE-Q9, GATE-Q10 (device mismatch is 401).
8. Resolved: AUDIT-Q13 (hint under free-text reasons), AUTH-Q11 (offline Switch retried once online), REALTIME-Q4 (socket error copy), REALTIME-Q5 (walk-in phone shown as entered), REALTIME-Q6 (cancelled/rescheduled rows removed from gate tabs), REALTIME-Q8 (one connection-chip copy set), R2/R3 (strict bodies, quoted `If-Match`), R8 (device id format).
