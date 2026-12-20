# SpendWise — Functional Specification

## 1. Product Purpose & Generic Multi-User Design

**SpendWise** is a mobile-first, cross-device synchronized Personal Finance Management Platform built as a PWA-ready web application backed by PostgreSQL. It works generically for **any user**—students, interns, early-career professionals, and full-time earners—with completely distinct incomes, rents, currencies, and obligations.

- **Zero Personal Hardcoding:** No salary, rent, city, employer, or bank names are hardcoded anywhere in code or schema defaults. Every threshold, baseline, currency, and life-stage mode is user-configured and persisted per `user_id`.
- **Five Everyday Questions:**
  1. **How much money do I currently have?** (Liquid cash vs. locked FD collateral vs. invested capital)
  2. **How much did I earn and spend this month?** (Deterministic totals excluding transfers and card settlements)
  3. **Where is my money going?** (Category & canonical merchant breakdown, survival baseline vs. discretionary)
  4. **What payments, credit-card bills, and obligations are coming up?** (Due dates, card utilization `<30%`, recurring EMIs/subscriptions)
  5. **Am I progressing through my 3-Bucket financial plan and goals?** (Bucket 1 Emergency Shield → Bucket 2 Near-Term Goals → Bucket 3 Long-Term Wealth)

---

## 2. Deterministic Ledger Accounting Invariants (Non-Negotiable)

All balances, cashflows, net worth, Safe-to-Spend, credit utilization, XIRR, and tax estimates MUST be computed deterministically in backend TypeScript/SQL using exact decimal precision (`NUMERIC(18, 2)`). AI/LLM components never perform arithmetic or mutate ledger state.

### 2.1 Internal Transfer Rule

- Moving money between two accounts belonging to the same user (`TRANSFER` between `account_id` and `counterparty_account_id`) adjusts the source and destination account balances symmetrically.
- Transfers MUST **never** be included in monthly income or monthly expense reports.

### 2.2 Credit Card Purchase & Settlement Rule

- **Purchase on Credit Card (`EXPENSE`):** Increases monthly expense totals and increases the credit card's liability balance (reported as debt/outstanding due).
- **Paying the Credit Card Bill (`CREDIT_CARD_PAYMENT`):** Moves cash from a bank account to the credit card account, reducing bank balance and reducing credit card liability. It is a **liability settlement** and MUST **never** create a second expense.

### 2.3 FD-Backed (Secured) Credit Card Collateral Isolation

- Users building credit with an FD-backed secured card hold a `COLLATERAL_FD` linked to a `CREDIT_CARD_FD_BACKED` account.
- Collateral FDs are tagged `COLLATERAL_LOCKED` and MUST be excluded from **Liquid Cash** and **Bucket 1 Emergency Shield** calculations so locked collateral is never mistaken for spendable emergency cash.

---

## 3. Configurable Financial Strategy Engine

### 3.1 Adaptive Life-Stage Modes

| Mode                        | Priority                  | Behavior                                                                                                                                   |
| --------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `TIGHT_MARGIN_INTERN`       | 100% Liquidity & Survival | Suppresses aggressive Bucket 2/3 lock-in prompts; keeps surplus liquid; warns before enabling Auto-Sweep FDs with minimum lock thresholds. |
| `STABILIZING_EARLY_CAREER`  | Shield + Credit Hygiene   | Focuses surplus on completing Bucket 1 Emergency Shield (`2–6` months) and maintaining `<30%` card utilization.                            |
| `FULL_TIME_WEALTH_BUILDING` | Automated Bucket Scaling  | Redirects post-Bucket-1 surplus to Bucket 2 near-term goals and Bucket 3 automated Step-Up Index SIPs.                                     |

- **Survival Baseline:** User-configured monthly essentials (rent, utilities, groceries, commute, minimum obligations). Used to compute **Daily Safe-to-Spend** and Emergency Shield coverage months.
- **Lifestyle-Inflation Guardrail:** When recorded recurring income increases compared to the user's prior rolling baseline, SpendWise surfaces an advisory alert proposing what percentage of the raise to lock into Bucket 3 Step-Up SIPs before discretionary budgets expand.

### 3.2 The 3-Bucket Wealth Architecture

1. **Bucket 1 — Emergency Shield:**
   - Target = `emergency_target_months * monthly_survival_baseline` (configurable, e.g., 2–6 months).
   - Tracks liquid savings accounts tagged `EMERGENCY_SHIELD`.
   - Tracks optional **Auto-Sweep FD activation threshold** so thin-margin users do not accidentally trigger illiquid sweeps or minimum-balance penalties.
   - Fires a **"Stop Adding / Redirect Surplus"** trigger once Bucket 1 reaches 100% of target.
2. **Bucket 2 — Near-Term Goals (6 months – 3 years):**
   - Tracks dedicated FDs and Ultra-Short / Short-Term Debt Funds for planned goals (relocation, laptop, travel, education).
   - Activated/prioritized once Bucket 1 reaches target (or configurable partial threshold).
3. **Bucket 3 — Long-Term Wealth (5–10+ years):**
   - Tracks Direct Index Fund SIPs, annual **Step-Up SIP** schedules, **XIRR**, **Rule of 72**, and compounding projections.
   - Includes a configurable **Market Valuation Gauge** (user-configurable index P/E bands) to help decide lump-sum vs. STP deployment of windfalls/bonuses.

### 3.3 The 3-Account Wall & Protection Hygiene Trackers

- **3-Account Wall:** Logical tagging (`AccountWallTag`) separating accounts into `INCOME_BILLS`, `EMERGENCY_SHIELD`, and `INVESTMENTS` (plus `CREDIT_LIABILITY` and `COLLATERAL_LOCKED`).
- **Nominee Checklist:** Per-account and per-investment boolean + metadata tracking (`nominee_added`, `nominee_updated_at`) with alerts for missing nominees.
- **EPF / Lifelong UAN Tracker:** Tracks employer/employee EPF balances and **Transfer, Never Withdraw** reminders on job changes (never counts locked EPF as liquid emergency cash).
- **Insurance Hygiene:** Separates **Employer Group Health** vs. **Personal Health Insurance** (capturing room-rent cap, co-pay %, disease waiting periods, and renewal date) plus optional **Term Life** cover tracking.

### 3.4 Credit Hygiene & Debt Guardrails

- Tracks credit limit, current outstanding balance, statement due date, **Total Due vs. Minimum Due** (explicit warning against paying only minimum due), and `<30%` utilization alert threshold.
- Tracks active EMIs against a configurable **EMI Ceiling** (default `<30%` of monthly take-home pay).

### 3.5 Salary, Conditional Bonuses & India Tax Workspace

- **Salary Structure:** Records gross pay, Basic, HRA/allowances, deductions (EPF, Professional Tax, TDS), and encrypted/private payslip attachments.
- **Conditional Bonus Separation:** Retention/performance bonuses are tagged `is_conditional_bonus = true` and excluded from guaranteed monthly survival/EMI affordability calculations until actually credited.
- **Versioned India Tax Workspace (Estimates Only):**
  - Starts with **Tax Year 2026–27** New vs. Old Regime estimator (clearly labeled _"Estimate only — verify with official filings or a qualified CA"_).
  - Includes a **Form 16 / Form 26AS / AIS** reconciliation checklist and capital-gains holding-period clocks (STCG vs. LTCG awareness).

---

## 4. Enterprise Data Engineering, MDM & Guardrailed AI

- **Statement Ingestion Pipeline (Phase 2–3):** Manual CSV/Excel upload (zero bank credential scraping) flowing through **Raw → Staging → Curated** layers with idempotent `batch_id`, file SHA-256 deduplication, row-level balance reconciliation, and a **Rejected/Quarantine Records** queue.
- **Merchant Master (MDM) (Phase 3):** Canonical golden merchant records, raw descriptor aliases, trigram/token similarity matching, manual/bulk merge with deterministic survivorship rules, and full audit history.
- **Read-Only AI Assistant (Phase 3):** Natural-language Q&A backed exclusively by deterministic API read tools, draft categorization proposals (user-confirmed), seasonal anomaly alerts, receipt/payslip OCR review, and `pgvector` RAG over user-owned vaulted documents.

---

## 5. Acceptance Criteria (Given / When / Then)

### AC-1: Internal Transfer Neutrality

- **Given** a user has Bank Checking (`10,000.00`) and Emergency Savings (`5,000.00`),
- **When** the user creates a `TRANSFER` of `2,000.00` from Checking to Emergency Savings,
- **Then** Checking becomes `8,000.00`, Emergency Savings becomes `7,000.00`, total liquid cash remains `15,000.00`, and monthly income and monthly expense totals remain unchanged.

### AC-2: Credit Card Purchase & Settlement

- **Given** a user has Bank Checking (`20,000.00`) and Credit Card liability (`0.00`),
- **When** the user logs an `EXPENSE` of `1,500.00` on the Credit Card,
- **Then** monthly expense increases by `1,500.00` and Credit Card liability becomes `1,500.00`.
- **When** the user later logs a `CREDIT_CARD_PAYMENT` of `1,500.00` from Bank Checking to the Credit Card,
- **Then** Bank Checking becomes `18,500.00`, Credit Card liability becomes `0.00`, and monthly expense remains `1,500.00` (not `3,000.00`).

### AC-3: FD-Backed Card Collateral Isolation

- **Given** a user holds a `COLLATERAL_FD` of `25,000.00` backing a secured credit card and `15,000.00` in an `EMERGENCY_SHIELD` savings account,
- **When** the dashboard computes Liquid Emergency Shield,
- **Then** Liquid Emergency Shield reports `15,000.00` and Locked Collateral reports `25,000.00`.

### AC-4: Bucket 1 Full Redirect Trigger

- **Given** a user's `monthly_survival_baseline` is `20,000.00`, `emergency_target_months` is `3` (target `60,000.00`), and Emergency Shield balance reaches `60,000.00`,
- **When** the strategy engine evaluates bucket status,
- **Then** Bucket 1 status transitions to `FULL` and emits a `REDIRECT_SURPLUS_TO_BUCKET_2_OR_3` recommendation.

### AC-5: Quarantine Isolation on Statement Import

- **Given** a CSV batch contains 6 valid rows and 1 row with an unparseable date/amount,
- **When** the ingestion worker processes the batch,
- **Then** valid rows enter staging/curated reconciliation, the malformed row is routed to `ingestion_quarantine_rows` with a descriptive error code, and the batch status is `PARTIAL_WITH_QUARANTINE` without crashing.

### AC-6: Idempotent Transaction Creation

- **Given** a mobile client sends `POST /api/v1/transactions` with `Idempotency-Key: abc-123` on an unstable network,
- **When** the exact same request is retried with `Idempotency-Key: abc-123`,
- **Then** the server returns the original `201`/`200` response without creating a duplicate ledger entry or double-updating account balances.
