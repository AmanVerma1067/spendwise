# Phase 3 closeout and Phase 4 DevOps handoff

**Local development status, 31 December 2026.** Base main `ee38110` includes stabilization `7d57884` and the ingestion and MDM merges `5e9bad5` and `ee38110`. The three earlier ingestion findings were addressed by `aea715e`. Assistant work is on `feat/phase-3-3-readonly-ai`. No push, merge, live migration or deployment. Keep model access disabled on real user data.

## PostgreSQL 18

Install matching server binaries for pg_trgm and pgvector (SQL extension name `vector`). Use an extension-capable migration identity or provision both extensions in advance. Run `pnpm db:migrate` against the explicitly selected database. Preserve the [Drizzle journal and migration order](../../apps/api/drizzle).

| Migration                     | Purpose                                            |
| ----------------------------- | -------------------------------------------------- |
| 0000_flippant_matthew_murdock | Users and refresh sessions                         |
| 0001_quiet_grandmaster        | Accounts and collateral                            |
| 0002_great_sabretooth         | Categories, idempotency and ledger                 |
| 0003_public_fabian_cortez     | Buckets and strategy                               |
| 0004_oval_penance             | Recurring rules                                    |
| 0005_nifty_mesmero            | EPF, insurance, salary and taxes                   |
| 0006_illegal_madelyne_pryor   | Vault metadata                                     |
| 0007_statement_ingestion      | Batches, staging and quarantine                    |
| 0008_merchant_directory       | pg_trgm, master, aliases, audit and links          |
| 0009_document_chunks          | vector(768), tenant FK, forced RLS and cosine HNSW |

Provision a fresh non-owner login separately. Set a unique secret via the deployment secret store. Grant database CONNECT if revoked by default. Check inherited and PUBLIC grants before use.

```sql
CREATE ROLE spendwise_search LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO spendwise_search;
GRANT SELECT, INSERT, DELETE ON public.document_chunks TO spendwise_search;
```

Use that login only in AI_VECTOR_DSN. Grant no financial privileges. [Search code](../../services/ai/app/search.py) checks role permissions and sets transaction-local tenant context. Test the role after every grant change. Restrict DDL and vector access for other runtime roles separately.

## Per-service environment

Use [.env.example](../../.env.example) as an inventory. Inject separate environments. Never distribute the entire file to all four processes.

| Consumer                      | Variables and conditions                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| NestJS                        | NODE_ENV, APP_PORT, CORS_ORIGINS, DATABASE_URL, JWT_SECRET, JWT_EXPIRES_IN, JWT_REFRESH_SECRET, JWT_REFRESH_EXPIRES_IN, CRON_SECRET. Use distinct random secrets and access/refresh lifetimes of 15m/7d.                                                                                                                 |
| NestJS vault                  | S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY, S3_FORCE_PATH_STYLE. Keep bucket private and configure browser CORS and short-lived signed URLs.                                                                                                                                                        |
| NestJS queued parsing         | REDIS_URL and API-only INGESTION_JOB_SECRET (32+ random characters). Empty disables enqueue and uses synchronous parsing.                                                                                                                                                                                                |
| Workers                       | REDIS_URL and INGESTION_API_URL ending in /api/v1. Workers forward signed jobs. They need no JWT or vector credentials.                                                                                                                                                                                                  |
| Next.js                       | Build with NEXT_PUBLIC_API_URL ending in /api/v1 and NEXT_PUBLIC_AI_URL pointing to FastAPI root. NEXT_PUBLIC_APP_NAME is optional. WEB_PORT is a launcher setting. No secrets.                                                                                                                                          |
| FastAPI                       | JWT_SECRET shared only with access signing, CORS_ORIGINS, AI_API_URL ending in /api/v1, AI_STORAGE_ORIGIN equal to the exact presigned origin, AI_VECTOR_DSN for RAG. AI_SERVICE_PORT and AI_SERVICE_URL are launcher/discovery values. No DATABASE_URL, refresh secret or object credentials.                           |
| Synthetic Gemini sandbox only | LLM_PROVIDER=gemini, GEMINI_API_KEY, GEMINI_MODEL_PRIMARY=gemini-3.8-flash, GEMINI_MODEL_LITE=gemini-3.5-flash-lite, GEMINI_EMBEDDING_MODEL=gemini-embedding-001, GEMINI_EMBEDDING_DIM=768. AI_SYNTHETIC_ONLY=true and positive AI_REQUESTS_PER_MINUTE enable opt-in model requests. Defaults false and 0 disable calls. |
| Local orchestration           | POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_PORT, REDIS_HOST, REDIS_PORT, MINIO_ROOT_USER, MINIO_ROOT_PASSWORD. OTEL_EXPORTER_OTLP_ENDPOINT and OTEL_SERVICE_NAME are reserved for Phase 4.                                                                                                                  |

Verify model names, availability, free project quota and billing controls in the intended project **before enabling**. One operation reserves two calls locally for metadata and inference. The process-local limiter cannot verify remaining provider quota or coordinate replicas. Never switch to paid fallback automatically. With no key, chat still cites API facts and anomaly analysis runs locally.

## Bring-up and checks

Use Node 24 and pnpm 10. From the root run `pnpm install --frozen-lockfile`, `pnpm --filter @spendwise/shared build`, and after selecting a disposable database run `pnpm db:migrate`. Start each service separately with its own variables.

| Process           | Development                                                                             | Compiled                                                    |
| ----------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| API               | `pnpm dev:api`                                                                          | `pnpm --filter @spendwise/api start`                        |
| Web               | `pnpm dev:web`                                                                          | `pnpm --filter @spendwise/web start`                        |
| Worker with Redis | `pnpm dev:workers`                                                                      | `pnpm --filter @spendwise/workers start`                    |
| AI                | From services/ai use `python -m pip install -r requirements.txt` in a Python 3.11+ venv | `uvicorn app.main:app --host 127.0.0.1 --port 8000` locally |

Use `pnpm build` for compiled Node services. AI dependencies include FastAPI, Uvicorn, Pydantic, PyJWT, httpx, google-genai, Pandas, pypdf, python-multipart, Pillow, psycopg with its binary extra, pgvector and dev tools pytest and Ruff. Install Tesseract and English trained data for image OCR.

| Verified locally         | Evidence                                                                                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 75 workspace tests       | 16 shared, 56 API, 1 web, 2 workers                                                                                                                                                                                    |
| 26 API integration tests | Real disposable PostgreSQL 18.7, including concurrent category confirmation                                                                                                                                            |
| 31 Python tests          | Mock Gemini and HTTP fixtures, real PDF extraction, Tesseract 5.5 and pgvector 1.0.0 tenant isolation                                                                                                                  |
| 8 Playwright tests       | Chromium at 375×812 and 1280×800. Real local web, API and offline FastAPI chat, mocked AI draft, citation and trend responses, in-memory object storage for statement import                                           |
| Build and schema         | Shared, NestJS, worker and isolated Next.js webpack production builds. Drizzle check and two migration runs. pg_trgm 1.6. Typecheck, formatting and Ruff passed. ESLint reported 11 existing warnings and zero errors. |

Run `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm --filter @spendwise/api exec drizzle-kit check` and `pnpm --filter @spendwise/api test:integration`. Use a local migrated database named spendwise_test_ai. TEST_DATABASE_URL is a test fixture owner URL. TEST_VECTOR_DSN is the restricted login for the same database. Pass those only to the test runner, never to the running AI service. Run `ruff check .` and `pytest` in services/ai. Check skips when Tesseract or the vector fixture is unavailable.

For browser verification use a disposable loopback stack and Chromium. Set PLAYWRIGHT_BASE_URL to the web origin, MDM_TEST_API and STATEMENT_TEST_API to the API base including /api/v1, AI_TEST_URL to the AI origin, and AI_E2E, MDM_E2E and STATEMENT_E2E to isolated. Run `pnpm --filter @spendwise/web test:e2e`. Statement testing requires test object storage. Never point these tests at shared accounts.

## Release gates for Phase 4

- Verify the private S3, R2 or RustFS flow end to end. Add pending and finalized uploads, content verification and overwrite protection. Test expiry, tenant denial, CORS and object cleanup.
- Upgrade scrypt to versioned Argon2id with legacy verification and login-time rehash.
- Build Dockerfiles, integrate Compose and a CI integration job with isolated PG18 extensions, storage, Redis, OCR and browser dependencies. Add branch protection, secret scanning and restore drills.
- Decide multi-currency reporting policy. Load-test import concurrency, vector scans, memory limits for PDF parsing and queue retries. Enforce request limits and coordinated provider budgets before exposing endpoints.
- Review synthetic-only masking and external processing policy before any broader use. No live Gemini, provider quota, live bucket or hosted infrastructure was tested. Keep free-tier use optional.
- Back up the live development database, verify its migration journal and extension support, rehearse restore, obtain rollout approval and then migrate. Phase 4 owns this step.
