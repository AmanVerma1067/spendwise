# SpendWise Phase 0 Stabilization & Phase 3 Readiness Tracker

**Branch:** `fix/ingestion-csv-balance-integrity`
**Base SHA (`origin/main`):** `75b2ac4744a3540463a972cd572a37e8d86f3f53` (reconciled with `origin/main` roadmap simplification after original base `b92df09`)
**Scope:** Phase 1–2 stabilization only. **Phase 3 (contracts, ETL, XLSX, persistent quarantine, MDM, AI, OCR, RAG) has NOT been started.**

---

## 1. Initial Stabilization Commits (`b92df09..6e8de80`)

| Unit  | Commit    | Summary                                                                                                                                   |
| ----- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1   | `435940e` | Hardened isolated PG18 integration harness (`test-db.helper.ts`, `csv-import.integration.test.ts`, `harness-safety.integration.test.ts`). |
| 02    | `2446d5d` | Fixed CSV commit accounting via `ON CONFLICT ... DO NOTHING RETURNING` targeting `transactions_external_ref_uidx`.                        |
| 01/05 | `e1d247c` | Canonical UUID normalization, sorted-key JSON request hashing, `pg_advisory_xact_lock` serialized idempotency, `createTransactionInTx`.   |
| 04    | `af3751c` | Shared `account-policy.util.ts` across accounts, ledger, analytics, strategy, credit, planning; card surplus convention; `>= 30%` alerts. |
| 03    | `3b00e3b` | Bounded RFC 4180 CSV parser, `previewDigest`, `rowDecisions`, `CsvImportPanel` review UI + `375px` mobile wrap, `3mb` JSON body limit.    |
| 06–08 | `bee7e23` | Persisted refresh revocations before `401`, bounded rate limiter, `production-config.guard.ts`, per-rule `SKIP LOCKED` cron isolation.    |
| Fin   | `e4416e2` | Exact `BigInt` India Tax 2026–27 estimator with s.156 marginal relief, same-day XIRR guard, `IsoCalendarDateSchema`.                      |
| P1/P2 | `25433bc` | Wrapped PG `.cause` error mapping, SQL `GROUP BY` monthly summary, worker queue test (removed `                                           |     | true`), security doc sync (`scrypt`). |
| Boot  | `90c860a` | Replaced direct `express` import with `NestExpressApplication.useBodyParser('json', { limit: '3mb' })`.                                   |

## 2. Independent Astra Review Fixes (Post-`6e8de80`, Reconciled with `75b2ac4`)

- **P0-01 (CSV transfer direction & paired reconciliation):** Resolved canonical `(payerAccountId, receiverAccountId)` from `direction` (`DEBIT` vs `CREDIT`) so incoming transfers credit the selected account and card-side `CREDIT_CARD_PAYMENT` rows work cleanly. Matched committed linked movements 1-to-1 so importing both statements records one movement. Reused `LedgerService.computeBalanceDeltas` on accepted `RETURNING` rows.
- **P0-02 (CSV review integrity & reference-free duplicates):** Required `previewDigest` and `rowDecisions` for every non-duplicate row via dedicated `CsvImportCommitRequestSchema`. Set `needsReview: true` on all parsed valid rows. Rejected duplicate row numbers, unknown rows, contradictory direction/type pairs (`DEBIT`+`INCOME`, `CREDIT`+`EXPENSE`), and `counterpartyAccountId` on non-linked types. Added deterministic per-file occurrence suffix (`#0`, `#1`) for reference-free rows so two identical purchases both appear for review while replaying the file still deduplicates.
- **P0-03 (Pledged FD collateral & archival race):** Enforced `COLLATERAL_FD` + `COLLATERAL_LOCKED` on secured-card pledges and disallowed `collateralFdAccountId` on non-secured-card accounts. Wrapped `create`, `update`, and `archive` inside transactions with ascending canonical UUID `FOR UPDATE` row locks. Added `collectPledgedFdIds` defense-in-depth across summary, Safe-to-Spend, and strategy views.
- **P1 fixes:**
  - Strategy account/income queries strictly filter by reporting currency (`profile.currency ?? user.defaultCurrency`).
  - Credit health excludes future-dated salaries (`payMonth <= today`), `CreateSalaryRecordSchema.conditionalBonus` rejects negatives, and utilization/EMI alerts compare exact `BigInt` basis-point ratios before display rounding (`299.99/1000.00` no longer triggers `30%`).
  - `AnalyticsService.getMonthlySummary` casts SQL `SUM(amount)` to unbounded `::text` so monthly sums exceeding `NUMERIC(18,2)` never overflow.
  - `AnalyticsService.getSafeToSpend` deducts only upcoming unpaid obligations funded from `INCOME_BILLS` checking accounts.
  - Extracted shared `idempotency.util.ts` across ledger, accounts, and CSV; preserved replay compatibility for unexpired legacy `JSON.stringify` transaction hashes; persisted stable `Idempotency-Key` across retries in `QuickAddModal` and `CsvImportPanel`.
  - Fixed stuck `busy` state on account switch in `CsvImportPanel`, added `fileSeqRef` guard on async `file.text()`, and hid incompatible direction/type options.
  - Added signed `HEAD` existence & `content-length` verification on `DocumentsService.getPresignedDownload` and required `S3_*` settings in `production-config.guard.ts`.
  - Added explicit Swagger `@ApiBody`/`@ApiResponse` schemas for CSV preview/commit, updated `docs/api/api-conventions.md`, and fixed `apps/api/package.json` `"start"` to `node dist/src/main.js`.
- **P2 cleanup:** Moved `MAX_NUMERIC_18_2_MINOR` into `money.util.ts` so the tax estimator has zero CSV-parser dependency.

## 3. Latest Verification Results

| Check                                                           | Status   | Notes                                                                                                            |
| --------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @spendwise/shared build`                         | **PASS** |                                                                                                                  |
| `pnpm format:check`                                             | **PASS** |                                                                                                                  |
| `pnpm lint` / `pnpm typecheck`                                  | **PASS** | All workspaces                                                                                                   |
| `pnpm test`                                                     | **PASS** | All 4 workspace test suites green (no `                                                                          |     | true`) |
| `pnpm build`                                                    | **PASS** | Shared, API, Web, Workers                                                                                        |
| Isolated PG 18.7 `db:migrate` ×2 + `drizzle-kit check`          | **PASS** | 7 baseline migrations replay cleanly; no schema drift                                                            |
| Isolated PG 18.7 `test:integration`                             | **PASS** | **22/22** green (includes P0-01, P0-02, P0-03, currency, future salary, SQL sum, legacy hash); `0` leftover rows |
| `pnpm --filter @spendwise/api start` + Swagger `/api/docs-json` | **PASS** | `/api/v1/health` ok (`database: ok`); `/api/v1/documents/csv/commit` exposes `requestBody` + `201,400,404,409`   |

## 4. Remaining External / Phase 4 Gates

- Re-run authenticated Playwright E2E (`375×812` & `1280×800`), live S3/R2/RustFS upload tests (including `HEAD` verification and pending/finalized state transition), and Docker Compose build checks in an environment with Docker Compose + S3 service.
- Multi-currency reporting expansion (currently filtered strictly to single reporting currency), `Argon2id` login-time password upgrade, `pgvector` installation on target PG18, CI integration job, and branch protection remain coordinated with the Phase 4 collaborator.
- Note: Web tests verify component source guards; add full interactive component tests or Playwright coverage when convenient. Worker tests verify queue names until Phase 3 adds consumers.

## 5. Readiness for Phase 3

- **Phase 3.1.1 (shared ingestion contracts & design):** **READY**
- **Phase 3.1 implementation (on a fresh branch after reviewing/merging this branch):** **READY** once Astra confirms re-verification of this branch.
- **Production deployment / real personal statements:** **HOLD** pending live S3/R2 pending-finalized upload flow and Phase 4 deployment gates.
