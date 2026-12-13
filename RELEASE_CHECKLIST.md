# Release readiness checklist (H1)

Status key: **Verified** = covered by an automated test that passes in this repo; **Partial** = covered in part, gap named; **Open** = needs a human, a real environment or infrastructure that was not available during build.

Last updated: 2026-12-13. Backend: 112 unit, 257 integration, 4 e2e. Frontend: 14 unit, 6 Playwright (Chrome) tests.

## 1. Edge cases (requirement.md §9)

| # | Case | Status | Evidence / gap |
|---|---|---|---|
| E1 | Very early arrival waits outside until Ready | Verified | `pass-admit.int-spec.ts`, `full-day.e2e-spec.ts`; Playwright Flow A marks Ready before Admit is enabled |
| E2 | QR for another date / cancelled | Verified (API) | `gate-api.int-spec.ts` (QR_* errors, unscheduled offer). UI: Playwright covers unknown QR only |
| E3 | Lost email / no phone: search by name or phone | Verified | `gate-api.int-spec.ts` search; Playwright search by name |
| E4 | Same name: phone last 4, requirement, slot shown | Verified | `phoneLast4` in gate DTO tests; rendered in gate list row |
| E5 | Passes full + Ready queue; alert after X minutes | Verified (backend) | `alerts.int-spec.ts` passes-full check. UI of the queue ordering not browser-tested |
| E6 | Forgotten exit: end-of-day report and correction | Verified (backend) | `scheduling.int-spec.ts` closeOpen, `admin.int-spec.ts` corrections. Correction matrix items T-A..T-E are TBD in the spec |
| E7 | Pass not returned is blocked until Admin clears | Verified | `pass-admit.int-spec.ts`, `admin.int-spec.ts` |
| E8 | Admin lowers N below the current inside count | Verified | `pass-admit.int-spec.ts` POOL_FULL path |
| E9 | No-show turns up later; TA undoes with reason | Partial (UI) | Backend `coordination.int-spec.ts`. Dashboard now uses a Sheet for the reason; not browser-tested |
| E10 | Two requirements on one day | Open | Spec question O5 is unanswered; one visit per candidate per day is enforced (D21) |
| E11 | Gate offline: paper fallback, flagged back-entry | Partial | Back-entry rule (60 s, `BACKDATE_INVALID`) verified in `scheduling.int-spec.ts`; offline banner (≤2 s) verified in Playwright. Gate UI for entering back-dated times is not built |
| E12 | Left before admit | Verified | `gate-api.int-spec.ts`, state machine spec |
| E13 | Pull-forward declined; try next | Verified | `coordination.int-spec.ts` `SLOT_NOT_EARLIER`; Playwright Flow B (suggestions sheet, slot-time picker, move) |
| E14 | Invite email bounce flagged | Verified | `invites.int-spec.ts`; Schedule page shows "Invite failed" (checked in Chrome) |
| E15 | Shift change on shared device | Verified (backend) | Sessions/lock/switch user tests; wrong-PIN lock Playwright test. Per-user attribution in `audit.int-spec.ts` |

## 2. Non-functional requirements

| # | Item | Status | Evidence / gap |
|---|---|---|---|
| N1 | Dashboard propagation ≤3 s | Open | Fan-out is event-driven (`realtime.int-spec.ts`); needs two browsers and a gate tablet to time |
| N2 | Scan→arrived ≤5 s on mid-range tablet | Open | Desktop Chrome Playwright run: tap→arrived well under 1.5 s. Tablet timing not measured |
| N3 | Admit storm under k6 | Open | Atomic admit and advisory lock covered by concurrency integration tests; k6 smoke never run |
| N5 | Paper-fallback drill | Open | See E11 |
| N11 | Backups 30 days, RPO 24 h / RTO 4 h, restore test | Open | Needs production infrastructure |
| A11y | axe: 0 serious/critical | Verified | Playwright: login, gate, dashboard, schedule, reports, admin. Contrast issue on dimmed alerts and an empty-listbox role were fixed |
| Bundle | login ≤200 kB gzip, gate ≤250 kB gzip | Verified | Build: main ≈86 kB gzip, gate chunk ≈5 kB gzip (no WASM scanner yet) |
| PWA | Installable manifest, no `/api` in precache | Verified (static) | `pwa.spec.ts` on `dist/`. Chrome installability check passes (Playwright, CDP; Lighthouse 12 dropped its PWA audit); offline banner verified |
| Other N2/N4/N6–N10/N12 | Not individually walked | Open | Needs a pass against a seeded environment |

## 3. Operations (needs deployment environment)

- [ ] (needs servers) HTTPS-only deployment; cookie `Secure` flag on (`COOKIE_SECURE=true`); CSP header review
- [ ] (needs servers) Daily DB backups, 30-day retention, documented restore test
- [ ] (needs servers) Health monitoring on `/api/health/ready`
- [ ] (needs servers) SES sender verified, SNS webhook subscribed (real email never sent during development)
- [ ] Production config hard rules (pepper, origins) validated by a real boot with production env

## 4. Release blockers

| Item | Status |
|---|---|
| Licensed logo and PWA icons | Open: placeholder icons (`frontend/public/icon-*.png`), theme colour `#12263F` approved |
| QR scanner | Built with the browser BarcodeDetector API (no WASM); typed/hardware-scanner input is the fallback; only smoke-tested with a fake camera, not with a real QR on a tablet |
| Spec questions O5, O7/O9/O10/O17/O26/O27 | Open: see `task.md` rulings |
| Deferred backend items (QA tooling, past-day metrics cache, correction matrix T-A..T-E, coverage gates, queue lag health) | Deferred: see `task.md` |
| CI (GitHub Actions) and docker-compose never executed | Open |

## 5. Retention and privacy (DPDP)

- Retention purge job and anonymisation are implemented and integration-tested (`admin.int-spec.ts`).
- Dry run on production-shaped data: **Open** (needs a server copy). Retention and deletion-request process: **approved**.
- Deletion-request procedure: an Admin anonymises the candidate from the Admin area (audited, `visit.*` history keeps no personal data); the retention job purges aged records after the configured months (default 6). Runbook: `DELETION_RUNBOOK.md` (response period to be filled in by HR/Legal).
