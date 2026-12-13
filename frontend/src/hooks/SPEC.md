# `src/hooks/` — shared hooks

Conforms to `frontend/SPEC.md`. Layer: may import `services/`, `utils/`, `types/`; never `components/`, `features/`, `app/`.

## Purpose
Cross-feature behaviour that is not data-fetching for one feature: live-event application, auth/session access, gate idle lock, connectivity, server-adjusted clock, alert sound, and the small status hooks the layouts need.

## Requirements traced
N1, N5/D32, N6, D17/D27/F-T7, D28 (10-min idle lock), N10, RT1–RT7, AU2–AU9, OF1–OF4, T3.

## Planned files
```
hooks/useLiveEvents.ts     mount-once subscription: socket → `services/liveCache` patchers (version-guarded), resync, polling; no patch logic of its own (F1)
hooks/useLiveStatus.ts     useLiveConnection() → 'idle'|'live'|'reconnecting'|'offline'; useSnapshotRefetchInterval() → 3000|false
hooks/useAuth.ts           session store reader + actions; owns the `['auth','me']` query (F4)
hooks/useIdleLock.ts       gate idle auto-lock (Security only)
hooks/useOnlineStatus.ts   'online'|'degraded'|'offline' + canMutate
hooks/useNow.ts            IST tick clock, server-offset adjusted
hooks/useAlertSound.ts     play-once alert sound with autoplay unlock + mute
hooks/useAlertSummary.ts   unacked alert count for the shared `components/AlertBell` (liveKeys.alertsSummary) (F3)
```

## Contracts / interfaces
```ts
useLiveEvents(opts?: {
  handlers?: Partial<Record<'session.locked' | 'session.revoked', (p: LiveEventPayload<'session.locked' | 'session.revoked'>) => void>>;  // features register session.* handlers only (F1, FL2)
  dates?: string[];                                     // extra non-today dates to subscribe, ≤ 3 distinct; today is automatic and never listed (F1, FL2, R12, REALTIME-Q3); dates outside today ± 366 days are not subscribed
}): void                                                // call once in a layout (FL2). Other events are consumed by features with `liveSocket.on(name, fn)` from services/socket
useLiveConnection(): ConnectionState                    // also exposes blockReason: null | 'TOO_MANY_CONNECTIONS' | 'ORIGIN_NOT_ALLOWED' (REALTIME-Q4)
useSnapshotRefetchInterval(): number | false            // 3000 while state !== 'live'; false otherwise

useAuth(): {
  status: 'unknown'|'anonymous'|'active'|'locked'|'credentialChange';
  user: {id; username; displayName; role: Role; mustChangeCredential: boolean} | null;   // from ['auth','me'], which this hook owns (F4)
  role: Role | null;
  hasRole(required: Role | Role[]): boolean;            // admin ⊇ ta
  login(username, secret): Promise<void>;               // POST /auth/login {username, secret} (sets session); one "Password or PIN" field, no mode (R12, L4)
  logout(): Promise<void>;                              // POST /auth/logout, clears cache; offline: clears local state at once and retries the server logout once when back online (AUTH-Q11)
  lock(): Promise<void>; unlock(secret): Promise<void>;  // POST /auth/unlock {secret} (L4); Security sessions only: TA/Admin sessions have no lock (REALTIME-Q11)
  idleLockMinutes: number;                              // from GET /auth/me (works while locked, R12); default 10
}

useIdleLock(opts?: { enabled?: boolean }): { secondsUntilLock: number | null }  // active only for role security & status 'active'

useOnlineStatus(): { status: 'online'|'degraded'|'offline'; canMutate: boolean; since: number; lastLiveAt: number|null }

useNow(intervalMs?: number /* default 1000 */): { now: number /* epoch ms, server-adjusted */ ; istDate: string /* YYYY-MM-DD */ }
// Duration display (R10 + PM ruling): `utils/durations` rounds finished and averaged durations to the nearest minute (36m, 1h 12m, <1m; never seconds). Running timers driven by `useNow` (dashboard rows, gate list, EOD "time since admit") keep a ticking `mm:ss` / `h:mm:ss` display.
useAlertSound(): { play(alertId: string): void; muted: boolean; setMuted(b: boolean): void; needsGesture: boolean }
useAlertSummary(): { unacked: number; byType: Partial<Record<AlertType, number>>; hasCritical: boolean; isLoading: boolean }
```
`useLiveEvents` event handling table (payloads per backend §7.2). Each row calls the patchers in `services/liveCache.ts` (`patchVisitCaches`, `patchPasses`, `patchAlert`, `patchUnscheduled`) on the `liveKeys.*` keys from `services/queryKeys.ts`; the hook defines no query keys and no patch logic of its own (F1):

| Event | Cache effect |
|---|---|
| `server.hello` | set clock offset, mark `live`, **invalidate snapshots** (dashboard for subscribed dates / gate) |
| `visit.upsert` | `patchVisitCaches` (iff newer; covers snapshots and `visit(id)`; a status of `cancelled` or `rescheduled` removes the visit from every gate list, while the dashboard keeps it and its status filter decides, REALTIME-Q6), invalidate `scheduleDay/visitsList` for that date (500 ms debounce). Also fired for `visit.contact_noted` (R1), which bumps `Visit.version`. |
| `counters.updated` | replace counters iff `computedAt` newer; replace `passes` |
| `passes.updated` | `patchPasses`: replace `passes` summary, merge `passList` by `number` iff `version` newer |
| `unscheduled.upsert` | `patchUnscheduled`: upsert/remove in `liveKeys.unscheduledPending(date)` and in the snapshots' `unscheduledPending` (`UnscheduledArrivalDTO[]`, R10, FL1) |
| `alert.created` | `patchAlert` into `liveKeys.alertsOpen()` (and the dashboard snapshot `alerts`, FL1); toast (server `title` shown verbatim, for example "End of day: N open items" / "Carried over: N open items from earlier days", COORD-Q8) + `useAlertSound.play(id)`; debounced summary refetch. Payloads per type are in R11. After a resync (reconnect or `online`) that follows a disconnect, alerts raised while offline are not toasted one by one: if N >= 1 alerts requiring acknowledgement are new compared with the ids already seen, show **one** summary toast "N new alerts" (View opens `/dashboard?panel=alerts`) and play the sound **once** (REALTIME-Q13). |
| `alert.updated` | `patchAlert` iff newer; debounced summary refetch |
| `settings.updated` | replace `settingsPublic` (fields: `passTotal`, `graceMinutes`, office open/close/end-of-day times, `officeDays`; **no** `idleLockMinutes`, REALTIME-Q2); update `graceMinutes` consumers. `idleLockMinutes` is environment-only (ADMIN-Q11), read only from `GET /auth/me`, and does not change at runtime, so nothing invalidates `['auth','me']` here |
| `server.tick` | refresh offset; reset 25 s watchdog |
| `server.day_changed` | root RT7 |
| `session.locked` / `session.revoked` | `session.lock()` / `session.revoke(reason)`. The server disconnects the socket after `session.locked`; the hook does not reconnect until `session.unlocked()` and `server.hello.locked` is `false` (R12). Features can register extra `session.locked` / `session.revoked` handlers through the `handlers` option (FL2). |

## Rules
1. `useLiveEvents` registers listeners once per mount and removes them on unmount (no duplicate handlers after StrictMode double-mount; test with remount).
2. Event application is version-guarded (RT2): a replayed/older `visit.upsert` never changes the cache (unit test with out-of-order sequence).
3. Events arriving while a snapshot fetch for the same key is in flight are buffered and re-applied after it lands (RT3).
4. Visit upserts are coalesced and flushed ≤ every 100 ms (RT6).
5. Alert sound plays **at most once per alert id** and only for `alert.created` events (not for alerts found in a snapshot), with one exception: the single resync summary (table row `alert.created`, REALTIME-Q13) plays the sound once for the whole batch, however many alerts it covers; if the browser blocks autoplay, `needsGesture=true` and the first pointer/keyboard gesture unlocks audio (`AudioContext.resume`); mute persists in `localStorage` `ivm.soundMuted`.
6. `useAlertSummary` never does counter arithmetic; it re-reads `GET /alerts/summary` (debounced 300 ms) after any `alert.*` event, on reconnect and on window focus.
7. `useIdleLock` (Security only): resets on `pointerdown`, `keydown`, `touchstart`, scanner decode, and mutation success; fires at `idleLockMinutes` from `/auth/me` (default 10; the server's own limit is a 10-min idle lock inside a 12 h absolute session, R12) → `POST /auth/lock` then `session.lock()`; sends `POST /auth/activity` at most once per 60 s while active; does not fire while `queryClient.isMutating() > 0`; it keeps running while `offline` (local timer): if `POST /auth/lock` fails the UI locks anyway and the server locks on the next request after its own idle window.
8. `useOnlineStatus` classification exactly as root §10; transitions debounced 1 s to avoid flicker; `canMutate = status !== 'offline'`.
9. `useNow` uses `Date.now() + clock.offsetMs`; one shared interval per distinct `intervalMs` (ref-counted), paused when `document.hidden`; `istDate` computed via `utils/time.istDateOf(now)`.
10. `useAuth().hasRole('ta')` is true for `admin`; `hasRole('security')` true only for `security`.
11. `useAuth().login` surfaces `ApiError` unchanged (codes `INVALID_CREDENTIALS` with `details.attemptsRemaining`, `ACCOUNT_LOCKED` with `details.retryAfterSeconds`, `ACCOUNT_DEACTIVATED`).
12. All hooks are SSR-safe (guard `window`/`document`) so they work under jsdom and tests.
13. **Connection chip copy (REALTIME-Q8)** derived from `useLiveConnection` and `useOnlineStatus`: `live` -> "Live"; `reconnecting` (under 3 s) -> "Reconnecting…"; not live for 3 s or more while REST polls succeed (`degraded`) -> "Updating every 3 s"; `offline` -> "Offline". Banners: staff "You are offline. Data may be out of date."; gate "Offline: use paper log." There is no other connection copy (no "Live updates delayed", no "Connection lost").
14. `useLiveEvents` surfaces `liveSocket.onSubscribeError` as one generic toast and keeps the screen usable; `blockReason` `TOO_MANY_CONNECTIONS` shows "Too many open tabs. Close others." and stops retrying; `ORIGIN_NOT_ALLOWED` is left to the app layer's blocking error screen (REALTIME-Q4).
15. Strict bodies (R2): hooks that call `apiClient` build bodies from explicit field lists; a `429` is shown with the `Retry-After` time (R6).

## Dependencies
`services/{socket,session,apiClient,liveCache,queryKeys}`, `utils/time`, `@tanstack/react-query` (`useQueryClient`), `sonner` (toast from `useLiveEvents`), `assets/sounds/alert.mp3` (via `useAlertSound`, imported with `?url`).

## Edge cases
- Socket reconnect storm: reducers are idempotent; snapshot refetch is `invalidateQueries` (deduped by TanStack).
- `server.hello` never arrives after connect (server bug): 5 s timeout → treat as `reconnecting` and force reconnect.
- Day rollover while alerts unread: summary refetched on `server.day_changed`.
- Tab in background: timers throttled; on `visibilitychange→visible` immediate snapshot + summary refetch.
- Two guards' PIN pad taps count as activity on the shared device; scanner idle camera does not.
- Audio file fails to load: sound silently skipped, toast still shown.

## Acceptance criteria
1. **Given** cached visit `version=5`, **when** `visit.upsert` with `version=4` arrives, **then** the cache is unchanged; with `version=6` it updates.
2. **Given** the socket disconnects, **then** within 3 s snapshot queries refetch every 3 s; **when** it reconnects, **then** polling stops and one refetch happens after `server.hello`.
3. **Given** `alert.created` for id A, **then** the sound plays once; **when** the same id arrives again via `alert.updated` or a snapshot, **then** no sound.
4. **Given** a Security session idle for `idleLockMinutes`, **then** `POST /auth/lock` is sent once and `useAuth().status==='locked'`.
5. **Given** `navigator.onLine=false`, **then** `useOnlineStatus().status==='offline'` and `canMutate===false` within 1 s.
6. **Given** device zone ≠ IST, **then** `useNow().istDate` equals the IST calendar date.
7. **Given** `session.locked` then a server socket disconnect, **then** the hook does not reconnect until unlock; after unlock one reconnect happens and `server.hello.locked===false`.
8. **Given** `visit.upsert` arrives, **then** it is applied only through `liveCache.patchVisitCaches` and no key outside `liveKeys` is written (unit test).
9. **Given** three new alerts were raised while the socket was down, **when** the resync completes, **then** one toast "3 new alerts" shows and the sound plays once (REALTIME-Q13); **given** a single `alert.created` while live, **then** the per-alert toast and sound remain.
10. **Given** `settings.updated`, **then** `settingsPublic` is replaced, `['auth','me']` is not invalidated, and `idleLockMinutes` is unchanged (REALTIME-Q2).
11. **Given** an offline `logout()`, **then** local state clears at once and one server logout is sent when online again (AUTH-Q11).
12. **Given** a gate `visit.upsert` with status `cancelled`, **then** the visit leaves the gate lists; on the dashboard snapshot it stays (REALTIME-Q6).
13. **Given** a TA session, **then** `useIdleLock` is inactive and `lock()` is not offered (REALTIME-Q11).
14. **Given** the socket state sequence live -> reconnecting -> not live for 3 s with REST ok -> offline, **then** the chip text is "Live", "Reconnecting…", "Updating every 3 s", "Offline" (REALTIME-Q8).

## Out of scope
Feature data hooks (`features/*/hooks`, `api.ts`), UI rendering, offline queues, push notifications.

## Contract gaps
- G2 (locked-session socket handshake): Resolved: R12. The server emits `session.locked` and disconnects; `server.hello` carries `locked`; the hook reconnects after unlock.
- `useLiveEvents` options and the `alertsOpen` / `unscheduledPending(date)` live keys: Resolved: FL1/FL2. Options are `{handlers (session.locked|session.revoked), dates (≤3 extra)}`; the keys are listed in root §5.7.
- G7 (subscribe ack shape): partly resolved. `ok` / `code` of the ack are read (REALTIME-Q3/Q4); the "snapshot cursor" part stays open and ignored. Extra subscribed dates are capped at 3 (R12).
- Resolved: REALTIME-Q2 (public settings fields, no `idleLockMinutes`; `settings.updated` no longer invalidates `['auth','me']`), REALTIME-Q3, REALTIME-Q4, REALTIME-Q6, REALTIME-Q8 (one copy set), REALTIME-Q11 (lock is Security-only), REALTIME-Q13 (one summary toast and one sound on resync), AUTH-Q11 (offline logout retry), COORD-Q8 (alert titles verbatim), R2, R6, R10 with the PM ruling (running timers keep `mm:ss`).
- Needs another spec: `features/coordination` (`AlertsListener`) must implement the resync summary toast and sound once (REALTIME-Q13) and the `visit_arrived` Acknowledge button (COORD-Q16).
See root §20.
