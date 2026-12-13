# `src/app/` — Bootstrap, providers, router, layouts, guards

Conforms to `frontend/SPEC.md` (root). Terms G*, RT*, AU*, OF*, PW*, A* refer to rules there.

## Purpose
Composition root of the SPA: starts the app (`src/main.tsx` → `bootstrap()` → `<App/>`), wires global providers, defines the route table with role guards, provides the two shells (`StaffLayout`, `GateLayout`), mounts the auth overlays (`GateLayout` mounts `LockScreen`; `RequireAuth` renders `ForceChangeCredential`, F4), the offline banner, live-event subscription, the staff-wide `AlertsListener`, PWA update handling, and the top-level error boundary. `app/routes/DashboardRoute.tsx` is the one file that composes the dashboard and coordination features (F3). `app/` is the **only** layer allowed to import feature entry points, and only those listed in the page contract below.

## Requirements traced
D12, D15, D28 (session, lock), D32 (offline banner), D33, D35, N1 (live events mounted once), N6, N9, N12, F-T7/D27 (alert bell + sound), PW1–PW3, AU2–AU9, RT1, A3.

## Planned files
```
src/main.tsx                       entry (≤15 lines): await bootstrap(); createRoot().render(<App/>)
app/bootstrap.ts                   ordered startup (below)
app/App.tsx                        <Providers><RouterProvider/></Providers>
app/providers.tsx                  QueryClientProvider, SessionProvider, Toaster (sonner), TooltipProvider
app/queryClient.ts                 QueryClient factory with root-spec S2 defaults (+ global onError → describeApiError)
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
- `StaffLayout`: top bar = page title slot, `LiveIndicator`, the shared `components/AlertBell` (presentational; count from `hooks/useAlertSummary()`, click → `/dashboard?panel=alerts`; coordination exports no bell, F3), user menu (name, role, change password, logout); left nav filtered by `canAccess` (Dashboard, Schedule, Requirements, Reports; Admin group for admin only). Mounts `useLiveEvents()` once, `useAlertSound()`, `AlertsListener` from `features/coordination` (toast + sound once per alert, on every staff page; F3), `OfflineBanner` (staff copy), update-ready toast. Provides `<main id="main">` + skip link.
- `GateLayout`: no nav; header = office name (`settingsPublic`), `PassCounter` slot, `LiveIndicator`, lock button (`POST /auth/lock`), user name. Applies `.gate-ui`, mounts `useLiveEvents()`, `useIdleLock()` (idle window `idleLockMinutes` from `/auth/me`), `LockScreen` (shown when `status==='locked'`, F4), `OfflineBanner` (gate copy), update applier. No alert bell (Security has no `/alerts`). The "End of day" button in the gate header opens `EndOfDaySheet` from `features/gate`; there is no `/gate/end-of-day` route (FL4).

**Guards.** `RequireAuth`: `unknown` → splash; `anonymous` → `<Navigate to="/login?returnTo=…">`; `credentialChange` (TA/Admin) → `ForceChangeCredential` in place of the outlet; else `<Outlet/>`. `RequireRole roles={[…]}`: allowed → `<Outlet/>`; security on a staff path → `<Navigate to="/gate" replace>`; ta/admin on `/gate` → `<Navigate to="/dashboard" replace>`; any other mismatch → `<ForbiddenPage/>` in place. `/login` when `active` → role home.

**Auth overlays (F4, FL3).** There is no `OverlayHost` or any separate overlay host. `GateLayout` mounts `LockScreen` when `status==='locked'` (it renders above the gate content), and `RequireAuth` (defined in `features/auth`, re-exported by `app/guards`) renders `ForceChangeCredential` when `status==='credentialChange'`. Both set `inert` on the content behind (and `aria-hidden`) and focus the first control. While locked the server has disconnected the socket; `useLiveEvents` reconnects after unlock (R12).

**`ErrorBoundary`:** wraps each layout's `<Outlet/>` (route-level) and the whole app (root-level). UI: "Something went wrong", **Reload** button, optional "Copy details" (error id + route, no PII, no stack). Query errors do not reach the boundary (handled by `ErrorState`).

**`pwa.ts`:** `registerPwa()` wraps `virtual:pwa-register` with `onNeedRefresh → updateStore.set(true)`; `applyUpdateIfPending()` calls `updateSW(true)` and is invoked on gate lock, on sign-in, or by the toast "Update" button.

## Rules
1. `main.tsx` renders nothing before `bootstrap()` resolves its session step; the splash appears within 100 ms.
2. Routes are exactly those in root §5.5; every page is `React.lazy` with a `Suspense` fallback skeleton; chunk names per feature.
3. `/` redirects by role; `/login` redirects away when already `active` (to `returnTo` if allowed else role home); `returnTo` accepts only paths starting with a single `/` that `canAccess` allows.
4. `RequireRole` uses `admin ⊇ ta`; `security` never matches `ta/admin` paths and vice versa.
5. Exactly one `useLiveEvents()` instance and one `useIdleLock()` instance mounted (in the layout), unmounted on lock/logout (RT1).
6. While `locked` (Security, `GateLayout`) or `credentialChange` (TA/Admin, `RequireAuth`), route content is `inert` and contains no candidate PII (queries purged by session store, root S4).
7. `OfflineBanner` is rendered by both layouts above `<main>`; in `GateLayout` it uses the copy "Offline: use paper log".
8. `StaffLayout` nav items for admin-only routes are not rendered for ta; hitting them by URL shows `ForbiddenPage`.
9. A render error in a page shows `ErrorBoundary` without unmounting the layout chrome (header, banner, overlays).
10. Update handling follows PW3; the app never calls `location.reload()` itself while a mutation is pending (`queryClient.isMutating() === 0`).
11. `GateLayout` sets `document.documentElement.classList.add('gate-ui')` on mount and removes it on unmount.
12. Document title: `"<Page> · IVM"`; set via a `useDocumentTitle` helper inside layouts (no extra dependency).

## Dependencies
`react-router-dom`, `@tanstack/react-query`, `sonner`, `vite-plugin-pwa` (virtual module), `hooks/*` (`useAuth`, `useLiveEvents`, `useIdleLock`, `useAlertSound`, `useAlertSummary`, `useLiveStatus`, `useOnlineStatus`), `components/*`, `services/{session,deviceId,apiClient}`, `utils/errorMessages`, feature page entries per the contract above.

## Edge cases
- `/auth/me` network failure at boot: error screen with Retry; if the SW served the shell offline, show the offline banner variant.
- Session expires while a dialog is open: overlay/redirect closes dialogs (unmount) and discards drafts.
- Role changed by Admin mid-session: next `/auth/me` or a `403 FORBIDDEN` moves the user to their role home.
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

## Out of scope
Page content (features), data fetching beyond `/auth/me`, theming (styles/), PWA config (vite config, `public/`), analytics.

## Contract gaps
- Resolved: F3/FL5. Dashboard/coordination composition goes through `DashboardRoute.tsx` (slot `slots.alertsPanel`, opened by `?panel=alerts`); the shared `AlertBell` sits in `StaffLayout`; no `headerAlerts`.
- Resolved: F4/FL3. `LockScreen` is mounted by `GateLayout`, `ForceChangeCredential` by `RequireAuth` (lives in `features/auth`, re-exported by `app/guards`); no `OverlayHost`.
- Resolved: FL4. No `/gate/end-of-day` route; `EndOfDaySheet` opens from the gate header.
- Resolved: FL6. The login redirect param is `returnTo`.
- Entry names in the page contract are assumptions to be honoured by feature specs; still open, see root §20 G8.
