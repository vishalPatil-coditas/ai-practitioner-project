## What and why

<!-- One or two sentences. Link the requirement / module task (e.g. backend/src/modules/gate/tasks.md G-T3). -->

## Module(s) touched

<!-- e.g. backend: gate, coordination · frontend: gate -->

## Docs updated

- [ ] `SPEC.md` (if behaviour or contract changed)
- [ ] `plan.md` (new rulings or approach)
- [ ] `tasks.md` (status of the tasks this PR completes)
- [ ] `test-cases.md` (new or changed QA cases)
- [ ] `design.html` (screen added or changed)
- [ ] Not needed: <!-- say why -->

## How it was tested

<!-- Commands run and their results, e.g. `npm run test:int` (12 passed), Playwright flow, manual check in Chrome. -->

## Reviews

Run each reviewer that applies (in Claude Code: "run the security-reviewer agent on this branch") and paste its verdict line.

| Reviewer | Needed when | Verdict |
|---|---|---|
| `code-reviewer` | any code change | |
| `security-reviewer` | routes, auth, data access, logging, exports, email, sockets, candidate data | |
| `ui-reviewer` | anything under `frontend/src` or a `design.html` | |
| `ux-reviewer` | a user flow changes, or a new/changed `design.html` | |
