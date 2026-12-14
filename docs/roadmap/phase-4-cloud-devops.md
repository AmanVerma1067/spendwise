# Phase 4: \$0 Free-Tier Production Deployment, DevOps & Observability (Option B)

**Goal:** Deploy SpendWise for 2–3 users at **\$0/month** using managed serverless free tiers (Vercel Hobby, Neon/Supabase PostgreSQL 18 + `pgvector`, Cloudflare R2 / Supabase Storage, Koyeb/Render Free, and GitHub Actions Cron/CD) with automated backups and runbooks. *(Paid AWS Terraform in `infrastructure/terraform/` remains an optional future scale-up path.)*

---

## Milestone 4.1: Production Containers & Hardened Runtime

- [ ] `[DevOps]` `[P0]` Harden `infrastructure/docker/api.Dockerfile`, `web.Dockerfile`, `ai.Dockerfile`, and add `workers.Dockerfile` with non-root users, multi-stage caching, and `HEALTHCHECK`.
- [ ] `[Frontend]` `[P1]` Add PWA service worker / offline shell fallback page and optimize Core Web Vitals (LCP/INP/CLS) on mobile viewports.

### Milestone 4.1 Definition of Done & Verification Tests
- **DoD:** All production container images build cleanly, run as non-root, and pass container healthchecks.
- **Verification Tests:**
  - Build & smoke test production images locally with `docker compose`.

---

## Milestone 4.2: \$0 Free-Tier Serverless Deployment & Cron CD Pipelines

- [ ] `[DevOps]` `[P0]` Provision Neon Free (1 GB, `pgvector` + `pg_trgm`) or Supabase Free PostgreSQL 18 database and verify Drizzle migrations against it.
- [ ] `[DevOps]` `[P0]` Configure private Cloudflare R2 Free bucket (10 GB, \$0 egress, S3-compatible) or Supabase Storage bucket with `S3_*` env vars.
- [ ] `[DevOps]` `[P0]` Deploy `apps/web` to **Vercel Hobby** and `apps/api` + `services/ai` to **Koyeb Free** or **Render Free** with `CORS_ORIGINS` and HTTPS.
- [ ] `[DevOps]` `[P0]` Add `.github/workflows/cd.yml` (safe Drizzle migrations before deploy) and a scheduled **GitHub Actions Cron / Vercel Cron** calling `POST /api/v1/internal/recurring/run` with `CRON_SECRET` (avoiding 24/7 Redis polling on Upstash's 500k command limit).

### Milestone 4.2 Definition of Done & Verification Tests
- **DoD:** End-to-end production deployment serves authenticated traffic over HTTPS at \$0/month across mobile and desktop browsers.
- **Verification Tests:**
  - Smoke E2E against deployed URLs: login -> log expense -> upload private doc to R2 -> verify `/api/v1/health` and `/health`.

---

## Milestone 4.3: Free-Tier Observability, Alerts & Backup/Restore Drills

- [ ] `[DevOps]` `[P0]` Wire lightweight structured JSON logging + free-tier error/trace telemetry (**Sentry Developer Free** / **Grafana Cloud Free** via `OTEL_EXPORTER_OTLP_ENDPOINT`) propagating `X-Request-ID`.
- [ ] `[DevOps]` `[P0]` Configure automated scheduled `pg_dump` backups via GitHub Actions uploading encrypted database snapshots to private Cloudflare R2 storage (with retention rotation).
- [ ] `[DevOps]` `[P1]` Author `docs/runbooks/` for cold-start handling, Gemini free-tier quota (`429`) graceful fallback, failed migration rollback, and backup/restore verification drills.

### Milestone 4.3 Definition of Done & Verification Tests
- **DoD:** Errors and `X-Request-ID` traces appear in free-tier telemetry; a full `pg_dump` restore drill is executed against a test branch/container and verified.
- **Verification Tests:**
  - Execute restore drill from encrypted R2 backup into local Docker Postgres and verify 100% ledger balance integrity.
