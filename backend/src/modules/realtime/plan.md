# realtime: module plan

**Layer:** L6 (leaf) · **Contract:** [SPEC.md](SPEC.md) · **QA suite:** [test-cases.md](test-cases.md) · **Work items:** [tasks.md](tasks.md)
**Global plan:** [plan.md](../../../../plan.md) task B19 · **Screens:** no screen of its own. The connection chip and offline banners appear in every feature design (see [gate design](../../../../frontend/src/features/gate/design.html) and [dashboard design](../../../../frontend/src/features/dashboard/design.html))
**Status:** Built (B19, 2026-12-13; mounted in B20). Open items are in `tasks.md`.

## 1. Scope

The Socket.IO gateway (namespace `/live`, path `/socket.io`) and the only place that talks to Socket.IO. It:
- authenticates sockets from the `ivm_sid` cookie
- assigns rooms by role and date
- turns after-commit domain events into socket events with payloads suited to each role
- emits `server.hello`, `server.tick`, `server.day_changed`, `session.locked` and `session.revoked`

It aims for ≤ 3 s visible latency (N1). It never changes domain data and has no REST endpoints.

## 2. Boundaries

| | |
|---|---|
| Owns | no tables |
| Imports | `common`, `config`, `auth` (`SessionService.validate`, events), `reporting` (`DashboardQueryService.counters`, `LiveReadService`) |
| Imported by | nothing |
| Never | imports `scheduling`, `gate`, `coordination`, `invites`, `admin`, or Prisma directly |

## 3. How it is built

| File | Responsibility |
|---|---|
| `live.gateway.ts` | Handshake: cookie auth, origin check, `handshake.auth.deviceId` for Security, 5-socket quota; `hello`; subscribe and unsubscribe with limits and rate limit |
| `services/live-fanout.service.ts` | FIFO fan-out of visit, pass, unscheduled, settings, alert and session events; staff versus Security-safe payloads; debounced counters |
| `services/emitter.service.ts` | Room naming (Redis-adapter-ready), emit helpers |
| `services/clock-ticker.service.ts` | `server.tick`, day change, session-expiry sweep |
| `dto/` | Socket payload schemas |

## 4. Rulings made during the build

- On lock the socket stays connected and leaves the data rooms (it stays on `user:{id}`). The client reopens it after unlock (REALTIME-Q1).
- Revocation disconnects the socket. Locked-session events are filtered by `sessionId` (plan decision 15).
- `admitBlockedReason` is not re-emitted on pool changes. Clients derive `pool_full` from `passes.updated`.

## 5. Tests

- Integration: `backend/test/integration/realtime/realtime.int-spec.ts` (10 tests over a real socket).
- Frontend: `services/liveCache.test.ts` (version-guarded patching).

## 6. Risks and open points

- N1 (≤ 3 s propagation) has not been timed with two browsers and a gate tablet.
- The realtime end-to-end variants deferred in B20 are not built (reconnect racing a snapshot, out-of-order events over the full app).
- Single instance only. A second instance would need the Redis adapter and sticky sessions (jobs G7).

## 7. Changing this module

A new socket event needs five things:
1. Add it to root `backend/SPEC.md` §7.2.
2. Define the payload per role (no full phone for Security).
3. Give it a version or ordering rule.
4. Write a test in `realtime.int-spec.ts`.
5. Add a cache patch on the frontend (`services/liveCache.ts`).

Run `npm run test:int -- realtime`, then the `security-reviewer` agent (room leaks).
