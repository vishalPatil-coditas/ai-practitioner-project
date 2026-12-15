# realtime: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd backend && npm run test:int -- realtime`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| RT-1 | Gateway handshake: cookie, origin, device id, 5-socket quota | B19 | [x] | `realtime.int-spec.ts` |
| RT-2 | Role rooms, `server.hello`, subscribe/unsubscribe limits and rate limit | B19 | [x] | `realtime.int-spec.ts` |
| RT-3 | FIFO fan-out with staff vs Security-safe payloads; debounced counters | B19 | [x] | `realtime.int-spec.ts` |
| RT-4 | Lock keeps socket and leaves data rooms; revoke disconnects | B19 | [x] | `realtime.int-spec.ts` |
| RT-5 | Tick, day change, expiry sweep | B19 | [x] | `realtime.int-spec.ts` |
| RT-6 | Alert forwarding and `ref` on coordination events | B14/B15 | [x] | `alerts.int-spec.ts` |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| RT-7 | Time N1 (≤ 3 s) with two browsers and a gate tablet | devices | [ ] | RELEASE_CHECKLIST §2 |
| RT-8 | Realtime end-to-end variants (reconnect vs snapshot race, out-of-order) on the full app (RF4) | — | [ ] | Deferred in B20 |
| RT-9 | Root spec: `invite_delivered` cause, locked reconnect wording (§7.1, §7.2) | — | [ ] | Spec text only |

## Adding a task

Next free ID is `RT-10`.
