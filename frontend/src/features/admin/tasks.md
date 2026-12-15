# admin (frontend): tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../../../../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

**Verify:** `cd frontend && npm run typecheck && npm run lint && npm test`

## Done

| ID | Task | Global | Status | Evidence |
|---|---|---|---|---|
| FADM-1 | Admin page with Settings / Users / Audit tabs | F10 | [x] | `AdminPage.tsx`; axe test |
| FADM-2 | Settings form (grace, retention, passes-full, hours, pass numbers, office, privacy notice) with `If-Match` | F10 | [x] | `AdminPage.tsx` |
| FADM-3 | Users: create (credential shown once), deactivate/activate, unlock, reset, rename | F10 | [x] | `AdminPage.tsx` |
| FADM-4 | Audit feed with action filter | F10 | [x] | `AdminPage.tsx` |

## Open

| ID | Task | Spec AC | Depends on | Status | Notes |
|---|---|---|---|---|---|
| FADM-5 | Routes `/admin/users`, `/admin/settings?tab=`, `/admin/audit?tab=`; split into SPEC §4 components | 23 | — | [ ] | Update `app/App.tsx` and nav |
| FADM-6 | Users: role/status filters, search, 25-per-page pager, row menus by state, own row disabled | 25–27 | FADM-5 | [ ] | |
| FADM-7 | `CredentialRevealDialog` (no Esc/outside close, Copy, "I have noted it") | 1 | FADM-5 | [ ] | |
| FADM-8 | Edit user role with sign-out warning; Security ↔ staff not offered | 24, 28 | FADM-6 | [ ] | |
| FADM-9 | Tabbed `SettingsForm`, sticky save bar, Zod bounds, E8 confirmation, 412 conflict banner | 5–7, 9, 18, 29, 33 | FADM-5 | [ ] | |
| FADM-10 | Invite and cancellation templates, `PlaceholderPalette`, `TemplatePreviewDialog` (sandboxed iframe) | 8, 19 | FADM-9 | [ ] | |
| FADM-11 | `PassesPanel` with unblock (`?tab=passes`) | 10 | FADM-9 | [ ] | |
| FADM-12 | Audit filters in URL, cursor "Load more", `AuditDiff`, `meta`, "Former user" | 11, 12, 22, 32 | FADM-5 | [ ] | "Former user" waits on USR-7 |
| FADM-13 | Data tools: `VisitFinder` + `VisitCorrectionPanel` (changed fields only, reason ≥ 10) | 13, 14, 21, 31 | FADM-5 | [ ] | |
| FADM-14 | `AnonymiseCandidatePanel` (typed word + reason, `ACTIVE_VISITS` message) | 15, 20, 30 | FADM-13 | [ ] | |
| FADM-15 | `RunRetentionButton` (typed word, 202 toast linking to the audit log) | 16 | FADM-5 | [ ] | |
| FADM-16 | 429 handling keeps form values | 34 | — | [ ] | |
| FADM-17 | Vitest for settings and template schemas; Playwright settings save and correction | — | FADM-9, FADM-13 | [ ] | |
| FADM-18 | Design review follow-ups (PR #7): correction side-by-side with visit search; retention wording from settings; user dialogs and role warning; readable audit rows with seconds; E8 as ConfirmDialog; PIN display class; missing tabs and states | review | — | [ ] | UX/UI review of design.html, 2026-12-15 |

## Adding a task

Next free ID is `FADM-19`.
