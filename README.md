# SpendWise

**SpendWise** is a multi-user, mobile-first Personal Finance Management Platform (PWA-ready) with full cross-device synchronization backed by PostgreSQL. It is designed to work generically for any user—students, interns, early-career professionals, and full-time earners—without hardcoded salaries, rents, or locations.

---

## Core Questions SpendWise Answers

1. **How much money do I currently have?** (liquid cash vs. locked collateral vs. investments)
2. **How much did I earn and spend this month?** (strictly excluding internal transfers and credit-card bill settlements)
3. **Where is my money going?** (deterministic category & merchant analytics)
4. **What payments, credit-card bills, and obligations are coming up?** (upcoming recurring bills, card utilization, due dates)
5. **Am I progressing through my 3-Bucket financial plan and goals?** (Emergency Shield → Near-Term Goals → Long-Term Wealth)

---

## Technology Stack

| Layer                  | Technology                                                                                                               | Location                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| **Web Frontend (PWA)** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4                                                           | [`apps/web`](apps/web)                     |
| **Backend API**        | NestJS 12 Modular Monolith, Drizzle ORM, Swagger/OpenAPI                                                                 | [`apps/api`](apps/api)                     |
| **Shared Contracts**   | TypeScript Enums, Types & Zod Validation Schemas                                                                         | [`packages/shared`](packages/shared)       |
| **Background Workers** | BullMQ + Redis                                                                                                           | [`services/workers`](services/workers)     |
| **AI & Data Service**  | Python 3.11+, FastAPI, Pandas, Google Gemini Free Tier (`gemini-3.8-flash` / `3.5-flash-lite`), `pgvector` RAG (Phase 3) | [`services/ai`](services/ai)               |
| **Primary Database**   | PostgreSQL 18 (`pgvector/pgvector:pg18` locally / Neon or Supabase Free in prod)                                         | [`docker-compose.yml`](docker-compose.yml) |
| **Object Storage**     | MinIO (Local S3) / Cloudflare R2 or Supabase Storage (Free-Tier Prod)                                                    | [`docker-compose.yml`](docker-compose.yml) |
| **Infrastructure**     | Docker, GitHub Actions CI/Cron, \$0 Serverless Free-Tier Hosting (Vercel + Koyeb/Render)                                 | [`infrastructure`](infrastructure)         |

---

## Deployment and verification

**Quickest $0 pilot** · [Launch on Neon and Render](docs/roadmap/phase-4-pilot.md). One container serves the web app and API. The Blueprint generates the invitation code and service secrets. Use a fresh project with synthetic data.

Follow the [step-by-step deployment guide](docs/roadmap/phase-4-deployment.md) for the $0 monthly target, an isolated API rehearsal, provider settings and rollback. Read the [verification record](docs/roadmap/phase-4-verification.md) before using the vault. The default MinIO images failed to pull in the last local run. A separate RustFS test procedure is included.

## Quick Start (Local Development)

### 1. Prerequisites

- Node.js `24` LTS (`.nvmrc`)
- `pnpm` (`corepack enable`)
- Docker & Docker Compose
- Python `3.11+` (for `services/ai`)

### 2. Configure Environment & Start Infrastructure

```bash
[ -e .env ] || cp .env.example .env
docker compose up -d
```

Verify healthy services:

- PostgreSQL 18 (`pgvector`): `localhost:5432`
- Redis: `localhost:6379`
- MinIO S3 API / Console: `localhost:9000` / `localhost:9001`

### 3. Install Workspace Dependencies & Run Apps

```bash
pnpm install --frozen-lockfile
pnpm --filter @spendwise/shared build
pnpm dev
```

Endpoints once running:

- **Mobile-first Web Shell:** `http://localhost:3000` (health: `/health`)
- **API probes:** `http://localhost:4000/api/v1/health/live` and `http://localhost:4000/api/v1/health/ready`
- **Swagger OpenAPI Docs (development):** `http://localhost:4000/api/docs`

### 4. Run the optional read-only AI service

```bash
cd services/ai
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

AI service health: `http://localhost:8000/health`

---

## Documentation Index

- **Product & Accounting Rules:** [`docs/functional-spec.md`](docs/functional-spec.md)
- **System Architecture & ADRs:** [`docs/architecture/system-architecture.md`](docs/architecture/system-architecture.md)
- **Security & Privacy Architecture:** [`docs/architecture/security-and-privacy.md`](docs/architecture/security-and-privacy.md)
- **PostgreSQL Schema & ERD:** [`docs/database/schema-design.md`](docs/database/schema-design.md)
- **REST API Conventions:** [`docs/api/api-conventions.md`](docs/api/api-conventions.md)
- **2-Developer Collaboration & Work Split:** [`docs/collaboration/team-workflow-and-split.md`](docs/collaboration/team-workflow-and-split.md)
- **Master Roadmap & Checklists:** [`docs/roadmap/README.md`](docs/roadmap/README.md)
  - [Phase 1: Core Finance](docs/roadmap/phase-1-core-finance.md)
  - [Phase 2: Everyday Workflows & 3-Buckets](docs/roadmap/phase-2-everyday-buckets.md)
  - [Phase 3: Data Engineering, MDM & AI](docs/roadmap/phase-3-data-engineering-ai.md)
  - [Phase 4: Cloud, DevOps & Observability](docs/roadmap/phase-4-cloud-devops.md)
- **Agent Rules & Contributing:** [`AGENTS.md`](AGENTS.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md)
