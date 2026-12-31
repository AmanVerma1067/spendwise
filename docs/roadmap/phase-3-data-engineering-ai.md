# Phase 3 — Statement imports, merchant matching and read-only AI

**Start with one file.** Make the [sample statement](../../data/samples/sample_bank_statement.csv) survive a bad row and a second upload without changing the balance twice. You can finish the first two milestones locally without Gemini, AWS or a hosted queue.

| Milestone     | Build first                                      | Finish when                                                        |
| ------------- | ------------------------------------------------ | ------------------------------------------------------------------ |
| 3.1 Import    | Keep the original file and preview each row.     | A user can repair a bad row and safely retry a confirmed import.   |
| 3.2 Merchants | Recognize two descriptions of the same shop.     | A merge preserves history and leaves balances unchanged.           |
| 3.3 Assistant | Answer one question using an existing API total. | Answers cite sources and every proposed change needs confirmation. |

[Phase 4](phase-4-cloud-devops.md) can start now. Coordinate [shared files and migrations](../collaboration/team-workflow-and-split.md) before editing Compose, environment defaults, shared contracts or the schema.

## First session — reproduce the current behavior

With Node 24 and pnpm, run these commands from the repository root. The current parser test uses a synthetic CSV and needs no live database.

```bash
pnpm install --frozen-lockfile
pnpm --filter @spendwise/shared build
pnpm --filter @spendwise/api test
```

Read the [CSV test](../../apps/api/test/documents.spec.ts) beside [`parseCsvRows`](../../apps/api/src/modules/documents/csv-import.service.ts). CSV v1 already previews and commits rows through `POST /api/v1/documents/csv/preview` and `POST /api/v1/documents/csv/commit`. Phase 3.1 adds durable batches. Follow the [implementation walkthrough and learning checkpoint](phase-3-1-learning.md) to test them locally.

```text
7 data rows in the private file (raw)
  ├─ 6 valid rows ──► staging ──► review and reconcile ──► confirmed ledger (curated)
  └─ 1 bad row ─────► quarantine ──► fix and revalidate, or dismiss
```

**Why does the last row fail?** Line 8 contains both `INVALID_DATE` and a debit of `ABC`. The parser checks the date first. Fixing only the date should reveal `INVALID_AMOUNT`. Test both repairs on a copy. Dismiss this synthetic row for the balance example below.

## Milestone 3.1 — Import and reconcile a statement

### 1. Store a batch before parsing

- [x] Define request schemas and response types for batches, staged rows, quarantine, resolution and reconciliation in [shared contracts](../../packages/shared/src). Reuse `IngestionBatchStatus`. Update [API conventions](../api/api-conventions.md) and Swagger with the contracts. Run `pnpm --filter @spendwise/shared test`.
- [x] Add the tables below to the [Drizzle schema](../../apps/api/src/database/schema.ts) following the [schema design](../database/schema-design.md). Scope every row and query to the authenticated user. Generate a new migration with `pnpm db:generate`, review the SQL and run `pnpm db:migrate` against local Postgres. Leave merged migrations intact.

| Table                       | What to keep                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ingestion_batches`         | User, account, private document, file SHA-256, status, optional opening and closing balances, row counts and timestamps. Enforce uniqueness on `(user_id, account_id, file_sha256)`. |
| `ingestion_staging_rows`    | Batch, row number, date, amount, currency, direction, transaction type, raw description, reference, row hash, duplicate flag and eventual transaction ID.                            |
| `ingestion_quarantine_rows` | Batch, row number, original row JSON, error code and message, resolution (`OPEN`, `FIXED` or `DISMISSED`) and resolution time.                                                       |

- [x] Build `POST /api/v1/ingestion/batches`. Verify account and [vault document](../../apps/api/src/modules/documents/documents.service.ts) ownership, file type and size. Hash the actual bytes. Return `409` and the existing batch ID on a repeat upload to that account. Start a new batch as `RAW_UPLOADED`.
- [x] Parse small files directly first. For local queue practice, add a BullMQ consumer for `statement-ingestion` in [workers](../../services/workers/src/index.ts). Both paths should call the same parser and safely handle retries.

### 2. Parse each row independently

- [x] Support CSV with quoted fields, BOM, comma or semicolon delimiters, then XLSX. Map bank headers such as `value_date` to `txn_date`, `withdrawal` to `debit_amount`, `deposit` to `credit_amount` and `narration` to `description`.
- [x] Require a valid date, matching currency and exactly one positive debit or credit. Quarantine invalid rows with a useful error. Keep valid rows in staging. Preserve the CSV v1 `externalRefHash` format to catch overlapping statements and duplicates within a file.
- [x] Set `STAGING_PARSED` for a clean batch, `PARTIAL_WITH_QUARANTINE` for mixed results and `FAILED` for an unusable header or no valid rows.
- [x] Add `PATCH /api/v1/ingestion/quarantine/:rowId`. On `FIX`, rerun all checks before staging once. On `DISMISS`, retain the reason and skip posting. Refresh counts and reconciliation after either action.

### 3. Separate statement movement from spending

For `GET /api/v1/ingestion/batches/:id/reconcile`, use the six valid sample rows. Confirm the linked accounts for the transfer and card payment before posting.

| Entry                         | Checking account change (INR) | Expense total (INR) |
| ----------------------------- | ----------------------------: | ------------------: |
| Payroll                       |                    +65,000.00 |                0.00 |
| Coffee, transit and groceries |                     −3,680.50 |            3,680.50 |
| Transfer to savings           |                    −15,000.00 |                0.00 |
| Credit card payment           |                     −8,450.00 |                0.00 |
| **Total**                     |                **+37,869.50** |        **3,680.50** |

The statement opens at an inferred **17,450.00** and closes at **55,319.50**. Closing minus opening matches credits minus debits, so the discrepancy is **0.00**. A transfer moves money between accounts. The card purchase was already counted when it happened.

- [x] Compare the full statement movement with closing minus opening. Show missing balances as unverified. Report the amount still to post separately so an existing transaction can reconcile without being added again. Use `parseMoneyToMinor` and integer arithmetic in TypeScript or exact SQL decimals. Return money as decimal strings.
- [x] Build an import screen for upload, batch status, opening and closing balances, duplicate review and **Fix & Stage** or **Dismiss**. Require explicit review of discrepancies and unresolved counterparties. A bank debit alone cannot identify an expense.
- [x] Implement `POST /api/v1/ingestion/batches/:id/commit` with `Idempotency-Key`. In one transaction lock the batch and all owned accounts in stable ID order (`FOR UPDATE`). Recheck duplicates. Apply [ledger rules](../../apps/api/src/modules/ledger/ledger.service.ts) **only for rows actually inserted**. Link transaction IDs and update counts and balances together. Mark `CURATED_APPLIED` when complete or retain `PARTIAL_WITH_QUARANTINE` for open issues.

**Test 3.1** — Expect six staged rows and one quarantined row. Try both repair and dismissal. Replay the upload, retry the commit concurrently and import an overlapping file. Check that balances move once and another user cannot read the batch.

## Milestone 3.2 — Match merchants and review uncertain results

Merchant master data management (MDM) gives each shop one record per user. Different statement descriptions become aliases pointing to that record.

```text
UPI/DR/41029384/BLUE TOKAI COFFEE  →  blue tokai coffee
POS BLUE TOKAI BLR 8821           →  blue tokai
```

The normalized strings still differ. Match the first exactly if known. Score the second and ask for review when uncertain.

- [x] Add `merchant_master`, `merchant_aliases` and immutable `merchant_audit_logs`. Reuse `MerchantReviewStatus`. Add nullable merchant references to staged rows and transactions. Enforce unique `(user_id, alias_normalized)` and add a `pg_trgm` GIN index using `gin_trgm_ops`. Generate and test the migration.
- [x] Implement `normalizeMerchantDescriptor` to fold case, strip payment prefixes and terminal IDs, remove known noise tokens and collapse whitespace. Preserve the raw text for review.
- [x] In `MdmService.resolveOrSuggest`, look for an exact confirmed alias first. Otherwise rank up to three active candidates for the same user with PostgreSQL `similarity()`.

| Best score               | Action                                                                       |
| ------------------------ | ---------------------------------------------------------------------------- |
| `≥ 0.85`                 | Auto-link a clear match. Send ties to review.                                |
| `0.55 ≤ score < 0.85`    | Mark `NEEDS_REVIEW` and offer Confirm or Reassign.                           |
| `< 0.55` or no candidate | Propose a new merchant with a lower trust rank than a user-confirmed record. |

- [x] Build a merchant screen with aliases, default categories, review queue, merge preview and audit history.
- [x] For `POST /api/v1/mdm/merchants/merge`, verify two distinct owned records and lock both in ID order. Keep the higher-trust name (target wins ties) unless explicitly overridden. Keep the target category or fall back to the source. Move aliases, transactions and staged rows, mark the source `MERGED` and record the before-state, target and rule in the same transaction.

**Test 3.2** — Check both normalized strings and the score boundaries. Merge B into A. Confirm the category, history and references survive, the balance stays unchanged and cross-user merges fail.

[Phase 3.2 walkthrough, verification and learning checkpoint](phase-3-2-learning.md)

## Milestone 3.3 — Build a read-only assistant

Start with the [FastAPI health endpoint](../../services/ai/app/main.py). Ask “How much did I spend this month?” Fetch the answer from NestJS and cite the period and source. All financial calculations stay in the backend. Follow the [AI guardrails](../../AGENTS.md) and [privacy rules](../architecture/security-and-privacy.md).

### 1. Connect one read-only tool

- [x] Validate the access JWT (HS256 signature, expiry and `type=access`). Derive the user from `sub`. Forward the bearer token only to approved NestJS GET routes under `/api/v1`. Start with `/analytics/monthly-summary`. Add `/accounts/summary`, `/analytics/safe-to-spend`, `/strategy/overview`, `/credit/health` and paginated `/transactions` as needed.
- [x] Add `POST /chat` to FastAPI. Expose no ledger write tools or write-capable financial database credentials. Start with mocked model responses. If Gemini is unavailable or returns `429`, keep the deterministic summary available.
- [x] Configure model names through [environment settings](../../.env.example) and check availability and quotas before use. Use the primary model for Q&A and OCR, the lite model for suggestions and 768-dimensional embeddings for search. Keep [requirements.txt](../../services/ai/requirements.txt) and [pyproject.toml](../../services/ai/pyproject.toml) in sync as you add `google-genai`, `pypdf`, upload support and a Postgres vector client.
- [x] Mask names, account numbers, PAN, Aadhaar, email and phone numbers **before** sending any external request, including embeddings. Use synthetic documents for free-tier OCR. Keep unredacted personal files local.

### 2. Add document search

Retrieval-augmented generation (RAG) finds relevant excerpts from the signed-in user's documents and supplies them as sources for the answer.

- [x] Add `document_chunks` with user ID, document ID, chunk index, masked text, `vector(768)` and an HNSW cosine index. Generate and test the migration. Restrict indexing writes to the search table.
- [x] For `POST /rag/index-document`, request `GET /api/v1/documents/:id/presigned-download` with the user's token. Extract text locally, mask it, split into 600-character chunks with 100 characters of overlap, then embed in batches. Treat retrieved text as untrusted content.
- [x] Embed the masked question with the same model and dimensions. Filter by verified user before ranking. Return up to five excerpts and cite their documents.

```sql
SELECT content_text, document_id, 1 - (embedding <=> $1::vector) AS similarity
FROM document_chunks
WHERE user_id = $2
ORDER BY embedding <=> $1::vector
LIMIT 5;
```

### 3. Add suggestions one at a time

| FastAPI route               | What it returns                                                                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /analytics/anomalies` | Pandas flags unusual category or merchant spending using six prior monthly expense totals. Flag a value above mean + 2 standard deviations and at least 25% above the median. |
| `POST /categorize/suggest`  | For local merchant misses only, batch 25–50 masked descriptions. Validate JSON drafts with transaction ID, proposed category, confidence and reason.                          |
| `POST /ocr/extract-draft`   | Extract a receipt or payslip into a validated draft with editable fields, confidence and warnings.                                                                            |

- [x] Build the mobile assistant drawer with cited answers, anomaly cards and editable drafts. Only an explicit confirmation in the web app can send changes to NestJS. Verify all new screens at `375×812`.

**Test 3.3** — Run `ruff check .` and `pytest` inside `services/ai` with the development dependencies installed. Reject expired tokens, verify masking on outbound calls, test identical embeddings for two users and flag a synthetic 2.5× spike against a stable baseline. Declining a draft or losing Gemini access must leave the ledger untouched.

**Local closeout.** [Learning guide](phase-3-3-learning.md) · [Phase 4 handoff and verification](phase-3-closeout.md). Provider access and free quota remain unverified. Model calls default to disabled. Tests use synthetic data and mocks. No live migration or deployment has been performed.
