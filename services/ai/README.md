# SpendWise AI & Data Service (`services/ai`)

Python 3.11+ FastAPI service dedicated to Phase 3 read-only financial intelligence, multimodal receipt/payslip OCR, and Pandas-based statement/analytics processing.

## Model Strategy (Google AI Studio Free Tier — \$0/mo)

- **Primary Q&A, Tool Calling & Multimodal OCR:** `gemini-3.8-flash` (with `thinking_level: "low"` for low-latency responses).
- **Batched Categorization & Alias Suggestions:** `gemini-3.5-flash-lite` (called in batches of 25–50 unknown rows only _after_ local PostgreSQL `pg_trgm` merchant matching).
- **Document RAG Embeddings:** `gemini-embedding-001` at `768` dimensions (matching `document_chunks.embedding` in `pgvector`).

## Guardrails & Privacy

- **Zero Financial Arithmetic Ownership:** Balances, cashflow totals, XIRR, and taxes are always fetched from deterministic NestJS/PostgreSQL endpoints.
- **Read-Only Tooling:** Categorization suggestions and OCR extractions always return draft proposals requiring explicit user confirmation in the UI.
- **Free-Tier PII Masking:** Because Google AI Studio's free tier may use inputs to improve Google products, `services/ai` masks account numbers, PAN, Aadhaar, and full names before sending text/media to Gemini.

## Local Setup

```bash
cd services/ai
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Run tests:

```bash
pytest
```
