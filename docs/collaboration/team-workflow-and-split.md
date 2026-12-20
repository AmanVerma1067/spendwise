# Team Collaboration Workflow & Parallel Work Split (2 Developers)

This guide defines how two developers (**Developer A** and **Developer B**) work asynchronously in parallel without merge conflicts, broken contracts, or overwritten migrations.

---

## 1. Branching, PRs & Daily Sync

1. **Protected `main`:** Direct pushes to `main` are disabled. Every change lands via a Pull Request with **1 peer approval** and green GitHub Actions CI.
2. **Branch Naming:**
   - `feat/api-<feature>` / `feat/db-<feature>` (Track A)
   - `feat/web-<feature>` / `feat/shared-<feature>` (Track B)
   - `fix/<scope>-<issue>`, `docs/<topic>`
3. **Daily Rebase Habit:** Before starting work and before requesting review:
   ```bash
   git fetch origin
   git rebase origin/main
   ```
4. **Small, Focused PRs:** Target `< 400` lines changed per PR so reviews stay fast and thorough.

---

## 2. Contract-First Synchronization (`packages/shared`)

Whenever a feature spans backend and frontend:

1. Both developers align on the enum/DTO/Zod schema in `packages/shared` + endpoint path in `docs/api/api-conventions.md` **first** (a tiny 30-line `feat/shared-<name>` PR merged first, or agreed at milestone start).
2. **Track A** implements the NestJS endpoint, Drizzle query/migration, and Supertest integration tests against that contract.
3. **Track B** builds the Next.js mobile-first UI, React hooks/forms, and Playwright/component tests against the exact `@spendwise/shared` TypeScript types (using deterministic MSW/mock handlers if Track A's PR is still in flight).

---

## 3. Parallel Track Split Across All 4 Phases

| Phase                                                           | Track A (Backend, DB, ETL, Workers, DevOps)                                                                                                                                                                                                                                                                                              | Track B (Frontend Web/PWA, UX, Shared Contracts, E2E)                                                                                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 1: Core Finance**                                       | Auth (Argon2 + JWT/refresh), Drizzle schema & migrations (`users`, `accounts`, `categories`, `transactions`, `idempotency_keys`), `SELECT FOR UPDATE` ledger math, budgets/summary SQL endpoints, Supertest invariant tests                                                                                                              | `packages/shared` DTOs, Auth UI (login/register/session refresh), Mobile-first Quick-Add 2-tap FAB drawer, Accounts & 3-Account Wall UI, Cursor-paginated Ledger view, Monthly Summary & Daily Safe-to-Spend dashboard, mobile viewport E2E    |
| **Phase 2: Everyday & 3-Buckets**                               | Strategy Engine (Life-Stage Modes, Survival Baseline, Bucket 1 redirect trigger), Recurring BullMQ/Cron jobs, Credit utilization & EMI ceiling APIs, Salary/India Tax 2026–27 estimator, Insurance/EPF APIs, MinIO/R2 presigned vault URLs, CSV parser v1                                                                                | Strategy & Life-Stage onboarding wizard, 3-Bucket visual progress & Step-Up SIP / Rule of 72 calculators, Credit Card & EMI guardrail cards, Salary/Tax workspace & checklists, Nominee & Insurance hygiene UI, Document Vault & CSV upload UI |
| **Phase 3: Data Eng, MDM & AI _(Data Eng Solo Walkthrough)_**   | Raw → Staging → Curated ingestion pipeline, Quarantine resolution endpoints, Merchant Master MDM (`pg_trgm` matching, survivorship, merge audit), FastAPI read-only AI tool gateway (`gemini-3.8-flash` / `3.5-flash-lite` + PII masking) + `pgvector` RAG (`gemini-embedding-001` at 768 dims)                                          | Quarantine Review & Bulk Fix UI, Merchant MDM Golden Record & Alias Merge console, AI Read-Only Assistant drawer (Q&A + categorization confirmation UI + anomaly alerts + OCR review screen)                                                   |
| **Phase 4: Cloud & DevOps _(DevOps Collaborator Walkthrough)_** | **Track 1 (\$0 Prod):** Hardened Dockerfiles, Neon/Supabase PG18, Cloudflare R2, Koyeb/Render Free, GitHub Actions Cron & CD, Sentry/Grafana Free, encrypted `pg_dump` R2 backup/restore drill · **Track 2 (AWS IaC Lab):** Optional Terraform (`vpc`, `rds-postgres`, `redis`, `s3-vault`, `ecs-cluster`) + `terraform destroy` cleanup | Vercel Hobby deploy & PWA offline shell hardening, Core Web Vitals polish, frontend telemetry wiring, production smoke E2E suite, user-facing release & incident playbooks                                                                     |

---

## 4. Directory Ownership & Conflict Prevention

- **Low-conflict zones:**
  - Track A primarily owns `apps/api/`, `services/workers/`, `services/ai/`, and `infrastructure/`.
  - Track B primarily owns `apps/web/`.
- **High-coordination files (never edit simultaneously in two open PRs):**
  - `apps/api/src/database/schema.ts` & `apps/api/drizzle/*`
  - `packages/shared/src/*`
  - `docker-compose.yml` & `.env.example`

### Migration Collision Rule

If Developer A merges a Drizzle migration while Developer B also has an unmerged migration branch:

1. Developer B rebases onto `origin/main`.
2. Developer B deletes their unmerged migration SQL + snapshot entry under `apps/api/drizzle/`.
3. Developer B runs `pnpm db:generate` cleanly on top of the latest `main` schema and tests `pnpm db:migrate` against a fresh local Docker Postgres container before pushing.
