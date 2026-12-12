# Phase 4: Production Cloud Deployment, DevOps & Observability

**Goal:** Harden SpendWise for production multi-user traffic with container builds, AWS Terraform IaC, automated CI/CD, OpenTelemetry observability, and tested backup/recovery runbooks.

---

## Milestone 4.1: Production Containers & Hardened Runtime

- [ ] `[DevOps]` `[P0]` Harden `infrastructure/docker/api.Dockerfile`, `web.Dockerfile`, `ai.Dockerfile`, and add `workers.Dockerfile` with non-root users, multi-stage caching, and `HEALTHCHECK`.
- [ ] `[Frontend]` `[P1]` Add PWA service worker / offline shell fallback page and optimize Core Web Vitals (LCP/INP/CLS) on mobile viewports.

### Milestone 4.1 Definition of Done & Verification Tests
- **DoD:** All 4 production container images build cleanly, run as non-root, and pass container healthchecks.
- **Verification Tests:**
  - Build & smoke test all production images locally with `docker compose` production override.

---

## Milestone 4.2: AWS Terraform Infrastructure & CD Pipelines

- [ ] `[DevOps]` `[P0]` Implement Terraform modules (`vpc`, `rds-postgres` PG18 + `pgvector`, `redis`, `s3-vault` SSE-KMS private bucket, `ecs-cluster` + ALB + ACM TLS) under `infrastructure/terraform/`.
- [ ] `[DevOps]` `[P0]` Configure remote Terraform state backend (S3 + state locking) and `staging` / `prod` environment stacks.
- [ ] `[DevOps]` `[P0]` Add GitHub Actions CD workflow (`.github/workflows/cd.yml`) running DB migrations safely before rolling ECS task updates.

### Milestone 4.2 Definition of Done & Verification Tests
- **DoD:** `terraform plan` and `terraform apply` provision isolated staging/production environments reproducibly with zero public S3 buckets or open DB ports.
- **Verification Tests:**
  - `terraform fmt -check`, `terraform validate`, and security scan (`tfsec` / `checkov`) pass in CI.

---

## Milestone 4.3: OpenTelemetry, Alerting & Backup/Restore Drills

- [ ] `[DevOps]` `[P0]` Wire OpenTelemetry SDK across `apps/api`, `services/workers`, and `services/ai` propagating `X-Request-ID` / traceparent into structured JSON logs.
- [ ] `[DevOps]` `[P0]` Configure RDS automated snapshots, Point-in-Time Recovery (PITR), S3 versioning, and alarms (5xx rate, BullMQ DLQ depth, DB CPU/connections).
- [ ] `[DevOps]` `[P1]` Author `docs/runbooks/` for incident response, failed migration rollback, and quarterly backup/restore verification drills.

### Milestone 4.3 Definition of Done & Verification Tests
- **DoD:** End-to-end traces span Web -> NestJS API -> PostgreSQL/BullMQ; a full RDS snapshot restore drill is executed and timed against RPO/RTO targets.
- **Verification Tests:**
  - Execute staging restore drill from snapshot and verify ledger balance integrity checks pass 100%.
