# Phase 2: Everyday Workflows, 3-Bucket Strategy & Protection Hygiene

**Goal:** Implement the configurable Strategy Engine, 3-Bucket Wealth Architecture, Credit/EMI guardrails, Salary & India Tax Workspace, Protection Trackers, Recurring Jobs, CSV Import v1, and Private Document Vault.

---

## Milestone 2.1: Adaptive Life-Stage Modes, Survival Baseline & 3-Bucket Engine

- [x] `[Shared]` `[P0]` Add DTOs/enums for `StrategyProfileDto`, `BucketProgressDto`, `AutoSweepConfig`, and `LifestyleInflationAlertDto`.
- [x] `[Backend]` `[P0]` Add `strategy_profiles` and `buckets` Drizzle schemas + migration.
- [x] `[Backend]` `[P0]` Implement deterministic `StrategyService` computing Bucket 1 target (`months * survival_baseline`), coverage percentage, Auto-Sweep threshold warning in `TIGHT_MARGIN_INTERN` mode, and `REDIRECT_SURPLUS` trigger at 100% Bucket 1.
- [x] `[Backend]` `[P1]` Implement Lifestyle-Inflation Guardrail trigger when new recurring income exceeds rolling 3-month baseline.
- [x] `[Backend]` `[P1]` Add Bucket 2 (Near-Term Goals) & Bucket 3 (Direct Index SIP, Step-Up SIP, XIRR, Rule of 72, configurable P/E valuation band gauge) calculation endpoints.
- [x] `[Frontend]` `[P0]` Build Strategy Mode onboarding/settings form and `/buckets` interactive 3-Bucket dashboard + Step-Up SIP / Rule of 72 calculator.

### Milestone 2.1 Definition of Done & Verification Tests

- **DoD:** Users in _Tight-Margin / Intern Mode_ vs. _Full-Time Wealth-Building Mode_ receive distinct, accurate liquidity vs. investment guidance with zero hardcoded numbers.
- **Verification Tests:**
  - Unit tests for XIRR (irregular cashflows), Rule of 72, and Bucket 1 full-redirect state transition.
  - Edge case test: `TIGHT_MARGIN_INTERN` mode emits liquidity warning if Auto-Sweep FD threshold exceeds available checking buffer.

---

## Milestone 2.2: Credit Hygiene, EMI Ceiling & Recurring Obligations

- [x] `[Shared]` `[P0]` Define `CreditHealthDto`, `RecurringRuleDto`, and `UpcomingObligationsDto`.
- [x] `[Backend]` `[P0]` Add `recurring_rules` Drizzle schema + idempotent processor runnable via BullMQ `recurring-transactions` worker or secured `CRON_SECRET` HTTP endpoint (for \$0 serverless deployments).
- [x] `[Backend]` `[P0]` Implement `GET /api/v1/credit/health` computing per-card utilization (`<30%` warning), Total Due vs. Minimum Due warning, and total EMIs vs. configurable EMI ceiling (`<30%` take-home).
- [x] `[Frontend]` `[P0]` Build Upcoming Obligations panel on Overview + Credit Card & EMI Health cards on `/planning`.

### Milestone 2.2 Definition of Done & Verification Tests

- **DoD:** Recurring bills materialize idempotently once per due cycle; high utilization (`>=30%`) and high EMI ratios surface deterministic alerts.
- **Verification Tests:**
  - Worker idempotency test: running recurring job twice for the same `next_due_at` creates only 1 ledger entry.
  - Unit test verifying utilization alert fires at `30.01%` and stays clear at `29.99%`.

---

## Milestone 2.3: Salary, Conditional Bonuses, India Tax 2026–27 & Hygiene Trackers

- [x] `[Shared]` `[P0]` Define `SalaryRecordDto`, `IndiaTaxEstimateRequest/Response`, `InsurancePolicyDto`, and `EpfAccountDto`.
- [x] `[Backend]` `[P0]` Add `salary_records`, `tax_profiles`, `insurance_policies`, and `epf_accounts` Drizzle tables + migration.
- [x] `[Backend]` `[P0]` Implement versioned `IndiaTax2026_27Service` (New vs. Old Regime estimator clearly marked `isEstimate: true`, Form 16 / 26AS / AIS checklist, STCG/LTCG holding clock).
- [x] `[Backend]` `[P1]` Implement Salary CRUD enforcing conditional bonus separation from guaranteed monthly budget baselines.
- [x] `[Backend]` `[P1]` Implement Nominee Checklist aggregator across all accounts/investments + EPF lifelong UAN tracker + Personal vs. Employer Health Insurance metadata tracker.
- [x] `[Frontend]` `[P0]` Build `/planning` tabs: Salary & Payslips, India Tax 2026–27 Estimator & Checklist, Insurance & EPF Hygiene, and Nominee Checklist.

### Milestone 2.3 Definition of Done & Verification Tests

- **DoD:** Tax estimator runs deterministically for arbitrary incomes; conditional bonuses never inflate guaranteed Safe-to-Spend or EMI affordability.
- **Verification Tests:**
  - Unit tests verifying New vs. Old Regime slab math for Tax Year 2026–27 across boundary incomes.
  - Accounting test: logging a `100,000` `conditional_bonus` does NOT increase recurring monthly take-home used for EMI ceiling checks.

---

## Milestone 2.4: Private Document Vault & Statement CSV Import v1

- [x] `[Shared]` `[P0]` Define `CreatePresignedUploadSchema`, `DocumentDto`, and `CsvImportPreviewDto`.
- [x] `[Backend]` `[P0]` Add `documents` Drizzle table and S3-compatible presigned URL service (`<= 5 min` expiry, strict `user_id` prefix) supporting MinIO locally and Cloudflare R2 / Supabase Storage in production.
- [x] `[Backend]` `[P0]` Implement CSV Import v1 endpoint parsing `data/samples/sample_bank_statement.csv` with preview, duplicate detection, and manual confirm commit.
- [x] `[Frontend]` `[P0]` Build Document Vault upload/preview drawer and CSV Import v1 mapping/confirmation flow.

### Milestone 2.4 Definition of Done & Verification Tests

- **DoD:** Payslips, policies, and statements store privately in MinIO/S3; CSV Import v1 imports valid sample rows without duplicating previously imported transactions.
- **Verification Tests:**
  - Integration test: User B cannot request a presigned download URL for User A's `documentId` (`404`).
  - CSV Import test: importing `sample_bank_statement.csv` skips/flags the malformed row and prevents duplicates on second upload.
