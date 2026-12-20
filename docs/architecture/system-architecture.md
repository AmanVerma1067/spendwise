# System Architecture & Architecture Decision Records (ADRs)

## 1. High-Level System Architecture

```mermaid
flowchart LR
    Mobile["Mobile Browser / PWA (Next.js 16)"]
    Desktop["Desktop Browser (Next.js 16)"]
    API["NestJS 12 Modular Monolith (/api/v1)"]
    PG["PostgreSQL 18 + pgvector (Local Docker / Neon or Supabase Free)"]
    Redis["Redis / Cron Triggers (Phase 2-3)"]
    Vault["MinIO (Local) / Cloudflare R2 or Supabase Storage (Free-Tier Prod)"]
    AI["FastAPI AI & Data Service (Read-Only + Gemini Flash)"]

    Mobile -->|"HTTPS + JWT + Idempotency-Key"| API
    Desktop -->|"HTTPS + JWT + Idempotency-Key"| API
    API -->|"Drizzle ORM + SELECT FOR UPDATE"| PG
    API -->|"Enqueue Async Jobs"| Redis
    Redis -->|"Statement ETL / Recurring / OCR"| API
    API -->|"Presigned URLs (Private Bucket)"| Vault
    API -->|"Read-Only Tool Calls / RAG"| AI
    AI -->|"pgvector Similarity Read"| PG
```

---

## 2. 3-Bucket & Cashflow Allocation Flow

```mermaid
flowchart TD
    Income["Net Salary / Income Credited (INCOME_BILLS Wall)"]
    Surv["Monthly Survival Baseline (Rent, Food, Utilities, Minimums)"]
    Surplus["Monthly Investable Surplus"]
    B1Check{"Bucket 1 Emergency Shield >= Target Months?"}
    B1["Bucket 1: Liquid Emergency Shield"]
    B2Check{"Active Near-Term Goals (6m - 3y)?"}
    B2["Bucket 2: FDs & Short-Term Debt Funds"]
    B3["Bucket 3: Direct Index SIP + Step-Up Wealth"]

    Income --> Surv
    Income --> Surplus
    Surplus --> B1Check
    B1Check -->|"No (or Tight-Margin Mode)"| B1
    B1Check -->|"Yes: Trigger Redirect"| B2Check
    B2Check -->|"Yes"| B2
    B2Check -->|"No / Funded"| B3
```

---

## 3. Statement Ingestion (Raw → Staging → Curated) & Merchant MDM Pipeline

```mermaid
flowchart LR
    Upload["Manual CSV/XLSX Upload"]
    Raw["Raw Layer: S3 Object + ingestion_batches"]
    Parse["Worker Parser + SHA-256 Dedupe"]
    Quarantine["Quarantine Table (Malformed Rows)"]
    Staging["Staging Layer: Normalized Rows"]
    MDM["Merchant MDM (Alias + Trigram Match)"]
    Reconcile["Balance Reconciliation & User Preview"]
    Curated["Curated Ledger: transactions + Account Balances"]

    Upload --> Raw
    Raw --> Parse
    Parse -->|"Invalid Schema/Date/Amount"| Quarantine
    Parse -->|"Valid Row"| Staging
    Staging --> MDM
    MDM --> Reconcile
    Reconcile -->|"Commit inside DB Tx"| Curated
```

---

## 4. Architecture Decision Records (ADRs)

### ADR-001: Package Manager — `pnpm` Workspaces

- **Status:** Accepted
- **Context:** SpendWise is a TypeScript monorepo spanning `apps/web`, `apps/api`, `services/workers`, and `packages/shared`.
- **Decision:** Use **pnpm** (`pnpm-workspace.yaml`) with Node.js 24 LTS (`.nvmrc`).
- **Rationale:** Strict non-flat `node_modules` prevents phantom imports across packages, `workspace:*` linking keeps `@spendwise/shared` DTOs/enums synchronized instantaneously, and `pnpm` significantly reduces CI install time and container layer sizes.

### ADR-002: Database ORM — Drizzle ORM over Prisma

- **Status:** Accepted
- **Context:** SpendWise requires strict deterministic SQL ledger semantics: `NUMERIC(18, 2)` precision, explicit `SELECT ... FOR UPDATE` row-level locking during balance updates, `pgvector` embeddings in Phase 3, `pg_trgm` merchant similarity queries, and clean multi-developer migrations.
- **Decision:** Use **Drizzle ORM** (`drizzle-orm` + `drizzle-kit` + `pg`) inside `apps/api`.
- **Rationale:**
  1. **SQL Fidelity:** Transactions, `for('update')` row locks, and complex SQL aggregations map 1:1 to PostgreSQL without ORM abstraction leaks.
  2. **Native Extensions:** First-class `vector` and `pg_trgm` support without raw-query workarounds.
  3. **Zero Binary Engine:** Pure TypeScript runtime compiles cleanly across Linux/macOS/ARM64 Docker images without a native engine binary generation step.
  4. **Migration Hygiene:** Generates plain, inspectable SQL files in `apps/api/drizzle/`.

### ADR-003: Backend Architecture — NestJS 12 Modular Monolith

- **Status:** Accepted
- **Context:** Two developers are building a cohesive financial domain where ledger updates, strategy checks, and budget queries frequently share transactional boundaries.
- **Decision:** Build `apps/api` as a **Modular Monolith** in NestJS 12 with strict internal module boundaries (`auth`, `accounts`, `ledger`, `strategy`, `buckets`, `ingestion`, `mdm`, `documents`), while isolating Python AI/Pandas workloads into `services/ai` and async jobs into `services/workers`.
- **Rationale:** Preserves ACID transactions across ledger and account updates without distributed-saga complexity while keeping clean domain boundaries for future scaling.

### ADR-004: Read-Only AI Service Boundary

- **Status:** Accepted
- **Context:** LLMs can hallucinate numbers or misclassify transfers as expenses.
- **Decision:** Isolate all LLM/RAG/Pandas logic in `services/ai` (FastAPI) with **read-only** access to deterministic NestJS summaries and user-confirmed draft proposals only.
- **Rationale:** Guarantees 100% deterministic balances and prevents autonomous financial mutations.

### ADR-005: \$0 Free-Tier Serverless Deployment (Option B) & Gemini Flash AI Stack

- **Status:** Accepted
- **Context:** SpendWise is operated primarily for 2–3 users on a strict **\$0/month** infrastructure budget. Managed AWS ECS Fargate + ALB + RDS + ElastiCache incurs ongoing monthly charges (\~\$25–\$50+/mo), and OpenAI has no ongoing free tier.
- **Decision:**
  1. **Hosting (Option B — Managed Free Tiers):** Deploy `apps/web` on **Vercel Hobby**, PostgreSQL 18 (`pgvector` + `pg_trgm`) on **Neon Free** (or **Supabase Free**), private document vault on **Cloudflare R2 Free** (S3-compatible, \$0 egress) or Supabase Storage, and `apps/api` / `services/ai` on **Koyeb Free** or **Render Free**, with **GitHub Actions Cron / Vercel Cron** triggering recurring jobs instead of a 24/7 Redis polling loop.
  2. **AI Stack (Google AI Studio Free Tier):** Use **`gemini-3.8-flash`** (`thinking_level: "low"`) for Q&A, read-only tool calls, and multimodal payslip/receipt OCR; **`gemini-3.5-flash-lite`** for batched categorization (25–50 unknown rows per call _after_ local SQL `pg_trgm` matching); and **`gemini-embedding-001`** (`768` Matryoshka dimensions) for `pgvector` RAG.
- **Rationale:** Delivers full Phase 1–4 capabilities at \$0/month while preserving S3/PostgreSQL portability if upgraded later.
