# Phase 4: DevOps, Free-Tier Production Hosting & AWS IaC Practice Lab

**Owner:** DevOps Track (Collaborator Guide)  
**Goal:** Ship SpendWise live for 2–3 users at **\$0/month** using **Track 1 (Option B — Managed Serverless Free Tiers)**, while optionally practicing production AWS Infrastructure-as-Code via **Track 2 (AWS Terraform Learning Lab)**.

---

## Choose Your Track Clearly

| Track                                                       | Purpose                                                      | Monthly Cost                                                | Key Services                                                                                                                                                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Track 1: Option B Serverless** _(Live Production)_        | Always-available app for 2–3 users                           | **\$0/month**                                               | **Vercel Hobby** (`web`), **Koyeb/Render Free** (`api` + `ai`), **Neon/Supabase Free** (`PostgreSQL 18 + pgvector`), **Cloudflare R2 Free** (`documents`), **GitHub Actions** (`CI/CD + Cron + Backups`) |
| **Track 2: AWS Terraform Lab** _(Learning & Practice Only)_ | Hands-on Terraform, VPC, ECS Fargate, RDS, ALB, ACM practice | **Paid if left running** (~\$25–\$50+/mo for Fargate + ALB) | `infrastructure/terraform/` modules (`vpc`, `rds-postgres`, `redis`, `s3-vault`, `ecs-cluster`) — **must run `terraform destroy` immediately after verification**                                        |

---

## Milestone 4.1: Production Containers & Hardened Runtime _(Shared Foundation)_

Applies to both Option B container hosts (Koyeb/Render) and AWS ECS Fargate.

### Step-by-Step Walkthrough

#### Step 4.1.1 — Add `.dockerignore` & Harden Existing Dockerfiles

- [ ] `[DevOps]` `[P0]` Create a root `.dockerignore` excluding `node_modules`, `.next`, `dist`, `.git`, `.env*`, `.venv`, `data/raw`, `coverage`, and `*.tfstate*` so build contexts stay tiny and secrets never enter image layers.
- [ ] `[DevOps]` `[P0]` Harden [`infrastructure/docker/api.Dockerfile`](../../infrastructure/docker/api.Dockerfile):
  - Copy built `@spendwise/shared` (`dist/` + `package.json`) and `apps/api/dist/` + `apps/api/drizzle/` (required to run Drizzle migrations from the container!).
  - Run as non-root `USER node` (Alpine built-in UID `1000`).
  - Add `HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD wget -qO- http://127.0.0.1:4000/api/v1/health || exit 1`.
- [ ] `[DevOps]` `[P0]` Harden [`infrastructure/docker/web.Dockerfile`](../../infrastructure/docker/web.Dockerfile):
  - Set `output: 'standalone'` in `apps/web/next.config.ts` to shrink the production image dramatically.
  - Run as non-root `USER node` and add `HEALTHCHECK` against `http://127.0.0.1:3000/health`.
- [ ] `[DevOps]` `[P0]` Harden [`infrastructure/docker/ai.Dockerfile`](../../infrastructure/docker/ai.Dockerfile):
  - Create non-root user (`adduser --disabled-password --gecos "" appuser`), switch to `USER appuser`, and add `HEALTHCHECK` against `http://127.0.0.1:8000/health`.
- [ ] `[DevOps]` `[P1]` Add `infrastructure/docker/workers.Dockerfile` for `services/workers` (used when running BullMQ locally or in the AWS lab).

#### Step 4.1.2 — PWA Offline Shell & Mobile Core Web Vitals

- [ ] `[Frontend]` `[P1]` Add a lightweight service worker (`apps/web/public/sw.js`) or offline fallback page (`/offline`) caching static app shell assets (never caching private financial API responses!).
- [ ] `[Frontend]` `[P1]` Verify mobile Lighthouse scores (`LCP < 2.5s`, `INP < 200ms`, `CLS < 0.1`) at `375x812`.

### Milestone 4.1 Verification Tests

- [ ] `[DevOps]` Build all Docker images locally and verify non-root UID + passing healthchecks:
  ```bash
  docker build -f infrastructure/docker/api.Dockerfile -t spendwise-api:local .
  docker build -f infrastructure/docker/ai.Dockerfile -t spendwise-ai:local .
  docker run --rm --entrypoint id spendwise-api:local   # expect uid=1000(node)
  ```

---

## Milestone 4.2A (Track 1 — Primary \$0 Production): Option B Serverless Deployment

**Architecture Overview:**

- `apps/web` -> **Vercel Hobby** (`https://spendwise-*.vercel.app`)
- `apps/api` -> **Koyeb Free** or **Render Free** (`https://spendwise-api-*.koyeb.app`)
- `services/ai` -> **Koyeb Free** or **Render Free** (or embedded / scaled-to-zero Python service)
- `PostgreSQL 18 + pgvector + pg_trgm` -> **Neon Free** (1 GB/project, scales to zero after 5 min idle) or **Supabase Free** (500 MB)
- `Private Vault` -> **Cloudflare R2 Free** (10 GB, \$0 egress, S3-compatible) or **Supabase Storage** (1 GB)
- `Recurring Bills & Backups` -> **GitHub Actions Scheduled Cron** (zero 24/7 Redis polling)

### Step-by-Step Walkthrough

#### Step 4.2A.1 — Provision PostgreSQL 18 (`Neon Free` or `Supabase Free`)

- [ ] `[DevOps]` `[P0]` Create a PostgreSQL 18 project on **Neon** (recommended: 1 GB limit, no 7-day hard pause) or **Supabase** (500 MB).
- [ ] `[DevOps]` `[P0]` Run the extension bootstrap from [`infrastructure/docker/postgres/init.sql`](../../infrastructure/docker/postgres/init.sql) in the Neon/Supabase SQL editor:
  ```sql
  CREATE EXTENSION IF NOT EXISTS vector;
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  ```
- [ ] `[DevOps]` `[P0]` Apply all Drizzle migrations from your local terminal (using pooled/direct `DATABASE_URL`):
  ```bash
  DATABASE_URL="<your_neon_direct_url>" pnpm db:migrate
  ```

#### Step 4.2A.2 — Provision Private Bucket (`Cloudflare R2 Free`)

- [ ] `[DevOps]` `[P0]` Create a private R2 bucket named `spendwise-documents` (leave public access **disabled**).
- [ ] `[DevOps]` `[P0]` Add a bucket CORS rule permitting browser direct uploads (`PUT`, `GET`, `HEAD`) **only** from your Vercel origin (`https://<your-vercel-app>.vercel.app`) and `http://localhost:3000`, allowing `Content-Type` header.
- [ ] `[DevOps]` `[P0]` Generate an R2 API token scoped solely to `spendwise-documents` (Object Read & Write) and record:
  - `S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com`
  - `S3_REGION=auto`
  - `S3_BUCKET=spendwise-documents`
  - `S3_FORCE_PATH_STYLE=true`

#### Step 4.2A.3 — Deploy `apps/api` and `services/ai` (`Koyeb Free` / `Render Free`)

- [ ] `[DevOps]` `[P0]` Deploy `apps/api` using [`infrastructure/docker/api.Dockerfile`](../../infrastructure/docker/api.Dockerfile) on Koyeb/Render Free with environment variables:
  - `NODE_ENV=production`, `APP_PORT=4000`, `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET` (distinct 64-char hex secrets), `CRON_SECRET`, `S3_*`, `CORS_ORIGINS=https://<your-vercel-app>.vercel.app`.
- [ ] `[DevOps]` `[P0]` Deploy `services/ai` using [`infrastructure/docker/ai.Dockerfile`](../../infrastructure/docker/ai.Dockerfile) with `GEMINI_API_KEY`, `GEMINI_MODEL_PRIMARY=gemini-3.8-flash`, `GEMINI_MODEL_LITE=gemini-3.5-flash-lite`, `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`, `GEMINI_EMBEDDING_DIM=768`, `JWT_SECRET`, and `API_BASE_URL=https://<api-url>/api/v1`.
- [ ] `[DevOps]` `[P0]` Verify both `/api/v1/health` and `/health` return `200 OK`. _(Expect a 1–5s cold start on the first request after idle periods.)_

#### Step 4.2A.4 — Deploy `apps/web` (`Vercel Hobby`)

- [ ] `[DevOps]` `[P0]` Connect the GitHub repo to **Vercel Hobby**, set Root Directory to `apps/web`, and set:
  - `NEXT_PUBLIC_API_URL=https://<your-api-domain>/api/v1`
  - `NEXT_PUBLIC_APP_NAME=SpendWise`
- [ ] `[DevOps]` `[P0]` Verify `https://<your-vercel-app>.vercel.app/health` and install the PWA on mobile Chrome/Safari ("Add to Home Screen").

#### Step 4.2A.5 — Automate CD & Recurring Cron (`.github/workflows/`)

- [ ] `[DevOps]` `[P0]` Create `.github/workflows/cd.yml` triggered on push to `main`:
  1. Run `pnpm --filter @spendwise/api db:migrate` against `secrets.DATABASE_URL`.
  2. Trigger Koyeb/Render & Vercel deploy hooks (or auto-deploy on green CI).
- [ ] `[DevOps]` `[P0]` Create `.github/workflows/recurring-cron.yml` running daily (`cron: '30 3 * * *'` UTC = `09:00 IST`):
  ```yaml
  - name: Trigger idempotent recurring bills processor
    run: |
      curl --fail --retry 3 -X POST \
        -H "x-cron-secret: ${{ secrets.CRON_SECRET }}" \
        "${{ secrets.API_PUBLIC_URL }}/internal/recurring/run"
  ```

### Milestone 4.2A Verification Tests

- [ ] `[DevOps]` Live E2E check against production URLs: register/login -> create checking + secured credit card -> log expense -> upload a sample PDF to R2 vault -> open 5-minute presigned link -> trigger `recurring-cron.yml` manually (`workflow_dispatch`) and confirm `200 OK`.

---

## Milestone 4.2B (Track 2 — Optional AWS Learning Lab): Terraform IaC

> [!CAUTION]
> **Cost & Billing Safety Warning (Read Before Running `terraform apply`):**
> **AWS Fargate has NO free tier** (~\$9–\$10/mo per tiny 24/7 task) and **Application Load Balancers bill hourly** (~\$16+/mo). Only run `terraform apply` in this track for short hands-on learning sessions, **set a \$5 AWS Billing Alarm first**, and **always run `terraform destroy` immediately after verifying your lab!**

### Step-by-Step Walkthrough

#### Step 4.2B.1 — Billing Alarm & Remote State Bootstrap

- [ ] `[DevOps]` `[P1]` In the AWS Console, enable Billing Alerts and create a CloudWatch alarm + AWS Budget at **\$5 USD**.
- [ ] `[DevOps]` `[P1]` Create a private, versioned S3 bucket (`spendwise-tfstate-<account_id>`) for remote Terraform state and configure `backend "s3"` in [`infrastructure/terraform/environments/prod/main.tf`](../../infrastructure/terraform/environments/prod/main.tf) (with `use_lockfile = true` for Terraform `>= 1.10`).

#### Step 4.2B.2 — Implement Reusable Terraform Modules (`infrastructure/terraform/modules/`)

- [ ] `[DevOps]` `[P1]` **`modules/vpc/`:** Create VPC (`10.0.0.0/16`), 2 public subnets (ALB), 2 private subnets (ECS + RDS + Redis). _(Lab cost tip: avoid multi-AZ NAT Gateways during short practice labs—use VPC endpoints or public subnets with strict Security Groups when testing for 1 hour.)_
- [ ] `[DevOps]` `[P1]` **`modules/rds-postgres/`:** Provision `aws_db_instance` (`postgres` 18, `db.t4g.micro`, encrypted storage, private subnet group, Security Group allowing TCP `5432` **only** from ECS task Security Group, automated backup retention `7` days).
- [ ] `[DevOps]` `[P1]` **`modules/redis/`:** Provision ElastiCache Redis/Valkey (`cache.t4g.micro`), Security Group allowing TCP `6379` **only** from ECS tasks.
- [ ] `[DevOps]` `[P1]` **`modules/s3-vault/`:** Provision private S3 bucket (`aws_s3_bucket_public_access_block` all `true`, SSE-KMS encryption, versioning enabled, lifecycle rule expiring `raw/` temp uploads after 90 days).
- [ ] `[DevOps]` `[P1]` **`modules/ecs-cluster/`:** Provision ECR repositories (`web`, `api`, `ai`, `workers`), ECS cluster, Fargate task definitions pulling secrets from AWS Secrets Manager / SSM Parameter Store, ALB + ACM HTTPS listener, and CloudWatch Log Groups (`14`-day retention).

#### Step 4.2B.3 — Validate, Plan, Apply (Lab), and Destroy

- [ ] `[DevOps]` `[P1]` Wire `staging/` and `prod/` stacks calling all 5 modules, then run static validation in CI & locally:
  ```bash
  cd infrastructure/terraform/environments/prod
  terraform fmt -check -recursive ../..
  terraform init
  terraform validate
  terraform plan -out=tfplan
  ```
- [ ] `[DevOps]` `[P1]` Run IaC security scanners (`tfsec .` or `checkov -d .`) and fix any high/critical findings (public S3, unencrypted RDS, `0.0.0.0/0` DB ingress).
- [ ] `[DevOps]` `[P1]` _(Optional live lab)_ Run `terraform apply tfplan`, test `/api/v1/health` through the ALB, screenshot/document your verification, and **immediately tear down**:
  ```bash
  terraform destroy
  ```
  Confirm in AWS Console (EC2 Load Balancers, ECS Clusters, RDS Databases, ElastiCache, NAT Gateways) that **0 billable resources remain**.

---

## Milestone 4.3: Free-Tier Observability, Encrypted Backups & Runbooks

### Step-by-Step Walkthrough

#### Step 4.3.1 — Structured Logs & Free-Tier Telemetry

- [ ] `[DevOps]` `[P0]` Configure structured JSON logging in `apps/api` and `services/ai` emitting `requestId` (`X-Request-ID`), `method`, `path`, `statusCode`, and `durationMs` (never logging tokens, passwords, or CSV/payslip contents).
- [ ] `[DevOps]` `[P0]` Wire **Sentry Developer Free** (5k errors/mo) or **Grafana Cloud Free** (50 GB logs/traces via `OTEL_EXPORTER_OTLP_ENDPOINT`) for error alerts.

#### Step 4.3.2 — Automated Encrypted `pg_dump` Backups to Cloudflare R2

- [ ] `[DevOps]` `[P0]` Create `.github/workflows/backup-db.yml` running daily:
  1. Run `pg_dump "$DATABASE_URL" --format=custom --no-owner --file=spendwise.dump`.
  2. Encrypt symmetrically using `gpg --batch --yes --passphrase "$BACKUP_PASSPHRASE" -c spendwise.dump`.
  3. Upload `spendwise-YYYY-MM-DD.dump.gpg` to `backups/` in private Cloudflare R2 via AWS CLI / `rclone` and prune snapshots older than 14 days.

#### Step 4.3.3 — Operational Runbooks (`docs/runbooks/`)

- [ ] `[DevOps]` `[P1]` Author concise, step-by-step runbooks:
  - `docs/runbooks/cold-starts-and-cron.md` (diagnosing Koyeb/Render sleep & re-running missed GitHub Actions recurring cron)
  - `docs/runbooks/gemini-quota-fallback.md` (handling Gemini `429 RESOURCE_EXHAUSTED` without affecting deterministic ledger/ETL)
  - `docs/runbooks/migration-rollback.md` (safely reverting a bad Drizzle schema deployment)
  - `docs/runbooks/backup-restore-drill.md` (exact commands to decrypt `.dump.gpg` and restore into fresh PostgreSQL)

### Milestone 4.3 Verification Tests

- [ ] `[DevOps]` **Backup & Restore Drill:** Download the latest `spendwise-*.dump.gpg` from R2, decrypt locally, restore into a fresh Docker PostgreSQL container (`pg_restore`), and verify row counts + `GET /api/v1/accounts/summary` balances match 100%.
