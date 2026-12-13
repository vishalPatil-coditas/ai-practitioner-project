# `src/services/` — API client, socket, device id, session, live cache

Conforms to `frontend/SPEC.md`. Layer: imports only `utils/` and `types/`. Framework-agnostic (no React) except the `useSyncExternalStore` adapters exported for hooks.

## Purpose
All I/O and global client state: the single HTTP gateway (`apiClient`), the single Socket.IO connection, the persistent device id, the session state machine, shared query keys, and pure cache reducers for live events.

## Requirements traced
D12/D28 (cookie session, device id, lock), N1, N3 (If-Match / idempotency semantics), N5/D32, N6 (CSRF), N7 (device id for audit), O22, backend §6.1 conventions, §7 sockets.

## Planned files
```
services/apiClient.ts     fetch wrapper, ApiError, auth-event hook, helpers get/post/put/patch/del, newIdempotencyKey
services/socket.ts        Socket.IO singleton wrapper + connection state store
services/deviceId.ts      ensure()/get() — persistent X-Device-Id
services/session.ts       session state machine + store + cross-tab sync
services/queryKeys.ts     liveKeys (shared, live-synced) + key helpers
services/liveCache.ts     pure reducers plus the QueryClient patchers (patchVisitCaches, patchPasses, patchAlert, patchUnscheduled), version-guarded (F1)
```

## Contracts / interfaces

### `apiClient.ts`
Signature and options: root §5.2. Behaviour details:
- Base URL `import.meta.env.VITE_API_BASE_URL ?? '/api/v1'`. Query serialisation: `undefined`/`null` dropped; arrays → `a,b`; booleans `true/false`; dates already `YYYY-MM-DD`.
- Always sends `X-Requested-With: ivm`, `X-Device-Id`, `Accept: application/json`, `credentials:'same-origin'`. `Content-Type: application/json` only for non-FormData bodies. The two request options are `version` (→ `If-Match: "<version>"`, iff given) and `idempotencyKey` (→ `Idempotency-Key`, iff set; `true` ⇒ new UUID per call; same key reused if the wrapper retries internally) (F2).
- **Which mutations use them (F2):** `version` for every edit of an existing visit, user, template, requirement or settings row that carries a `version`. `idempotencyKey: true` for visit create, import commit, invite resend and every gate action (scan, admit, exit, step-out, close-open, unscheduled add/link, back-entry). The hook layer sets `networkMode:'always'` and `retry:0` on all mutations (a retried POST must be an explicit user action).
- Unwrap: 2xx JSON → `{data, meta, etag}`; 201 returns same; 204 → `data:undefined`; `responseType:'blob'` → `Blob` + `filename` parsed from `Content-Disposition`; 304 (only possible when caller handles it) → resolved by the HTTP cache for `revalidate:true`.
- Errors → `ApiError{status, code, message, details, requestId, current, retryAfterSec}`; `requestId` also from `X-Request-Id`; `Retry-After` header parsed. `details` is passed through untouched: `INVALID_CREDENTIALS` carries `attemptsRemaining`, `ACCOUNT_LOCKED` carries `retryAfterSeconds` (R12), and the gate `QR_WRONG_DATE` / `QR_INVALIDATED` / `QR_CANCELLED` errors carry `{visitId, candidateName, visitDate, slotStart, phoneLast4}` (R3); non-JSON body → `code:'UNKNOWN'`; `fetch` rejection → `NETWORK`; timer abort → `TIMEOUT`; caller abort → `ABORTED` (never reported to UI).
- **Auth-event hook:** `setAuthEventHandler(({type:'unauthenticated'|'session_locked'|'credential_change_required', error}) => void)`; fired for `401 UNAUTHENTICATED`, `423 SESSION_LOCKED`, `403 CREDENTIAL_CHANGE_REQUIRED`, except on `/auth/login` and `/auth/unlock` (their 401/423 are credential errors returned to the caller).
- **Strict bodies (R2):** the server rejects unknown keys in a JSON body with 422 `VALIDATION_ERROR`; callers build bodies from explicit field lists (never spread a DTO into a body). Unknown query params are ignored by the server. A `{}`-bodied route may be sent without a body.
- **`If-Match` (R3):** only the quoted form `"<n>"` is ever sent; a missing header is 428 and a malformed one (`*`, unquoted, empty) is 422, both programming errors. `Idempotency-Key` is accepted on every mutating route (SCHED-Q10); the client sets it where F2 lists, and a repeated key within one intent is reused.
- **429 (R6):** `429 RATE_LIMITED` yields `ApiError` with `retryAfterSec` from `Retry-After`; it is never retried automatically, and it is not a credential failure: `/auth/login` and `/auth/unlock` callers must not decrement or show `attemptsRemaining` for a 429 (it is a different code from `INVALID_CREDENTIALS`).
- Automatic retry: none inside apiClient (TanStack handles GET retries per root S2). `POST` never auto-retried.
- `newIdempotencyKey(): string`.

### `socket.ts`
```ts
liveSocket.connect(): void;  liveSocket.disconnect(): void;
liveSocket.subscribeDate(date: string): () => void;    // ref-counted; emits {date} on 'subscribe'/'unsubscribe' with an ack callback; today is automatic (never emitted); max 3 extra distinct non-today dates (R12, REALTIME-Q3); a duplicate is a no-op
liveSocket.onSubscribeError(cb: (e:{date:string; code:'INVALID_DATE'|'SUBSCRIPTION_LIMIT'|'RATE_LIMITED'|string}) => void): () => void;   // fired when an ack is {ok:false, code}; the hook shows a generic toast, the screen stays (REALTIME-Q4)
liveSocket.blockReason: null | 'TOO_MANY_CONNECTIONS' | 'ORIGIN_NOT_ALLOWED';  // terminal states, reconnection stops
liveSocket.on<E extends LiveEventName>(name: E, h: (p: LiveEventPayload<E>) => void): () => void;
liveSocket.state: ConnectionState;  liveSocket.subscribeState(cb): () => void;   // for useSyncExternalStore
liveSocket.clockOffsetMs: number;  liveSocket.today: string;                    // from server.hello/tick
```
Config: `io('/live', {path:'/socket.io', withCredentials:true, auth:{deviceId: deviceId.get()} /* handshake device binding; browsers cannot set X-Device-Id on a WebSocket, plan decision 2 */, transports:['websocket','polling'], reconnection:true, reconnectionDelay:500, reconnectionDelayMax:3000, randomizationFactor:0.2, autoConnect:false})`. States: `idle → connecting → live → reconnecting → offline`. `live` only after `server.hello` (which includes `locked:boolean`, R12); `offline` when not live for ≥3 s. Re-`subscribe` all ref-counted dates after each reconnect. On `session.locked` the server emits the event and disconnects: the client does not auto-reconnect while the session is locked and reconnects after `session.unlocked()`; if `server.hello.locked` is true the session stays locked. A socket that connects while the session is locked gets `server.hello{locked:true}`, is joined only to its `user:{id}` room and stays connected: the client does not treat that as an error, joins no date rooms and applies no data events until unlock (REALTIME-Q1). The server allows at most 5 sockets per session; `connect_error` with message `TOO_MANY_CONNECTIONS` sets `blockReason`, stops all retrying and the layout shows "Too many open tabs. Close others."; `ORIGIN_NOT_ALLOWED` sets `blockReason` and the app shows a blocking error screen (REALTIME-Q4). A subscribe ack `{ok:false, code}` (`INVALID_DATE` for a date outside today ± 366 days, `SUBSCRIPTION_LIMIT` for a 4th extra date, `RATE_LIMITED` when a message exceeds 20 per 10 s) never changes the connection state; an oversized message closes the connection and the client reconnects normally (REALTIME-Q3/Q12). The connection chip copy is one set: Live / Reconnecting… / Updating every 3 s (not live, REST polling works) / Offline (REALTIME-Q8). Watchdog: no `server.tick` for 25 s ⇒ `socket.disconnect().connect()`. `connect_error` with message `UNAUTHENTICATED` ⇒ session auth-event `unauthenticated` (once) and stop reconnecting.

### `deviceId.ts`
`ensure(): string` — reads `localStorage['ivm.deviceId']`; if missing/invalid (not `^[A-Za-z0-9-]{8,64}$`, the server's format, R8; a 36-character UUID fits), generates `crypto.randomUUID()` and stores it. A device id the server cannot accept is ignored for TA/Admin and required (else 400 `DEVICE_ID_REQUIRED`) for Security. If storage is unavailable, keeps an in-memory id and logs a non-PII warning. `get()` returns it. Never cleared by logout or cache clear.

### `session.ts`
```ts
type SessionState = { status:'unknown'|'anonymous'|'active'|'locked'|'credentialChange'; user: SessionUser|null;
                      expiresAt?: string; idleLockMinutes: number };
session.init(): Promise<void>             // GET /auth/me; 401 → anonymous
session.setAuthenticated(loginResponse)   // after POST /auth/login
session.lock(reason: 'idle'|'manual'|'server'): void      // purge gate/visit caches, disconnect socket
session.unlocked(): void                  // reconnect socket, refetch snapshot
session.revoke(reason: string): void      // clear cache, → anonymous, message
session.signOut(): Promise<void>          // POST /auth/logout then anonymous; if the request fails because the device is offline (NETWORK|TIMEOUT), local state, caches and socket are cleared immediately and the server logout is retried once when connectivity returns (AUTH-Q11); the retry carries no body and is never queued beyond that single attempt
session.lock(...)                         // Security sessions only: TA/Admin sessions never lock (REALTIME-Q11)
session.getState() / subscribe(cb)        // useSyncExternalStore
```
Cross-tab: `BroadcastChannel('ivm-session')` messages `{type:'logout'|'lock'|'unlock'}`; fallback `storage` event key `ivm.session.evt` (value without PII, timestamp only).

### `queryKeys.ts` / `liveCache.ts`
`liveKeys` as root §5.7 (`dashboardSnapshot(date)`, `gateSnapshot()`, `alertsSummary()`, `alertsOpen()`, `unscheduledPending(date)`, `settingsPublic()`, `scheduleDay(date)`, `visitsList(…)`, `visit(id)`; FL1): the only canonical keys for live data. Features and hooks never define their own live query keys (F1). `liveCache` exports pure functions `(prev, event) => next` (return `prev` identity if nothing changed): `applyVisitUpsert` (for the **gate** snapshot a visit whose status becomes `cancelled` or `rescheduled` is removed from every gate list; the dashboard snapshot keeps it and the status filter decides, REALTIME-Q6), `applyCounters`, `applyPasses`, `applyUnscheduledUpsert`, `applyAlert`, `mergeSnapshot(prev, incoming)` (version-guarded merge used after refetch), `stampAsOf(visit, serverTime)`. It also exports the QueryClient-level patchers, the single place that writes live caches (F1): `patchVisitCaches(qc, visit)` (version-guarded; patches gate snapshot, dashboard snapshot for the visit date, and `visit(id)`), `patchPasses(qc, passes)`, `patchAlert(qc, alert)`, `patchUnscheduled(qc, row)`. `useLiveEvents` and mutation `onSuccess` handlers call these; `useLiveEvents` itself holds no patch logic. Every DTO carrying live durations includes `asOf` (R11); `stampAsOf` keeps that server time for `useNow` rendering (F6).

## Rules
1. Only `apiClient.ts` calls `fetch`; only `socket.ts` imports `socket.io-client` (lint).
2. Every request carries the three headers in root §5.2; unit test asserts them for GET and POST.
3. `If-Match` has the exact wire form `"<version>"` (quoted integer); `version: 0` is valid and still sent.
4. Error mapping is total: any non-2xx yields an `ApiError` with non-empty `code` and `message`.
5. The auth-event hook fires at most once per burst (≤1 per second per type) so parallel 401s cause one redirect.
6. `session.lock()` removes all gate/visit/candidate caches synchronously and disconnects the socket before the overlay paints.
7. `session` is the only module that decides `anonymous`; any `unauthenticated` event ⇒ `queryClient.clear()` + socket disconnect + BroadcastChannel notify.
8. `socket` never auto-connects on import; `connect()` is a no-op unless `session.status==='active'`.
9. `liveCache` reducers are pure, never mutate input, preserve object identity for unchanged entities (structural sharing), and apply the version guard `incoming.version >= cached.version` (counters: `computedAt`; alerts: `version`).
10. `deviceId` is generated exactly once per browser profile and is identical across calls/tabs.
11. File download helper (`responseType:'blob'`) never stores the blob beyond the download call.
12. No service logs request/response bodies; error logging includes `code`, `status`, `requestId` only.

## Dependencies
`types/*`, `utils/time` (IST date of server clock), `socket.io-client`, browser `fetch`/`BroadcastChannel`/`localStorage`. `session` calls `apiClient`; `apiClient` never imports `session` (it exposes the auth-event hook) — avoids a cycle.

## Edge cases
- Browser HTTP cache + `revalidate:true`: weak ETag from backend `GET *snapshot` is honoured by the browser; a `200` from cache after `304` is transparent.
- `FormData` uploads (≤2 MB import): no `Content-Type`; timeout 60 s; progress not required.
- Blob error bodies (CSV endpoint returning JSON error): parse JSON from blob when `type==='application/json'`.
- Clock offset jumps: offset smoothing — accept new offset if |Δ|>1 s else ignore.
- `localStorage` disabled (private mode): in-memory deviceId, still works for the session.
- `Retry-After` HTTP-date form: parsed into seconds.
- 401 during `session.init()` is normal (anonymous), not an error toast.

## Acceptance criteria
1. **Given** `request('POST','/gate/visits/x/admit',{body,idempotencyKey:true})`, **then** headers include `X-Requested-With: ivm`, a UUID `X-Device-Id`, and a UUID `Idempotency-Key`.
2. **Given** `version: 7`, **then** `If-Match: "7"` is sent; on a `412 VERSION_CONFLICT` body with `current`, `ApiError.current` equals it.
3. **Given** an envelope `{data:[…],meta:{page:2,pageSize:50,total:130}}`, **then** the result exposes both.
4. **Given** three simultaneous 401s, **then** the auth-event handler is invoked once.
5. **Given** a fresh profile, **then** `deviceId.ensure()` creates and persists a UUID; a second call returns the same.
6. **Given** socket events `server.hello` then no `server.tick` for 25 s, **then** a reconnect is forced.
7. **Given** `applyVisitUpsert` with an older version, **then** the returned reference `===` the previous snapshot.
8. **Given** `patchVisitCaches(qc, visit)` with a visit older than the cached one, **then** no cache entry changes; with a newer one the gate and dashboard snapshots and `visit(id)` all update.
9. **Given** a mutation made with `idempotencyKey: true`, **then** the key is a UUID; **given** a visit-create, import-commit, invite-resend or gate action, **then** the caller set it; **given** any mutation, **then** `retry` is 0 and `networkMode` is `'always'`.
10. **Given** `server.hello` with `locked:true`, **then** `session.status` is `locked`, the socket stays connected, and no data room is joined until unlock.
11. **Given** an offline `signOut()`, **then** local state is cleared at once and one server logout is sent after the browser comes back online (AUTH-Q11).
12. **Given** a request body, **then** it contains only documented keys (strict bodies, R2); **given** a stored device id outside `^[A-Za-z0-9-]{8,64}$`, **then** `ensure()` replaces it with a new UUID (R8).
13. **Given** a `429` with `Retry-After: 30`, **then** `ApiError.code` is `RATE_LIMITED`, `retryAfterSec` is 30, and no retry is made (R6).
14. **Given** `subscribeDate` for a 4th extra date, **then** the ack `{ok:false, code:'SUBSCRIPTION_LIMIT'}` reaches `onSubscribeError` and the connection state is unchanged; **given** `connect_error` `TOO_MANY_CONNECTIONS`, **then** `blockReason` is set and no reconnect is attempted (REALTIME-Q3/Q4).
15. **Given** `applyVisitUpsert` on the gate snapshot with status `cancelled`, **then** the visit is removed from the gate lists; on the dashboard snapshot it stays (REALTIME-Q6).

## Out of scope
React components, UI toasts (callers decide), retry queues, offline persistence, feature-specific endpoints (those live in `features/*/api.ts`).

## Contract gaps
- G2 (socket handshake for locked session): Resolved: R12. On lock the server emits `session.locked` and disconnects; `server.hello` carries `locked`.
- G3 (scan token prefix): Resolved: R3. Scan sends the full `IVM1.<token>` string.
- Live keys `alertsOpen()` and `unscheduledPending(date)`: Resolved: FL1. They are defined in `queryKeys.ts` and patched by `patchAlert` / `patchUnscheduled`.
- G7 (subscribe ack shape): partly resolved. The ack's `ok` and `code` (`INVALID_DATE`, `SUBSCRIPTION_LIMIT`, `RATE_LIMITED`) are read and surfaced through `onSubscribeError` (REALTIME-Q3/Q4/Q12); the "snapshot cursor" part is still undefined and ignored.
- Resolved: REALTIME-Q1 (a locked socket stays connected in `user:{id}` only), REALTIME-Q3 (today automatic, 3 extra dates, duplicates no-op), REALTIME-Q4 (`TOO_MANY_CONNECTIONS`, `ORIGIN_NOT_ALLOWED`, subscribe `ok:false`), REALTIME-Q6 (gate rows removed on cancelled/rescheduled), REALTIME-Q8 (one chip copy set), REALTIME-Q11 (lock is Security-only), AUTH-Q11 (offline logout retried), R2 (strict bodies), R3 (`"<n>"` only), R6 (429), R8 (device id `^[A-Za-z0-9-]{8,64}$`), SCHED-Q10 (Idempotency-Key optional everywhere server-side).
- Needs another spec: the app layer (`app/SPEC.md`) must render the blocking screen for `ORIGIN_NOT_ALLOWED` and the "Too many open tabs. Close others." message.
See root §20.
