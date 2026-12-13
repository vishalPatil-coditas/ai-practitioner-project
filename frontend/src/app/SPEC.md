# `src/app/` — Bootstrap, providers, router, layouts, guards

Conforms to `frontend/SPEC.md` (root). Terms G*, RT*, AU*, OF*, PW*, A* refer to rules there.

## Purpose
Composition root of the SPA: starts the app (`src/main.tsx` → `bootstrap()` → `<App/>`), wires global providers, defines the route table with role guards, provides the two shells (`StaffLayout`, `GateLayout`), mounts the auth overlays (`GateLayout` mounts `LockScreen`; `RequireAuth` renders `ForceChangeCredential`, F4), the offline banner, live-event subscription, the staff-wide `AlertsListener`, PWA update handling, and the top-level error boundary. `app/routes/DashboardRoute.tsx` is the one file that composes the dashboard and coordination features (F3). `app/` is the **only** layer allowed to import feature entry points, and only those listed in the page contract below.

## Requirements traced
D12, D15, D28 (session, lock), D32 (offline banner), D33, D35, N1 (live events mounted once), N6, N9, N12, F-T7/D27 (alert bell + sound), PW1–PW3, AU2–AU9, RT1, RT9, RT10, A3, REALTIME-Q4, REALTIME-Q8, REALTIME-Q13, AUTH-Q14, R2, R6.

## Planned files
```
src/main.tsx                       entry (≤15 lines): await bootstrap(); createRoot().render(<App/>)
app/bootstrap.ts                   ordered startup (below)
app/App.tsx                        <Providers><RouterProvider/></Providers>
app/providers.tsx                  QueryClientProvider, SessionProvider, Toaster (sonner), TooltipProvider
app/queryClient.ts                 QueryClient factory with root-spec S2 defaults (+ global onError → describeApiError; no automatic retry on 429, R6)
app/RealtimeErrorScreen.tsx        blocking full-screen error for socket connect error ORIGIN_NOT_ALLOWED (REALTIME-Q4)
app/router.tsx                     createBrowserRouter route table, lazy pages
app/routes.ts                      ROUTES constants, ROLE_HOME, ROUTE_ROLES map (single source for guards + nav)
app/layouts/AuthLayout.tsx         minimal centered shell for /login
app/layouts/StaffLayout.tsx        sidebar/topbar, shared AlertBell, LiveIndicator, OfflineBanner, AlertsListener, <Outlet/>
app/layouts/GateLayout.tsx         full-screen gate shell, `.gate-ui` scope, OfflineBanner, LockScreen (from features/auth), <Outlet/>
app/routes/DashboardRoute.tsx      the ONLY file importing both features/dashboard and features/coordination; builds `DashboardSlots` (F3)
app/guards/RequireAuth.tsx         session gate (loading/anonymous); renders ForceChangeCredential for TA/Admin (re-exports features/auth RequireAuth, F4)
app/guards/RequireRole.tsx         role gate (admin ⊇ ta)
app/guards/RoleHomeRedirect.tsx    `/` → role home
app/ErrorBoundary.tsx              route + root error boundary UI
app/NotFoundPage.tsx  app/ForbiddenPage.tsx
app/pwa.ts                         registerSW wrapper, update-ready store, apply-on-lock/sign-in
```

## Contracts / interfaces

**Bootstrap order (`bootstrap()`):** (1) `deviceId.ensure()`; (2) install `apiClient` auth-event handler → `session`; (3) if `VITE_MOCK_API=1` and `import.meta.env.DEV`, start the MSW browser worker (tree-shaken from production); (4) `session.init()` → `GET /auth/me` (state `unknown → …`), render a splash (logo + spinner, `role="status"`) until resolved, max 10 s then error screen with Retry; (5) `registerPwa()`; (6) render.

**Providers:** `SessionProvider` exposes the session store through `useAuth()`; QueryClient per root S2; `Toaster` position top-right (staff) / bottom-center (gate, ≥18 px text); `TooltipProvider` delay 300 ms.

**Page / overlay entry contract (what `router.tsx` lazy-imports; feature specs must export these default exports):**

| Route | Import | Roles (`ROUTE_ROLES`) |
|---|---|---|
| `/login` | `@/features/auth/pages/LoginPage` | public |
| `/dashboard` | `@/app/routes/DashboardRoute` (renders `features/dashboard` `DashboardPage` with a typed `slots: DashboardSlots` prop filled from `features/coordination`: `AlertsPanel`, `PendingUnscheduledStrip`, `VisitRowActions`, `VisitContactNotes`; F3) | ta |
| `/schedule` · `/schedule/import` · `/requirements` | `@/features/scheduling/pages/{SchedulePage,ScheduleImportPage,RequirementsPage}` | ta |
| `/reports` · `/reports/eod` | `@/features/reports/pages/{ReportsPage,EodReportPage}` | ta |
| `/admin/users` · `/admin/settings` · `/admin/audit` | `@/features/admin/pages/{UsersPage,SettingsPage,AuditPage}` | admin |
| `/gate` | `@/features/gate/pages/GatePage` | security |
| overlay | `LockScreen` from `@/features/auth` (props: none; reads `useAuth`), mounted by `GateLayout` | security |
| overlay | `ForceChangeCredential` from `@/features/auth`, rendered by `RequireAuth` | ta/admin only (Security never has `mustChangeCredential`, R12) |

(`ta` means ta or admin.) `routes.ts` exports `ROUTES`, `ROLE_HOME = {security:'/gate', ta:'/dashboard', admin:'/dashboard'}`, `canAccess(role, path)`.

**Layouts.**
- `StaffLayout`: top bar = page title slot, `LiveIndicator`, the shared `components/AlertBell` (presentational; count from `hooks/useAlertSummary()`, click → `/dashboard?panel=alerts`; coordination exports no bell, F3), user menu (name, role, change password, logout); left nav filtered by `canAccess` (Dashboard, Schedule, Requirements, Reports; Admin group for admin only). Mounts `useLiveEvents()` once, `useAlertSound()`, `AlertsListener` from `features/coordination` (toast + sound once per alert, on every staff page; F3), `OfflineBanner` (staff copy "You are offline. Data may be out of date."), the realtime error handling below, update-ready toast. Provides `<main id="main">` + skip link.
- `GateLayout`: no nav; header = static product name "IVM" (public settings carry no office name, REALTIME-Q2), `PassCounter` slot, `LiveIndicator`, lock button (`POST /auth/lock`), user name. Applies `.gate-ui`, mounts `useLiveEvents()`, `useIdleLock()` (idle window `idleLockMinutes` read only from `GET /auth/me`, never from public settings, REALTIME-Q2), `LockScreen` (shown when `status==='locked'`, F4), `OfflineBanner` (gate copy "Offline: use paper log."), the realtime error handling below, update applier. No alert bell (Security has no `/alerts`). The "End of day" button in the gate header opens `EndOfDaySheet` from `features/gate`; there is no `/gate/end-of-day` route (FL4).

**Guards.** `RequireAuth`: `unknown` → splash; `anonymous` → `<Navigate to="/login?returnTo=…">`; `credentialChange` (TA/Admin) → `ForceChangeCredential` in place of the outlet; else `<Outlet/>`. `RequireRole roles={[…]}`: allowed → `<Outlet/>`; security on a staff path → `<Navigate to="/gate" replace>`; ta/admin on `/gate` → `<Navigate to="/dashboard" replace>`; any other mismatch → `<ForbiddenPage/>` in place. `/login` when `active` → role home.

**Auth overlays (F4, FL3).** There is no `OverlayHost` or any separate overlay host. `GateLayout` mounts `LockScreen` when `status==='locked'` (it renders above the gate content), and `RequireAuth` (defined in `features/auth`, re-exported by `app/guards`) renders `ForceChangeCredential` when `status==='credentialChange'`. Both set `inert` on the content behind (and `aria-hidden`) and focus the first control. While locked the server has disconnected the socket; `useLiveEvents` reconnects after unlock (R12).

**Realtime error handling (REALTIME-Q4, mounted by both layouts next to `useLiveEvents()`).** The layouts react to the realtime outcomes that `services/socket` / `hooks/useLiveEvents` surface:
- socket connect error `ORIGIN_NOT_ALLOWED` → a blocking error screen (`RealtimeErrorScreen`, `role="alert"`, replaces the page content, no retry loop, only a Reload button);
- socket connect error `TOO_MANY_CONNECTIONS` → the message "Too many open tabs. Close others." and **no further reconnect attempts** (the user closes other tabs and reloads);
- subscribe ack `{ok:false, code}` (via `liveSocket.onSubscribeError`) → one generic toast; the current screen stays and keeps working.
- Connection copy is one set (REALTIME-Q8, RT10): chip `LiveIndicator` "Live" / "Reconnecting…" / "Updating every 3 s" / "Offline"; staff banner "You are offline. Data may be out of date."; gate banner "Offline: use paper log." No other connection wording exists in the app.
- After a resync, if alerts were raised while the client was offline, `AlertsListener` shows **one** summary toast "N new alerts" and plays the sound **once** (REALTIME-Q13, RT9); the shell mounts `Toaster` and `useAlertSound()` so that this single toast and single sound are the only output for the batch.

**Session revoked (`session.revoked {reason}`, AU5).** The session store signs out, clears caches and navigates to `/login?reason=revoked_<reason>`; `role_changed` (an Admin changed the user's role, AUTH-Q14) shows a plain message on the login screen ("Your role was changed by an Admin. Sign in again."), not an error screen; the user signs in again and gets the right role home. The strings live in `features/auth`.

**API client behaviour seen by the shell (R2, R6).** `queryClient` and the bootstrap `GET /auth/me` use `services/apiClient` unchanged: a `429 RATE_LIMITED` is surfaced once as a toast "Too many requests — wait {Retry-After}s", is never retried automatically and is never treated as a failed login or unlock attempt; the shell itself sends no request bodies (only `GET /auth/me`), and every body built by features uses explicit field lists because the server answers unknown body keys with 422 `VALIDATION_ERROR`.

**`ErrorBoundary`:** wraps each layout's `<Outlet/>` (route-level) and the whole app (root-level). UI: "Something went wrong", **Reload** button, optional "Copy details" (error id + route, no PII, no stack). Query errors do not reach the boundary (handled by `ErrorState`).

**`pwa.ts`:** `registerPwa()` wraps `virtual:pwa-register` with `onNeedRefresh → updateStore.set(true)`; `applyUpdateIfPending()` calls `updateSW(true)` and is invoked on gate lock, on sign-in, or by the toast "Update" button.

## Rules
1. `main.tsx` renders nothing before `bootstrap()` resolves its session step; the splash appears within 100 ms.
2. Routes are exactly those in root §5.5; every page is `React.lazy` with a `Suspense` fallback skeleton; chunk names per feature.
3. `/` redirects by role; `/login` redirects away when already `active` (to `returnTo` if allowed else role home); `returnTo` accepts only paths starting with a single `/` that `canAccess` allows.
4. `RequireRole` uses `admin ⊇ ta`; `security` never matches `ta/admin` paths and vice versa.
5. Exactly one `useLiveEvents()` instance and one `useIdleLock()` instance mounted (in the layout), unmounted on lock/logout (RT1).
6. While `locked` (Security, `GateLayout`) or `credentialChange` (TA/Admin, `RequireAuth`), route content is `inert` and contains no candidate PII (queries purged by session store, root S4).
7. `OfflineBanner` is rendered by both layouts above `<main>`; in `GateLayout` it uses the copy "Offline: use paper log.", in `StaffLayout` "You are offline. Data may be out of date." (REALTIME-Q8).
8. `StaffLayout` nav items for admin-only routes are not rendered for ta; hitting them by URL shows `ForbiddenPage`.
9. A render error in a page shows `ErrorBoundary` without unmounting the layout chrome (header, banner, overlays).
10. Update handling follows PW3; the app never calls `location.reload()` itself while a mutation is pending (`queryClient.isMutating() === 0`).
11. `GateLayout` sets `document.documentElement.classList.add('gate-ui')` on mount and removes it on unmount.
12. Document title: `"<Page> · IVM"`; set via a `useDocumentTitle` helper inside layouts (no extra dependency).
13. Socket connect error `ORIGIN_NOT_ALLOWED` renders the blocking `RealtimeErrorScreen`; `TOO_MANY_CONNECTIONS` shows "Too many open tabs. Close others." and the client makes no further reconnect attempts; a subscribe `ok:false` shows one generic toast and the screen stays (REALTIME-Q4).
14. The connection chip and banners use only the copy set of REALTIME-Q8 (chip "Live" / "Reconnecting…" / "Updating every 3 s" / "Offline"; staff banner "You are offline. Data may be out of date."; gate banner "Offline: use paper log."); "Connection lost" and "Live updates delayed" do not exist.
15. After a resync with alerts raised while offline, exactly one "N new alerts" toast shows and the sound plays once (REALTIME-Q13).
16. `session.revoked` with reason `role_changed` ends in `/login` with a plain message and no error screen (AUTH-Q14). Idle-lock minutes come only from `GET /auth/me`; public settings have no `idleLockMinutes` or `officeName`.
17. A `429` is never retried automatically by the shell, shows the wait-time toast and never counts as a failed credential attempt (R6).

## Dependencies
`react-router-dom`, `@tanstack/react-query`, `sonner`, `vite-plugin-pwa` (virtual module), `hooks/*` (`useAuth`, `useLiveEvents`, `useIdleLock`, `useAlertSound`, `useAlertSummary`, `useLiveStatus`, `useOnlineStatus`), `components/*`, `services/{session,deviceId,apiClient}`, `utils/errorMessages`, feature page entries per the contract above.

## Edge cases
- `/auth/me` network failure at boot: error screen with Retry; if the SW served the shell offline, show the offline banner variant.
- Session expires while a dialog is open: overlay/redirect closes dialogs (unmount) and discards drafts.
- Role changed by Admin mid-session (TA to Admin or back): the server revokes that user's sessions (AUTH-Q14), so `session.revoked {reason:'role_changed'}` (or the next `401`) lands the user on `/login` with the plain message "Your role was changed by an Admin. Sign in again."; after the new login the role home and nav are right. A `403 FORBIDDEN` on a route still moves the user to their role home.
- Socket connect error `TOO_MANY_CONNECTIONS` (too many tabs): message "Too many open tabs. Close others.", no reconnect attempts (the user closes other tabs and reloads).
- Socket connect error `ORIGIN_NOT_ALLOWED`: blocking error screen (deployment misconfiguration, not recoverable by the user).
- Alerts raised while the client was offline: one "N new alerts" summary toast and one sound after the resync, never one per alert.
- Deep link `/gate` for an unauthenticated device: `/login?returnTo=%2Fgate` → Security lands on `/gate`.
- Two tabs: second tab for Security opens locked/active per server state; logout in one tab redirects the other (AU9).
- `credentialChange` + `locked` at once: credential change first (a locked session cannot change credentials; unlock first, then change).

## Acceptance criteria
1. **Given** no session cookie, **when** the app loads at `/dashboard`, **then** the user lands on `/login?returnTo=/dashboard` and after a TA login returns to `/dashboard`.
2. **Given** Security signs in, **when** login completes, **then** the URL is `/gate` inside `GateLayout` with `.gate-ui` applied.
3. **Given** a TA visits `/admin/audit`, **then** `ForbiddenPage` renders and the URL is unchanged.
4. **Given** the gate session becomes locked, **then** `GateLayout` shows `LockScreen`, the gate content is `inert`, and the socket is disconnected (server-initiated, R12).
7. **Given** coordination and dashboard, **when** the import graph is checked, **then** only `app/routes/DashboardRoute.tsx` imports both, and `StaffLayout` mounts the shared `AlertBell` and `AlertsListener` (there is no `AlertsBell` export from coordination).
8. **Given** a TA with `mustChangeCredential=true`, **then** `RequireAuth` renders `ForceChangeCredential`; a Security user never sees it.
5. **Given** a page component throws, **then** `ErrorBoundary` renders in the content area while the header and OfflineBanner remain.
6. **Given** an SW update is waiting and a gate action is pending, **then** no reload occurs until the session locks.
9. **Given** the socket connect fails with `ORIGIN_NOT_ALLOWED`, **then** a blocking error screen replaces the page; **given** `TOO_MANY_CONNECTIONS`, **then** "Too many open tabs. Close others." shows and no further reconnect is attempted; **given** a subscribe ack `{ok:false}`, **then** one generic toast shows and the screen stays (REALTIME-Q4).
10. **Given** the network drops, **then** the chip reads "Reconnecting…", then "Updating every 3 s" if REST polling works, then "Offline"; the staff banner reads "You are offline. Data may be out of date." and the gate banner "Offline: use paper log." (REALTIME-Q8).
11. **Given** 3 alerts were raised while a TA was offline, **when** the resync completes, **then** one "3 new alerts" toast shows and the sound plays once (REALTIME-Q13).
12. **Given** an Admin changes a TA's role, **when** `session.revoked {reason:'role_changed'}` arrives, **then** the TA is on `/login` with the plain message and an empty cache (AUTH-Q14).
13. **Given** `GET /settings/public`, **then** its type has no `idleLockMinutes` or `officeName`, and the gate idle lock uses `idleLockMinutes` from `GET /auth/me`.
14. **Given** a `429` with `Retry-After: 30`, **then** one toast "Too many requests — wait 30s" shows, no automatic retry happens and no credential attempt is counted (R6).

## Out of scope
Page content (features), data fetching beyond `/auth/me`, theming (styles/), PWA config (vite config, `public/`), analytics.

## Contract gaps
- Resolved: F3/FL5. Dashboard/coordination composition goes through `DashboardRoute.tsx` (slot `slots.alertsPanel`, opened by `?panel=alerts`); the shared `AlertBell` sits in `StaffLayout`; no `headerAlerts`.
- Resolved: F4/FL3. `LockScreen` is mounted by `GateLayout`, `ForceChangeCredential` by `RequireAuth` (lives in `features/auth`, re-exported by `app/guards`); no `OverlayHost`.
- Resolved: FL4. No `/gate/end-of-day` route; `EndOfDaySheet` opens from the gate header.
- Resolved: FL6. The login redirect param is `returnTo`.
- Resolved: REALTIME-Q4. `ORIGIN_NOT_ALLOWED` is a blocking error screen; `TOO_MANY_CONNECTIONS` shows "Too many open tabs. Close others." and stops retrying; a subscribe `ok:false` is a generic toast.
- Resolved: REALTIME-Q8. One connection copy set (chip "Live" / "Reconnecting…" / "Updating every 3 s" / "Offline"; staff banner "You are offline. Data may be out of date."; gate banner "Offline: use paper log.").
- Resolved: REALTIME-Q13. One "N new alerts" toast and one sound after a resync that follows an offline period.
- Resolved: AUTH-Q14. Revoke reason `role_changed` lands on the login screen with a plain message.
- Resolved: REALTIME-Q2. Public settings have no `idleLockMinutes` and no `officeName`; idle-lock minutes come only from `GET /auth/me`; the gate header shows the static name "IVM".
- Resolved: R2/R6. Strict request bodies (explicit field lists) and 429 handling (toast, no auto retry, not a credential failure).
- Entry names in the page contract are assumptions to be honoured by feature specs; still open, see root §20 G8.
