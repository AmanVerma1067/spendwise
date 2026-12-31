# PostgreSQL Schema Design & ERD (Phases 1–3)

All monetary amounts use `NUMERIC(18, 2)` (never `FLOAT`/`DOUBLE PRECISION`) and timestamps use `TIMESTAMPTZ` in UTC.

---

## 1. Entity-Relationship Diagram (Mermaid)

```mermaid
erDiagram
    users ||--o{ refresh_sessions : "has"
    users ||--o{ accounts : "owns"
    users ||--o{ categories : "configures"
    users ||--o{ transactions : "records"
    users ||--|| strategy_profiles : "configures"
    users ||--o{ buckets : "tracks"
    users ||--o{ recurring_rules : "schedules"
    users ||--o{ salary_records : "logs"
    users ||--o{ insurance_policies : "tracks"
    users ||--o{ documents : "vaults"
    users ||--o{ ingestion_batches : "uploads"
    users ||--o{ idempotency_keys : "dedupes"

    accounts ||--o{ transactions : "primary_account"
    accounts ||--o{ transactions : "counterparty_account"
    accounts ||--o| accounts : "collateral_fd"
    categories ||--o{ transactions : "categorizes"
    buckets ||--o{ accounts : "maps_accounts"
    merchant_master ||--o{ merchant_aliases : "resolves"
    merchant_master ||--o{ transactions : "canonical_merchant"
    ingestion_batches ||--o{ ingestion_staging_rows : "parses"
    ingestion_batches ||--o{ ingestion_quarantine_rows : "quarantines"
    documents ||--o{ document_chunks : "embeds_pgvector"
```

---

## 2. Core Phase 1 Tables

### `users` & `refresh_sessions`

- `users`: `id (uuid PK)`, `email (text UNIQUE NOT NULL)`, `display_name (text NOT NULL)`, `password_hash (text NOT NULL)`, `default_currency (char(3) DEFAULT 'INR')`, `created_at`, `updated_at`.
- `refresh_sessions`: `id (uuid PK)`, `user_id (FK -> users.id ON DELETE CASCADE)`, `token_hash (text NOT NULL)`, `user_agent (text)`, `expires_at (timestamptz NOT NULL)`, `revoked_at (timestamptz)`.

### `accounts`

- Columns: `id (uuid PK)`, `user_id (FK)`, `name (text NOT NULL)`, `institution_name (text)`, `account_type (enum: AccountType)`, `wall_tag (enum: AccountWallTag)`, `bucket_id (FK nullable -> buckets.id)`, `currency (char(3) NOT NULL)`, `current_balance (NUMERIC(18,2) NOT NULL DEFAULT 0.00)`, `credit_limit (NUMERIC(18,2) nullable)`, `collateral_fd_account_id (uuid nullable self-FK)`, `nominee_added (boolean DEFAULT false)`, `nominee_updated_at (timestamptz)`, `is_archived (boolean DEFAULT false)`, `created_at`, `updated_at`.
- Constraints:
  - `CHECK (credit_limit IS NULL OR credit_limit > 0)`
  - `CHECK (collateral_fd_account_id IS NULL OR collateral_fd_account_id <> id)`
- Indexes: `(user_id, is_archived)`, `(user_id, wall_tag)`.

### `categories`

- Columns: `id (uuid PK)`, `user_id (FK)`, `name (text NOT NULL)`, `kind (enum: 'INCOME' | 'EXPENSE')`, `is_essential (boolean DEFAULT false)`, `monthly_budget_limit (NUMERIC(18,2) nullable)`, `icon (text)`, `created_at`.
- Unique index: `(user_id, LOWER(name), kind)`.

### `transactions` (Deterministic Ledger)

- Columns: `id (uuid PK)`, `user_id (FK)`, `account_id (FK -> accounts.id)`, `counterparty_account_id (FK nullable -> accounts.id)`, `category_id (FK nullable -> categories.id)`, `merchant_id (FK nullable -> merchant_master.id)`, `transaction_type (enum: TransactionType)`, `amount (NUMERIC(18,2) NOT NULL)`, `currency (char(3) NOT NULL)`, `occurred_at (timestamptz NOT NULL)`, `merchant_raw (text)`, `notes (text)`, `external_ref_hash (text nullable)`, `created_at`, `updated_at`.
- Constraints:
  - `CHECK (amount > 0)`
  - `CHECK (counterparty_account_id IS NULL OR counterparty_account_id <> account_id)`
  - `CHECK (transaction_type NOT IN ('TRANSFER', 'CREDIT_CARD_PAYMENT') OR counterparty_account_id IS NOT NULL)`
- Indexes:
  - `(user_id, occurred_at DESC, id DESC)` — keyset/cursor pagination
  - `(user_id, account_id, occurred_at DESC)`
  - Partial unique index `(user_id, account_id, external_ref_hash) WHERE external_ref_hash IS NOT NULL` — prevents duplicate CSV imports.

### `idempotency_keys`

- Columns: `id (uuid PK)`, `user_id (FK)`, `idempotency_key (text NOT NULL)`, `request_method (text NOT NULL)`, `request_path (text NOT NULL)`, `request_hash (text NOT NULL)`, `response_status (int NOT NULL)`, `response_body (jsonb NOT NULL)`, `created_at`, `expires_at`.
- Unique index: `(user_id, idempotency_key)`.

---

## 3. Phase 2 Tables (Strategy, 3-Buckets, Salary/Tax, Hygiene, Vault)

- **`strategy_profiles`:** `user_id (PK/FK)`, `life_stage_mode (enum)`, `monthly_survival_baseline (NUMERIC(18,2))`, `emergency_target_months (int DEFAULT 6)`, `emi_ceiling_pct (NUMERIC(5,2) DEFAULT 30.00)`, `credit_utilization_alert_pct (NUMERIC(5,2) DEFAULT 30.00)`, `auto_sweep_min_threshold (NUMERIC(18,2) nullable)`, `pe_low_band (NUMERIC(6,2) nullable)`, `pe_high_band (NUMERIC(6,2) nullable)`.
- **`buckets`:** `id (uuid PK)`, `user_id (FK)`, `bucket_type (enum: BucketType)`, `name (text)`, `target_amount (NUMERIC(18,2))`, `target_date (date nullable)`, `status (enum: 'BUILDING' | 'FULL' | 'PAUSED')`.
- **`recurring_rules`:** `id (uuid PK)`, `user_id (FK)`, `account_id (FK)`, `counterparty_account_id (FK nullable)`, `category_id (FK nullable)`, `transaction_type (enum)`, `amount (NUMERIC(18,2))`, `cadence (enum: 'MONTHLY' | 'QUARTERLY' | 'YEARLY')`, `next_due_at (timestamptz)`, `is_emi (boolean DEFAULT false)`, `is_active (boolean DEFAULT true)`.
- **`salary_records`:** `id (uuid PK)`, `user_id (FK)`, `pay_month (date)`, `gross_pay (NUMERIC(18,2))`, `basic_pay (NUMERIC(18,2))`, `allowances (NUMERIC(18,2))`, `epf_employee (NUMERIC(18,2))`, `epf_employer (NUMERIC(18,2))`, `professional_tax (NUMERIC(18,2))`, `tds_deducted (NUMERIC(18,2))`, `conditional_bonus (NUMERIC(18,2) DEFAULT 0.00)`, `net_credited (NUMERIC(18,2))`, `payslip_document_id (FK nullable -> documents.id)`.
- **`tax_profiles`:** `id (uuid PK)`, `user_id (FK)`, `tax_year (text DEFAULT '2026-27')`, `jurisdiction (text DEFAULT 'IN')`, `preferred_regime (enum: TaxRegime)`, `checklist_json (jsonb)` (Form 16 / 26AS / AIS checks).
- **`insurance_policies` & `epf_accounts`:** Track personal vs. employer health cover (`room_rent_cap`, `copay_pct`, `waiting_period_months`, `renewal_date`), term life cover, and lifelong UAN transfer status.
- **`documents`:** `id (uuid PK)`, `user_id (FK)`, `category (enum: 'PAYSLIP' | 'STATEMENT' | 'INSURANCE' | 'TAX' | 'RECEIPT')`, `s3_key (text UNIQUE)`, `mime_type (text)`, `size_bytes (bigint)`, `sha256 (text)`, `created_at`.

---

## 4. Phase 3 Tables (ETL, MDM & pgvector RAG)

Migration [0007](../../apps/api/drizzle/0007_statement_ingestion.sql) adds three tables. All reads and mutations scope IDs to the authenticated owner. The existing ledger stays authoritative.

- **`ingestion_batches`** references the account and vault document. Unique `(user_id, account_id, file_sha256)` prevents concurrent identical uploads. The batch records parser version, currency, optional balances, status, failure and timestamps. Counts distinguish all input rows, valid staged rows, open quarantine rows and curated observations. Dismissals are retained in quarantine history.
- **`ingestion_staging_rows`** records the source position, UTC date, raw description and reference, debit or credit, exact positive amount, currency, optional running balance, current and historical fingerprints. The reviewed type and transaction ID become durable at commit. Multiple observations can point to one transaction, so lineage runs through staging instead of a single batch ID on the ledger.
- **`ingestion_quarantine_rows`** keeps original parsed fields as JSON, editable canonical fields, error code and message, resolution, reason and time. FIXED retains evidence even when the repaired row also appears in staging. Each row table enforces unique `(user_id, batch_id, row_number)`.
- **Lock order** for posting is request advisory lock, owned batch, then owned accounts in ascending ID order. Rebuild the reconciliation snapshot under lock. Insertions, movement links, balance changes, completion status and the replay response commit together. See the [worked example](../roadmap/phase-3-1-learning.md).

### Merchant directory (migration 0008)

- **`merchant_master`** stores a user's canonical name, trust rank, optional expense category and review status. A merged record retains its ID and points to the surviving target.
- **`merchant_aliases`** preserves raw text and enforces unique `(user_id, alias_normalized)`. The B-tree supports exact lookup. A GIN index with `gin_trgm_ops` supports similarity filtering. Provision `pg_trgm` or permit migration 0008 to install it.
- **`transactions`** has nullable merchant and alias IDs. **`ingestion_staging_rows`** has a nullable merchant ID. An uncertain alias can have no master yet. Confirming an alias updates linked observations without changing historical categories or amounts.
- **`merchant_audit_logs`** records review and merge decisions. Database triggers block updates, direct deletes and truncation, while allowing owner deletion to cascade. The API returns the latest 50 events.
- **Concurrency** uses a transaction-scoped advisory lock per user for merchant writes. Merges lock both owned master rows in ascending ID order and move references in the audit transaction. See the [worked example](../roadmap/phase-3-2-learning.md).

### Document retrieval (migration 0009)

[0009_document_chunks.sql](../../apps/api/drizzle/0009_document_chunks.sql) installs the PostgreSQL `vector` extension. Each row has a UUID primary key, user and document UUIDs, a nonnegative chunk index, 1–600 masked characters and a required `vector(768)`. A composite foreign key to `documents(user_id,id)` prevents ownership mismatches and cascades deletion. The unique position is `(user_id,document_id,chunk_index)`. Re-indexing serializes on the owned document and replaces all positions atomically after successful embedding.

The migration adds a cosine HNSW index and forces row-level security using transaction-local `spendwise.user_id`. Provision a dedicated search login with SELECT, INSERT and DELETE only on this table. The API keeps its own credentials. The application sets tenant context from the verified access token and applies an explicit owner predicate. A compromised SQL client with this login can set a different context, so keep credentials isolated. Tenant filtering is materialized before exact cosine ranking. This favors completeness for small tenants and deliberately leaves global approximate index scans out of the current query. Benchmark before changing that plan. Re-index all affected documents if the embedding model changes.

---

## 5. Transaction Locking & Concurrency Rules

Whenever `POST /api/v1/transactions`, `PATCH`, `DELETE`, or statement curation mutates balances:

1. Open a PostgreSQL transaction (`db.transaction(...)`).
2. Check `idempotency_keys` for `(user_id, idempotency_key)` first.
3. Lock affected account row(s) in deterministic UUID ascending order using `SELECT ... FROM accounts WHERE id IN (...) AND user_id = $1 ORDER BY id ASC FOR UPDATE` (prevents deadlocks during concurrent transfers!).
4. Compute new `current_balance` deterministically:
   - `INCOME`: `+amount` on `account_id`
   - `EXPENSE`: `-amount` on `account_id` (for credit cards, balance moves further negative/liability increases; liability is displayed positively in credit views)
   - `TRANSFER` / `CREDIT_CARD_PAYMENT`: `-amount` on `account_id`, `+amount` on `counterparty_account_id`
5. Insert ledger row, update account balance(s), persist `idempotency_keys` record, and commit.
