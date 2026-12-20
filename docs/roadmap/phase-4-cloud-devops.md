# Phase 4: DevOps, Free-Tier Production Hosting & IaC

**Owner:** DevOps Track (yasharth-0910)
**Goal:** Ship SpendWise live for 2-3 users at **\$0/month** on managed free tiers, with CI/CD, backups, monitoring and Infrastructure-as-Code, and learn real DevOps along the way.
**Budget rule:** Nothing in this phase may bill. If a provider asks for a card (even just to verify), it is flagged below and the team decides.

Phase 4 is split into **Stages**. Each stage lands on its own branch (`devops/sN-<short-desc>`) through small PRs, and has a clear **Done when**. Stages 1-8 do not depend on Phase 3.

| Stage | Focus                                                 | Status                        |
| ----- | ----------------------------------------------------- | ----------------------------- |
| 0     | Access & decisions                                    | In progress                   |
| 1     | CI green + quality gates                              | Done except branch protection |
| 2     | Containers that run + production-safe API             | Next                          |
| 3     | First live deploy (by hand)                           |                               |
| 4     | CD + keep-alive + recurring cron                      |                               |
| 5     | Backups, restore drill, integration & E2E tests in CI |                               |
| 6     | Observability + runbooks                              |                               |
| 7     | Security scanning + cleanup                           |                               |
| 8     | Infrastructure-as-Code for the free stack             |                               |
| 9     | Optional labs (AWS Terraform, Oracle k3s)             | Optional                      |

**Why this order:** CD can't come before CI is green (it would auto-deploy broken code), and it needs images that actually start plus one known-good deploy. So: CI, then containers, then a manual deploy, then automate it.

---

## Target Production Architecture (\$0)

```text
              users (phone PWA / desktop)
                         |
                  Vercel Hobby (web)
         same-origin /api/* rewrite (no CORS, HttpOnly cookies possible later)
                         |
           Render Free: api container (image from GHCR)
           |                   |                      |
   Neon Free Postgres    Cloudflare R2 vault      Sentry Free
   (pgvector, pg_trgm)   (presigned URLs only)    (errors)

GitHub Actions: CI on every PR -> build images -> push GHCR -> CD on main
                (migrate -> deploy image digest -> smoke test)
                + daily recurring-bills cron + daily encrypted pg_dump backup
Keep-alive:     cron-job.org every 10 min -> /api/v1/health/live (no DB)
Phase 3 later:  ai service on Render Free (sleeping) or Hugging Face Spaces,
                Redis only if needed -> Upstash Free
```

### Stack

| Need                             | Pick                                                                 | Fallback                                               | Card?                                                          |
| -------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| CI/CD, cron, backups             | GitHub Actions (unlimited minutes on public repos)                   | none                                                   | no                                                             |
| Container registry               | GHCR                                                                 | Docker Hub                                             | no                                                             |
| Web                              | Vercel Hobby                                                         | Cloudflare Pages, Netlify                              | no                                                             |
| API                              | Render Free (Docker)                                                 | Koyeb (card hold, 1 service only), Hugging Face Spaces | no                                                             |
| AI service (Phase 3)             | Render Free, allowed to sleep                                        | Hugging Face Spaces (Docker)                           | no                                                             |
| Database                         | Neon Free (1 GB, 100 CU-hours/month, branching)                      | Supabase Free (pauses after 7 idle days)               | no                                                             |
| Document vault                   | Cloudflare R2 (10 GB, \$0 egress)                                    | Supabase Storage (1 GB)                                | maybe, R2 may ask for a payment method before the first bucket |
| Queue (only if Phase 3 needs it) | Upstash Redis Free                                                   | none                                                   | no                                                             |
| Keep-alive + uptime alerts       | cron-job.org + UptimeRobot                                           | GitHub Actions schedule                                | no                                                             |
| Errors / logs                    | Sentry Free / Grafana Cloud Free                                     | Better Stack                                           | no                                                             |
| Security scanning                | Dependabot, CodeQL, gitleaks, Trivy                                  | none                                                   | no                                                             |
| IaC                              | Terraform / OpenTofu (Neon, Vercel, Cloudflare, Render providers)    | AWS lab (costs money)                                  | no                                                             |
| Local object storage             | RustFS in Docker Compose (MinIO images were removed from Docker Hub) | SeaweedFS                                              | no                                                             |

Free-tier limits change often. Re-check each provider's pricing page on the day you sign up.

### Free-Tier Rules We Design Around

1. **Health checks are split.** `/api/v1/health/live` never touches the database; `/api/v1/health/ready` does. Pingers and platform probes only hit `live`. If a pinger hit the DB every 10 minutes, Neon would never scale to zero (~186 CU-hours/month, over the 100 free) and would be suspended for the rest of the month.
2. **Only one Render service stays awake.** Render Free gives 750 instance-hours per workspace per month; one service running 24/7 uses ~744. The api is kept warm; the ai service is allowed to sleep.
3. **Keep-alive runs on cron-job.org, not only GitHub Actions.** Render sleeps after 15 idle minutes. Actions schedules often start 5-20+ minutes late, so they are only a backup (scheduled on odd minutes like `3,13,23,33,43,53 * * * *`).
4. **Public repo hygiene.** Actions logs and artifacts are public. Never upload DB dumps as artifacts and never echo query output or secrets in workflows.

---

## Stage 0: Access & Decisions

- [x] DevOps owner added as a repo collaborator.
- [ ] Repo admin enables branch protection on `main` (see Stage 1).
- [ ] Team agrees: CI must be green to merge.
- [ ] Phase 3 owner shares when they will touch `docker-compose.yml`, `.env.example`, `schema.ts`, `drizzle/*`, `packages/shared/*` (high-conflict files).
- [ ] Web owner OKs the same-origin `/api/*` rewrite.
- [ ] Decide R2 vs Supabase Storage (card question above).

## Stage 1: CI Green + Quality Gates

- [x] One formatting-only PR (`pnpm format`) so `format:check` passes.
- [x] Replace removed `next lint` (Next 16) with the ESLint CLI (flat config).
- [x] Fix pytest import path (`pythonpath = ["."]`) and add `ruff check`.
- [x] Remove the `|| pnpm install` fallback so lockfile drift fails CI.
- [x] Add a real Husky `pre-commit` hook running lint-staged.
- [x] Gitignore `apps/web/next-env.d.ts`.
- [ ] **Repo admin:** branch protection on `main`: require a PR with 1 approval, require checks `Node (Shared, API, Web, Workers)`, `Python AI Service Checks`, `Validate Docker Compose`, and do not allow bypassing.

**Done when:** CI is green on `main` and a PR with a failing check cannot be merged.

## Stage 2: Containers That Run + Production-Safe API

- [ ] Root `.dockerignore` (`node_modules`, `.next`, `dist`, `.git`, `.env*`, `.venv`, `data/raw`, `coverage`, `*.tfstate*`).
- [ ] Fix the api start path (build output is `dist/src/main.js`, not `dist/main.js`) in `package.json` and the Dockerfile.
- [ ] api image via `pnpm deploy --filter @spendwise/api --prod`, include `apps/api/drizzle/`, run as non-root `USER node`, add `HEALTHCHECK`.
- [ ] web image: `output: 'standalone'` in `next.config.ts`, run `node server.js`, non-root, `HEALTHCHECK`, target < 250 MB.
- [ ] ai image: non-root user + `HEALTHCHECK`.
- [ ] Replace MinIO in `docker-compose.yml` with RustFS; create the bucket with the AWS CLI image (coordinate with Phase 3 first).
- [ ] `drizzle.config.ts` loads `.env` so `pnpm db:migrate` works without exporting variables.
- [ ] Split health into `/health/live` (no DB) and `/health/ready` (DB).
- [ ] Validate env at boot (Zod): crash in production if `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET` are missing or still the dev defaults.
- [ ] `trust proxy` so rate limiting sees real client IPs behind Render; Swagger only outside production; basic security headers.
- [ ] CI builds all 3 images on every PR and scans them with Trivy (fail on critical).

**Done when:** a fresh clone runs `docker compose up` cleanly; all 3 images start, `docker run --rm --entrypoint id <image>` shows a non-root user, and healthchecks pass; CI builds the images.

```bash
docker build -f infrastructure/docker/api.Dockerfile -t spendwise-api:local .
docker run --rm --entrypoint id spendwise-api:local   # expect uid=1000(node)
```

## Stage 3: First Live Deploy (By Hand)

Doing it manually once shows exactly what CD has to automate.

- [ ] **Neon:** create a project (PostgreSQL 18 if offered), enable extensions, run migrations from a laptop with the direct (non-pooled) URL:
  ```sql
  CREATE EXTENSION IF NOT EXISTS vector;
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  ```
  ```bash
  DATABASE_URL="<neon_direct_url>" pnpm db:migrate
  ```
- [ ] **Vault bucket:** private `spendwise-documents`, CORS allowing `PUT`, `GET`, `HEAD` with `Content-Type` only from the Vercel origin and `http://localhost:3000`, API token scoped to that bucket only (`S3_ENDPOINT`, `S3_REGION=auto`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE=true`).
- [ ] **Render:** web service from the api image. Env: `NODE_ENV=production`, `DATABASE_URL`, fresh `JWT_SECRET` / `JWT_REFRESH_SECRET` / `CRON_SECRET` (`openssl rand -hex 32`, never the `.env.example` values), `S3_*`, `CORS_ORIGINS`.
- [ ] **Vercel:** root directory `apps/web`, `/api/*` rewrite to the Render URL, `NEXT_PUBLIC_APP_NAME=SpendWise`.

**Done when:** live E2E on the real URLs passes: register/login, create checking + secured credit card, log an expense, upload a sample PDF to the vault, open the 5-minute presigned link, trigger the recurring endpoint.

## Stage 4: CD + Keep-Alive + Recurring Cron

- [ ] `.github/workflows/cd.yml`: on green CI on `main` -> build and push images to GHCR -> run `db:migrate` in a `production` GitHub Environment with required approval -> deploy that exact image digest to Render -> smoke test `/api/v1/health/ready`, fail loudly if not 200.
- [ ] Vercel auto-deploys `main` and builds a preview per PR.
- [ ] Keep-alive: cron-job.org every 10 min on `/api/v1/health/live`, plus `.github/workflows/keep-alive.yml` as backup.
- [ ] `.github/workflows/recurring-cron.yml`, daily at `30 3 * * *` UTC (09:00 IST) plus `workflow_dispatch`:
  ```yaml
  - name: Trigger idempotent recurring bills processor
    run: |
      curl --fail --retry 3 -X POST \
        -H "x-cron-secret: ${{ secrets.CRON_SECRET }}" \
        "${{ secrets.API_PUBLIC_URL }}/api/v1/internal/recurring/run"
  ```
- [ ] Pin third-party actions to commit SHAs.
- [ ] Migrations follow expand-then-contract (add new columns/tables first, remove old ones in a later deploy) so a rollback never breaks the running app.

**Done when:** merging to `main` deploys on its own, the api stays warm through a full day, and the cron runs on schedule.

## Stage 5: Backups, Restore Drill, Tests in CI

- [ ] `.github/workflows/backup-db.yml`, daily: run `pg_dump --format=custom --no-owner` via the `postgres:18` Docker image (the runner's client is older than the server), encrypt with `gpg --batch --symmetric` using `BACKUP_PASSPHRASE`, upload `spendwise-YYYY-MM-DD.dump.gpg` to the vault's `backups/` prefix, prune copies older than 14 days. Never upload as an Actions artifact.
- [ ] Restore drill: download the latest backup, decrypt, `pg_restore` into a fresh local Postgres, compare row counts and `GET /api/v1/accounts/summary` with production.
- [ ] CI: API integration tests against a Postgres service container (row locks, idempotency, transfers, credit card settlement).
- [ ] CI: Playwright smoke test at `375x812`.

**Done when:** a restore from last night's backup matches production numbers, and integration + E2E tests run on every PR.

## Stage 6: Observability + Runbooks

- [ ] Structured JSON logs in `apps/api` (and `services/ai` later) with `requestId`, `method`, `path`, `statusCode`, `durationMs`; redact `Authorization`, cookies, passwords, tokens and CSV/payslip content.
- [ ] Sentry on api and web; UptimeRobot alerts on `/health/live`.
- [ ] Runbooks in `docs/runbooks/`:
  - `cold-starts-and-cron.md` (Render sleep, Neon wake, re-running a missed cron)
  - `migration-rollback.md`
  - `backup-restore-drill.md`
  - `gemini-quota-fallback.md` (once Phase 3 ships)

**Done when:** an error in production shows up in Sentry with a `requestId` that can be found in the logs.

## Stage 7: Security Scanning + Cleanup

- [ ] Dependabot (or Renovate), CodeQL and gitleaks in CI.
- [ ] Resolve the open `zod` advisory (check Zod 3 vs 4 compatibility first).
- [ ] Remove unused Jest dependencies from `apps/api`; make the workers test real instead of `|| true`.
- [ ] Fix docs drift (password hashing is scrypt in code; workers are still a stub).
- [ ] Optional, with the web owner: move tokens from `localStorage` to HttpOnly cookies now that web and api share an origin.

## Stage 8: Infrastructure-as-Code (\$0)

- [ ] Terraform/OpenTofu for what actually runs: Neon project + branches, Vercel project + env vars, R2 bucket + CORS, Render service where the provider supports it. Remote state in HCP Terraform Free or an S3-compatible backend.
- [ ] CI on PRs touching `infrastructure/`: `terraform fmt -check`, `validate`, `plan`, plus `tfsec` or `checkov`.
- [ ] Stretch: a Neon branch per PR as a preview database.

## Stage 9: Optional Labs

> [!CAUTION]
> These can cost money. **AWS Fargate has no free tier** (~\$9-10/month per small 24/7 task) and **ALBs bill hourly** (~\$16+/month). Set a **\$5 AWS Budget alarm first** and run `terraform destroy` the same day.

- **AWS Terraform lab** (`infrastructure/terraform/`): modules `vpc`, `rds-postgres`, `redis`, `s3-vault` (public access blocked, SSE-KMS, versioning), `ecs-cluster` (ECR, Fargate, ALB + ACM, CloudWatch logs with 14-day retention). Remote state in a versioned S3 bucket with `use_lockfile = true`. `terraform plan`, short `apply`, verify `/api/v1/health/live` through the ALB, then `terraform destroy` and confirm zero billable resources remain.
- **Oracle Cloud Always Free:** an ARM VM running k3s or Docker Compose with Caddy and a Cloudflare Tunnel, for hands-on Linux, networking, TLS and Kubernetes. Needs a card and free ARM capacity is often scarce.

## Waits on Phase 3

- Deploying the real AI service (today it only serves `/health`).
- Redis/BullMQ workers in production.
- Gemini quota runbook.
