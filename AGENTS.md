# AGENTS.md — Persistent Rules for AI Coding Agents

This repository hosts **SpendWise**, a multi-user, mobile-first Personal Finance Management Platform. Every AI coding agent working in this repository MUST obey these invariants:

## 1. Deterministic Ledger Accounting Invariants (Non-Negotiable)

- **Never use AI/LLMs for arithmetic or balances.** All account balances, net worth, Safe-to-Spend, utilization, XIRR, tax estimates, and cashflow totals MUST be computed deterministically in backend TypeScript/SQL using integer minor units or `NUMERIC(18, 2)`.
- **Internal Transfer Rule:** Moving funds between two accounts owned by the same user MUST be recorded as a linked transfer (`transaction_type = 'TRANSFER'`) and MUST NEVER count toward monthly income or monthly expense totals.
- **Credit Card Settlement Rule:** Purchasing on a credit card records an `EXPENSE` and increases card liability. Paying the credit card bill records a `CREDIT_CARD_PAYMENT` liability settlement and MUST NEVER create a second expense.
- **FD-Backed / Secured Credit Cards:** Collateral fixed deposits locked for a secured card MUST be tracked separately from liquid Emergency Shield funds.
- **Transactional Integrity:** Any mutation affecting balances MUST run inside a PostgreSQL transaction with row-level locking (`SELECT ... FOR UPDATE` on affected accounts) and honor `Idempotency-Key` headers for retry safety.

## 2. Multi-User Generic Design (Zero Personal Hardcoding)

- **Never hardcode personal salaries, rents, cities, account numbers, employer names, or life-stage assumptions.** All strategies (Life-Stage Mode, Survival Baseline, 3-Bucket targets, EMI ceilings, tax profiles) MUST be configurable per user in PostgreSQL.
- Every API query and storage key MUST enforce strict `user_id` ownership isolation.

## 3. Data Privacy, Secrets & Git Hygiene

- **Never commit `.env`, credentials, API keys, or real personal statements.**
- Keep `data/raw/` strictly untracked (only `data/raw/.gitkeep` is committed). Use synthetic fixtures in `data/samples/` for tests.
- Document vault uploads (payslips, insurance policies, statements) MUST live in private S3/MinIO buckets accessed only via short-lived presigned URLs after ownership verification.

## 4. Schema, API & Documentation Sync

- **Contracts first:** Update `packages/shared` enums/schemas and `docs/api/api-conventions.md` / Swagger decorators whenever adding or changing DTOs.
- **Migrations:** Never hand-edit already-merged Drizzle migrations in `apps/api/drizzle/`. Coordinate schema changes with the team workflow in `docs/collaboration/team-workflow-and-split.md`.
- **Docs & Tests:** Every PR altering business logic, schema, or endpoints MUST update the corresponding doc in `docs/` and include unit/integration tests covering happy paths and accounting edge cases.

## 5. Phase 3 AI Guardrails

- The FastAPI AI service (`services/ai`) is strictly **read-only** against financial state: it may query deterministic read endpoints/tools, suggest categorizations (requiring explicit user confirmation before save), detect anomalies, and perform RAG over the user's own vaulted documents. It MUST NEVER autonomously post ledger transactions.
