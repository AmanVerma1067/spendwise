# SpendWise Implementation Roadmap

Master tracker across all 4 delivery phases. Update checkboxes directly in PRs as milestones land on `main`.

| Phase       | Focus                                     | Key Capabilities                                                                                                                                                                               | Checklist                                                        |
| ----------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Phase 1** | Core Finance & Mobile Ledger              | Auth, Accounts, 3-Account Wall tags, Deterministic Ledger (Transfers + CC Settlements), Budgets, Safe-to-Spend Mobile Dashboard                                                                | [phase-1-core-finance.md](phase-1-core-finance.md)               |
| **Phase 2** | Everyday Workflows & 3-Buckets            | Life-Stage Modes, Survival Baseline, 3-Bucket Plan, Step-Up SIP/XIRR, Credit/EMI Guardrails, Salary/Tax 2026–27, Insurance/EPF, Recurring Jobs, CSV v1, Document Vault                         | [phase-2-everyday-buckets.md](phase-2-everyday-buckets.md)       |
| **Phase 3** | Statement imports, merchant matching & AI | Stage and reconcile statements, repair rejected rows, merge merchant aliases and build a read-only assistant with private document search                                                      | [phase-3-data-engineering-ai.md](phase-3-data-engineering-ai.md) |
| **Phase 4** | DevOps, free hosting & AWS practice       | Start during Phase 3. Deploy the existing app on Vercel, Render, Neon and private R2 storage. Automate releases, recurring bills, alerts and recovery. Practice AWS separately with Terraform. | [phase-4-cloud-devops.md](phase-4-cloud-devops.md)               |

Start Phase 4 with the [verification record](phase-4-verification.md) and [deployment guide](phase-4-deployment.md). The hosted target is a synthetic pilot subject to budget and storage checks.

## Cross-Phase Principles

- **Zero Personal Hardcoding:** Every metric, currency, rent/survival baseline, and tax option is configured per user.
- **Accounting Invariants First:** Transfers and credit-card settlements never inflate income/expense totals.
- **Mobile-First Verification:** Every UI milestone is verified at `375x812` mobile viewport before merge.
