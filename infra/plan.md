# Infrastructure: plan (Terraform and CD)

**Status:** Design only. There is no AWS account yet, so nothing is provisioned. Work items are in [tasks.md](tasks.md).
**Inputs:** `requirement.md` (D29 single instance, D31 SES, N11 backups), `RELEASE_CHECKLIST.md` §3, `OPEN_QUESTIONS.md` (O9 sender, O26 RPO/RTO), `backend/.env.example`.

## 1. Target (AWS, region `ap-south-1` Mumbai unless IT says otherwise)

| Need | AWS service | Notes |
|---|---|---|
| Network | VPC, 2 public and 2 private subnets, NAT gateway | Database and backend in private subnets |
| Database | RDS PostgreSQL 16, `db.t4g.small`, 20 GB gp3 | Daily automated backups kept 30 days (N11); not publicly accessible; encrypted |
| Backend | ECS Fargate, **1 task** (0.5 vCPU, 1 GB) behind an ALB | Single instance is required (D29: pg-boss timers, in-process sweeper, Socket.IO). ALB idle timeout 120 s for WebSockets |
| Frontend | S3 (private) plus CloudFront with origin access control | PWA static files; `/api/*` and `/socket.io/*` routed by CloudFront to the ALB, so the cookie stays same-site |
| Email | SES domain identity with DKIM, SNS topic for bounces and complaints | SNS subscription points at the backend webhook. Needs the sender domain (O9) |
| Secrets | SSM Parameter Store (SecureString) | `CREDENTIAL_PEPPER` (32+ chars), database password, SMTP/SES settings |
| TLS and DNS | ACM certificates, Route 53 records | HTTPS only; `COOKIE_SECURE=true` |
| Monitoring | CloudWatch logs (30 days), alarms on ALB 5xx, unhealthy target, RDS CPU/storage, ECS task stopped | Target health check `GET /api/health/ready` |
| Images | ECR repository for the backend image | Keep the last 10 images |

Rough cost: about USD 90–120 a month for one environment. The NAT gateway, RDS and the ALB are most of it.

## 2. Terraform layout (to be written when the account exists)

```
infra/terraform/
  modules/
    network/    vpc, subnets, nat, security groups
    database/   rds postgres, parameter group, backups
    backend/    ecr, ecs cluster/service/task, alb, target group, autoscaling fixed at 1
    frontend/   s3 bucket, cloudfront, oac, behaviours for /api and /socket.io
    email/      ses identity + dkim, sns topic + https subscription
    secrets/    ssm parameters (values set outside terraform)
    monitoring/ log groups, alarms, sns alarm topic
  envs/
    dev/   main.tf, terraform.tfvars, backend.tf (s3 state + dynamodb lock)
    prod/  same, bigger RDS, deletion protection on
  tests/   *.tftest.hcl using mock_provider "aws" (no account needed)
```

Rules:
- State lives in an S3 bucket with versioning and a DynamoDB lock table, bootstrapped once by hand.
- No secret values in `.tf` or `.tfvars` files. Terraform creates the parameter names; an Admin sets the values.
- Prod has `deletion_protection = true` on RDS and `prevent_destroy` on the database and state bucket.
- Tags on everything: `app=ivm`, `env=<dev|prod>`, `owner=<team>`.

## 3. Deploy (CD), after CI is green on `main`

1. Build the backend image, push it to ECR with the commit SHA as the tag.
2. Run database migrations as a one-off ECS task (`npm run db:migrate:deploy`), then `db:seed` (it is idempotent).
3. Update the ECS service to the new task definition and wait for it to become stable (health check `/api/health/ready`).
4. Build the frontend, sync it to S3, and invalidate CloudFront.
5. If any step fails, stop and keep the previous task definition. Never roll back a migration automatically; applied migrations are immutable (CI C4).

`dev` deploys on every merge to `main`. `prod` deploys by a manual GitHub Actions approval using an environment protection rule. AWS access uses GitHub OIDC with an IAM role, not stored keys.

## 4. Checks that need no AWS account

- `terraform fmt -check` and `terraform validate` on every PR (CI job with `hashicorp/setup-terraform`).
- `terraform test` with `mock_provider "aws"` asserting the rules above. Examples: the RDS instance is not public, backups are kept 30 days, ECS desired count is 1, the S3 bucket blocks public access.
- `tflint` with the AWS ruleset.

## 5. Open decisions (who)

| Decision | Owner | Default assumed here |
|---|---|---|
| AWS account and billing | IT | none yet: blocks everything |
| Region | IT | `ap-south-1` |
| Sender domain and SPF/DKIM (O9) | TA / IT | placeholder `ivm.example.com` |
| RPO/RTO and restore test (O26) | IT | 24 h / 4 h, 30-day backups |
| ECS Fargate vs App Runner | Engineering | ECS Fargate (WebSockets plus fixed single task) |
| Custom domain for the app | IT | placeholder |
