# Interview & Visitor Management (IVM)

## Run it locally (Windows, PowerShell)
Needs Node 20+ and PostgreSQL installed (binaries only; no system database or password is used).

    .\start-local.ps1     # private Postgres on :54330, migrations, seed, backend :3000, frontend :5173
    .\stop-local.ps1

Open http://localhost:5173 and sign in as `root` / `Local-admin-passphrase-2026` (Admin; you will be asked to change it).
In Admin > Users create a TA and a Security user (the initial credential is shown once). Security signs in with the 6-digit PIN and lands on the gate screen.

Emails are not sent locally (no provider configured); invites show as failed. Camera QR scanning needs Chrome/Edge over localhost or HTTPS.

## Tests
- Backend: `cd backend; npm run test:unit` (integration/e2e need `TEST_DATABASE_ADMIN_URL`).
- Frontend: `cd frontend; npm test`; browser flows: start the app, then `npm run test:e2e` (uses installed Chrome).

See `task.md` (progress), `RELEASE_CHECKLIST.md` and `OPEN_QUESTIONS.md`.
