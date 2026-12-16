# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Per-app guidance lives in [backend/CLAUDE.md](backend/CLAUDE.md) and [frontend/CLAUDE.md](frontend/CLAUDE.md); read the one for the app you are changing. This file covers what spans both.

## What this is

IVM (Interview & Visitor Management): coordinates interview-day candidate visits between Talent Acquisition (TA) and the office gate (Security). Tracks the **visit only** (no interview rounds or hiring outcomes), single office, India (IST) only. Roles: `admin` (⊇ `ta`), `ta`, `security` (separate branch; gate tablet, 6-digit PIN).

- `backend/` NestJS 10 modular monolith, Prisma + PostgreSQL 16, pg-boss, Socket.IO. **Must run as a single instance** (pg-boss timers, in-process sweeper and Socket.IO depend on it).
- `frontend/` React 18 + Vite + TanStack Query PWA. Served same-origin with the API (cookie `SameSite=Strict`, no CORS in the browser); in dev Vite proxies `/api` and `/socket.io` to `:3000`.
- `infra/` Terraform/CD **plan only** (no AWS account yet); nothing is provisioned.

## How the pieces fit

- **Domain core:** a `Visit` moves through `scheduled -> arrived_waiting -> inside -> stepped_out -> exited`, with side states `no_show`, `cancelled`, `rescheduled`. Late, ready, back-entered and left-before-admit are boolean flags, not statuses. Admitting a candidate allocates one of a limited pool of visitor passes (default 15, states `free / in_use / blocked`) atomically; if no pass is free, admit is refused. Unscheduled walk-ins are a separate `UnscheduledArrival` that TA resolves into a real visit. Every state change goes through one state machine in `backend/src/modules/scheduling/`.
- **Who does what:** TA schedules/imports candidates (CSV/Excel) and an invite email with a QR code goes out; Security scans the QR (or searches) and marks arrived, admitted, exited; TA watches the live dashboard and handles late, no-show and alerts; Admin manages users, settings (pass limit, retention) and audit.
- **Request path:** browser -> `/api/v1` (REST, JSON envelope, session cookie) and `/socket.io` namespace `/live`. A mutation commits one DB transaction (state change + `VisitEvent` + `AuditLog` + pass change), then publishes domain events *after commit*; the realtime module fans them out to connected clients, whose caches apply them only if the entity `version` is newer. There is no replay: every (re)connect refetches a REST snapshot, and the UI polls snapshots while disconnected.
- **Background work:** pg-boss jobs (daily tick, late-check, reconcile jobs, housekeeping/retention, email sending) run inside the same backend process.
- **Email:** `EmailProvider` adapter, SMTP (Mailpit) locally, AWS SES in production with an SNS bounce webhook. With no provider configured locally, invites show as failed; that is expected.
- **Where the detail lives:** backend layering and write ownership in [backend/CLAUDE.md](backend/CLAUDE.md); UI layering, data layer and live cache in [frontend/CLAUDE.md](frontend/CLAUDE.md).

## Running it (Windows / PowerShell)

```powershell
.\start-local.ps1   # private Postgres on :54330, migrate, seed, backend :3000, frontend :5173 -> http://localhost:5173
.\stop-local.ps1
```

Needs Node 20+ and PostgreSQL binaries under `C:\Program Files\PostgreSQL`. It runs the **built** backend (`dist/main.js`; builds only if missing), so after backend changes run `npm run build` in `backend/` before restarting. Secrets (pepper, seeded admin password) are generated into `.local/` (git-ignored); do not move them into the repo. If the pepper changes, existing password hashes stop verifying.

## Specs are the source of truth

This repo is spec-driven. Before changing a backend module or frontend feature, read, in order: root [task.md](task.md) (progress ledger and session rules), then the folder's `SPEC.md` (the contract), `plan.md` (rulings already made; do not re-raise them as bugs) and `tasks.md`. Every source folder carries a `SPEC.md`; `backend/SPEC.md` and `frontend/SPEC.md` are the canonical roots. Supporting docs: [requirement.md](requirement.md), [plan.md](plan.md), [product-decisions.md](product-decisions.md) (PD-* answers and global API rules), [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

Spec ids (D28, R12, PD-R2, N7, FD-6, ...) are cross-referenced in code comments and docs; grep for them in the SPEC files to find the rationale. SPECs describe the target design: the built tree can lag, most visibly in the frontend (one page file per feature, a single `App.tsx` router, no coordination feature code yet), so check the actual files and `task.md` status before assuming something exists.

Session rules from `task.md`: claim a task (`[~]`) before coding, mark `[x]` only after its verify command passes, record surprises under "Open issues" instead of guessing, and append a Session log row at the end.

## Cross-cutting conventions (both apps)

- **Time:** store UTC, display/accept IST. `visitDate` is an IST `YYYY-MM-DD` string handled as a string (never `new Date('YYYY-MM-DD')`). No `new Date()` / `Date.now()` / moment / dayjs outside `backend/src/common/time` and `frontend/src/utils/time.ts` (lint-enforced). Tests run with `TZ=Asia/Kolkata`.
- **Wire format:** lowercase `snake_case` enum values; responses `{data, meta?}` or `{error:{code,message,details?,requestId}}`. Frontend enums/DTOs in `frontend/src/types` are **hand-mirrored** from the backend with a drift test against `schema.prisma`: change both sides together.
- **Concurrency:** mutable entities carry `version`; edits send `If-Match: "<n>"` (428 missing, 422 malformed, 412 stale). A save that changes nothing bumps no version and writes no audit row or event. Create/gate/invite-resend/import-commit mutations use `Idempotency-Key`.
- **Strict bodies:** unknown request-body keys are rejected with 422 (PD-R2), so clients must build bodies from explicit field lists.
- **No PII in logs, URLs, storage or audit payloads.** Candidate data is anonymised by retention/on-request flows ([DELETION_RUNBOOK.md](DELETION_RUNBOOK.md)).
- **Offline:** there is deliberately no offline queue; mutations are disabled offline (gate falls back to a paper log).

## Git and PRs

- Trunk-based: short-lived branch, merge to `main` by PR; fill [.github/pull_request_template.md](.github/pull_request_template.md).
- Commit with `--no-verify` and no AI attribution trailers (per `task.md`).
- Before opening a PR, run the reviewer agents in `.claude/agents/` that apply (`code-reviewer` for any code, `security-reviewer` for routes/auth/data/logging/email/sockets, `ui-reviewer` for `frontend/src` or `design.html`, `ux-reviewer` for flow changes) and paste each one-line verdict into the PR.
- CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs `TZ=Asia/Kolkata`. Backend job: lint, `lint:deps`, `lint:migrations`, `prisma validate/format` (must leave `schema.prisma` unchanged), typecheck, unit, migrate + drift check, **already-applied migrations must not be modified or deleted/renamed (PR only)**, seed twice (idempotency), integration, e2e, build. Frontend job: lint, typecheck, vitest, build. Playwright is not in CI.
