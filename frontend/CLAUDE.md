# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Frontend (`frontend/`): React 18 + Vite + TypeScript PWA, TanStack Query v5, React Router v6, Tailwind, Zod, socket.io-client. Project-wide rules are in the [root CLAUDE.md](../CLAUDE.md).

**Spec vs. built.** [SPEC.md](SPEC.md) (and each folder's `SPEC.md`) describes the *target* design and is much larger than what is built. The current code is a compact implementation: one page file per feature, one `App.tsx` router, a shared `hooks/useData.ts`. When SPEC and code differ, the code is what runs today; use the SPEC for intent and acceptance criteria, and do not assume a file or export it names exists (e.g. there is no `GateLayout`, `DashboardRoute`, `types/enums.ts`, `utils/durations.ts`, `features/*/index.ts` or `useLiveEvents` yet). Visual source of truth: [design.md](design.md) + [layout.html](layout.html) (keep them identical; the `:root` block in `layout.html` is the token set).

## Commands (run from `frontend/`)

```bash
npm run dev                       # vite on :5173, proxies /api and /socket.io to localhost:3000
npm run build                     # tsc -b && vite build
npm run typecheck                 # tsc -b --noEmit
npm run lint                      # eslint . (also enforces the layering rules below)
npm test                          # vitest run (jsdom, TZ=Asia/Kolkata)
npm run test:e2e                  # playwright; NOT in CI
```

Single test:

```bash
npx vitest run src/services/apiClient.test.ts
npx vitest run -t "name fragment"
npx playwright test tests/e2e/gate.p1.spec.ts
```

Playwright uses the locally installed Chrome (`channel: 'chrome'`, no download), `workers: 1`, and needs the whole stack already running (backend `:3000` + Vite `:5173`; use `..\start-local.ps1`). Alias `@/` -> `src/`. TS is `strict` with `noUncheckedIndexedAccess`, `noUnusedLocals/Parameters`.

## Architecture (as built)

- **Entry:** `main.tsx` creates the single `QueryClient` and renders `app/App.tsx`, which holds all routes (`BrowserRouter`, lazy page imports) and a `RequireRole` guard. `/login`, `/change-credential`; ta+admin: `/dashboard`, `/schedule`, `/reports`; admin: `/admin`; security: `/gate` (no staff layout). Unknown paths go to a role-based home redirect. Role guards are UX only; the server is the authority.
- **Features:** `features/<name>/<Name>Page.tsx` (auth, dashboard, scheduling, gate, reports, admin; `coordination` is currently only docs). Each has `SPEC.md`, `plan.md`, `tasks.md`, `design.html`.
- **Import ladder** (ESLint `no-restricted-imports`, lint fails): `types < utils < services < hooks < components < features < app`; a layer imports only from layers to its left, and **features never import other features** (cross-feature needs go down into `components/`, `hooks/`, `services/`, `types/`, `utils/`).
- **API client** (`services/apiClient.ts`): the only place `fetch` may be used (lint-banned elsewhere). Exports `api/get/post/put/patch/del`, `ApiError`, `messageOf`. Adds `X-Requested-With: ivm` and `X-Device-Id` to every request; options are `ifMatch` (-> quoted `If-Match`) and `idempotent: true` (-> fresh `Idempotency-Key`). Unwraps `{data, meta}`; error envelope -> `ApiError` (`status`, `code`, `details`, `current`, `requestId`). A 401 (except `/auth/login`) calls the handler `App` registers, which clears the session query.
- **Server data:** React Query keys all come from `services/queryKeys.ts` (`qk`). Page-level hooks live in `hooks/useData.ts` (queries and `useInvalidating` mutations); `hooks/useSession.ts` owns the session query and `homeFor(role)`. Session comes from `GET /auth/me`; nothing auth-related is stored in the browser except `deviceId`.
- **Realtime:** `hooks/useLive(role)` -> `services/live.ts` opens the one Socket.IO `/live` connection for `staff` or `gate`. Events are written into the cache through `services/liveCache.ts` (`applyVisitUpsert`, `applyCounters`, `applyPasses`, `applyAlert`, `applyUnscheduled`), which **never replaces a newer `version` with an older one** (`upsertById`). Every `server.hello` (connect/reconnect) invalidates the snapshot queries; snapshots also refetch every 60 s. Live state (`live | reconnecting | offline`, `locked`, `revoked`) is a small `useSyncExternalStore` store read via `useLiveStatus`.
- **Gate lock:** `GatePage` contains its own `LockScreen` (PIN unlock via `POST /auth/unlock`) driven by `setLocked` / the socket's `session.locked`.
- **Types:** `types/api.ts` hand-mirrors backend DTOs (lowercase `snake_case` values); change it together with the backend. There is no automated drift test yet.
- **PWA:** `vite-plugin-pwa` in `vite.config.ts` (`registerType: 'autoUpdate'`); the service worker must never cache `/api/**` or `/socket.io/**` (`navigateFallbackDenylist`, no `runtimeCaching`).

## Rules to keep (lint- or spec-enforced)

- Times/dates only via `utils/time.ts` (fixed `Asia/Kolkata`, 24-hour); no bare `toLocaleString()` (lint). `visitDate` is an IST `YYYY-MM-DD` string; never `new Date('YYYY-MM-DD')`. Phones via `utils/phone.ts` (India E.164).
- Request bodies are strict: send only documented keys (the server returns 422 for unknown keys); omit optional keys that have no value.
- Never persist API data (no `persistQueryClient`, IndexedDB, or storage); no PII in URLs, storage or `console`.
- No offline queue: do not store or replay mutations; mutation controls must be disabled while offline. Fixed copy: gate "Offline: use paper log.", staff "You are offline. Data may be out of date."
- `no-explicit-any` is an error in `types/`, `services/`, `hooks/`.
- Colour is never the only signal (icon + text for status, flags, alerts). Gate (`.gate-ui`, tablet): targets >= 48 px, primary actions (Scan, Mark arrived, Admit, Exit) >= 64 px, base font >= 18 px. TA/Admin desktop: 36 px targets. Styles are in `src/styles/` (`tokens.css`, `globals.css`, `ui.css`); use the shared kit rather than restyling per screen.
- Each feature's `design.html` gets a UX review before the feature is built.
