# SpendWise Background Workers (`services/workers`)

BullMQ + Redis worker runtime for asynchronous, idempotent jobs that should not block mobile HTTP requests.

## Free-Tier Deployment Mode (Option B)

When deploying on \$0 serverless free tiers (where Upstash Redis Free is capped at 500,000 commands/month and free web containers sleep when idle):

- **Recurring Schedules:** Triggered via a secured HTTP endpoint (`CRON_SECRET`) called by **GitHub Actions Cron** or **Vercel Cron**, rather than keeping a 24/7 polling worker alive.
- **Statement Ingestion & OCR:** Executed on-demand via API/FastAPI calls or tuned BullMQ intervals without idle polling loops.

## Planned Queues

| Queue Name               | Phase     | Purpose                                                         |
| ------------------------ | --------- | --------------------------------------------------------------- |
| `recurring-transactions` | Phase 2   | Materializes due recurring income/bills & upcoming bill alerts  |
| `statement-ingestion`    | Phase 2–3 | Parses CSV/Excel bank statements (`Raw -> Staging -> Curated`)  |
| `mdm-enrichment`         | Phase 3   | Fuzzy merchant similarity matching & alias resolution           |
| `document-ocr`           | Phase 3   | Extracts payslip/receipt text & generates `pgvector` embeddings |

## Local Run

```bash
docker compose up -d redis
pnpm --filter @spendwise/workers dev
```
