# Frontend — Root Specification (canonical)

**Status:** v1.1 (reconciled, see §21) · **Date:** 2026-12-12 · **Sources:** `requirement.md` (§2 D1–D20, §14 D21–D35 are binding; §7 screens; §8 NFRs) and `backend/SPEC.md` (canonical API contract). The frontend consumes the backend's names **exactly** (enums §4, REST §6, Socket.IO §7). If a frontend need cannot be met by the contract, it is listed in §20 and raised against `backend/SPEC.md` first. The binding resolutions F1–F7 and FL1–FL7 (frontend), L1–L5 (shared) and the backend R1–R15 that the frontend consumes (§21) override any conflicting text here or in a folder spec.

Every per-folder `SPEC.md` (D35) must conform to this file. Feature specs under `src/features/**` are written separately; they rely on the conventions in §5 verbatim.

---

## 1. Purpose

A React SPA / PWA for the Interview & Visitor Management System with two audiences on two device classes:

| Audience | Device | Shell | Primary job |
|---|---|---|---|
| Security (`security`) | Shared gate tablet/phone, Chrome/Edge, camera (N9) | `GateLayout`, route `/gate` | Scan QR / search, arrive, admit (pass #), exit, step-out, unscheduled arrival, EOD items; large touch targets (N12) |
| TA (`ta`), Admin (`admin`) | Desktop Chrome/Edge | `StaffLayout`, all other routes | Live dashboard, scheduling, coordination, reports; Admin: users, settings, audit |

The frontend holds **no business authority**: every rule (state machine, pass atomicity, RBAC, lockout) is enforced by the server (N6). The UI mirrors server-provided capabilities (`GateVisitDTO.actions`, `admitBlockedReason`) and hides what a role cannot do (cosmetic only).

## 2. Requirements traced

| Ref | How the frontend satisfies it | Where |
|---|---|---|
| N1 real-time ≤3 s | Socket.IO push applied to the query cache in ≤100 ms; 3 s polling when disconnected | §5.3, §8 |
| N2 scan→arrived ≤5 s | 1-tap arrive after scan, no extra screens, no optimistic round trips, perf marks | §13 |
| N5 / D32 / E11 paper fallback | Offline banner + block actions, no queue, no persisted mutations | §10 |
| N6 / D28 | Cookie session (no tokens in JS), 401/423 handling, 10-min gate idle lock, forced credential change, CSRF header | §9, §16 |
| N8 privacy | No PII in localStorage/SW caches/logs; phone masking; no persisted query cache | §16 |
| N9 devices | Gate = tablet/phone Chrome/Edge + camera; TA/Admin = desktop | §3, §12.7 |
| N10 / A2 IST | All display in `Asia/Kolkata`, independent of device zone | §14 |
| N12 usability | ≥48 px targets (gate primary ≥64 px), ≤2 taps, plain-language errors | §12 |
| D17 / D27 / F-T7 alerts | Toast (auto-hide) + sound once + badge for unacked; ack is shared state | §8.5 |
| D26 | CSV export via authenticated download; no client-side PII caching | `utils/` |
| D33 stack | See §3 | §3 |
| D35 | One SPEC.md per source folder, same sections | §4 |
| E4 | Gate search/results show `phoneLast4`, requirement, slot | `utils/phone.ts` |
| F-G7 | ≤2 taps after scan/search for any gate action | §13 |
| O22 | `If-Match` from `version`; `VERSION_CONFLICT` merge UX | §5.2, §15 |
| §7.1 / §7.2 | Dashboard and gate screens rendered from snapshot + events | feature specs |

## 3. Stack and decisions

| Concern | Choice (D33) | Notes |
|---|---|---|
| Build | **Vite + React 18 + TypeScript** (`strict`, `noUncheckedIndexedAccess`) | path alias `@/` → `src/` |
| Routing | **React Router v6 (data router, `createBrowserRouter`)** | lazy route chunks per feature |
| Server state | **TanStack Query v5** | single `QueryClient`, no persistence |
| UI | **Tailwind CSS + shadcn/ui** (Radix primitives, lucide icons, sonner toasts) | primitives copied into `components/ui/` |
| Forms | **React Hook Form + Zod** (`@hookform/resolvers/zod`) | Zod schemas in each feature's `schemas.ts` |
| Real-time | **socket.io-client** v4 | one socket, namespace `/live` |
| PWA | **vite-plugin-pwa** (Workbox `generateSW`, `registerType: 'prompt'`) | §11 |
| QR scanning | **`barcode-detector`** ponyfill (+ native `BarcodeDetector` when present) over `getUserMedia` | see decision FD-1 |
| Tests | Vitest, React Testing Library, MSW, Playwright, `@axe-core/playwright`, `vitest-axe` | §17 |

Decisions made by this spec ([R] unless noted; none contradicts D1–D35):

| # | Decision |
|---|---|
| FD-1 | **QR library: `barcode-detector`** (W3C Shape Detection API ponyfill backed by `zxing-wasm`). Justification: (a) actively maintained, whereas `html5-qrcode` is archived and `@zxing/browser` (zxing-js) is in maintenance mode; (b) uses the browser's **native** `BarcodeDetector` (hardware-accelerated, Chrome/Edge on Android) when available and the WASM ZXing-C++ decoder otherwise, which is the fastest path to the N2 budget on a mid-range tablet; (c) the standard API is trivially mockable in tests (§17); (d) we own a ~100-line camera layer (`getUserMedia` + `requestVideoFrameCallback`), so camera selection, torch, and pause-on-lock are fully under our control. The `.wasm` must be **self-hosted** (override `locateFile` to a same-origin asset) so the scanner never depends on a CDN and the CSP stays `connect-src 'self'`. The scanner lives in `features/gate/components/` (it is the only consumer). Fallback if the ponyfill proves unsuitable on the target tablet: `@zxing/browser` behind the same `QrScanner` props. *Verify the installed version's WASM-override API at implementation time.* |
| FD-2 | **No Redux/Zustand.** Server state = TanStack Query; the few client-global stores (session, live connection, clock offset, sound mute) are tiny `useSyncExternalStore` modules in `services/`. |
| FD-3 | **Same-origin deployment** (cookie `SameSite=Strict`). Dev: Vite proxy `/api` and `/socket.io` → backend `:3000`. Never use CORS + cookies in the browser. |
| FD-4 | **Forced credential change and the lock screen are overlays, not routes**, so the route map stays exactly as specified in §5.5. `features/auth` exports `LockScreen` (gate overlay, mounted by `GateLayout`), `ForceChangeCredential` (full-screen blocker rendered by `RequireAuth`, TA/Admin only; Security PINs are reset by Admin only) and `RequireAuth` itself; `app/guards` re-exports `RequireAuth`. There is **no `OverlayHost`**. `hooks/useAuth.ts` owns the `['auth','me']` query. (F4, FL3) |
| FD-5 | **Security's end-of-day resolution (W8, D23) is `EndOfDaySheet`, a sheet inside `/gate`, opened from the gate header** (there is no `/gate/end-of-day` route, FL4); it uses `GET /reports/eod` and `POST /gate/visits/:id/close-open` (with the `passOutcome` picker, F7). (F5) |
| FD-6 | **`networkMode: 'always'` + `retry: 0` for all mutations** so TanStack Query never pauses and silently replays a mutation after reconnect (that would be a hidden offline queue, forbidden by D32). |
| FD-7 | **Alert bell navigates, it does not host the panel**: `components/AlertBell` is shared and presentational; it sits in `StaffLayout`, its count comes from `hooks/useAlertSummary` (supplied by the layout) and a click goes to `/dashboard?panel=alerts`. The alerts panel and ack are owned by `features/coordination` (`AlertsPanel`, shown in the dashboard slot `slots.alertsPanel`); coordination does **not** export its own bell, and there is no `headerAlerts` slot. (F3, FL5) |
| FD-8 | Light theme only in MVP; tokens are CSS variables so dark mode can be added later. System font stack (no web-font CDN). |
| FD-9 | **Dashboard/coordination composition (F3):** `DashboardPage` takes a typed `slots` prop (`DashboardSlots`). `app/routes/DashboardRoute.tsx` is the **only** file that imports both `features/dashboard` and `features/coordination`. `features/coordination/index.ts` exports `AlertsPanel`, `AlertsListener` (toast + sound once), `PendingUnscheduledStrip`, `VisitRowActions` and `VisitContactNotes`. `AlertsListener` is mounted in `StaffLayout` by the app layer. Slot names: `slots.alertsPanel` (opened by `?panel=alerts`), `slots.belowCounters`, `slots.renderRowActions`, `slots.renderDrawerExtras`. (FL5) |
| FD-10 | **Live cache (F1):** canonical keys for live data are `services/queryKeys.ts` (`liveKeys.*`); `services/liveCache.ts` exports the version-guarded `patchVisitCaches(qc, visit)`, `patchPasses`, `patchAlert` and `patchUnscheduled`; `useLiveEvents` uses them and features read live data only through `liveKeys`. `useLiveEvents` lets features register `session.*` handlers and subscribe to non-today dates (≤ 3) through its options (§5.3, FL2). |

## 4. Folder map and planned files

```
frontend/
  SPEC.md                    this file
  index.html                 root HTML (lang="en", meta robots noindex, viewport w/o user-scalable=no)
  package.json  vite.config.ts  tsconfig.json  tsconfig.node.json
  tailwind.config.ts  postcss.config.js  components.json (shadcn; aliases @/components, @/components/ui, @/utils/cn, @/hooks)
  eslint.config.js  .prettierrc  vitest.config.ts  playwright.config.ts  .env.example
  public/                    static, un-hashed: manifest icons, robots.txt              → public/SPEC.md
  src/
    main.tsx                 entry: calls bootstrap(), renders <App/>                   → app/SPEC.md
    app/                     bootstrap, providers, router, routes/ (DashboardRoute.tsx), layouts, guards (`RequireAuth` re-exported from `features/auth`; `RequireRole`; `RoleHomeRedirect`), error boundary → app/SPEC.md
    features/                auth/ scheduling/ coordination/ dashboard/ gate/ reports/ admin/  (each has its own SPEC.md; each exposes an index.ts entry)
      <name>/{pages/, components/, api.ts, schemas.ts, hooks/}
    components/              ui/ (shadcn primitives) + shared composites                 → components/SPEC.md
    hooks/                   useLiveEvents, useAuth (owns ['auth','me']), useAlertSummary, useIdleLock, …  → hooks/SPEC.md
    services/                apiClient, socket, deviceId, session, queryKeys, liveCache  → services/SPEC.md
    types/                   enums.ts, api.ts, events.ts                                 → types/SPEC.md
    utils/                   time, durations, phone, csv, errorMessages, labels, cn      → utils/SPEC.md
    styles/                  globals.css, tokens.css, gate.css                           → styles/SPEC.md
    assets/                  sounds/alert.mp3, logo*.svg                                  → assets/SPEC.md
  tests/                     setup, MSW handlers, socket fake, e2e/                      → tests/SPEC.md
```

**Import layering (enforced by ESLint `boundaries`/`import/no-restricted-paths`; CI fails on violation):**

```
types  <  utils  <  services  <  hooks  <  components  <  features  <  app
```
1. A layer may import only from layers to its left. `app` may import any feature **page/component entry points** it is contracted to lazy-load (§5.5, `app/SPEC.md`).
2. **Features never import other features.** Cross-feature needs go to `components/`, `hooks/`, `services/`, `types/`, `utils/`. Composition of two features happens in the app layer: `app/routes/DashboardRoute.tsx` is the only file that imports both `features/dashboard` and `features/coordination`, wiring coordination exports into `DashboardPage` through its typed `slots` prop (`DashboardSlots`) (F3).
3. `components/` is presentational: no `apiClient` imports, no query hooks. Data is passed by props (exceptions: `OfflineBanner` → `useOnlineStatus`; `AlertBell` gets `count` by prop, sourced from `hooks/useAlertSummary` by the layout).
4. `tests/` may import everything; nothing imports `tests/`.

## 5. Contracts / interfaces (conventions every spec adopts)

### 5.1 Feature folder layout (fixed)
```
features/<name>/
  pages/       route-level components (default export, lazy-loaded by app/router.tsx)
  components/  feature-private components
  api.ts       TanStack Query hooks (useXxx / useXxxMutation) + query keys + endpoint functions
  schemas.ts   Zod schemas (form + response parsing where useful); infer TS types here only for form values
  hooks/       feature-private hooks
```
Rules: `api.ts` is the **only** file in a feature that imports `services/apiClient`. Query keys for data kept live by sockets are **not** defined in `api.ts`; they come from `services/queryKeys.ts` (§5.7). Wire DTO types come from `types/api.ts`, never redeclared. Feature-local form types are derived from Zod (`z.infer`).

### 5.2 `services/apiClient.ts` (fetch wrapper)
```ts
request<T>(method, path, opts?: {
  body?: unknown | FormData;      // JSON-encoded unless FormData (then no Content-Type, browser sets boundary)
  query?: Record<string, string|number|boolean|undefined|string[]>; // undefined dropped; arrays → comma list (backend §6.1)
  version?: number;               // → If-Match: "<version>"
  idempotencyKey?: string | true; // true → crypto.randomUUID(); → Idempotency-Key. REQUIRED by convention (F2) for visit create, import commit, invite resend and every gate action; one key per user intent, reused on retry of the same intent
  signal?: AbortSignal; timeoutMs?: number;   // default 10_000 (GET 15_000, uploads 60_000)
  responseType?: 'json' | 'blob'; // blob for CSV/XLSX downloads
  revalidate?: boolean;           // cache:'no-cache' so the browser sends If-None-Match on snapshots (304 handled transparently)
}): Promise<{ data: T; meta?: Meta; etag?: string }>
get / post / put / patch / del  → thin wrappers;  `api.get<T>(…)` returns unwrapped `data` (use `.withMeta` variant for lists)
class ApiError extends Error { status; code: ErrorCode | 'NETWORK' | 'TIMEOUT' | 'ABORTED' | 'UNKNOWN';
  message; details?; requestId?; current?; retryAfterSec? ; isRetryable }
```
`retryAfterSec` is read from `details.retryAfterSeconds` / the `Retry-After` header (`ACCOUNT_LOCKED`, `RATE_LIMITED`); `INVALID_CREDENTIALS` exposes `details.attemptsRemaining` (backend R12). Only `version` and `idempotencyKey` are request options (F2); mutations use `networkMode:'always'` and `retry:0`. Request bodies are strict (R2): they carry only documented keys, built from explicit field lists, because the server rejects unknown body keys with 422; `If-Match` is always the quoted `"<n>"` form (R3); a `429` is never retried and is not a credential failure (R6).
Headers added to **every** request: `X-Requested-With: ivm` (CSRF, backend §6.1), `X-Device-Id: <deviceId>` (from `services/deviceId.ts`; format `^[A-Za-z0-9-]{8,64}$`, a UUID fits, R8), `Accept: application/json`; `credentials: 'same-origin'`. `Content-Type: application/json` for JSON bodies. `If-Match` only when `version` is given. `Idempotency-Key` only when requested. Success unwrapping: `{data, meta}` → returns both; `204` → `data: undefined`. Errors: body `{error:{code,message,details?,requestId,current?}}` → `ApiError`; non-JSON/empty error body → `code: 'UNKNOWN'` with HTTP status. Network failure → `NETWORK`; timeout → `TIMEOUT`. Side effects: central **auth-event hook** (`apiClient.setAuthEventHandler`) is called for `401 UNAUTHENTICATED`, `423 SESSION_LOCKED`, `403 CREDENTIAL_CHANGE_REQUIRED` (never for `/auth/login`, `/auth/unlock` credential errors). Full details: `services/SPEC.md`.

### 5.3 `services/socket.ts` + `hooks/useLiveEvents.ts`
One Socket.IO connection (`io('/live', {path:'/socket.io', withCredentials:true, transports:['websocket','polling'], reconnection:true, reconnectionDelay:500, reconnectionDelayMax:3000, randomizationFactor:0.2})`). Subscribes **by date** (`subscribe {date}` / `unsubscribe {date}`, ref-counted; today's rooms are joined by the server on connect). `useLiveEvents(opts?)` is mounted **once** in the layouts. Options (FL2): `{handlers?: Partial<Record<'session.locked'|'session.revoked', fn>>, dates?: string[]}`; `handlers` lets features register `session.locked` / `session.revoked` handlers (no other event names), `dates` subscribes to non-today dates (≤ 3 extra, backend R12). Features that need other events (for example an invalidation on `passes.updated`) subscribe with `liveSocket.on(name, handler)` from `services/socket.ts`. `useLiveEvents` itself:
0. subscribes to non-today dates with an ack: today is automatic and not counted, at most 3 extra distinct dates, a duplicate is a no-op; an ack `{ok:false, code}` (`INVALID_DATE`, `SUBSCRIPTION_LIMIT`, `RATE_LIMITED`) shows a generic toast and the screen stays; `TOO_MANY_CONNECTIONS` shows "Too many open tabs. Close others." and stops retrying; `ORIGIN_NOT_ALLOWED` shows a blocking error screen (REALTIME-Q3, Q4, Q12);
1. applies `visit.upsert`, `counters.updated`, `passes.updated`, `unscheduled.upsert`, `alert.created|updated`, `settings.updated` to the query cache through `services/liveCache.ts` (`patchVisitCaches(qc, visit)`, `patchPasses`, `patchAlert`, `patchUnscheduled`) **only if the incoming `version` (or `computedAt`) is newer** than the cached entity (backend §7.4.6); a `visit.upsert` whose status is `cancelled` or `rescheduled` removes the row from every gate tab, and on the dashboard follows the status filter (`all` hides it) (REALTIME-Q6);
2. on every (re)connect, after `server.hello`: **invalidates the snapshot queries** (`GET /dashboard/snapshot` / `GET /gate/snapshot`) and buffers events that arrive while the fetch is in flight, re-applying them version-guarded afterwards;
3. **while disconnected, polls the snapshot every 3 s** (`useSnapshotRefetchInterval()` → `3000 | false`), with `If-None-Match` revalidation; polling stops on reconnect;
4. handles `session.locked` (the server then disconnects; the client reconnects only after unlock and reads `server.hello.locked`), `session.revoked`, `server.day_changed`, `server.tick` (watchdog 25 s), and tab-visible / `online` → immediate snapshot refetch.

### 5.4 `types/`
`types/enums.ts` mirrors every enum in backend §4 as `export const X = [...] as const` + `export type X = typeof X[number]` (so Zod can `z.enum(X)`); `types/api.ts` mirrors DTOs (`VisitDTO`, `GateVisitDTO` (both carry `asOf`, R11; `Visit.passOutcome` is a nullable `PassOutcome` written on exit, step-out and close-open, L1/R2; there is no `passReturned`), `PassDTO`, `PassSummary`, `Counters`, `AlertDTO` (typed `payload` per alert type, R11), `UnscheduledArrivalDTO`, `AuditFeedRow` (incl. `actorName`), snapshots, settings, error envelope, `ErrorCode`). Types are **hand-mirrored** with a drift test against `backend/src/database/schema.prisma` (F6); `types/events.ts` types the Socket.IO payloads (§7.2 of backend). Wire format is lowercase `snake_case`; no renaming or camel-casing of values.

### 5.5 Route map (React Router; guards by role)

| Path | Roles | Page (default export, lazy) | Layout | Notes |
|---|---|---|---|---|
| `/login` | public (redirect if already signed in) | `features/auth/pages/LoginPage` | `AuthLayout` | One form: username + a single "Password or PIN" field (`{username, secret}`); **no mode toggle**, no login-mode endpoint (F4, backend R12) |
| `/` | any signed-in | — | — | `RoleHomeRedirect`: security → `/gate`; ta/admin → `/dashboard` |
| `/dashboard` | ta, admin | `app/routes/DashboardRoute` (composes `features/dashboard/pages/DashboardPage` with coordination slots, F3) | `StaffLayout` | `?panel=alerts` (shows `slots.alertsPanel`, FL5), `?date=YYYY-MM-DD` (past days read-only, backend R10), filters in URL (`status`, `requirementId`, `q`) |
| `/schedule` | ta, admin | `features/scheduling/pages/SchedulePage` | `StaffLayout` | `?date=YYYY-MM-DD` (IST), `?visit=<id>` drawer |
| `/schedule/import` | ta, admin | `features/scheduling/pages/ScheduleImportPage` | `StaffLayout` | CSV/Excel preview → commit |
| `/requirements` | ta, admin | `features/scheduling/pages/RequirementsPage` | `StaffLayout` | |
| `/reports` | ta, admin | `features/reports/pages/ReportsPage` | `StaffLayout` | filters in URL; CSV export |
| `/reports/eod` | ta, admin | `features/reports/pages/EodReportPage` | `StaffLayout` | |
| `/admin/users` | admin | `features/admin/pages/UsersPage` | `StaffLayout` | |
| `/admin/settings` | admin | `features/admin/pages/SettingsPage` | `StaffLayout` | `?tab=passes`: pass unblock (F5) |
| `/admin/audit` | admin | `features/admin/pages/AuditPage` | `StaffLayout` | `?tab=tools`: visit correction, anonymise, retention run (F5) |
| `/gate` | security | `features/gate/pages/GatePage` | `GateLayout` | tabs/filters in component state (derived from the gate snapshot); Security end-of-day resolution is `EndOfDaySheet`, a **sheet inside `/gate`** opened from the gate header; there is no `/gate/end-of-day` route (FD-5, F5, FL4) |
| `*` | any | `NotFoundPage` | by role | |

Role semantics: `admin ⊇ ta` (a guard for `ta` admits `admin`); `security` is a separate branch. `/gate` is **security-only**: TA/Admin are redirected to `/dashboard` (they have read endpoints on `/gate/*` but no gate UI in the MVP). Overlays (F4), not routes: **`LockScreen`** (Security, session `locked`; exported by `features/auth`, mounted by `GateLayout`) and **`ForceChangeCredential`** (`mustChangeCredential`; **TA/Admin only**, since Security's `mustChangeCredential` is always `false`; a full-screen blocker rendered by `RequireAuth`, which lives in `features/auth` and is re-exported by `app/guards`; there is no `OverlayHost`, FL3). A signed-in user who lacks the role for a path sees an in-place `ForbiddenPage` (no redirect loop, URL unchanged).

### 5.6 `components/` (shared)
shadcn/ui primitives in `components/ui/` plus composites: `StatusBadge`, `FlagChips`, `PassCounter`, `DataTable`, `ConfirmDialog`, `ReasonDialog`, `AlertBell` (shared, presentational, mounted in `StaffLayout`: count from `hooks/useAlertSummary`, click → `/dashboard?panel=alerts`), `OfflineBanner`, `EmptyState` (+ `ErrorState`, `LiveIndicator`, `PageHeader`). Props and rules: `components/SPEC.md`.

### 5.7 Query keys and cache ownership for live data (`services/queryKeys.ts`)
Because `useLiveEvents` (shared code) must write into caches that feature `api.ts` files read, the **live-synced keys are shared constants** (canonical: `services/queryKeys.ts`, `liveKeys.*`, F1); features read live data only through `liveKeys` and must not invent alternatives:

| Key factory | Data | Written by |
|---|---|---|
| `liveKeys.dashboardSnapshot(date)` | `DashboardSnapshot` (`GET /dashboard/snapshot?date=`) | features/dashboard fetch; `useLiveEvents` patches |
| `liveKeys.gateSnapshot()` | `GateSnapshot` (`GET /gate/snapshot`) | features/gate fetch; `useLiveEvents` patches |
| `liveKeys.alertsSummary()` | `{unacked, byType}` (`GET /alerts/summary`) | `hooks/useAlertSummary`; refetched on `alert.*` |
| `liveKeys.alertsOpen()` | open `AlertDTO[]` for the alerts panel (`GET /alerts?state=open`) | features/coordination fetch; `patchAlert` on `alert.created` and `alert.updated` (FL1) |
| `liveKeys.unscheduledPending(date)` | `UnscheduledArrivalDTO[]` pending for `date` (`GET /unscheduled-arrivals?date=&status=pending_ta`; the snapshot field `unscheduledPending` has the same item type) | features/coordination fetch; `patchUnscheduled` on `unscheduled.upsert` (FL1) |
| `liveKeys.settingsPublic()` | `PublicSettings` (`GET /settings/public`: `passTotal`, `graceMinutes`, office open/close/end-of-day times and `officeDays`; **no** `idleLockMinutes`, which is environment-only and comes only from `GET /auth/me`, REALTIME-Q2) | `hooks/useLiveStatus`/layouts; patched by `settings.updated` |
| `liveKeys.scheduleDay(date)` / `liveKeys.visitsList(…)` / `liveKeys.visit(id)` | list/grouped views | **invalidated** (debounced 500 ms), not patched, on `visit.upsert` for that date; `visit(id)` is patched |

Feature-local keys use the pattern `[<feature>, <resource>, params]`. Mutations write their response DTO into the same caches via `services/liveCache.ts` (`patchVisitCaches(qc, visit)`, `patchPasses`, `patchAlert`, `patchUnscheduled`) using the same version guard as events (F1).

### 5.8 Other shared UI conventions features rely on
1. **Filters/pagination/date in the URL** (`useSearchParams`) for dashboard, schedule, reports, audit; gate filters in component state. An invalid `?date=` (not a real date, or outside the allowed range) silently falls back to today and the URL is rewritten (SCHED-Q12, REPORTING-Q4).
2. **Detail drawers** are opened by search param (`?visit=<id>`), not by route.
3. **Forms**: RHF + Zod resolver; server `VALIDATION_ERROR.details[{path,message}]` → `form.setError(path, …)`; unmapped paths → form-level `Alert`.
4. **Mutations**: `useMutation` with `networkMode:'always'`, `retry:0`; button `disabled` while `isPending` **and** when `!canMutate` (§10); idempotency key (`Idempotency-Key`) generated per user intent for visit create, import commit, invite resend and all gate actions (F2).
5. **Confirmation**: destructive/irreversible = `ConfirmDialog`; actions requiring a reason (no-show undo ≥5 chars, correction ≥10 chars, EOD close, pass block note) = `ReasonDialog`.
6. **Dates/times in UI** only via `utils/time.ts`; **phones** only via `utils/phone.ts` (MVP is India only, R9: a 10-digit mobile starting 6-9, optional `+91`, `0091` or `0` prefix, spaces and dashes stripped, sent as E.164 `+91...`; anything else is a field error; the same rule as the API); **durations** via `utils/durations.ts` (R10: finished and averaged durations are rounded to the nearest minute, `36m`, `1h 12m`, `<1m`, never seconds; live running timers keep a ticking `mm:ss` / `h:mm:ss`).

## 6. Rules (numbered, testable)

### 6.1 Architecture
- **A1** ESLint fails on any import violating §4 layering, including feature→feature.
- **A2** Only `features/*/api.ts` and `services/**` import `apiClient`; no `fetch()` call exists outside `services/apiClient.ts` (lint rule `no-restricted-globals: fetch`).
- **A3** All pages are lazy-loaded (`React.lazy`); the initial (login) bundle ≤ 200 kB gzip; the Gate route chunk ≤ 250 kB gzip excluding the scanner chunk; scanner + WASM loaded on demand.
- **A4** TypeScript `strict`; no `any` in `types/`, `services/`, `hooks/` (lint `no-explicit-any` error there).
- **A5** Every source folder has a `SPEC.md` (D35); a CI script fails if a folder with `.ts/.tsx` lacks one.

### 6.2 State management
- **S1** Server data lives only in the TanStack cache; no copying API data into `useState`/stores except for form drafts.
- **S2** Global `QueryClient` defaults: queries `staleTime 30 s`, `gcTime 5 min`, `retry` ≤2 and only for `NETWORK|TIMEOUT|5xx`, `refetchOnWindowFocus:false`, `networkMode:'always'`; mutations `retry:0`, `networkMode:'always'`. **Snapshot queries**: `staleTime: Infinity` (kept fresh by events/polling).
- **S3** The query cache is **never persisted** (no `persistQueryClient`, no IndexedDB mirror) — PII (N8).
- **S4** On sign-out, lock, or `session.revoked`: `queryClient.clear()` (sign-out/revoked) or `removeQueries` for all gate/visit data (lock). No candidate name remains in the DOM while locked.
- **S5** Mutation success writes the returned DTO into the live caches with the version guard (so the UI updates before the socket echo); the later socket event for the same version is a no-op.
- **S6** Client-global stores (`session`, `liveStatus`, `clock`, `soundPrefs`) are `useSyncExternalStore` modules; no store holds API entity data.

### 6.3 Real-time (details §8)
- **RT1** At most one Socket.IO connection exists per tab; it connects only when the session is `active` (not locked / anonymous) and disconnects on lock, logout, revoke.
- **RT2** Entity apply rule: `visit.upsert` replaces iff `incoming.version >= cached.version`; `alert.*` iff `version` newer; `counters.updated` iff `computedAt` newer; `passes.updated` always replaces `passes` and merges `changed[]` by `number`+`version`.
- **RT3** After every `connect`, a snapshot refetch is started within 100 ms of `server.hello`; events received during the fetch are re-applied afterwards.
- **RT4** When the socket state ≠ `live` for >0 s, snapshot queries refetch every **3000 ms** (±100) with `If-None-Match`; stops ≤1 s after reconnect.
- **RT5** `server.tick` absent for >25 s ⇒ forced reconnect.
- **RT6** Bursts of `visit.upsert` (e.g. an import commit) are flushed to the cache at most every 100 ms (single `setQueryData` per key per flush).
- **RT7** `server.day_changed` ⇒ update IST "today", re-subscribe, invalidate date-bound keys, show a "New day" toast.
- **RT8** `useLiveEvents` options `handlers` (`session.locked` / `session.revoked` only) and `dates` let features register session handlers and subscribe to non-today dates, at most **3** extra dates per socket (F1, FL2, backend R12); after a socket disconnect caused by `session.locked`, the client reconnects only after unlock; a socket that connects while locked gets `server.hello{locked:true}`, stays connected in its `user:{id}` room only, and is not treated as an error (REALTIME-Q1).
- **RT9** On resync after a disconnect, alerts raised while offline produce **one** summary toast "N new alerts" and the sound plays **once** (REALTIME-Q13).
- **RT10** One connection-copy set everywhere: chip "Live" / "Reconnecting…" / "Updating every 3 s" / "Offline"; staff offline banner "You are offline. Data may be out of date."; gate offline banner "Offline: use paper log." (REALTIME-Q8).

### 6.4 Auth/session (details §9)
- **AU1** No credentials or tokens are readable by JS (httpOnly cookie `ivm_sid`); nothing auth-related is stored in `localStorage`/`sessionStorage` (the only persisted values are `deviceId` and sound mute; `idleLockMinutes` is read from `GET /auth/me`, which also works while locked, so it is not cached).
- **AU2** Bootstrap calls `GET /auth/me` once (`hooks/useAuth.ts` owns `['auth','me']`); the result drives the session state machine `unknown → anonymous | active | locked | mustChangeCredential`.
- **AU3** `401 UNAUTHENTICATED` on any non-login request ⇒ clear cache, go to `/login?returnTo=<path>` with a toast "Session expired — sign in again". `returnTo` must be a same-origin relative path **allowed for the role**; else role home.
- **AU4** `423 SESSION_LOCKED`, socket `session.locked`, or `/auth/me` `locked:true` ⇒ `LockScreen` overlay (mounted by `GateLayout`); unlock via `POST /auth/unlock {secret}`; wrong PIN shows "Wrong PIN — {attemptsRemaining} attempts left" from `details.attemptsRemaining`; `423 ACCOUNT_LOCKED` shows "Locked — try again in {retryAfterSeconds}s / at HH:mm IST" from `details.retryAfterSeconds` (and `Retry-After`); when the countdown ends the keypad re-enables by itself (AUTH-Q8). A `429` on unlock is not a failed attempt and never changes `attemptsRemaining` (R6).
- **AU5** `session.revoked {reason}` ⇒ sign out immediately with a reason-specific message (`deactivated`, `admin_reset`, `role_changed` = "Your role was changed. Please sign in again", `superseded` = "Signed in on another device", else generic).
- **AU6** Gate idle auto-lock: Security session locks after **10 min** of no user interaction (value from `idleLockMinutes` of login / `GET /auth/me`, default 10). The client idle timer calls `POST /auth/lock` when it fires; sends `POST /auth/activity` on interaction at most once per 60 s. The lock exists for Security only; TA/Admin sessions have no lock (REALTIME-Q11).
- **AU7** `403 CREDENTIAL_CHANGE_REQUIRED` or `user.mustChangeCredential` ⇒ non-dismissible `ForceChangeCredential` full-screen blocker rendered by `RequireAuth` (**TA/Admin only**, new password 10-128 characters with at least one non-space character, never trimmed (AUTH-Q12); on success the UI says "Other devices were signed out", because changing a credential revokes the user's other sessions and keeps the current one (AUTH-Q2); Security accounts never get this overlay and cannot change their own PIN, Admin resets it).
- **AU8** Role guards are UX only; the UI never assumes server acceptance (handle `403 FORBIDDEN` anywhere).
- **AU9** Cross-tab: logout/lock in one tab is mirrored to the others within 1 s (`BroadcastChannel('ivm-session')`, fallback `storage` event).
- **AU10** Logout while offline: the client clears local state, caches and socket at once and retries the server logout once when connectivity returns (`services/session.ts`, AUTH-Q11). The server session still ends by TTL and Security's idle lock covers a shared tablet (accepted risk).

### 6.5 Offline (D32; details §10)
- **OF1** `useOnlineStatus()` reports `online | degraded | offline`; `offline` ⇒ `OfflineBanner` visible and `canMutate=false`.
- **OF2** Gate copy: **"Offline: use paper log."**; staff copy: **"You are offline. Data may be out of date."** (the single copy set, REALTIME-Q8; no other offline wording). Banner is persistent, `role="alert"`, not dismissible while offline.
- **OF3** While offline all mutation controls (arrive/admit/exit/step-out/…, schedule edits, ack, ready, no-show) are `disabled` with an explanatory `aria-describedby`; scanner paused.
- **OF4** There is no offline queue: no mutation is stored, retried, or replayed after reconnect (FD-6, S3).
- **OF5** The service worker never serves API or socket traffic from cache (§11).

### 6.6 PWA (details §11)
- **PW1** Installable (manifest + SW + HTTPS); Lighthouse PWA "installable" check passes.
- **PW2** Precache = app shell only (HTML/JS/CSS/icons/sound); `/api/**` and `/socket.io/**` are never cached (`navigateFallbackDenylist`, no `runtimeCaching` for them).
- **PW3** `registerType:'prompt'`; an available update is applied at next lock (gate) or next sign-in (staff) or on user tap; never mid-action.

### 6.7 Accessibility and touch (details §12)
- **AC1** WCAG 2.1 AA: contrast ≥4.5:1 (text) / 3:1 (UI), full keyboard operation on staff pages, visible focus, semantic landmarks, labelled controls; axe reports 0 serious/critical violations on every route (CI).
- **AC2** Status is never conveyed by colour alone (icon + text via `StatusBadge`/`FlagChips`).
- **AC3** Gate (`.gate-ui` scope): every interactive target ≥ **48×48 px**, primary actions (Scan, Mark arrived, Admit, Exit) ≥ **64 px** tall, spacing ≥ 8 px, base font ≥ 18 px, list rows ≥ 72 px; `touch-action: manipulation`; no hover-only affordances.
- **AC4** Alerts are announced via an `aria-live` region (`polite`; `assertive` for severity `critical`); sound is never the only signal.
- **AC5** Respect `prefers-reduced-motion`; viewport allows pinch zoom.

### 6.8 Performance (details §13)
- **PF1** Scan→card ≤ **1.5 s** p95 and tap→arrived-confirmed ≤ **1.0 s** p95 on a mid-range tablet (system share of N2 ≤ 2.5 s of the 5 s budget).
- **PF2** Event received → DOM updated ≤ **100 ms** (excluding the RT6 flush window).
- **PF3** Dashboard with 300 visits: initial render ≤ 1.5 s on a 4-year-old laptop; a single `visit.upsert` re-renders only the affected row (memoised rows keyed by `id`).

### 6.9 Time (details §14)
- **T1** All user-visible times/dates are formatted with `timeZone:'Asia/Kolkata'`, 24-hour `HH:mm`, `en-IN`; no code uses the browser's local zone or `toLocaleString()` without an explicit zone (lint rule + test run under `TZ=UTC` and `TZ=America/Los_Angeles`).
- **T2** `visitDate`/`date` params are IST `YYYY-MM-DD` strings, handled as strings (never `new Date('YYYY-MM-DD')`).
- **T3** "Now" is `Date.now() + serverOffset` where the offset comes from `server.hello.serverTime`/`server.tick`/snapshot `serverTime` (clock-skew safe).

### 6.10 Error handling UX (details §15)
- **ER1** Every `ApiError` is rendered through `describeApiError()` (`utils/errorMessages.ts`): human message + severity + suggested action; `requestId` shown in a "Details" affordance for 5xx/unknown.
- **ER2** `VERSION_CONFLICT` never silently overwrites: show the conflict dialog with the server's `current` copy (§15).
- **ER3** Network/timeout errors on mutations say the action **may not have been recorded** and instruct to check the list before retrying (idempotency key reused if the user retries the same intent).
- **ER4** A route-level `ErrorBoundary` catches render errors with a "Reload" action and never shows stack traces.

### 6.11 Security and privacy
- **SP1** CSRF header `X-Requested-With: ivm` on every request; same-origin only.
- **SP2** No PII in `localStorage`, `sessionStorage`, IndexedDB, SW caches, URLs, `console` output, or analytics. URL params may contain only ids, dates, enum filters; a free-text `q` filter may appear in URL only on staff pages and is stripped from CSV-export audit metadata by the server (D26).
- **SP3** Candidate phone shown as last 4 digits wherever the backend provides only `phoneLast4` (E4); full phone shown only in TA/Admin views where `VisitDTO.candidate.phone` is provided; never rendered at the gate except Security's own unscheduled-arrival entry.
- **SP4** Recommended CSP (set by the host): `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss:; worker-src 'self'; media-src 'self'`; WASM needs `script-src 'self' 'wasm-unsafe-eval'`.
- **SP5** `deviceId` is an opaque random UUID — not derived from hardware; stored in `localStorage` key `ivm.deviceId`; never cleared on logout.

## 7. Dependencies

Runtime: `react`, `react-dom`, `react-router-dom`, `@tanstack/react-query`, `tailwindcss`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, Radix primitives (via shadcn), `sonner`, `react-hook-form`, `zod`, `@hookform/resolvers`, `socket.io-client`, `barcode-detector`, `react-day-picker` (shadcn calendar). Dev: `vite`, `@vitejs/plugin-react`, `vite-plugin-pwa`, `vitest`, `@testing-library/*`, `msw`, `jsdom`, `@playwright/test`, `@axe-core/playwright`, `vitest-axe`, `eslint` + `eslint-plugin-boundaries`, `prettier`, `@vite-pwa/assets-generator`. External: backend `/api/v1` and `/socket.io` (`/live`) per `backend/SPEC.md`; same-origin host.

## 8. Real-time strategy (expanded)

1. **Single source of truth per screen = a snapshot query + live patches.** Dashboard: `GET /dashboard/snapshot?date=` (the dashboard table never lists walk-in visits, `source=unscheduled`; the pass pill and alerts panel show only for today, REPORTING-Q10/Q11) (visits, counters, passes, alerts, `unscheduledPending: UnscheduledArrivalDTO[]`, settings; works for any date, past days are read-only and include cancelled and rescheduled visits, backend R10). Gate: `GET /gate/snapshot` (passes, visits, unscheduledPending, settings). Tabs, queues and filters are **selectors over the snapshot** (the gate never calls `GET /gate/visits?tab=`) (ready queue = `ready && status==='arrived_waiting'` ordered `readyAt` asc then `slotStart` asc per W4.2; expected-next-hour derived from `now`, including late not-yet-arrived visits, backend R10).
2. **Apply pipeline:** socket event → `types/events.ts` parse → `services/liveCache.ts` version-guarded patchers (`patchVisitCaches(qc, visit)`, `patchPasses`, `patchAlert`, `patchUnscheduled`; counters via the same module) → batched `setQueryData` (RT6). Patchers are unit-tested against ordering/duplicate/out-of-order events.
3. **Connection state machine** (`services/socket.ts`): `idle → connecting → live → reconnecting → offline`. `live` after `server.hello`. `reconnecting` immediately on disconnect; `offline` if not `live` for ≥3 s (backend §7.4.1) or `navigator.onLine===false`.
4. **Resync** per backend §7.4: snapshot on each (re)connect; 3 s ETag polling while not live; refetch on `visibilitychange→visible` and `online`; watchdog on `server.tick`.
5. **Alerts (D17, D27, S9):** on `alert.created` → `AlertsListener` (exported by `features/coordination`, mounted in `StaffLayout` by the app layer): toast (auto-hide 8 s, action "View" → `/dashboard?panel=alerts`), sound **once** per alert id (`useAlertSound`, dedupe set; never per alert for alerts discovered via snapshot/reconnect; instead, after a resync, alerts raised while offline give **one** summary toast "N new alerts" and the sound once, REALTIME-Q13), debounced (300 ms) refetch of `liveKeys.alertsSummary()` (read by `hooks/useAlertSummary` for the shared `AlertBell`); the badge shows `unacked` (acked-by-anyone is shared state via `alert.updated`; `visit_arrived` has `requiresAck=false` and is excluded from the badge by the server count; the alerts panel still offers an Acknowledge button on it and it auto-resolves when that visit is admitted or exits, COORD-Q16).
6. **Clock:** `server.tick` every 10 s refreshes the offset; `useNow()` ticks 1 s on the gate and 15 s on staff pages for waits/late countdowns; live durations render from the DTO's own `asOf` (server time, backend R11) plus `useNow`: `dto seconds + (now − asOf)` (F6).
7. **Other dates (schedule page, dashboard past days):** `subscribe {date}` for the viewed date (≤ 3 extra dates); unsubscribe on leave/change.

## 9. Auth/session handling (expanded)

State machine (`services/session.ts`): `unknown` →(`/auth/me`)→ `anonymous` | `active` | `locked` | `credentialChange`. Transitions: login OK → `active` (or `credentialChange`); `session.locked`/423 → `locked`; unlock OK → `active` (reconnect socket, refetch snapshot); logout/401/revoked → `anonymous` (+cache clear, socket disconnect, BroadcastChannel notify).

| Trigger | UI result |
|---|---|
| `401 UNAUTHENTICATED` (not on `/auth/login`) | toast + `/login?returnTo` |
| `401 INVALID_CREDENTIALS` (`details.attemptsRemaining`) | inline "Wrong username or password/PIN" (identical for unknown user) + "{n} attempts left" when `attemptsRemaining` is present |
| `423 ACCOUNT_LOCKED` (`details.retryAfterSeconds`, `Retry-After`) | inline "Too many attempts. Try again in {m} min" / at HH:mm IST computed from `retryAfterSeconds` |
| `403 ACCOUNT_DEACTIVATED` | inline "Account disabled — contact Admin" |
| `423 SESSION_LOCKED` / `session.locked` / `/auth/me` `locked:true` | `LockScreen` overlay (mounted by `GateLayout`), query data purged, socket off (the server already disconnected it; reconnect only after unlock) |
| `session.revoked` | sign-out + message by reason |
| `403 CREDENTIAL_CHANGE_REQUIRED` (TA/Admin) | `ForceChangeCredential` full-screen blocker rendered by `RequireAuth` |
| `429 RATE_LIMITED` | toast "Too many requests — wait {Retry-After}s"; never a failed credential attempt (R6) |
| Logout while offline | local state cleared at once; server logout retried once when online (AUTH-Q11) |

Login has a single "Password or PIN" field; the UI never asks the user for an account type and never calls a login-mode endpoint (none exists, to prevent user enumeration). Gate shift change (E15/S10): LockScreen has **Switch user** (→ `POST /auth/logout` then `/login`); a new login on the same `deviceId` supersedes the previous session server-side. TA/Admin session 8 h absolute; Security 12 h absolute + 10 min idle lock (S11). No "remember me".

## 10. Offline behaviour (D32, N5)

Signals: `navigator.onLine`, socket state (§8.3), last snapshot-poll result. `offline` = `navigator.onLine===false` **or** (socket not `live` for ≥3 s **and** the last poll failed with `NETWORK|TIMEOUT`). `degraded` = socket not live but polls succeed (chip "Updating every 3 s", no banner, actions stay enabled; the connection chip copy is Live / Reconnecting… / Updating every 3 s / Offline, REALTIME-Q8). Effects of `offline`: banner (§6.5 OF2), mutations disabled, scanner paused, lists remain visible from memory but badged "Last updated HH:mm:ss IST". On recovery: banner clears, snapshot refetch, and at the gate an info bar (dismissible) says "Back online — back-enter paper-log entries using their actual times" (uses the backend's `occurredAt` back-entry, S12; the control itself belongs to the gate feature). No `localStorage` queue, no Background Sync, no retries of past mutations (OF4).

## 11. PWA scope

`vite-plugin-pwa` (`generateSW`), `registerType:'prompt'`, `cleanupOutdatedCaches:true`, `clientsClaim:false`, `skipWaiting:false`. **Precache:** `index.html`, hashed JS/CSS, icons, `logo*.svg`, `alert.mp3`. **Runtime cache:** hashed same-origin `.wasm` (`CacheFirst`, max 2 entries) only. **Never cached:** `/api/**`, `/socket.io/**`, anything with `Set-Cookie`. `navigateFallback:'/index.html'` with denylist `[/^\/api\//, /^\/socket\.io\//]`. Manifest: `name` "Interview & Visitor Management", `short_name` "IVM", `display:'standalone'`, `start_url:'/?source=pwa'` (role redirect), `scope:'/'`, `theme_color`/`background_color` tokens, icons 192/512/maskable-512, no `orientation` lock. Update flow: SW `needRefresh` → store flag → toast "Update ready"; auto-applied when the gate locks / staff sign in. Offline = shell loads and shows the banner; nothing else (D32). Details: `public/SPEC.md`, `app/SPEC.md` (`pwa.ts`).

## 12. Accessibility and large touch targets (N12)

12.1 Gate scope class `.gate-ui` (set by `GateLayout`) switches tokens: root font 18 px, `--touch-min:48px`, `--touch-primary:64px`, `--row-min:72px`. Tailwind utilities `min-h-touch`, `min-h-touch-lg`, `min-h-row`. 12.2 Gate primary flow after scan (the scan sends the **full decoded string `IVM1.<token>`**; on `QR_WRONG_DATE` / `QR_INVALIDATED` / `QR_CANCELLED` the unscheduled-arrival form is prefilled from `error.details` `{visitId, candidateName, visitDate, slotStart, phoneLast4}` with `suspectedVisitId`, F7): card shows name, slot, requirement, status, `phoneLast4` + **one** primary button chosen from `GateVisitDTO.actions` (Mark arrived / Admit); **exit, step-out and EOD close-open use the `passOutcome` picker** (returned / not returned / lost; no default; required on exit and step-out, and on close-open only for an `inside` visit, since a `stepped_out` visit keeps the outcome recorded at step-out; F7, backend R2/T14, L1); admit shows pass picker (grid of free pass numbers, buttons ≥56 px; blocked/in-use numbers disabled with reason). 12.3 Disabled admit shows the server reason (`admitBlockedReason`: `not_ready` → "Waiting for TA to mark Ready"; `pool_full` → "0 of N passes free"). 12.4 Text sizes ≥16 px staff, ≥18 px gate; error text adjacent to the control and in an `aria-live` region. 12.5 Focus: dialogs trap/restore focus (Radix); toasts never steal focus. 12.6 Full-screen lock overlay uses `role="dialog" aria-modal`, PIN pad buttons ≥64 px, physical keyboard digits accepted.

## 13. Performance budgets and N2

| Budget | Target |
|---|---|
| Scan decode (frame → payload) | ≤ 700 ms p95 |
| `POST /gate/scan` → candidate card | ≤ 800 ms p95 (network+server) → card ≤ 1.5 s from detection |
| Tap "Mark arrived" → confirmed (response applied) | ≤ 1.0 s p95; no optimistic status guess |
| N2 total (system share) | ≤ 2.5 s, leaving ≥2.5 s human time of the 5 s budget |
| Event → DOM | ≤ 100 ms; N1 end-to-end ≤ 3 s (server ≤1 s, network ≤1 s) |
| Gate cold start from installed PWA | interactive ≤ 2.5 s on mid-range tablet over Wi-Fi |
| Login chunk / Gate chunk | ≤200 kB / ≤250 kB gzip (scanner+WASM separate, prefetched on gate idle) |

Instrumentation: `performance.mark('ivm:scan-detected')` → `performance.measure('ivm:scan-to-card')`, `'ivm:arrive-tap'` → `'ivm:arrive-confirmed'`; read by Playwright (`tests/e2e`) which asserts the PF1 thresholds against a local backend. Tactics: keep camera stream warm while the gate tab is active (stopped on lock/offline); dedupe repeat decodes for 3 s; debounce search 250 ms; prefetch `/gate/snapshot` after login; `React.memo` rows.

## 14. IST display (N10)
Formatting only through `utils/time.ts` (`Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',…})`): `formatTime` → `10:30`, `formatDate` → `Sat 12 Dec`, `formatDateTime` → `12 Dec, 10:30`, `formatIsoDate`. Inputs: date pickers produce `YYYY-MM-DD`; time inputs `HH:mm`; combined to `YYYY-MM-DDTHH:mm:00+05:30` for requests (IST has no DST, fixed offset is safe). Backend returns `+05:30`; `new Date(iso)` is used only to compute epoch. Never display relative text older than 1 day ("3 min ago" ok within the day). "Today" = IST date of the server-adjusted clock. The browser zone is irrelevant and tested (§17).

## 15. Error-handling UX

| Code (HTTP) | UX |
|---|---|
| `VERSION_CONFLICT` (412) | Dialog "This record was changed by someone else." Shows who/when from `current` where available; actions: **Reload latest** (replace cache with `current`, keep the user's unsaved form values as a diff the user can re-apply) / **Cancel**. Never auto-retry. Gate transitions (no `If-Match` normally) refetch silently and show "Already updated". |
| `PRECONDITION_REQUIRED` (428) | Programming error: generic toast + `console.error` (no PII); test must ensure all edit mutations pass `version`. |
| `VALIDATION_ERROR` (422) | Field errors via RHF `setError`; summary alert for unmapped paths. |
| `INVALID_TRANSITION` (409) | Refetch the entity; toast "Already <status>" using `details.status`; gate treats `arrive` on `arrived_waiting` as success-already. |
| `NOT_READY_TO_ADMIT`, `POOL_FULL` (`details.free,total`), `PASS_IN_USE`, `PASS_BLOCKED`, `PASS_INVALID` | Inline on admit sheet, plain language; refresh pass summary; keep sheet open to choose another pass. |
| `QR_UNKNOWN`; `QR_WRONG_DATE` (valid, for another date); `QR_CANCELLED` (the visit was cancelled); `QR_INVALIDATED` (`details.reason` is `rescheduled` only; the QR of an anonymised visit scans as `QR_UNKNOWN`, GATE-Q3). The last three carry `details:{visitId, candidateName, visitDate, slotStart, phoneLast4}` (L3, R3) | Full-card message (`QR_WRONG_DATE` "Scheduled for 14 Dec", `QR_CANCELLED` "Invite cancelled", `QR_INVALIDATED` "Invite replaced" (rescheduled), `QR_UNKNOWN` "QR not recognised") + **Record unscheduled arrival** button when `details.canRecordUnscheduled`; the unscheduled form is **prefilled from `error.details`** (name, `phoneLast4` hint, `suspectedVisitId`) (F7). |
| `INVALID_CREDENTIALS` (`details.attemptsRemaining`), `ACCOUNT_LOCKED` (`details.retryAfterSeconds`) | Login / unlock inline messages, §9. |
| `INVALID_TRANSITION` with `details.reason="ACTIVE_VISITS"` (admin anonymise) | Inline in the anonymise dialog: "Candidate has live or future visits." |
| `IMPORT_HAS_ERRORS` (409, `details.invalidRows`) | Import page: commit blocked; offer "Skip invalid rows" (`skipInvalid=true`) or fix the file; discard via `DELETE /imports/visits/:batchId`. |
| `VISIT_NOT_TODAY`, `BACKDATE_INVALID`, `SLOT_NOT_EARLIER`, `VISIT_DATE_INVALID` | Inline form/sheet message. |
| `DUPLICATE_VISIT` (`details.existingVisitId`), `ALREADY_SCHEDULED_TODAY` (`details.visitId`) | Message + link/button to open the existing visit (staff) or to arrive it (gate). |
| `IDEMPOTENCY_IN_PROGRESS` (409) | Disable the button, show "Still processing…", re-check entity after 2 s. `IDEMPOTENCY_KEY_REUSED` (422): programming error toast. |
| `FORBIDDEN` (403) | In-place `ForbiddenPage`/toast; session unaffected. |
| `NOT_FOUND` (404) | EmptyState "No longer exists"; drawers close. |
| `IMPORT_EXPIRED` (410), `IMPORT_INVALID` | Banner on import page with "Upload again". |
| `RATE_LIMITED` (429) | toast with `Retry-After`; button disabled for that time. |
| `NETWORK` / `TIMEOUT` | Banner/toast per ER3; offline state may follow (§10). |
| `INTERNAL_ERROR` / `SERVICE_UNAVAILABLE` (5xx) | "Something went wrong" + `requestId` + Retry (queries). |

## 16. Edge cases (cross-cutting)

1. Camera permission denied / no camera / insecure origin ⇒ scanner shows instructions and keeps **search** fully usable (E3).
2. Same QR scanned twice quickly ⇒ 3 s decode dedupe; second `arrive` → `INVALID_TRANSITION` treated as "already arrived".
3. Two guards act on the same visit ⇒ loser sees "Already updated" and the list refreshes via event.
4. Gate screen open across IST midnight ⇒ `server.day_changed` re-bootstraps data.
5. Admin lowers N below in-use count (E8) ⇒ PassCounter shows `free 0 of N`, in-use > N displayed honestly (`inUse` may exceed `total`).
6. Tab sleeps/device wakes ⇒ visibility/online refetch + reconnect; if session expired meanwhile ⇒ 401 path.
7. Clock skew on the tablet ⇒ server offset (T3); lateness displays use server-adjusted now.
8. Two TA editing one visit ⇒ `VERSION_CONFLICT` flow; ack race ⇒ ack idempotent, UI shows "Acknowledged by X".
9. Import of 500 rows ⇒ virtualisation not required; preview table paginated 50/page.
10. SW update while a gate action is in flight ⇒ never reload mid-action (PW3).
11. `idleLock` timer must not fire while a mutation is in flight; interaction includes scanner decode and PIN keypad taps.
12. Back-entered events (`backEntered=true`) are flagged with a chip everywhere a visit is shown (`FlagChips`).

## 17. Testing strategy

| Level | Tooling | Scope |
|---|---|---|
| Unit | Vitest (jsdom), `TZ` matrix `UTC` + `America/Los_Angeles` | `utils/*` (IST, durations, phone, CSV), `services/liveCache` patchers (out-of-order/duplicate), `apiClient` (headers, unwrapping, errors, timeouts), `session` state machine, `deviceId`, `types/enums` drift test vs `backend/src/database/schema.prisma` enums (skipped if file absent) |
| Component | RTL + `vitest-axe` | shared components (all states), guards, layouts, LockScreen/Offline flows, forms with Zod |
| Integration | RTL + **MSW** (REST contract handlers in `tests/mocks/handlers/**`) + fake socket | feature pages with realistic snapshots; live patching; reconnect → snapshot refetch; 3 s polling (fake timers); idle lock; 401/423/revoked flows; VERSION_CONFLICT dialog |
| E2E | **Playwright** (Chromium; Edge channel nightly), projects `gate-tablet` (touch, 1280×800) and `staff-desktop` (1440×900), against real backend via compose | Flow A scan→arrive→ready→admit→exit; Flow B late→no-show→pull-forward (the late flag is set by a SQL helper in PR runs; the real late-check variant is `@slow`, runs nightly against a production-like backend with grace 0 and is not part of the PR suite, FL7); lock/unlock; offline banner (`context.setOffline`); camera tests (below); axe on each route; N2/PF1 timing asserts |
| Camera | Primary: `addInitScript` stubs `navigator.mediaDevices.getUserMedia` (canvas stream) and `BarcodeDetector` (returns `window.__qr`). Smoke: Chromium flags `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-video-capture=<fixture.y4m>` with a static QR that decodes to `IVM1.E2E-UNKNOWN` ⇒ asserts the real decoder pipeline reaches the server (`QR_UNKNOWN`) | |

CI order: lint (+ boundaries) → typecheck → unit/component/integration → build → e2e. Coverage gates: `utils`+`services` ≥90 %, `hooks` ≥85 %, `components` ≥80 %, overall ≥80 %. Details: `tests/SPEC.md`.

## 18. Acceptance criteria (system level)

1. **Given** a Security user on the gate tablet, **when** the QR of today's `scheduled` visit is scanned, **then** the candidate card appears ≤1.5 s and one tap on "Mark arrived" sets `arrived_waiting` ≤1.0 s later, and a TA dashboard open on another device shows it ≤3 s.
2. **Given** a TA marks a waiting candidate Ready and passes are free, **when** Security taps Admit and picks pass 4, **then** status is `inside` with pass #4 and PassCounter updates on both screens without refresh.
3. **Given** the socket drops, **when** 3 s pass, **then** the gate shows "Offline: use paper log." (if polls also fail) or the chip "Updating every 3 s" (polls succeed), polling runs every 3 s, and on reconnect a snapshot refetch replaces state.
4. **Given** the gate is idle for 10 min, **when** the timer fires, **then** `POST /auth/lock` is sent, the LockScreen covers the UI, no candidate name is in the DOM, and the correct PIN restores the gate and re-subscribes.
5. **Given** a stale `If-Match`, **when** a TA saves a visit edit, **then** the conflict dialog shows with the server's current values and nothing is overwritten.
6. **Given** a TA is signed in, **when** they open `/admin/users`, **then** a `ForbiddenPage` renders; **given** Security opens `/dashboard`, **then** they are redirected to `/gate`.
7. **Given** any screen, **when** the device zone is not IST, **then** every displayed time still matches the backend's `+05:30` values.

## 19. Out of scope
Offline sync/queue (D32); SMS/WhatsApp; interviewer UI; i18n beyond English (A6); dark mode; charts/trend analytics (later phases); telemetry/analytics SDKs; native wrappers; ID scanning (O4); screen wake-lock/kiosk lockdown (device/MDM setting); visit-detail routes (drawers only).

## 20. Contract gaps (backend or cross-spec items to confirm)

Closed items (G1 live-duration `asOf`, G2 locked-socket behaviour, G3 scan token format, G4 DTO type mirroring, G5 E2E `qrToken`/Late (FL7), G6 `idleLockMinutes` while locked, and the live-key (FL1), `useLiveEvents` options (FL2), composition, overlay (F3, FL3) and slot (FL5) parts of G8) were removed; see the reconciliation log in §21. Still open:

| # | Gap | Frontend stance |
|---|---|---|
| G7 | `subscribe {date}` "ack returns snapshot cursor" shape unspecified (backend §7.1); the ack's `ok` / `code` are now defined (REALTIME-Q3/Q4: `INVALID_DATE`, `SUBSCRIPTION_LIMIT`, `RATE_LIMITED`) | Client reads `ok` / `code` only, ignores any cursor and uses the REST snapshot. |
| G8 | Cross-spec (narrowed): `types/events.ts` and `hooks/useLiveStatus.ts` are additions/assumptions of this spec that feature and `hooks/` specs must honour | Flagged to feature spec authors. |

## 21. Reconciliation log (2026-12-12)

Binding resolutions F1–F7 and FL1–FL7 (frontend), L1–L5 (shared) plus the backend resolutions R1–R15 that the frontend consumes. They override conflicting text in this file and in any folder spec.

| Id | What changed | Sections touched |
|---|---|---|
| F1 Live cache | Canonical live keys are `services/queryKeys.ts` (`liveKeys.*`); `services/liveCache.ts` exports version-guarded `patchVisitCaches(qc, visit)`, `patchPasses`, `patchAlert`, `patchUnscheduled`; `useLiveEvents` uses them, lets features register `session.*` handlers and subscribe to non-today dates (≤ 3); features read live data only through `liveKeys` | §3 (FD-10), §5.3, §5.7, §6.3 (RT8), §8 |
| F2 apiClient | Options are `version` (→ If-Match) and `idempotencyKey` (→ Idempotency-Key); keys for visit create, import commit, invite resend, all gate actions; mutations `networkMode:'always'`, `retry:0` | §5.2, §5.8 |
| F3 Composition | `DashboardPage` takes typed `slots` (`DashboardSlots`); `app/routes/DashboardRoute.tsx` is the only file importing both dashboard and coordination; `features/coordination/index.ts` exports `AlertsPanel`, `AlertsListener`, `PendingUnscheduledStrip`, `VisitRowActions`, `VisitContactNotes`; shared presentational `components/AlertBell` fed by `hooks/useAlertSummary` (click → `/dashboard?panel=alerts`), no coordination bell; `AlertsListener` mounted in `StaffLayout` | §3 (FD-7, FD-9), §4, §5.5, §5.6, §8 |
| F4 Auth UI | `features/auth` exports `LockScreen` (gate overlay mounted by `GateLayout`) and `ForceChangeCredential` (full-screen blocker rendered by `RequireAuth`, TA/Admin only); login has one "Password or PIN" field; `hooks/useAuth.ts` owns `['auth','me']` | §3 (FD-4), §4, §5.5, §6.4 (AU2, AU4, AU7), §9 |
| F5 Route extras | `/admin/audit?tab=tools` (visit correction, anonymise, retention run); `/admin/settings?tab=passes` (pass unblock); Security EOD resolution is a sheet inside `/gate` | §3 (FD-5), §5.5 |
| F6 Time and types | Durations render from DTO `asOf` + `useNow`; types hand-mirrored with a drift test against `schema.prisma`; QR library `barcode-detector` (fallback `@zxing/browser`) | §3 (FD-1), §5.4, §8, §17 |
| F7 Gate flows | Exit, step-out and close-open use the `passOutcome` picker; scan sends the full `IVM1.` string; on QR error the unscheduled form is prefilled from `error.details` | §12, §15 |
| R2 | `passOutcome: returned\|not_returned\|lost` replaces `passReturned` | §5.4, §12 |
| R3 | Scan accepts `IVM1.<token>`; `QR_*` errors carry `details:{visitId, candidateName, visitDate, slotStart, phoneLast4}` | §12, §15 |
| R10 | Dashboard snapshot works for any date (read-only past days); gate tabs derived from the gate snapshot; `unscheduledPending` is `UnscheduledArrivalDTO[]` | §5.5, §8 |
| R11 | `asOf` on DTOs with live durations; typed `AlertDTO.payload`; `AuditFeedRow.actorName` | §5.4, §8 |
| R12 | Login `{username, secret}`, no mode toggle; `attemptsRemaining` / `retryAfterSeconds`; `/auth/me` returns `idleLockMinutes` and works while locked; client idle timer calls `POST /auth/lock`; socket lock = `session.locked` + disconnect, `server.hello.locked`; Security cannot change own PIN | §5.2, §5.3, §5.5, §6.4, §9 |
| R15 | E2E reads `qrToken` via a SQL helper with grace 0 and 7 office days (closes G5) | §17 |
| L1 Pass outcome on Visit | `Visit.passOutcome` (nullable `PassOutcome`) replaces `passReturned` everywhere; written by the gate on exit, step-out and close-open; required on exit and step-out and on close-open of an `inside` visit (omitted for `stepped_out`), no default; the frontend's picker has no preselected value | §5.4, §12 |
| L2 DTO name | The DTO is `UnscheduledArrivalDTO`, never `UnscheduledDTO` | §5.4, §8 |
| L3 QR error codes | `QR_CANCELLED` (visit cancelled), `QR_INVALIDATED` (`details.reason` is `rescheduled` only; an anonymised visit has no token, so its QR scans as `QR_UNKNOWN`, GATE-Q3), `QR_WRONG_DATE` (valid, other date); all carry the R3 details | §12, §15 |
| L4 Credential fields | Login `{username, secret}`, unlock `{secret}`, change-credential `{currentSecret, newSecret}`; no body uses `credential` | §5.5, §6.4 (AU4) |
| L5 Template placeholders | One set for all templates: `{{candidateName}} {{date}} {{time}} {{officeName}} {{officeAddress}} {{requirementTitle}} {{reportingInstructions}} {{qrImage}} {{privacyNotice}}`; cancellation may use any except `{{qrImage}}`; `{{privacyNotice}}` is required in the invite body; replaces the `{{visitDate}}`/`{{slotStart}}` names of R8 (admin template editor) | `features/admin` |
| PD (2026-12-13) Product decisions applied | `product-decisions.md` accepted. Applied here: R2 strict bodies and R3 `"<n>"` (§5.2), R6 429 (§5.2, AU4), R8 device id format (§5.2), R9 India-only phone and R10 duration format with the PM ruling that running timers keep `mm:ss` (§5.8), SCHED-Q12 / REPORTING-Q4 bad `?date=` falls back to today (§5.8), REALTIME-Q1/Q2/Q3/Q4/Q6/Q8/Q12/Q13 (§5.3, §5.7, RT8-RT10, OF2, §10, §15, G7), GATE-Q3 (§15, L3), AUTH-Q2/Q8/Q11/Q12 (AU4, AU7, AU10), REALTIME-Q11 (AU6), COORD-Q16 (§8.5). Resolved: product decisions listed above; per-folder specs carry their own "Resolved:" lines | §5.2, §5.3, §5.7, §5.8, §6.3, §6.4, §6.5, §10, §15, §20 |
| FL1 Live keys | §5.7 lists `liveKeys.alertsOpen()` and `liveKeys.unscheduledPending(date)` alongside the existing keys | §5.7 |
| FL2 `useLiveEvents` options | `{handlers?: Partial<Record<'session.locked'\|'session.revoked', fn>>, dates?: string[] (≤3 extra)}` | §5.3, §3 (FD-10), `hooks/` |
| FL3 Overlays | No `OverlayHost`: `GateLayout` mounts `LockScreen`; `RequireAuth` lives in `features/auth`, is re-exported by `app/guards`, and renders `ForceChangeCredential` | §3 (FD-4), §4, §5.5, `app/` |
| FL4 Gate end of day | No `/gate/end-of-day` route; `EndOfDaySheet` opens from the gate header | §3 (FD-5), §5.5 |
| FL5 Dashboard slots | The slot is `slots.alertsPanel`, opened by `?panel=alerts`; the shared `AlertBell` sits in `StaffLayout`; no `headerAlerts` | §3 (FD-7, FD-9), §5.5, §5.6 |
| FL6 Login redirect | The login redirect param is `returnTo` | §6.4 (AU3), §9 |
| FL7 Late-check e2e | The late-check e2e is `@slow`, runs nightly against a production-like backend (`NODE_ENV` not `test`) with grace 0, and is not part of the PR suite | §17 |
