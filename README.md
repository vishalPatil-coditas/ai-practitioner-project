# Interview & Visitor Management (IVM)

A web app that coordinates interview-day candidate visits between the Talent Acquisition (TA) team and the office gate. TA schedules candidates; Security records arrival, entry and exit; everyone sees one real-time view of the day, and the limited pool of visitor passes is enforced automatically. It tracks the **visit only** (no interview rounds, feedback or hiring outcomes), for a single office.

## Roles

| Role | What they do |
|---|---|
| **Admin** | Manages users, settings (pass limit, retention) and the audit log; handles data-removal requests. |
| **TA** | Schedules candidates, sends invites, watches the live dashboard, handles no-shows and the next-candidate flow, runs reports. |
| **Security** | Works the gate screen: scans the candidate QR or searches by name, then marks arrived, admitted (entry) and exited. Signs in with a 6-digit PIN. |

## Tech stack

- **Backend:** NestJS 10 (TypeScript), Prisma, PostgreSQL, Socket.IO for realtime, pg-boss for background jobs, AWS SES / SMTP for email.
- **Frontend:** React 18, Vite, TanStack Query, React Router, Tailwind, Zod.
- **Tests:** Jest (backend), Vitest and Playwright (frontend).

## Project layout

    backend/src/modules/   auth, users, scheduling, invites, gate, coordination,
                           reporting, admin, audit, realtime, jobs
    backend/src/config/    env schema and runtime settings
    backend/src/database/  Prisma schema, migrations, seeds
    frontend/src/features/ auth, dashboard, scheduling, gate, coordination, reports, admin
    .github/workflows/     CI

Each module and feature folder has a `SPEC.md` describing its behaviour.

## Run it locally (Windows, PowerShell)

Needs Node 20+ and PostgreSQL installed (binaries only; no system database or password is used).

    .\start-local.ps1     # private Postgres on :54330, migrations, seed, backend :3000, frontend :5173
    .\stop-local.ps1

Then open http://localhost:5173.

- The script seeds an Admin account. On first run the script generates a random initial password (and a random credential pepper), saves them in `.local/` (git-ignored), and prints the sign-in at the end. You are asked to change the password on first sign-in.
- In **Admin > Users**, create a TA and a Security user (the initial credential is shown once).
- Logs and the local database live in `.local/` (git-ignored).

Environment variables are validated at startup by `backend/src/config/env.schema.ts`; see `backend/.env.example` for the full list.

## Common commands

Backend (`cd backend`):

| Command | Purpose |
|---|---|
| `npm run start:dev` | Run with file watching |
| `npm run build` / `npm run typecheck` | Compile / type-check |
| `npm run lint` / `npm run lint:deps` | ESLint / module layering rules |
| `npm run db:migrate:dev` | Create and apply a migration |
| `npm run db:migrate:deploy` | Apply existing migrations |
| `npm run db:seed` / `db:seed:dev` | Baseline seed / seed with dev data |
| `npm run db:reset` | Reset the database |

Frontend (`cd frontend`): `npm run dev`, `npm run build`, `npm run typecheck`, `npm run lint`.

## Tests

- Backend: `cd backend; npm run test:unit`. Integration (`test:int`) and e2e (`test:e2e`) need `TEST_DATABASE_ADMIN_URL` pointing at a Postgres you can create databases in.
- Frontend: `cd frontend; npm test`. Browser flows: start the app, then `npm run test:e2e` (uses installed Chrome).

## Documentation

| File | What it holds |
|---|---|
| [requirement.md](requirement.md) | Requirements, tagged confirmed / recommended / assumed / open |
| [plan.md](plan.md) | Implementation plan, task by task |
| [task.md](task.md) | Progress tracker and session log (read first when resuming work) |
| [product-decisions.md](product-decisions.md) | Product-owner answers to the QA open questions and global API rules |
| [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) | Steps and sign-offs before go-live |
| [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) | Items that still need people or infrastructure |
| [DELETION_RUNBOOK.md](DELETION_RUNBOOK.md) | How to handle a candidate data-removal request (DPDP) |

## Module and feature docs

Every backend module (`backend/src/modules/<module>/`) and frontend feature (`frontend/src/features/<feature>/`) carries the same set of files, so a change starts from the requirement and ends in a reviewed PR:

| File | What it holds | Where |
|---|---|---|
| `SPEC.md` | The contract: rules, endpoints, edge cases, acceptance criteria | every module and feature |
| `test-cases.md` | Manual QA suite (UI and API) | backend modules; each frontend `plan.md` links the suite that covers its screens |
| `design.html` | Static screen designs for UX review, built on the real `src/styles` CSS | frontend features |
| `plan.md` | How it is built, rulings made, spec-versus-build gaps, how to change it | every module and feature |
| `tasks.md` | Done and open work items with IDs, dependencies and verify command | every module and feature |

The root `plan.md` and `task.md` stay the project-wide plan and ledger; module `tasks.md` files hold the detail.

## Pull request reviews

Every PR fills in [.github/pull_request_template.md](.github/pull_request_template.md) and runs the reviewers that apply. They are Claude Code agents in [.claude/agents/](.claude/agents/); in a Claude Code session on the branch, ask for example "run the security-reviewer agent on this branch".

| Reviewer | Checks | Run when |
|---|---|---|
| [code-reviewer](.claude/agents/code-reviewer.md) | Correctness, module layering, single-writer rules, time and concurrency rules, tests | Any code change |
| [security-reviewer](.claude/agents/security-reviewer.md) | Auth, RBAC, sessions, CSRF, injection, PII and secrets | Routes, auth, data access, logging, exports, email, sockets |
| [ui-reviewer](.claude/agents/ui-reviewer.md) | Design system: tokens, shared components, target sizes, states, accessibility | Anything under `frontend/src` or a `design.html` |
| [ux-reviewer](.claude/agents/ux-reviewer.md) | Flows against the feature SPEC UX rules, copy, errors, offline, confirmations | A user flow changes, or a `design.html` is added or changed (UX review before build) |

Each reviewer ends with a one-line verdict; paste it into the PR's Reviews table. Work is done on a short-lived branch and merged to `main` by PR (trunk-based).

## Troubleshooting

- **Invites show as failed locally:** no email provider is configured, so nothing is sent. This is expected.
- **Camera QR scanning does not work:** use Chrome or Edge, over `localhost` or HTTPS.
- **`PostgreSQL binaries not found`:** install PostgreSQL under `C:\Program Files\PostgreSQL`; the script looks there.
- **Port already in use:** run `.\stop-local.ps1`, or check `.local\pids.txt` for leftover processes.
- **Start from a clean database:** run `.\stop-local.ps1`, delete `.local\pgdata`, and run `.\start-local.ps1` again.
