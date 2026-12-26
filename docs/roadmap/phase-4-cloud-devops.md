# Phase 4 — DevOps, free hosting and AWS practice

**Start now with Stage 2.** Get the existing ledger running in a container. The Phase 1–2 app can go live for 2–3 people while [Phase 3](phase-3-data-engineering-ai.md) is in progress. Keep AI, queue workers and AWS out of the first deployment.

| When                      | What to do                                                                     | How to tell it worked                                                                |
| ------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Today                     | Finish access and CI checks (0–1). Fix the API image (2).                      | The container starts as a non-root user and answers a health check.                  |
| Once the container works  | Deploy manually (3), then automate releases and recurring bills (4).           | A test user can sign in from a phone. Running the same due bill twice posts it once. |
| Before relying on the app | Test recovery (5), alerts (6) and security (7). Capture the setup in code (8). | Restore a test ledger and trace a failed request without exposing its contents.      |
| Any time, in parallel     | Try the [AWS lab](#stage-9--optional-aws-lab) (9).                             | Explain the network path and validate Terraform locally without an AWS bill.         |

## What waits for Phase 3?

| Milestone     | Prepare now                                                                                                      | Enable when ready                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1 Imports   | Test CSV v1 with the [sample statement](../../data/samples/sample_bank_statement.csv) and a private test bucket. | Apply merged migrations. Test quarantine, retries and reconciliation. Use direct parsing first. Add Redis and a worker only if a real job needs them. |
| 3.2 Merchants | Enable `pg_trgm` in the test database.                                                                           | Migrate the merchant tables and verify a merge preserves balances and user isolation.                                                                 |
| 3.3 Assistant | Build the FastAPI image and test `GET /health` locally.                                                          | Deploy separately after authentication, masking, read-only tools and tenant tests pass. Test a Gemini outage with the ledger still usable.            |

Today [FastAPI](../../services/ai/app/main.py) only serves health and [workers](../../services/workers/src/index.ts) register queues. Neither needs a live host yet.

## Track 1 — A free setup for 2–3 users

Use one API service, a database that sleeps and a private vault. This fits occasional personal use with a **$0/month target**. Free plans can suspend service or charge for excess usage. Use synthetic data for the rollout.

```text
Phone or desktop
  ├─ opens the Next.js app on Vercel Hobby
  ├─ calls /api/v1 on Render Free (NestJS) ──► Neon Free (PostgreSQL)
  │             └─ checks document access and returns a URL valid for ≤5 minutes
  └─ uploads/downloads directly with that URL ──► private Cloudflare R2 bucket

GitHub Actions ──► test and publish an image to GHCR ──► deploy to Render
               ├─► call the recurring bills endpoint daily
               └─► encrypt database backups and store them privately
```

**Check the budget before signing up.** Use free plans only. Stop if a card is required or paid overages can't be disabled within the budget. Review usage after the first week and monthly.

- [Vercel Hobby](https://vercel.com/docs/plans/hobby) fits a personal, non-commercial web app. Build the UI here so Render only runs the API.
- [Render Free](https://render.com/docs/free) sleeps after 15 idle minutes and can take about a minute to wake. Its 750 monthly hours are shared across services. One always-on service would use 744 hours in a 31-day month. Skip keep-alive pings. Never store files on the container disk.
- [Neon Free](https://neon.com/pricing) can pause between requests. Check compute hours, storage and transfer. Repeated database probes can use the allowance even when nobody opens the app.
- [R2 Standard](https://developers.cloudflare.com/r2/pricing/) works with the current S3 URL format. Check the free storage and operation allowances. If billing setup is a blocker, keep the vault local while testing [Supabase Storage](https://supabase.com/docs/guides/storage/s3/compatibility) on Free. Its endpoint includes a path that the [current signer](../../apps/api/src/modules/documents/s3-presign.util.ts) drops. Fix that and verify signed PUT and GET before switching.

## Stage 0 — Access and decisions

- [x] Repository collaboration access is in place.
- [ ] Check deployment permissions and agree on storage and billing limits.
- [ ] Coordinate changes to `docker-compose.yml`, `.env.example`, `packages/shared/src`, `schema.ts` and `apps/api/drizzle` using the [migration rules](../collaboration/team-workflow-and-split.md). Keep infrastructure changes separate from feature migrations.

## Stage 1 — Continuous integration (CI)

[CI](../../.github/workflows/ci.yml) checks proposed changes. Keep future stages in small PRs such as `devops/s2-api-image`.

- [x] Format the codebase, switch Next.js to the ESLint CLI, fix pytest imports and run Ruff.
- [x] Require a frozen pnpm lockfile, run lint-staged with Husky and ignore `next-env.d.ts`.
- [ ] Protect `main` with one PR approval, no bypass and three required checks — `Node (Shared, API, Web, Workers)`, `Python AI Service Checks` and `Validate Docker Compose`.

**Check** that a failed check blocks merging. CI currently validates the Compose configuration. Container builds come next.

## Stage 2 — Run the containers locally

Start with the [local setup](../../README.md#quick-start-local-development). Compose starts Postgres, Redis and local storage. Build the app images separately from the repository root.

```bash
docker compose --env-file .env.example config -q
docker build -f infrastructure/docker/api.Dockerfile -t spendwise-api:local .
docker run --rm --entrypoint id spendwise-api:local
```

The last command only checks the user. Expect a nonzero UID after hardening. Start the image with private local settings and a reachable database. Inside a container, `localhost` points to that container. On the Compose network use `postgres:5432`.

- [ ] Add a root `.dockerignore` for secrets, `.git`, `node_modules`, `.next`, `dist`, `.venv`, `data/raw`, coverage and Terraform state/plans.
- [ ] Fix the [API image](../../infrastructure/docker/api.Dockerfile) and start script to run `dist/src/main.js` from the API directory. Include production dependencies, built `@spendwise/shared` and `apps/api/drizzle`. Test a clean build and migration.
- [ ] Make Drizzle read local configuration reliably. Validate production settings at startup, reject example secrets, bind to the host's assigned port, trust only known proxies, check rate limiting, add security headers and hide Swagger in production.
- [ ] Split the [current database check](../../apps/api/src/modules/health/health.controller.ts) at `GET /api/v1/health` into `/api/v1/health/live` (process only) and `/api/v1/health/ready` (database, `503` if unavailable). Use live for container probes and ready after deployments.
- [ ] Run API, [web](../../infrastructure/docker/web.Dockerfile) and [AI](../../infrastructure/docker/ai.Dockerfile) images as non-root with health checks. Use Next.js standalone output and `server.js` for the web image. Test `/health` on web and AI. Build all three in CI and scan with Trivy for critical findings.
- [ ] Test private bucket initialization from a fresh clone. If replacing MinIO with RustFS and AWS CLI setup, verify browser uploads and expired links before changing the shared Compose file.

**Check** by stopping the disposable database. After the split, live should return `200` and ready should return `503`. Restart Postgres and verify ready recovers.

## Stage 3 — Deploy by hand once

Use test accounts. Record both public origins, such as `https://example.vercel.app` and `https://example.onrender.com`. Keep credentials in provider secret settings. [`.env.example`](../../.env.example) lists variable names and local defaults.

1. **Reserve the web origin.** Import the repository in Vercel with `apps/web` as the root. Include workspace files outside that directory and build `@spendwise/shared` before Next.js. Save the stable web origin for access rules.
2. **Prepare Neon.** Create a PostgreSQL project (18 if available). Run the [extension SQL](../../infrastructure/docker/postgres/init.sql) for `vector`, `pgcrypto` and `pg_trgm`. Load the **direct** URL privately into `DATABASE_URL` in a terminal, verify the target, then run `pnpm db:migrate` from the repository root. Use a pooled URL for normal API traffic.
3. **Set up the vault.** Create a private `spendwise-documents` bucket. Allow browser `PUT`, `GET` and `HEAD` with `Content-Type` from the exact web origin. Scope object read/write credentials to that bucket. For R2 set `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `S3_REGION=auto`, `S3_BUCKET=spendwise-documents`, `S3_FORCE_PATH_STYLE=true`, `S3_ACCESS_KEY` and `S3_SECRET_KEY` on the API.
4. **Start the API.** Create a Render Free web service from the tested API Dockerfile with the repository root as build context, or publish the image to GitHub Container Registry (GHCR) and deploy by digest. Set `NODE_ENV=production`, `APP_PORT` to the listening port, `DATABASE_URL`, the vault settings and `CORS_ORIGINS` to the exact web origin. Generate a different value with `openssl rand -hex 32` for each of `JWT_SECRET`, `JWT_REFRESH_SECRET` and `CRON_SECRET`.
5. **Connect the UI.** Set `NEXT_PUBLIC_API_URL=https://<render-host>/api/v1` and `NEXT_PUBLIC_APP_NAME=SpendWise` in Vercel, then rebuild. The [client](../../apps/web/src/lib/api-client.ts) otherwise calls localhost. If adding a same-origin rewrite later, forward `/api/:path*` to the API preserving `/api/` and use `NEXT_PUBLIC_API_URL=/api/v1`. Keep secrets out of `NEXT_PUBLIC_*`.

**Check on mobile** at `375×812`. Register and sign in, create a checking account and a secured credit card, log a purchase, pay the card and confirm one expense. Upload a synthetic PDF, open the signed link, then retry after expiry. A second user must be unable to request a link for that document. Restrict registration to intended users before sharing the app.

| Symptom                              | First check                                                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| First visit hangs after lunch        | Check the Render logs and retry after wake-up.                                                                          |
| Login calls localhost or returns 404 | Inspect the browser request URL. It should include `/api/v1` exactly once. Rebuild after changing Vercel variables.     |
| Login works but upload fails         | Check the bucket's allowed origin, signed method, endpoint and expiry. API CORS alone cannot authorize a bucket upload. |

## Stage 4 — Continuous delivery (CD) and daily bills

- [ ] Add `.github/workflows/cd.yml` for successful CI on `main`. Publish the tested image to GHCR, require approval in the `production` environment, migrate using the direct URL and deploy that exact digest. Disable overlapping deploy triggers. Check readiness and a signed-in request before releasing the web build. Keep PR previews separate from live data.
- [ ] Add columns before code uses them. Remove old columns in a later release. Practice rolling back to the previous image with both versions of the schema.
- [ ] Add `recurring-cron.yml` with `workflow_dispatch` for manual recovery and `30 3 * * *` for a daily run around 09:00 IST (03:30 UTC). Scheduled runs can start late. Use the API origin without `/api/v1` in `API_PUBLIC_URL`. Supply both variables through GitHub secrets and pin third-party actions to commit SHAs.

```bash
curl --fail --silent --show-error --retry 3 --output /dev/null \
  -X POST -H "x-cron-secret: $CRON_SECRET" \
  "$API_PUBLIC_URL/api/v1/internal/recurring/run"
```

**Check** with one synthetic bill due today. Run the workflow twice, verify one posting and check that a request without the secret returns `401`.

## Stage 5 — Backups and recovery

- [ ] Schedule `backup-db.yml` daily. Use a `pg_dump` client matching the server major version, the direct URL and `--format=custom --no-owner`. Encrypt with GPG before upload. Keep the recovery key separately and use restricted credentials for private `backups/spendwise-YYYY-MM-DD.dump.gpg` objects. Prune after 14 days and check storage usage.
- [ ] Keep dumps, secrets, query results and signed links out of public Actions logs and artifacts. Back up vault objects separately. A database dump only contains their metadata.
- [ ] Decrypt and `pg_restore` into **fresh local Postgres** with the same extensions. Compare row counts and `GET /api/v1/accounts/summary` with the values recorded at backup time. Recover a test document. Record how long the drill took.
- [ ] Run integration tests against disposable Postgres in CI for locking, retries, transfers and credit card payments. Run a Playwright smoke test at `375×812`.

**Check** that a restored account matches the original even after a later transaction changes the live balance.

## Stage 6 — Monitoring and runbooks

- [ ] Log `requestId`, method, route, status and duration as JSON. Redact tokens, cookies, passwords, personal information and statement contents. Send sanitized errors to Sentry Free or equivalent. Avoid frequent probes that wake idle services.
- [ ] Write short recovery instructions in `docs/runbooks/` for cold starts, missed bills, migration rollback and backup restore. Add Gemini quota recovery with 3.3.

**Check** by causing a controlled error in a test deployment. Find the matching log by request ID and verify the alert contains no financial data.

## Stage 7 — Security and cleanup

- [ ] Enable Dependabot, CodeQL and gitleaks. Recheck the Zod advisory and test shared schemas before changing major versions.
- [ ] Remove unused Jest dependencies, replace the worker test placeholder and align the password hashing and worker docs with the implementation.
- [ ] Review session storage. If moving from `localStorage` to HttpOnly cookies, include CSRF protection. Cache only public static assets for an offline shell.

**Check** with two test users. A guessed document or account ID must never disclose the other user's data.

## Stage 8 — Describe the free setup in code

- [ ] In a separate Terraform or OpenTofu configuration, import the existing Neon project, Vercel project, R2 bucket and Render service where supported. Document manual settings. Keep state encrypted, private and locked.
- [ ] Run formatting, validation and Checkov or tfsec on infrastructure PRs. Run credentialed plans only in trusted environments. Keep plans private. Try a disposable Neon preview branch if quota allows.

**Check** that the first plan after import proposes no unexpected replacements. Never apply a plan that deletes the live database or vault.

## Stage 9 — Optional AWS lab

**Track 2 is independent of the live app.** The local exercises need no AWS account. The [Terraform directory](../../infrastructure/terraform/README.md) describes the intended layout. The existing [`prod/main.tf`](../../infrastructure/terraform/environments/prod/main.tf) only declares version and provider requirements. The modules below are exercises to build.

### First practical — try S3 commands without an AWS account

Start the [local Compose stack](../../docker-compose.yml) and wait for bucket initialization. Install the AWS CLI and load the **local** `S3_ACCESS_KEY`, `S3_SECRET_KEY` and `S3_BUCKET` values from your development environment into a terminal. From the repository root, use this Bash example to upload a synthetic file, inspect its size and remove the test copy.

```bash
(
  set -eu
  export AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY"
  export AWS_DEFAULT_REGION=us-east-1
  unset AWS_SESSION_TOKEN
  endpoint=http://localhost:9000
  key="users/lab/documents/$(date +%s)/sample.csv"
  aws --endpoint-url "$endpoint" s3 cp data/samples/sample_bank_statement.csv "s3://$S3_BUCKET/$key"
  aws --endpoint-url "$endpoint" s3api head-object --bucket "$S3_BUCKET" --key "$key" --query ContentLength
  aws --endpoint-url "$endpoint" s3 rm "s3://$S3_BUCKET/$key"
)
```

Compare the reported size with `wc -c < data/samples/sample_bank_statement.csv`. Every request goes to local storage. This teaches buckets, object keys and metadata. AWS permissions and networking come next.

### A. Trace a request on paper

```text
Browser ── HTTPS ──► Application Load Balancer (public subnets, ACM certificate)
                         │ API port only from the load balancer
                         ▼
                    ECS Fargate task (private subnet)
                    ├─► RDS PostgreSQL on 5432
                    ├─► private S3 vault via IAM permissions
                    └─► optional ElastiCache on 6379 for queue jobs

ECR holds the container image. CloudWatch collects logs and alarms.
```

Try explaining two failures. If the load balancer reports an unhealthy target, check the container port, health path and security groups. If the process is live but readiness fails, check the route to RDS, its security group and the database credentials.

### B. Build one module at a time locally

Create a separate `infrastructure/terraform/environments/lab/` root. Start with the provider declarations from the scaffold. Reference the modules under `../../modules/` as you add them. Use dummy inputs and local state.

| Exercise                             | What to build                                                                                                                                                       | What to verify                                                                                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Networking (`vpc`)                | A VPC with public and private subnets across two availability zones. Draw routes for the load balancer and task egress.                                             | Only the load balancer accepts public HTTPS. Explain how tasks reach ECR, secrets and logs through endpoints or NAT.                                                  |
| 2. Storage and identity (`s3-vault`) | Block public access, enable versioning, SSE-KMS encryption and a lifecycle rule for temporary uploads. Write a least-privilege task role.                           | Anonymous reads fail. The API can sign a short-lived link for an authorized user.                                                                                     |
| 3. Data (`rds-postgres` and `redis`) | Private encrypted PostgreSQL with backups. Model optional Redis/Valkey for BullMQ.                                                                                  | Allow 5432 and 6379 only from the task security group. Sketch a point-in-time restore.                                                                                |
| 4. Containers (`ecs-cluster`)        | ECR repository, ECS task and service on Fargate, load balancer, ACM HTTPS listener and CloudWatch logs with 14-day retention.                                       | Distinguish the execution role for pulling images, reading startup secrets and logging from the task role for app access. Alarm on 5xx errors or high DB connections. |
| 5. State and releases                | Design a separate private, encrypted, versioned S3 state bucket with `use_lockfile = true` (Terraform 1.10+). Outline a migration, rolling deployment and rollback. | Explain how locking prevents concurrent changes and how to restore the previous image digest.                                                                         |

Run these from the repository root after creating the lab directory. Initialization downloads providers and modules. It creates no AWS resources.

```bash
cd infrastructure/terraform/environments/lab
terraform fmt -check -recursive ../..
terraform init -backend=false
terraform validate
```

- [ ] Run `checkov -d ../..` or equivalent. Add a `terraform test` with a mocked AWS provider and `command = plan` to assert the database is private. Deliberately change the flag locally, observe the failure and revert it.
- [ ] Save the diagram, test results and a short explanation of each permission. Validation checks configuration. A real network request still needs a running environment.

**For a strict $0 budget, finish here.** The live deployment stays on Track 1.

### C. Optional paid experiment

> [!CAUTION]
> Even short runs can cost money. AWS Budgets alerts can arrive late and do **not** cap spending. Fargate, load balancers, public IPv4 addresses, NAT gateways, endpoints, databases, keys, snapshots and logs can all generate charges.

1. Use an isolated sandbox, temporary credentials, one region and synthetic data. Estimate costs, set a $5 AWS Budget alert and confirm notifications before provisioning. Pick a single exercise. Review prerequisites such as a domain for an ACM certificate.
2. Confirm the AWS identity with `aws sts get-caller-identity`. Check the lab directory, backend and workspace. Keep state, secrets, `.tfvars` and saved plans out of Git. Review `terraform plan` for resources, cost and public access. Skip the experiment if anything is unclear.
3. Only with an accepted budget, run `terraform apply` and review the proposed changes again. For an API exercise, verify `/api/v1/health/live` through the load balancer and trace a request in CloudWatch. Record sanitized results.
4. **Tear down in the same session.** From the same lab directory and workspace, review `terraform plan -destroy`, then run `terraform destroy`. Check `terraform state list` and the AWS console for leftovers, including NAT, endpoints, IPs, retained snapshots, object versions, ECR images and logs. Check billing again after usage posts. Keep state until cleanup is verified.

For separate Linux or Kubernetes practice, try Docker Compose or k3s locally. An Oracle Cloud VM is optional and depends on free capacity and payment verification.
