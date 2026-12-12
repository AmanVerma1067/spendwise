# SpendWise Background Workers (`services/workers`)

BullMQ + Redis worker runtime for asynchronous, idempotent jobs that should not block mobile HTTP requests.

## Planned Queues

| Queue Name | Phase | Purpose |
| --- | --- | --- |
| `recurring-transactions` | Phase 2 | Materializes due recurring income/bills & upcoming bill alerts |
| `statement-ingestion` | Phase 2–3 | Parses CSV/Excel bank statements (`Raw -> Staging -> Curated`) |
| `mdm-enrichment` | Phase 3 | Fuzzy merchant similarity matching & alias resolution |
| `document-ocr` | Phase 3 | Extracts payslip/receipt text & generates `pgvector` embeddings |

## Local Run

```bash
docker compose up -d redis
pnpm --filter @spendwise/workers dev
```
