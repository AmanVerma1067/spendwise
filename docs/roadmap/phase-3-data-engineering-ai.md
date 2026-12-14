# Phase 3: Enterprise Data Engineering, Merchant MDM & Guardrailed AI

**Goal:** Upgrade statement ingestion to a full **Raw → Staging → Curated** ETL pipeline with quarantine management, build a **Merchant Master (MDM)** engine, and launch the **read-only FastAPI AI Assistant** with `pgvector` RAG.

---

## Milestone 3.1: Raw → Staging → Curated ETL & Quarantine Pipeline

- [ ] `[Data/AI]` `[P0]` Implement `ingestion_batches`, `ingestion_staging_rows`, and `ingestion_quarantine_rows` Drizzle tables + migration.
- [ ] `[Backend]` `[P0]` Enqueue `statement-ingestion` BullMQ jobs on CSV/XLSX upload with `file_sha256` batch idempotency.
- [ ] `[Data/AI]` `[P0]` Build Pandas/TypeScript parser normalizing bank-specific CSV/Excel dialects into Staging rows and routing malformed rows (invalid date/amount/encoding) to Quarantine.
- [ ] `[Backend]` `[P0]` Implement balance reconciliation check comparing staged net delta against opening/closing statement balances before Curated commit.
- [ ] `[Frontend]` `[P0]` Build Ingestion Batch History & Quarantine Inspector UI allowing users to fix or dismiss rejected rows and re-run reconciliation.

### Milestone 3.1 Definition of Done & Verification Tests
- **DoD:** Uploading a multi-row CSV/XLSX statement never drops or double-posts transactions; malformed rows are inspectable and recoverable from Quarantine.
- **Verification Tests:**
  - Integration test: uploading `data/samples/sample_bank_statement.csv` produces 6 Staging rows, 1 Quarantine row (`INVALID_DATE`), and batch status `PARTIAL_WITH_QUARANTINE`.
  - Replay test: uploading identical file SHA-256 returns `409` / idempotent batch reference.

---

## Milestone 3.2: Merchant Master Data Management (MDM)

- [ ] `[Backend]` `[P0]` Add `merchant_master`, `merchant_aliases`, and `merchant_audit_logs` tables with `pg_trgm` GIN indexes.
- [ ] `[Backend]` `[P0]` Implement normalization + similarity matching (`pg_trgm` + token cleanup removing UPI/POS prefixes like `UPI/DR/41029384/`).
- [ ] `[Backend]` `[P0]` Implement deterministic survivorship rules and `POST /api/v1/mdm/merchants/merge` writing immutable audit trail entries.
- [ ] `[Frontend]` `[P1]` Build Merchant MDM Console for reviewing suggested alias matches, merging duplicates, and assigning default categories.

### Milestone 3.2 Definition of Done & Verification Tests
- **DoD:** Noisy bank/UPI descriptors resolve consistently to canonical golden merchants with full merge/unmerge auditability.
- **Verification Tests:**
  - Unit & DB test: `"UPI/DR/41029384/BLUE TOKAI COFFEE"` and `"POS BLUE TOKAI BLR"` match canonical `"Blue Tokai Coffee"`.
  - Merge test: merging Merchant B into Merchant A reassigns aliases + transactions atomically and logs survivorship metadata.

---

## Milestone 3.3: Read-Only AI Financial Assistant, Anomaly Detection & RAG (Google Gemini Free Tier)

- [ ] `[Data/AI]` `[P0]` Build JWT-validated FastAPI endpoints in `services/ai` using `gemini-3.8-flash` (`thinking_level: "low"`) with read-only NestJS summary tool calls (never direct DB writes) and PII masking before external LLM calls.
- [ ] `[Data/AI]` `[P0]` Implement `document_chunks` `pgvector` HNSW indexing (`gemini-embedding-001` at `768` dims) for user-owned vaulted payslips, tax docs, and insurance policies.
- [ ] `[Data/AI]` `[P1]` Add Pandas seasonal anomaly detector (e.g., utility/subscription spikes vs. trailing baseline) and batched `gemini-3.5-flash-lite` draft categorization (25–50 unknown rows per call *after* SQL `pg_trgm` merchant lookup).
- [ ] `[Data/AI]` `[P1]` Add multimodal payslip/receipt OCR extraction via `gemini-3.8-flash` (`media_resolution: "medium" | "high"`) returning structured draft JSON for user review before save.
- [ ] `[Frontend]` `[P1]` Build mobile-friendly AI Assistant drawer showing cited deterministic numbers, draft category confirmations, and vaulted-document Q&A.

### Milestone 3.3 Definition of Done & Verification Tests
- **DoD:** AI Q&A cites deterministic API outputs; RAG strictly enforces `WHERE user_id = $1`; batched categorization respects Google AI Studio free-tier RPM/RPD caps; no AI endpoint can post ledger transactions without explicit user confirmation.
- **Verification Tests:**
  - Security test: RAG vector query for User B never retrieves chunks belonging to User A; PII masker strips account numbers/PAN/Aadhaar before Gemini calls.
  - Guardrail test: FastAPI service operates with read-only API token / zero ledger write privileges; OCR/categorization returns `draft` payloads only.
