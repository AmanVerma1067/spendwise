# Phase 3: Enterprise Data Engineering, Merchant MDM & Guardrailed AI (Self-Guided Walkthrough)

**Owner:** Data Engineering Track (Solo Self-Guided Implementation)  
**Goal:** Upgrade CSV Import v1 into a resilient **Raw → Staging → Curated** medallion ETL pipeline with Quarantine recovery, build a **Merchant Master Data Management (MDM)** engine with `pg_trgm` matching and survivorship rules, and launch a **read-only FastAPI + Google Gemini AI Assistant** with `pgvector` RAG.

---

## Before You Start: Concepts & Repo Orientation

Read these existing project files first so your Phase 3 additions match every invariant:

1. **Accounting & AI Guardrails:** [`AGENTS.md`](../../AGENTS.md) and [`docs/functional-spec.md`](../functional-spec.md)
2. **Database Schema & Locking Rules:** [`docs/database/schema-design.md`](../database/schema-design.md)
3. **Security & Free-Tier PII Rules:** [`docs/architecture/security-and-privacy.md`](../architecture/security-and-privacy.md)
4. **System Diagrams & ADR-005:** [`docs/architecture/system-architecture.md`](../architecture/system-architecture.md)
5. **Existing Phase 2 Foundations You Will Extend:**
   - CSV v1 parser & S3 presigned vault: `apps/api/src/modules/documents/csv-import.service.ts` & `documents.service.ts`
   - Sample fixture (6 valid rows + 1 intentionally malformed row): [`data/samples/sample_bank_statement.csv`](../../data/samples/sample_bank_statement.csv)
   - FastAPI skeleton: [`services/ai/app/main.py`](../../services/ai/app/main.py)
   - PostgreSQL extensions (`vector`, `pgcrypto`, `pg_trgm`) already enabled in [`infrastructure/docker/postgres/init.sql`](../../infrastructure/docker/postgres/init.sql)

> [!IMPORTANT]
> **Key Phase 3 Invariants**
>
> 1. **Idempotency everywhere:** Uploading the exact same bank file twice (`file_sha256`) must never create duplicate transactions or corrupt account balances.
> 2. **Quarantine over crashes:** One malformed CSV/XLSX row must never abort valid rows in the same file.
> 3. **Read-only AI:** `services/ai` (FastAPI + Gemini) may _propose_ categories, merchant links, or extracted receipt drafts, and _answer_ questions using deterministic NestJS APIs + `pgvector` chunks—it must **never** compute authoritative balances or write directly to `transactions`.

---

## Milestone 3.1: Raw → Staging → Curated ETL & Quarantine Pipeline

**Mental Model (Medallion Architecture):**

- **Raw Layer:** Exact uploaded file stored privately in MinIO/R2 (`documents`) + batch metadata row (`ingestion_batches` keyed by `file_sha256`).
- **Staging Layer (`ingestion_staging_rows`):** Cleaned, normalized candidate rows (`occurred_at`, `amount`, `direction`, `description_raw`, `external_ref_hash`) ready for deduplication, merchant matching, and balance reconciliation.
- **Quarantine Layer (`ingestion_quarantine_rows`):** Dead-letter table holding any row that failed schema, date, currency, or amount parsing—alongside `raw_row_json`, `error_code`, and `error_message` so the user can fix or dismiss it in the UI.
- **Curated Layer (`transactions` + `accounts`):** Committed inside a PostgreSQL transaction (`SELECT ... FOR UPDATE` on `accounts`) only after reconciliation passes or the user confirms.

### Step-by-Step Implementation Guide

#### Step 3.1.1 — Define Shared Contracts (`packages/shared`)

- [ ] `[Shared]` `[P0]` Add `IngestionBatchDto`, `IngestionStagingRowDto`, `IngestionQuarantineRowDto`, `CreateIngestionBatchSchema`, `ResolveQuarantineRowSchema`, and `ReconcileBatchResponseDto` to `packages/shared/src/types.ts` and `schemas.ts` (reusing `IngestionBatchStatus` already in `enums.ts`).
- [ ] `[Shared]` `[P0]` Rebuild and test shared contracts:
  ```bash
  pnpm --filter @spendwise/shared test
  ```

#### Step 3.1.2 — Add ETL Drizzle Tables & Migration (`apps/api`)

- [ ] `[Data/AI]` `[P0]` In `apps/api/src/database/schema.ts`, add:
  - `ingestionBatchStatusEnum` (`RAW_UPLOADED`, `STAGING_PARSED`, `CURATED_APPLIED`, `PARTIAL_WITH_QUARANTINE`, `FAILED`).
  - `ingestionBatches`: `id`, `userId`, `accountId`, `documentId` (FK -> `documents.id`), `fileSha256`, `status`, `openingBalance` (`numeric(18,2)` nullable), `closingBalance` (`numeric(18,2)` nullable), `totalRows`, `curatedRows`, `quarantinedRows`, `createdAt`, `updatedAt`. Add **unique index** on `(user_id, account_id, file_sha256)`.
  - `ingestionStagingRows`: `id`, `userId`, `batchId` (FK -> `ingestion_batches.id` cascade), `rowNumber`, `occurredAt`, `transactionType`, `amount` (`numeric(18,2)`), `currency`, `descriptionRaw`, `referenceNo`, `externalRefHash`, `merchantId` (nullable), `isDuplicate` (`boolean`), `curatedTransactionId` (nullable FK -> `transactions.id`), `createdAt`.
  - `ingestionQuarantineRows`: `id`, `userId`, `batchId` (FK -> `ingestion_batches.id` cascade), `rowNumber`, `rawRowJson` (`jsonb`), `errorCode`, `errorMessage`, `resolutionStatus` (`'OPEN' | 'FIXED' | 'DISMISSED'`), `resolvedAt`, `createdAt`.
- [ ] `[Data/AI]` `[P0]` Generate and apply the migration locally:
  ```bash
  pnpm db:generate
  pnpm db:migrate
  ```

#### Step 3.1.3 — Implement Raw Batch Registration & Worker Trigger (`apps/api` & `services/workers`)

- [ ] `[Backend]` `[P0]` Build `IngestionModule` in `apps/api/src/modules/ingestion/`:
  - `POST /api/v1/ingestion/batches`: computes `file_sha256`, rejects duplicate `(userId, accountId, fileSha256)` with `409 Conflict` (returning the existing `batchId`), stores the `ingestion_batches` row (`RAW_UPLOADED`), and triggers parsing.
  - **Dual-mode execution (Local vs. Option B Free Tier):**
    - When `REDIS_URL` is active locally, enqueue a `statement-ingestion` job in BullMQ (`services/workers`).
    - When running in \$0 serverless mode without 24/7 Redis polling, invoke the parser directly or via `POST services/ai/etl/parse` with Pandas (`pandas` + `openpyxl` for `.xlsx`).

#### Step-by-Step Guide for Step 3.1.4 — Multi-Dialect Parser & Quarantine Router

- [ ] `[Data/AI]` `[P0]` Implement statement parsing supporting CSV and `.xlsx` bank exports:
  1. Strip BOM (`\uFEFF`), detect delimiter (`,` or `;`), normalize header aliases (`txn_date`/`date`/`value_date`, `debit_amount`/`withdrawal`, `credit_amount`/`deposit`, `description`/`narration`/`particulars`).
  2. Parse each row independently inside a `try/except`:
     - Invalid or missing date -> route to `ingestion_quarantine_rows` with `errorCode = 'INVALID_DATE'`.
     - Negative, zero, or non-numeric amount, or both debit & credit empty/filled -> route to Quarantine with `errorCode = 'INVALID_AMOUNT'`.
     - Valid row -> compute `externalRefHash = sha256(accountId + '|' + isoDate + '|' + ref + '|' + amount + '|' + type + '|' + desc)` and insert into `ingestion_staging_rows`, marking `isDuplicate = true` if `externalRefHash` already exists in `transactions`.
  3. Set batch `status`:
     - `STAGING_PARSED` if `quarantinedRows === 0`
     - `PARTIAL_WITH_QUARANTINE` if `quarantinedRows > 0` and `stagingRows > 0`
     - `FAILED` if all rows failed or header is invalid.

#### Step 3.1.5 — Balance Reconciliation & Atomic Curated Commit

- [ ] `[Backend]` `[P0]` Implement `GET /api/v1/ingestion/batches/:id/reconcile`:
  - Compute `stagedNetDelta = sum(INCOME) - sum(EXPENSE)` using `BigInt` minor units (`parseMoneyToMinor`).
  - If user provided `openingBalance` and `closingBalance` from the statement header/footer, compute `expectedDelta = closingBalance - openingBalance` and `discrepancy = stagedNetDelta - expectedDelta`.
  - Return `{ balanced: discrepancy === 0n, stagedNetDelta, expectedDelta, discrepancy }`.
- [ ] `[Backend]` `[P0]` Implement `POST /api/v1/ingestion/batches/:id/commit`:
  - Inside `db.transaction()`, lock the target `accounts` row with `SELECT ... FOR UPDATE`, insert non-duplicate `ingestion_staging_rows` into `transactions` (`onConflictDoNothing` on `external_ref_hash`), link `curated_transaction_id`, update `accounts.current_balance`, and set batch status to `CURATED_APPLIED` (or `PARTIAL_WITH_QUARANTINE` if open quarantine rows remain).

#### Step 3.1.6 — Quarantine Resolution & Frontend Inspector UI

- [ ] `[Backend]` `[P0]` Add `PATCH /api/v1/ingestion/quarantine/:rowId`:
  - `action: 'FIX'` -> validates corrected date/amount/description, moves the row into `ingestion_staging_rows`, marks quarantine row `FIXED`, and recalculates batch counts.
  - `action: 'DISMISS'` -> marks quarantine row `DISMISSED`.
- [ ] `[Frontend]` `[P0]` Build `/ingestion` (or expand `/transactions`) with:
  - Upload form (Account + optional Statement Opening/Closing Balance + CSV/XLSX file).
  - Batch list showing status badges (`RAW_UPLOADED`, `STAGING_PARSED`, `PARTIAL_WITH_QUARANTINE`, `CURATED_APPLIED`) and Reconciliation banner.
  - Quarantine Inspector table allowing inline date/amount repair (`Fix & Stage`) or `Dismiss`.

### Milestone 3.1 Verification Tests

- [ ] `[Data/AI]` Test [`data/samples/sample_bank_statement.csv`](../../data/samples/sample_bank_statement.csv): produces **6** `ingestion_staging_rows`, **1** `ingestion_quarantine_rows` (`INVALID_DATE`), and batch status `PARTIAL_WITH_QUARANTINE`.
- [ ] `[Data/AI]` Replay test: uploading the exact same file SHA-256 returns `409 Conflict` with the existing `batchId` and zero duplicate rows.
- [ ] `[Data/AI]` Quarantine recovery test: fixing the `INVALID_DATE` row moves it from Quarantine to Staging, clears the reconciliation discrepancy, and commits cleanly to `transactions`.

---

## Milestone 3.2: Merchant Master Data Management (MDM)

**Mental Model (Golden Records & Survivorship):**
Raw bank narrations look like `"UPI/DR/41029384/BLUE TOKAI COFFEE"` or `"POS BLUE TOKAI BLR 9912"`. MDM resolves noisy raw strings to one **Golden Record** (`merchant_master`) via normalized aliases (`merchant_aliases`), fuzzy trigram similarity (`pg_trgm`), deterministic **survivorship rules** during merges, and an immutable **audit log** (`merchant_audit_logs`).

### Step-by-Step Implementation Guide

#### Step 3.2.1 — Add MDM Drizzle Tables & `pg_trgm` GIN Index

- [ ] `[Backend]` `[P0]` Add `merchantReviewStatusEnum` (`AUTO_MATCHED`, `NEEDS_REVIEW`, `CONFIRMED`, `MERGED`) and three tables in `apps/api/src/database/schema.ts`:
  - `merchantMaster`: `id`, `userId`, `canonicalName`, `defaultCategoryId` (nullable FK -> `categories.id`), `sourceTrustRank` (`integer`, e.g., `100` for `USER_CONFIRMED`, `50` for `AUTO_CREATED`), `status` (`'ACTIVE' | 'MERGED'`), `mergedIntoMerchantId` (nullable self-FK), `createdAt`, `updatedAt`.
  - `merchantAliases`: `id`, `userId`, `merchantId` (FK -> `merchant_master.id`), `rawDescriptor`, `aliasNormalized`, `reviewStatus` (`merchantReviewStatusEnum`), `similarityScore` (`numeric(4,3)`), `createdAt`.
    - Add a **GIN index** using `pg_trgm`: `CREATE INDEX merchant_aliases_trgm_idx ON merchant_aliases USING gin (alias_normalized gin_trgm_ops);` (in Drizzle or custom SQL migration).
    - Add unique index on `(user_id, alias_normalized)`.
  - `merchantAuditLogs`: `id`, `userId`, `action` (`'CREATE' | 'LINK_ALIAS' | 'MERGE' | 'SURVIVORSHIP_UPDATE'`), `sourceMerchantId`, `targetMerchantId`, `survivorshipRuleApplied`, `snapshotJson` (`jsonb`), `createdAt`.
  - Add nullable `merchantId` FK (`-> merchant_master.id`) to `transactions` and `ingestion_staging_rows`.
- [ ] `[Backend]` `[P0]` Generate and apply migration (`pnpm db:generate && pnpm db:migrate`).

#### Step 3.2.2 — Descriptor Normalization & `pg_trgm` Similarity Matcher

- [ ] `[Data/AI]` `[P0]` Implement pure normalizer `normalizeMerchantDescriptor(raw: string): string`:
  - Uppercase/lowercase fold, strip prefixes (`UPI/DR/\d+/`, `UPI/CR/\d+/`, `NEFT-`, `IMPS/`, `POS\s+\d+`, `ACH CREDIT`), strip long transaction/terminal IDs (`\b\d{4,}\b`), strip city/noise tokens (`BLR`, `MUM`, `DEL`, `PVT LTD`, `INDIA`), collapse whitespace.
  - Example: `"UPI/DR/41029384/BLUE TOKAI COFFEE"` -> `"blue tokai coffee"`.
- [ ] `[Backend]` `[P0]` Implement `MdmService.resolveOrSuggest(userId, rawDescriptor)`:
  1. Check exact match in `merchant_aliases` on `(userId, aliasNormalized)` -> instant hit (`AUTO_MATCHED`, `1.000`).
  2. Otherwise query PostgreSQL `similarity(alias_normalized, $1)` ordered descending (`limit 3`):
     - `score >= 0.85` -> auto-link alias to matching `merchant_master` with `AUTO_MATCHED`.
     - `0.55 <= score < 0.85` -> create/link alias with `NEEDS_REVIEW` so user confirms in MDM Console.
     - `score < 0.55` -> create a new `merchant_master` (`sourceTrustRank = 50`, title-cased canonical name) + `CONFIRMED`/`NEEDS_REVIEW` alias.

#### Step-by-Step Guide for Step 3.2.3 — Deterministic Survivorship & Atomic Merge

- [ ] `[Backend]` `[P0]` Implement `POST /api/v1/mdm/merchants/merge` (`{ sourceMerchantId, targetMerchantId }`):
  - Inside `db.transaction()`, lock both `merchant_master` rows (`ORDER BY id ASC FOR UPDATE`), verify both belong to `userId` and `source !== target`.
  - Apply deterministic **Survivorship Rules**:
    - Winning `canonicalName`: keep `target`'s `canonicalName` if `target.sourceTrustRank >= source.sourceTrustRank`, else keep the higher-trust record's name (or explicit user override).
    - Winning `defaultCategoryId`: keep `target.defaultCategoryId ?? source.defaultCategoryId` (never overwrite an existing category with `null`).
  - Reassign all `merchant_aliases.merchantId`, `transactions.merchantId`, and `ingestion_staging_rows.merchantId` from `source` to `target`.
  - Mark `source` as `status = 'MERGED'`, `mergedIntoMerchantId = target.id`.
  - Insert immutable snapshot into `merchant_audit_logs` containing moved alias IDs and pre-merge state.

#### Step 3.2.4 — Merchant MDM Console UI (`apps/web`)

- [ ] `[Frontend]` `[P1]` Build `/mdm` (or tab under `/transactions`) showing:
  - Golden Merchants list with default category dropdown and alias count.
  - "Needs Review" queue for `0.55–0.84` similarity matches (Confirm or Reassign).
  - Merge tool (select Source -> Target golden merchant, preview affected aliases/transactions, confirm merge) + Audit Log history drawer.

### Milestone 3.2 Verification Tests

- [ ] `[Data/AI]` Unit test `normalizeMerchantDescriptor`: `"UPI/DR/41029384/BLUE TOKAI COFFEE"` and `"POS BLUE TOKAI BLR 8821"` both normalize cleanly to match `"Blue Tokai Coffee"`.
- [ ] `[Backend]` DB integration test: merging Merchant B into Merchant A atomically reassigns all aliases and transactions, preserves non-null `defaultCategoryId`, sets `status = 'MERGED'`, and writes a `merchant_audit_logs` entry.

---

## Milestone 3.3: Read-Only AI Financial Assistant, Anomaly Detection & RAG (Google Gemini Free Tier)

**Model Allocation (Configured in `.env` — \$0/month on Google AI Studio Free Tier):**

- **Q&A, Read-Only Tool Calling & Payslip/Receipt OCR:** `gemini-3.8-flash` (`thinking_level: "low"` for fast response; `media_resolution: "medium" | "high"` for images/PDFs).
- **Batched Categorization Suggestions:** `gemini-3.5-flash-lite` (called in batches of **25–50 unknown rows** _only after_ SQL `pg_trgm` MDM lookup misses).
- **Document RAG Embeddings:** `gemini-embedding-001` with `output_dimensionality=768` (matching `vector(768)` in [`docs/database/schema-design.md`](../database/schema-design.md#L89)).

### Step-by-Step Implementation Guide

#### Step 3.3.1 — JWT Auth, Read-Only NestJS Tool Client & PII Masker (`services/ai`)

- [ ] `[Data/AI]` `[P0]` Install `google-genai`, `pypdf`, `python-multipart`, and `psycopg[binary]` (or `asyncpg` + `pgvector`) in [`services/ai/requirements.txt`](../../services/ai/requirements.txt) & `pyproject.toml`.
- [ ] `[Data/AI]` `[P0]` Implement `services/ai/app/security.py`:
  - Verify incoming `Authorization: Bearer <jwt>` using `JWT_SECRET` (same HS256 secret as `apps/api`) and extract `user_id`.
  - Implement `mask_pii(text: str) -> str` scrubbing bank account numbers (`\b\d{9,18}\b`), PAN (`\b[A-Z]{5}[0-9]{4}[A-Z]\b`), Aadhaar (`\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b`), emails, and phone numbers **before** sending any prompt or document snippet to Google AI Studio's free tier.
- [ ] `[Data/AI]` `[P0]` Implement `services/ai/app/tools/ledger_read_client.py`:
  - Calls **only GET** endpoints on `apps/api` forwarding the user's Bearer JWT (`/accounts/summary`, `/analytics/monthly-summary`, `/analytics/safe-to-spend`, `/strategy/overview`, `/credit/health`, `/transactions?limit=50`). Never exposes `POST`/`PATCH`/`DELETE` tools to the LLM.

#### Step-by-Step Guide for Step 3.3.2 — `document_chunks` `pgvector` RAG Pipeline

- [ ] `[Backend]` `[P0]` Add `documentChunks` table in `apps/api/src/database/schema.ts` with `vector('embedding', { dimensions: 768 })` and HNSW cosine index (`USING hnsw (embedding vector_cosine_ops)`), then generate & run migration.
- [ ] `[Data/AI]` `[P0]` Implement `POST /rag/index-document` in `services/ai`:
  1. Verify document ownership via `apps/api` (`GET /api/v1/documents/:id/presigned-download` with user JWT).
  2. Download PDF/text from the short-lived presigned URL, extract text (`pypdf`), mask PII (`mask_pii`), and split into `600`-character chunks with `100`-character overlap.
  3. Embed chunks in batches via `gemini-embedding-001` (`output_dimensionality=768`).
  4. Persist chunks in `document_chunks` tagged with `user_id` and `document_id`.
- [ ] `[Data/AI]` `[P0]` Implement `retrieve_user_chunks(user_id, query, top_k=5)`:
  - Embed query with `gemini-embedding-001` (`768` dims) and run SQL with **mandatory tenant pre-filter**:
    ```sql
    SELECT content_text, document_id, 1 - (embedding <=> $1::vector) AS similarity
    FROM document_chunks
    WHERE user_id = $2
    ORDER BY embedding <=> $1::vector
    LIMIT $3;
    ```

#### Step-by-Step Guide for Step 3.3.3 — Pandas Seasonal Anomaly Detector & Batched Categorization

- [ ] `[Data/AI]` `[P1]` Implement `POST /analytics/anomalies` in `services/ai` using **Pandas** (zero LLM cost):
  - Group trailing 6 months of `EXPENSE` transactions by `(category_id, month)` and `(merchant_id, month)`.
  - Flag categories/merchants where current month spend exceeds `rolling_mean + 2 * rolling_std` (and `>= 25%` above median) to surface seasonal spikes (e.g., summer AC electricity bill or duplicate subscription charge).
- [ ] `[Data/AI]` `[P1]` Implement `POST /categorize/suggest` using `gemini-3.5-flash-lite`:
  - Accept only transactions that missed local SQL `pg_trgm` matching.
  - Batch 25–50 masked descriptors into a **single** Gemini call requesting a strict JSON array `[{ txId, suggestedCategoryId, confidence, reason }]` (`thinking_level: "low"`).
  - Return suggestions as `draft` proposals; `apps/web` displays a Confirm button that calls `PATCH`/`POST` on `apps/api` only on explicit user click.

#### Step-by-Step Guide for Step 3.3.4 — Multimodal Receipt & Payslip OCR (`gemini-3.8-flash`)

- [ ] `[Data/AI]` `[P1]` Implement `POST /ocr/extract-draft`:
  - Send receipt image or payslip PDF bytes to `gemini-3.8-flash` (`media_resolution: "medium"` for receipts, `"high"` for dense payslips, `thinking_level: "low"`) with a strict Pydantic response schema (`{ kind: 'RECEIPT' | 'PAYSLIP', draftFields, confidence, warnings }`).
  - Return the draft payload to `apps/web` for user review & editing before saving via `POST /api/v1/transactions` or `POST /api/v1/planning/salaries`.

#### Step-by-Step Guide for Step 3.3.5 — Mobile-Friendly AI Assistant Drawer (`apps/web`)

- [ ] `[Frontend]` `[P1]` Add an AI Assistant drawer/page in `apps/web` featuring:
  - Natural-language Q&A backed by `POST services/ai/chat` (displays cited deterministic figures + vaulted document sources).
  - Seasonal Anomaly cards.
  - Draft Categorization & OCR Review approval cards (user confirms before anything touches the ledger).

### Milestone 3.3 Verification Tests

- [ ] `[Data/AI]` Tenant isolation test: querying `retrieve_user_chunks` as User B never returns any chunk belonging to User A, even with identical embeddings.
- [ ] `[Data/AI]` PII masking test: `mask_pii` redacts 12–16 digit account numbers, PAN (`ABCDE1234F`), and Aadhaar (`1234 5678 9012`) before outbound Gemini calls.
- [ ] `[Data/AI]` Read-only guardrail test: verify `services/ai` holds zero database write credentials to `transactions`/`accounts` and OCR/categorization endpoints return `draft` payloads only.
- [ ] `[Data/AI]` Pandas anomaly test: synthetic 6-month utility dataset flags a `2.5x` seasonal spike cleanly with `pytest`.
