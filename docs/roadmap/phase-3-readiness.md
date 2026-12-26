# SpendWise Phase 0 Stabilization & Phase 3 Readiness Tracker

**Branch:** `fix/ingestion-csv-balance-integrity`  
**Base SHA (`origin/main`):** `b92df09d1b08160362d470c304c68af30f5388d2`  
**Scope:** Phase 1–2 stabilization only. **Phase 3 (contracts, ETL, XLSX, persistent quarantine, MDM, AI, OCR, RAG) has NOT been started.**

---

## 1. Completed Stabilization Units (Local Commits on `fix/ingestion-csv-balance-integrity`)

| Unit  | Commit    | Summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Verification                                                                                                                                      |
| ----- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1   | `435940e` | Hardened isolated PG18 integration harness (`test-db.helper.ts`, `csv-import.integration.test.ts`, `harness-safety.integration.test.ts`) + `test:integration` script.                                                                                                                                                                                                                                                                                                         | Double migrate, `drizzle-kit check`, missing-table refusal, `lock_timeout=1ms` zero unhandled rejections/leaks, red baseline (`5 pass / 2 fail`). |
| 02    | `2446d5d` | Fixed CSV commit accounting: advisory preview with in-file dedupe, active owned account lock, `ON CONFLICT ... DO NOTHING RETURNING` targeting `transactions_external_ref_uidx`, exact counts/deltas from accepted inserts only, no balance write on zero accepted rows.                                                                                                                                                                                                      | Unit `35/35`, PG18 integration `11/11`, `0` leftover rows.                                                                                        |
| 01/05 | `e1d247c` | Canonical UUID normalization (`uuid.util.ts`) across ledger, accounts, CSV; sorted-key canonical JSON request hashing; `pg_advisory_xact_lock` serialized idempotency claims before account locks; account creation & CSV commit idempotency; `createTransactionInTx` for atomic composition.                                                                                                                                                                                 | Unit `36/36`, PG18 integration `14/14`, `0` leftover rows.                                                                                        |
| 04    | `af3751c` | Shared `account-policy.util.ts` across accounts, ledger, analytics, strategy, credit, planning; collateral/EPF isolation; card overpayment treated as surplus asset (not debt); inclusive `>= 30.00%` utilization/EMI alert boundary; cross-currency posting rejection & same-currency summary guard; block archiving/retagging pledged collateral FD.                                                                                                                        | Unit `41/41`.                                                                                                                                     |
| 03    | `3b00e3b` | Bounded RFC 4180 CSV v1 parser (`csv-parser.util.ts`: BOM, CRLF, quoted commas, escaped `""`, multiline, strict calendar date, exact `NUMERIC(18,2)` bounds, currency validation, column count check); `previewDigest` binding & server-revalidated `rowDecisions` supporting `TRANSFER` and `CREDIT_CARD_PAYMENT` with ascending UUID locking; `CsvImportPanel.tsx` stale-preview invalidation, sequence guard, review UI & `375px` wrap fix; aligned `3mb` JSON body limit. | Shared `13/13`, API unit `42/42`, Web typecheck clean, PG18 integration `15/15` (reviewed `sample_bank_statement.csv` = `3680.50` expenses).      |
| 06–08 | `bee7e23` | Committed refresh token revocations _before_ throwing `401`; bounded `AuthRateLimitGuard` eviction; `production-config.guard.ts` fail-closed boot validation (no secrets printed); validated recurring rule ownership/currency/shape at save; per-rule `FOR UPDATE SKIP LOCKED` atomic cron execution with failure isolation & month-end/leap-day clamping; bounded credit income window using guaranteed salary take-home.                                                   | API unit `43/43`, PG18 integration `17/17`, `0` leftover rows.                                                                                    |
| Fin   | `e4416e2` | Exact `BigInt` India Tax 2026–27 estimator with New Regime Section 87A marginal relief (Income-tax Act 2025 s.156, caps tax before cess at `taxable - 12L`); rejected same-day indeterminate XIRR cashflows; bounded strategy rolling income window; Safe-to-Spend deducts upcoming unpaid recurring obligations due before month-end; `IsoCalendarDateSchema` rejecting impossible dates (`2026-02-30`).                                                                     | Shared `13/13`, API unit `47/47`.                                                                                                                 |
| P1/P2 | `25433bc` | Wrapped Drizzle `.cause` PG error mapping (`pg-error.util.ts`: `23505→409`, `22003/22007/22P02/23503/23514→400`); SQL `SUM ... GROUP BY` in `AnalyticsService.getMonthlySummary` (currency-filtered); removed `                                                                                                                                                                                                                                                               |                                                                                                                                                   | true`in`services/workers`and added queue-registration test; replaced literal web test with`CsvImportPanel` guard test; synced password hashing doc (`scrypt`current,`Argon2id` planned). | Workers `1/1`, Web `1/1`, API unit `48/48`. |
| Boot  | `90c860a` | Replaced direct `express` import in `apps/api/src/main.ts` with `NestExpressApplication.useBodyParser('json', { limit: '3mb' })` (caught by live boot under strict `pnpm` `node_modules`).                                                                                                                                                                                                                                                                                    | Live API boot `/api/v1/health` ok, cross-user account `404`, bad cron `401`, dup category `409`, `150KB` CSV preview `201`.                       |

---

## 2. Analytics `EXPLAIN (ANALYZE, BUFFERS)` Benchmark (10,000 Synthetic Rows, PG 18.7)

| Shape                                        | Server Execution Time | Shared Buffers | Rows Transferred to Node |
| -------------------------------------------- | --------------------- | -------------- | ------------------------ |
| Raw projection (`SELECT type, amount, cat`)  | `3.119 ms`            | `hit=173`      | `10,000`                 |
| SQL `SUM(amount) GROUP BY type, category_id` | `5.617 ms`            | `hit=173`      | `18` (`555×` reduction)  |

No speculative indexes were added; existing buffer footprint (`173`) is identical while dramatically reducing Node memory and deserialization work.

---

## 3. Exit-Gate Verification Matrix

| Check                                                        | Status                                | Notes                                                                                                         |
| ------------------------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                                          | **PASS**                              | Prettier clean across workspace.                                                                              |
| `pnpm --filter @spendwise/shared build`                      | **PASS**                              |                                                                                                               |
| `pnpm lint`                                                  | **PASS**                              |                                                                                                               |
| `pnpm typecheck`                                             | **PASS**                              |                                                                                                               |
| `pnpm test`                                                  | **PASS**                              | Shared `13/13`, API `48/48`, Web `1/1`, Workers `1/1` (no `                                                   |     | true`). |
| `pnpm build`                                                 | **PASS**                              | All 4 workspaces built cleanly.                                                                               |
| Isolated PG 18.7 `db:migrate` x2 + `drizzle-kit check`       | **PASS**                              | 7 baseline migrations replay cleanly; no schema drift; `transactions_external_ref_uidx` verified.             |
| Isolated PG 18.7 `test:integration`                          | **PASS**                              | `17/17` tests green; `0` leftover rows across `users/accounts/tx/idem/sessions/rules`.                        |
| Live API boot + 2-user HTTP + `409` dup cat + `150KB` CSV    | **PASS**                              | `apps/api/dist/src/main.js` bound cleanly after `90c860a`.                                                    |
| `services/ai` Python 3.12 venv / `ruff` / `pytest`           | **NOT RUN (no venv change needed)**   | Phase 3 untouched; Python `3.12.7` confirmed at `/run/host/usr/bin/python3.12`.                               |
| `docker compose --env-file .env.example config -q`           | **BLOCKED in shell**                  | Host-mounted `docker` CLI lacked compose subcommand (`unknown flag: --env-file`).                             |
| Real MinIO / Cloudflare R2 / Supabase S3 upload verification | **BLOCKED (external service absent)** | No live S3-compatible service running in this isolated environment.                                           |
| Playwright authenticated E2E (`375x812` & `1280x800`)        | **NOT RUN in this shell**             | Web build + typecheck + `CsvImportPanel` guard unit test passed; run E2E against live dev stack before merge. |
| `pgvector` extension (`vector.so`)                           | **ABSENT on host PG18**               | Not required by migrations `0000–0006`; required before Phase 3.3 RAG.                                        |

---

## 4. Readiness Assessment (Separate Gates)

- **Phase 3.1 contracts & design:** **READY** (ledger, CSV accepted-row math, canonical UUIDs, idempotency, account policy, and auth revocation are stabilized and regression-tested on PG 18.7).
- **Safe ingestion development (local synthetic data):** **READY** (isolated PG18 integration harness verified with zero leaks and clean failure handling).
- **Real financial data / live statements:** **HOLD** until multi-currency reporting decision, real private S3 vault verification (pending/finalize upload flow), and historical read-only balance reconciliation check are completed.
- **Production deployment:** **HOLD** (coordinated with Phase 4 collaborator: start-path fix in `apps/api/package.json` / Dockerfile, `.dockerignore`, RustFS/R2 storage, `Argon2id` login-time migration, browser HttpOnly cookie/CSRF plan, CI integration job, and branch protection).

---

## 5. Open Decisions & Deferred Items (Coordinated with Owner / Phase 4)

1. **Multi-currency reporting:** Currently cross-currency postings are rejected and summaries filter strictly to `defaultCurrency`. Decide whether to partition totals by currency in API responses or enforce single-currency accounts until FX design exists.
2. **Password hashing upgrade:** Current code uses salted `crypto.scrypt` (`timingSafeEqual`). Plan `@node-rs/argon2` for new hashes with legacy `scrypt` verification and login-time rehash.
3. **Vault finalize flow:** `documents` currently creates metadata before presigned `PUT`. Add pending/finalized status + server-side `HEAD`/byte verification once live S3/R2/RustFS is wired (Phase 4 Stage 2).
4. **Historical balance reconciliation (read-only):** Existing pre-fix balances lack an immutable opening-balance ledger row; do not auto-rewrite history.
5. **Phase 4 ownership:** `apps/api/package.json` `"start"` (`dist/main` vs `dist/src/main.js`), Dockerfiles, `.dockerignore`, CI integration test job, Terraform, and production cron scheduling remain with the DevOps collaborator.

---

## 6. Phase 3 Learning Checklist (For Your Guided Session with Astra)

- [ ] Review why `INSERT ... ON CONFLICT ... DO NOTHING RETURNING` is the only authoritative input for accepted counts and balance deltas.
- [ ] Trace how `pg_advisory_xact_lock(hashtextextended(...))` serializes disjoint-account idempotency retries before `SELECT ... FOR UPDATE`.
- [ ] Inspect how `previewDigest` and `rowDecisions` separate bank direction (`DEBIT`/`CREDIT`) from accounting type (`TRANSFER`/`CREDIT_CARD_PAYMENT`/`EXPENSE`).
- [ ] Confirm why `AuthService.refresh()` must return rejection outcomes and commit revocations _outside_ throwing `UnauthorizedException`.
- [ ] Only after Astra's independent review of this branch, branch Phase 3.1 contracts (`ingestion_batches`, `ingestion_staging_rows`, `ingestion_quarantine_rows`) from `main`.
