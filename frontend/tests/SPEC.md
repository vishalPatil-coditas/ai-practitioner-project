# `frontend/tests/` — test harness, mocks, e2e

Conforms to `frontend/SPEC.md` (§17). Unit/component tests are **colocated** (`*.test.ts(x)` next to source); this folder holds shared setup, mocks, fixtures and Playwright e2e.

## Purpose
Provide the shared test infrastructure: Vitest setup, MSW handlers that implement the backend REST contract, a fake Socket.IO server, camera/QR stubs, fixtures, and Playwright flows that prove the key gate and TA journeys.

## Requirements traced
N1 (live ≤3 s), N2 (scan→arrived), N5/D32 (offline), N6/D28 (lock, 401), N10 (IST), N12 (touch targets, a11y), O22 (VERSION_CONFLICT), W3–W6 flows, root §17/§18.

## Planned files
```
tests/setup.ts                    Vitest setup: jest-dom, MSW server lifecycle, fake timers helpers, vi.mock('socket.io-client'), localStorage reset
tests/utils/render.tsx            renderWithProviders({route, session, queryClient}) (RTL + Router + QueryClient + Session)
tests/utils/fixtures.ts           factories: makeVisit(), makeGateVisit(), makePassSummary(), makeAlert(), makeSnapshot(), session users
tests/mocks/handlers/{auth,scheduling,gate,coordination,reporting,admin,settings}.ts   MSW handlers per backend §6
tests/mocks/server.ts             setupServer(...handlers) ; tests/mocks/browser.ts setupWorker (optional dev mock mode)
tests/mocks/errors.ts             helpers: errorBody(code, status, details?, current?), 412/409/423/401 presets
tests/mocks/socket.ts             FakeLiveServer: emit(event,payload), disconnect(), reconnect(), hello(), tick(), received subscribe/unsubscribe
tests/mocks/camera.ts             stubs for getUserMedia + BarcodeDetector (unit) ; e2e init script builder
tests/e2e/playwright.config.ts → (root playwright.config.ts) projects: gate-tablet, staff-desktop
tests/e2e/helpers/{api.ts,db.ts,time.ts,qr.ts}   REST seeding as Admin, SQL helpers (read qrToken, markLate), QR fixture (builds `IVM1.<qrToken>`), IST helpers
tests/e2e/flows/gate-arrive-admit-exit.spec.ts
tests/e2e/flows/noshow-pull-forward.spec.ts
tests/e2e/flows/lock-and-session.spec.ts   offline-banner.spec.ts   conflict.spec.ts   a11y-and-targets.spec.ts   camera-smoke.spec.ts
tests/e2e/fixtures/qr-unknown.y4m + qr-unknown.png        decodes to "IVM1.E2E-UNKNOWN"
tests/unit/enums.contract.test.ts                          drift test vs backend schema.prisma
```

## Contracts / interfaces
- **MSW handlers** reproduce the backend envelope exactly: success `{data, meta?}`, error `{error:{code,message,details?,requestId,current?}}`, headers `ETag`, `X-Request-Id`, `Retry-After`; they **assert** request headers (`X-Requested-With: ivm`, `X-Device-Id`, `If-Match` where §6 requires it, `Idempotency-Key` on visit create, import commit, invite resend and every gate action, F2) and fail the test on a missing one (`onUnhandledRequest:'error'`). They keep a small in-memory model (visits, passes) so flows behave statefully (admit decrements free passes; double admit → `PASS_IN_USE`). Contract details the handlers reproduce: login takes `{username, secret}`, unlock takes `{secret}` and change-credential takes `{currentSecret, newSecret}` (L4; a body with `credential` is rejected), and login returns `details.attemptsRemaining` on `INVALID_CREDENTIALS` and `details.retryAfterSeconds` plus `Retry-After` on `ACCOUNT_LOCKED` (R12); `/auth/me` returns `idleLockMinutes` (R12); `POST /gate/scan` accepts the full `IVM1.<token>` string or a bare token, and `QR_WRONG_DATE` (valid, other date) / `QR_CANCELLED` (visit cancelled) / `QR_INVALIDATED` (`details.reason` is `rescheduled` or `anonymised`) carry `details: {visitId, candidateName, visitDate, slotStart, phoneLast4}` (R3, L3); exit and step-out require `passOutcome` (no default) and close-open requires it only for an `inside` visit; a request with `passReturned`, or missing a required `passOutcome`, is a 422 (R2, L1); import preview rows are `{rowNumber, status, errors:[{field, code, message}], data}`, commit with problem rows and `skipInvalid=false` is `409 IMPORT_HAS_ERRORS`, and `DELETE /imports/visits/:batchId` discards (R7); `GET /dashboard/snapshot?date=` works for any date (R10); DTOs carry `asOf` (R11).
- **FakeLiveServer** implements the `/live` namespace contract of backend §7: `server.hello` (with `locked:boolean`, R12), `server.tick`, room-scoped `visit.upsert`/`counters.updated`/`alert.*`/`passes.updated`, `session.locked|revoked`; records `subscribe/unsubscribe` (rejects a 4th extra date, R12); supports `dropConnection()` / `restore()` and out-of-order/duplicate emissions. `emit('session.locked')` is followed by a server-initiated disconnect, and a reconnect before unlock gets `server.hello {locked:true}` (R12).
- **Camera (unit):** `mockCamera({decode: string|null|Error})` stubs `navigator.mediaDevices.getUserMedia` (returns an empty `MediaStream` stub) and `globalThis.BarcodeDetector` (`detect()` resolves `[{rawValue}]`), so `QrScanner` can be tested without hardware; permission-denied (`NotAllowedError`), no-camera (`NotFoundError`).
- **Camera (e2e, primary):** `page.addInitScript` replaces `getUserMedia` with a `canvas.captureStream()` and `BarcodeDetector` with a stub returning `window.__ivmQr` (set via `page.evaluate`) — deterministic, CI-safe. **Smoke:** a separate project launches Chromium with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-video-capture=tests/e2e/fixtures/qr-unknown.y4m` and expects the app to show the `QR_UNKNOWN` message (real decoder → real backend).
- **E2E stack:** `docker compose` from `backend/` (Postgres + backend + Mailpit), seeded Admin; the helper creates requirement + visits through REST as Admin; `db.ts` is the **SQL helper** (R15, no test-only endpoints): it reads `Visit.qrToken` with SQL and can set `late=true` with SQL. Raw INSERT/UPDATE statements follow the schema rules (R6): UUID primary keys have a database default (`gen_random_uuid()`), so inserts omit `id`; they must still set `"updatedAt"`; camelCase columns are double-quoted. Test settings: `graceMinutes=0` and all 7 days as office days, for determinism. In `NODE_ENV=test` the backend does not register the pg-boss cron (R15); jobs are triggered with the backend's `runJob(name)` helper in backend tests, so the PR-suite frontend e2e never waits for cron. Only the nightly `@slow` late-check e2e waits for the real cron, against a production-like backend with grace 0 (FL7).

## Rules
1. Every REST endpoint used by the frontend has an MSW handler matching backend §6 shapes; a test (`handlers.coverage.test.ts`) fails if an endpoint called in `features/*/api.ts` has no handler.
2. Tests never hit the network: `msw` `onUnhandledRequest:'error'`; `fetch` is real (jsdom + `undici`), not mocked.
3. Time is controlled: `vi.useFakeTimers()` + `vi.setSystemTime` for idle lock (10 min), polling (3 s), watchdog (25 s), sound dedupe; the whole unit suite runs under `TZ=UTC` and `TZ=America/Los_Angeles` (T1).
4. **Unit (required cases):** `apiClient` headers & unwrap & `ApiError` mapping & 304; `liveCache` reducers (older version ignored, duplicates idempotent, out-of-order); `session` state machine; `deviceId`; `utils/*` incl. IST midnight; label/enums exhaustiveness; token contrast.
5. **Integration (required cases):** snapshot→patch (visit.upsert updates one row only); reconnect → snapshot refetch; disconnect → 3 s polling then stop; idle lock → `POST /auth/lock`, `LockScreen`, caches purged, DOM has no candidate name, socket disconnected and reconnected after unlock (`server.hello.locked` false); `liveCache.patchVisitCaches` version guard; single "Password or PIN" login with `attemptsRemaining` / `retryAfterSeconds` rendering; 401 → `/login?returnTo`; `session.revoked` → sign-out message; VERSION_CONFLICT dialog; offline → banner + disabled controls + no queued request after recovery; alert sound once per id.
6. **E2E Flow A (gate-tablet + staff-desktop):** seed visit scheduled today → TA creates/open dashboard → Security logs in (PIN typed into the single "Password or PIN" field) → scan the full `IVM1.<qrToken>` string → card ≤1.5 s → **Mark arrived** → TA dashboard shows Waiting ≤3 s → TA marks **Ready** → Security **Admit** with pass 4 → PassCounter `inUse+1` on both → **Exit** (`passOutcome: returned`) → status Exited, `Left` +1. A variant exits with `not_returned` and asserts the pass shows blocked. Asserts PF1 via `performance.getEntriesByName('ivm:scan-to-card')`.
7. **E2E Flow B:** visit late (SQL `markLate` for speed in PR runs; the `@slow` late-check e2e waits for the real `late-check` (≤75 s), runs **nightly only** against a backend with `NODE_ENV=production`-like config (the cron is not registered under `NODE_ENV=test`, R15) and grace 0, and is not part of the PR suite, FL7) → TA sees Late alert (toast, badge) → acknowledges (badge decrements on a second TA session) → confirms **No-show** → opens pull-forward suggestions (same requirement, later slot) → pulls one forward → slot updated, `VisitDTO.late=false` for pulled visit; also unscheduled-arrival path (Security records → TA resolves).
8. **E2E other:** lock-and-session (idle lock with clock fast-forward via `page.clock`, `LockScreen` PIN unlock, wrong PIN with attempts left, shift change); scan of an other-date QR prefills the unscheduled form from `error.details` (R3/F7); offline (`context.setOffline(true)` → "Offline: use paper log", actions disabled, back online → snapshot); conflict (two contexts edit one visit → 412 dialog); a11y (`@axe-core/playwright` on every route, 0 serious/critical); targets (gate buttons ≥48 px, primary ≥64 px).
9. E2E projects: `gate-tablet` = Chromium, `hasTouch`, viewport 1280×800, `permissions:['camera']`; `staff-desktop` = Chromium 1440×900; nightly adds `channel:'msedge'`. Retries: 1 in CI; traces on first retry; videos only on failure.
10. Coverage gates (Vitest v8): `utils`+`services` ≥90 %, `hooks` ≥85 %, `components` ≥80 %, overall ≥80 %; Playwright must cover Flow A and B on every PR touching `features/gate|coordination|dashboard`.
11. No real PII in fixtures (fake names, `+91 90000 0xxxx` numbers); fixtures are deterministic (seeded IDs).
12. Test IDs: prefer role/label queries; `data-testid` only for lists/rows (`visit-row-<id>`), `pass-counter`, `offline-banner`, `lock-screen`, `alert-bell`.

## Dependencies
`vitest`, `@vitest/coverage-v8`, `@testing-library/react|user-event|jest-dom`, `jsdom`, `msw`, `vitest-axe`, `@playwright/test`, `@axe-core/playwright`, `pg` (e2e SQL helper only), backend `docker-compose.yml`.

## Edge cases
- MSW + `ETag`/`If-None-Match`: handler returns 304 only when the test asks (polling test).
- jsdom lacks `BroadcastChannel`/`requestVideoFrameCallback`/`AudioContext`: stubbed in `setup.ts`.
- Camera permission prompts in Chromium: `--use-fake-ui-for-media-stream` or `permissions:['camera']` to avoid hangs.
- Time-based e2e (Late) is flaky by nature: fast path uses SQL; slow path tagged `@slow`, excluded from PR runs, run nightly against a production-like backend with grace 0 (FL7).
- Parallel e2e workers share one backend: each test seeds its own requirement/visits (unique codes) and does not rely on global pass counts except in a serial `@pool` file.
- Office-day/past-date validation: helper picks today in IST and forces settings (G5).
- Fake socket vs real socket: component/integration use FakeLiveServer; only e2e uses the real one.

## Acceptance criteria
1. **Given** a missing handler for an endpoint used by `api.ts`, **then** the coverage test fails.
2. **Given** `FakeLiveServer.dropConnection()`, **when** 3 s of fake time pass, **then** the snapshot endpoint is polled every 3 s; after `restore()` exactly one snapshot refetch follows `server.hello`.
3. **Given** Flow A against the compose stack, **then** it passes with scan→card ≤1.5 s and tap→confirmed ≤1.0 s measured by performance marks.
4. **Given** Flow B, **then** after No-show the pulled-forward visit shows the new slot in both the staff dashboard and the gate list.
5. **Given** `TZ=America/Los_Angeles`, **then** the unit suite is green with identical IST output.
6. **Given** the camera smoke project, **then** the unknown QR yields the `QR_UNKNOWN` card (decoder + network path proven).

## Out of scope
Backend tests (backend/test), load testing, visual-regression screenshots, cross-browser beyond Chromium/Edge, real SES/email assertions, Playwright against production.

## Contract gaps
- G5 (no API access to `qrToken`): Resolved: R15. E2E reads `qrToken` through a SQL helper (no test-only endpoints); test settings are grace 0 and all 7 days as office days.
- G5 (late-check trigger): Resolved: R15 for tests that use SQL `markLate`; Resolved: FL7 for the real late-check: that e2e is `@slow`, runs nightly against a backend with `NODE_ENV=production`-like config and grace 0, and is not part of the PR suite.
- G3 (scan token prefix): Resolved: R3. Scan sends the full `IVM1.<token>` string; the QR helper builds it.
See root §20.
