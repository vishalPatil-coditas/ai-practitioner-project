# admin (frontend): feature plan

**Contract:** [SPEC.md](SPEC.md) · **Design:** [design.html](design.html) (also `layout.html#s-admin`) · **Work items:** [tasks.md](tasks.md)
**QA suites:** [backend admin test-cases](../../../../backend/src/modules/admin/test-cases.md) (settings, data tools), [users test-cases](../../../../backend/src/modules/users/test-cases.md) (`/admin/users`), [audit test-cases](../../../../backend/src/modules/audit/test-cases.md) (`/admin/audit`)
**Backend:** [admin](../../../../backend/src/modules/admin/plan.md), [users](../../../../backend/src/modules/users/plan.md), [audit](../../../../backend/src/modules/audit/plan.md) · **Global plan:** [plan.md](../../../../plan.md) task F10
**Status:** Basic version built (F10, 2026-12-13). One `/admin` page has three tabs: settings (one form), users (create, actions, rename) and audit (action filter). The three routes, the settings tabs, the template preview, pass unblock and the data tools (correction, anonymise, retention run) are not built yet. The backend API for all of them exists.

## 1. Scope

The Admin console:
- Users and credentials.
- Settings: pass pool, grace, office hours, alerts, invite template with privacy notice, retention.
- Pass unblock.
- The audit log.
- Visit correction with a reason, candidate anonymisation on request, and the retention run.

## 2. Spec versus build

| Spec | Built today (`AdminPage.tsx`, 140 lines) | Gap |
|---|---|---|
| Routes `/admin/users`, `/admin/settings?tab=…`, `/admin/audit?tab=log\|tools` | Single `/admin` route with local tabs | Missing routes and deep links (AC 23) |
| Users: role and status filters, search, 25-per-page pager, row menus per state, role-change warning, own-row disabled | Table with create, deactivate/activate/unlock/reset, rename | Missing filters, pager, menus, role edit (AC 24–28) |
| `CredentialRevealDialog` that can't be dismissed except by "I have noted it", with Copy | Credential shown after create or reset | Check dismiss rules (AC 1) |
| Settings tabs General · Passes · Alerts & operations · Invite email · Retention; sticky save bar; E8 confirmation; 412 conflict | One form: grace, retention, passes-full, hours, pass numbers, office name/address, privacy notice | No tabs, no invite subject/body or cancellation template, no E8 confirmation, no conflict banner (AC 5–7, 9, 18, 19) |
| `TemplatePreviewDialog` (sandboxed iframe) and `PlaceholderPalette` | Not built | Missing (AC 8) |
| `PassesPanel` with unblock | Not built | Missing (AC 10) |
| Audit: filters (entity, id, actor, action, from/to), Load more with cursor, `AuditDiff`, `meta` | Action filter only | Missing (AC 11, 12, 22, 32) |
| Data tools: `VisitFinder`, `VisitCorrectionPanel`, `AnonymiseCandidatePanel`, `RunRetentionButton` (typed-word confirm) | Not built | Missing (AC 13–16, 20, 21, 30, 31) |

## 3. Approach for the remaining work

1. Split into three routes and the SPEC §4 components, keeping today's behaviour.
2. Users: filters, pager, row menus, credential reveal rules, role edit with the sign-out warning.
3. Settings: tabbed `SettingsForm` (RHF + Zod mirroring backend bounds), sticky save bar, E8 confirmation, `useSettingsConflict` for 412, invite templates with the placeholder palette and preview, `PassesPanel` with unblock.
4. Audit: full filters in the URL, cursor "Load more", diff and meta display.
5. Data tools: visit finder, correction panel (only changed fields, reason ≥ 10), anonymise (typed word plus reason), retention run (typed word, then a toast linking to the audit log).
6. Add Vitest tests for the schemas (settings bounds, template placeholder rules), and Playwright for settings save and correction.

## 4. Rules that must not regress

- Full-body PUT with `If-Match`. No-op saves show no error.
- `idleLockMinutes` is never in the form.
- Note fields show "Don't enter phone numbers or emails".
- TA gets the Forbidden page and no admin request is sent.

## 5. Verify

`cd frontend && npm run typecheck && npm run lint && npm test`. Then run the `ui-reviewer`, `ux-reviewer` and `security-reviewer` agents (Admin-only actions).
