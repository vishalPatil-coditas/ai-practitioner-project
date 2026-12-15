# Infrastructure: tasks

Companion to [plan.md](plan.md). Rules as in the root [task.md](../task.md).

**Status legend:** `[ ]` not started · `[~]` in progress · `[x]` done and verified · `[!]` blocked

## Done

| ID | Task | Status | Evidence |
|---|---|---|---|
| INF-1 | CI on every PR (backend lint/unit/migrations/integration/e2e, frontend lint/typecheck/unit/build) | [x] | `.github/workflows/ci.yml`; hang fixed in PR #8 |
| INF-2 | Infrastructure and deploy design | [x] | [plan.md](plan.md) |

## Open

| ID | Task | Depends on | Status | Notes |
|---|---|---|---|---|
| INF-3 | AWS account, billing, region decision | IT | [!] | Blocks INF-6 onward |
| INF-4 | Sender domain, SPF/DKIM (O9); RPO/RTO sign-off (O26) | TA / IT | [!] | Needed for the email and database modules |
| INF-5 | Terraform modules and envs as in plan §2, with `terraform test` mock-provider tests | — | [ ] | Can be written and validated without an account |
| INF-6 | Bootstrap remote state (S3 + DynamoDB) and GitHub OIDC role | INF-3 | [ ] | One-off, by hand |
| INF-7 | `terraform apply` for `dev`; set SSM secret values | INF-5, INF-6 | [ ] | |
| INF-8 | CI job: `terraform fmt -check`, `validate`, `test`, `tflint` | INF-5 | [ ] | Uses `hashicorp/setup-terraform` |
| INF-9 | `deploy.yml`: build → ECR → migrate task → ECS update → S3 sync + CloudFront invalidation | INF-7 | [ ] | dev on merge, prod with manual approval |
| INF-10 | Playwright job in CI against a booted backend and frontend | — | [ ] | Runs the specs from PR #9 |
| INF-11 | Restore test from an RDS snapshot; record in RELEASE_CHECKLIST §3 | INF-7 | [ ] | N11 |
| INF-12 | `prod` environment and first release | INF-9, INF-11 | [ ] | |

## Adding a task

Next free ID is `INF-13`.
