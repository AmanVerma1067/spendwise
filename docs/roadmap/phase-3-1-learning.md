# Phase 3.1 learning record — durable statement imports

**Progress.** Implemented locally against the merged stabilization baseline `7d57884`. The learner's checkpoint is open. Phase 3.2 has not started. The Phase 0 readiness document is a historical review. Production rollout and real statements remain outside this verification.

Read [all twelve deep dives and the answer key](phase-3-1-deep-dives.md) for the full self-study course.

## Reproduce the example

Use synthetic accounts and the [CSV](../../data/samples/sample_bank_statement.csv) or the [equivalent workbook](../../data/samples/sample_bank_statement.xlsx). Use Node 24, pnpm 10, an empty development database and a private S3-compatible bucket with browser PUT access from the web origin. Set DATABASE_URL explicitly for the disposable development database. Install dependencies, build shared contracts and apply the new migration before starting the API and web development servers.

```sh
pnpm install --frozen-lockfile
pnpm --filter @spendwise/shared build
pnpm db:migrate
pnpm dev:api
# In a second terminal
pnpm dev:web
```

1. In **Transactions → Import a statement**, select a synthetic INR checking account starting at `17450.00`. Also create an owned savings account at `0.00` and a card with a signed liability of `-8450.00`.
2. Upload the sample. Six rows stage. Line 8 has two defects. Change only the date to `2026-11-13` and choose **Fix & Stage**. The error changes from INVALID_DATE to INVALID_AMOUNT. The original row remains available. Dismiss with a reason for this exercise.
3. Choose income for line 2, expenses for 3, 5 and 7, transfer to savings for 4 and card payment for 6. Review posting totals, then confirm. Reupload the same file. The UI should reopen the previous batch.
4. Try the other file format. Different bytes produce a new batch. After dismissal, expect matching observations with no remaining change. In a separate disposable test, repair both the date and debit on line 8. The amount must be a positive decimal and the currency must match. Explain any discrepancy before acknowledging it.

| Verified sample result   |       INR |
| ------------------------ | --------: |
| Inferred opening         |  17450.00 |
| Credits                  |  65000.00 |
| Checking debits          |  27130.50 |
| Expenses                 |   3680.50 |
| Internal transfer        |  15000.00 |
| Card settlement          |   8450.00 |
| Checking movement        | +37869.50 |
| Checking closing balance |  55319.50 |
| Discrepancy              |      0.00 |

## Follow line 4 through the code

1. **Contract.** [Zod schemas](../../packages/shared/src/ingestion.ts) describe the HTTP boundary. TypeScript erases types at runtime. Zod checks incoming data and `z.infer` supplies compile-time types. A discriminated union keeps FIX fields separate from a DISMISS reason. The [controller](../../apps/api/src/modules/ingestion/ingestion.controller.ts) gets identity from authentication and publishes the contracts in Swagger.
2. **Raw evidence.** The [source reader](../../apps/api/src/modules/ingestion/source.ts) obtains a short-lived signed URL after document ownership and HEAD verification. It counts stream bytes and hashes the actual object. The original lives in the vault. The batch stores the hash and document ID. Keeping source data before transforming it enables replay, an ELT pattern.
3. **Transformation.** The [parser](../../apps/api/src/modules/ingestion/statement.ts) standardizes CSV and spreadsheet headers, then reuses CSV v1 validation and fingerprint rules. Its output still needs review before the financial load, an ETL pattern. A debit establishes the observed account direction. The user establishes whether that debit paid for goods, moved funds or reduced debt.
4. **Durability.** [IngestionService](../../apps/api/src/modules/ingestion/ingestion.service.ts) persists RAW_UPLOADED before parsing. STAGING_PARSED means all rows passed or open defects were resolved. PARTIAL_WITH_QUARANTINE means some rows need work. FAILED includes unusable headers and zero valid rows. Repair is possible if there are individual rejected rows. This implementation requires resolution of all open rows before posting. It avoids partial ledger writes across multiple confirmations.
5. **Reconciliation.** [Reconciliation logic](../../apps/api/src/modules/ingestion/reconcile.ts) computes credits minus debits using bigint minor units. It subtracts full movement from closing minus opening to calculate the discrepancy. An inferred opening uses the first running balance and first signed movement. If evidence is missing, verification is UNVERIFIED. Running balances assume oldest-first order. The comparison checks endpoints and does not certify every intermediate balance or classification.
6. **Review.** The [form](../../apps/web/src/components/StatementImport.tsx) begins with blank classifications. The review request projects the change after matches. A snapshot digest covers the source observations and matching evidence. A stale digest causes a conflict so a user can refresh. A digest detects changed inputs. It cannot prove a human inspected a form.
7. **Posting.** [The transaction](../../apps/api/src/modules/ingestion/post.ts) locks owned accounts in stable order with Drizzle's `.for('update')`. The service rebuilds the snapshot and checks decisions. Only successful inserts contribute deltas through LedgerService. An already confirmed observation can link to the existing transaction and contribute zero additional change. The batch becomes CURATED_APPLIED atomically with links and balances.

## Four identities and three regression lessons

| Question                                   | Evidence                                                       | Failure if confused                          |
| ------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------- |
| Has this HTTP operation already completed? | User, Idempotency-Key, route and request hash                  | A lost response leads to repeat effects.     |
| Have these exact bytes been uploaded?      | Owner, account, server-computed SHA-256                        | Renaming a file bypasses filename checks.    |
| Which source observation was reviewed?     | Batch and source row, plus a versioned fingerprint for overlap | A regenerated export can reorder rows.       |
| Which movement does it describe?           | Validated ledger link and confirmed account roles              | Two statements can report the same transfer. |

- **ING-01.** Two same-day payer debits with distinct references can both be genuine. A nearby opposite-side observation can be a candidate. The matching window is three UTC days in either direction. Explicit confirmation, account roles, prior links and a per-review used set constrain reuse. Outside the window, inspect the ledger manually before confirming. A transfer recorded on the receiving statement reverses the payer and receiver roles.
- **ING-02.** Adding an occurrence suffix changed historical reference-free identity. The importer checks both generations. A user can match an existing purchase or explicitly confirm a separate one. The staging fingerprint survives even when a collision requires a distinct ledger key.
- **ING-03.** Treating every debit as spending produced the wrong expense total with a correct checking balance. The new workflow requires a deliberate classification and a linked account for transfers and settlements. A card purchase already incurred the expense.

## Direct and queued execution

Direct processing is the default. For queue practice, configure Redis and set REDIS_URL in both processes. Set INGESTION_JOB_SECRET on the API to a private random value of at least 32 characters. Set INGESTION_API_URL on the worker to the internal API base including /api/v1, then run `pnpm dev:workers`. Use a trusted local or TLS connection. Keep secrets out of Git.

The [queue producer](../../apps/api/src/modules/ingestion/statement.queue.ts) sends IDs, expiration and a 15-minute scoped signature. The [worker](../../services/workers/src/index.ts) calls the restricted parse endpoint. It has no ledger posting route or need for bank bytes. CPU work still runs on the API. Both paths converge on the same parser. There are four delivery attempts with exponential backoff. The API can fall back to direct parsing on enqueue failure. Recent imports lists the latest 50 batches. Resume parsing recovers an interrupted raw batch and verifies its hash again. A completed batch ignores another parse delivery.

## Verification and limits

- [Parser tests](../../apps/api/test/statement.spec.ts) cover CSV quoting, aliases, invalid input, date cells, and parity of the CSV and synthetic single-sheet workbook. Limits are 2 MiB, 5,000 rows, 32 columns and 2,048 characters per field. XLSX support targets a single data sheet, 1900 date system and ordinary decimal cells. Formulas, 1904 dates and multi-sheet exports are unsupported.
- [PostgreSQL tests](../../apps/api/test/integration/ingestion.integration.test.ts) exercise isolated ownership, correction, dismissal, replay, concurrent overlaps, historical fingerprints, rollback and exact totals. Run `pnpm --filter @spendwise/api test:integration` only with TEST_DATABASE_URL explicitly set to a migrated disposable local spendwise_test database.
- [Browser tests](../../apps/web/tests/statement.spec.ts) create synthetic accounts and files. Use a disposable database and bucket. Set STATEMENT_E2E to isolated, STATEMENT_TEST_API to the same loopback API base the web build uses and PLAYWRIGHT_BASE_URL to the loopback web app. Set STATEMENT_REQUIRE_QUEUE to 1 to require queued parsing. Run `pnpm --filter @spendwise/web test:e2e`.
- Local acceptance used PostgreSQL 18, Redis, a loopback S3 emulator and Chromium at 375 × 812 and 1280 × 800. Production bucket controls, overwrite protection during presigned PUT validity, retention policy and large-batch load testing remain separate concerns.

## Learning checkpoint

1. Trace line 4 when the savings statement arrives first. Which account is the payer?
2. If line 4 was already posted, why does its debit stay in full movement while dropping out of the pending delta?
3. Predict which protections apply when a client retries with the same request key, uploads identical bytes with a new key, or exports an overlapping file.
4. Where can a crash leave RAW_UPLOADED? Why can a worker run twice without posting twice?
5. Explain how a zero discrepancy and incorrect monthly spending can coexist. Which SQL assertion would catch this?

**Practical exercise.** Run the isolated integration test. At the conflicting concurrent commit, inspect the old and rebuilt snapshots. Identify the observation that changed and describe which effects roll back. Explain your findings before starting Phase 3.2.
