# SpendWise AI & Data Service (`services/ai`)

Python 3.11+ FastAPI service dedicated to Phase 3 read-only financial intelligence and Pandas-based statement/analytics processing.

## Guardrails
- **Zero Financial Arithmetic Ownership:** Balances, cashflow totals, XIRR, and taxes are always fetched from deterministic NestJS/PostgreSQL endpoints.
- **Read-Only Tooling:** Categorization suggestions and OCR extractions always return draft proposals requiring explicit user confirmation in the UI.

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
