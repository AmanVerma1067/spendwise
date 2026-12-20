# SpendWise Implementation Roadmap

Master tracker across all 4 delivery phases. Update checkboxes directly in PRs as milestones land on `main`.

| Phase       | Focus                                         | Key Capabilities                                                                                                                                                                                                                 | Checklist                                                        |
| ----------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Phase 1** | Core Finance & Mobile Ledger                  | Auth, Accounts, 3-Account Wall tags, Deterministic Ledger (Transfers + CC Settlements), Budgets, Safe-to-Spend Mobile Dashboard                                                                                                  | [phase-1-core-finance.md](phase-1-core-finance.md)               |
| **Phase 2** | Everyday Workflows & 3-Buckets                | Life-Stage Modes, Survival Baseline, 3-Bucket Plan, Step-Up SIP/XIRR, Credit/EMI Guardrails, Salary/Tax 2026–27, Insurance/EPF, Recurring Jobs, CSV v1, Document Vault                                                           | [phase-2-everyday-buckets.md](phase-2-everyday-buckets.md)       |
| **Phase 3** | Data Engineering, MDM & AI _(Solo Track)_     | Raw → Staging → Curated ETL, Quarantine Queue, Merchant Master MDM (`pg_trgm`), FastAPI Read-Only Gemini AI (`3.8-flash` / `3.5-flash-lite` / `gemini-embedding-001`), Anomaly Detection & `pgvector` RAG                        | [phase-3-data-engineering-ai.md](phase-3-data-engineering-ai.md) |
| **Phase 4** | Free-Tier Cloud, CI/CD & IaC _(DevOps Track)_ | Staged \$0 rollout: CI gates, hardened Dockerfiles, Vercel + Render + Neon + Cloudflare R2, GHCR CD, keep-alive & recurring cron, encrypted `pg_dump` backups, Sentry, Terraform for the free stack · Optional AWS / Oracle labs | [phase-4-cloud-devops.md](phase-4-cloud-devops.md)               |

## Cross-Phase Principles

- **Zero Personal Hardcoding:** Every metric, currency, rent/survival baseline, and tax option is configured per user.
- **Accounting Invariants First:** Transfers and credit-card settlements never inflate income/expense totals.
- **Mobile-First Verification:** Every UI milestone is verified at `375x812` mobile viewport before merge.
