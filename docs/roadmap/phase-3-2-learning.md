# Phase 3.2 — Merchant master data management

**Learning record.** Implemented and tested locally. The remaining checkpoint is to explain how a review changes merchant references while preserving the ledger. Phase 3.3 is pending.

## 1. Follow one purchase

Open [the synthetic statement](../../data/samples/sample_bank_statement.csv). Find UPI-9901, the ₹340 debit on 2 November. Suppose you buy coffee twice on the same day. Which facts can repeat?

| Question                             | Evidence                                       |
| ------------------------------------ | ---------------------------------------------- |
| Have we received these bytes before? | File identity from ingestion                   |
| Which observation are we inspecting? | Batch and row number                           |
| Have we posted this movement?        | Phase 3.1 movement matching and reconciliation |
| Which shop received the money?       | This user's merchant alias and master          |

Both coffees can belong to one shop and require two transactions. Using merchant similarity to suppress duplicates could silently lose spending. The transfer immediately below the coffee row is a second test. Its destination name does not turn it into an expense. Classification comes first. Merchant matching cannot resolve the separate Phase 0 accounting findings.

A **master** is the durable shop ID and preferred display name. An **alias** maps a normalized bank description to that ID. Several spellings can point to one master. Keeping the original description lets you explain a match even after someone renames the shop.

## 2. Trace the decision

Read [matching.ts](../../apps/api/src/modules/mdm/matching.ts) alongside [the tests](../../apps/api/test/mdm.spec.ts). NFKC standardizes compatible Unicode forms. Lowercasing and replacing punctuation with spaces make different separators comparable. Anchored patterns remove common payment prefixes and reference numbers. The POS suffix heuristic can accidentally remove a meaningful three-letter word or number. An exact match after cleanup can therefore still be wrong.

Start with an empty directory. Resolve the coffee description and confirm the proposed shop. Then try these inputs independently against that one known alias. Adding each new alias can change later scores.

| Input                             | Normalized          | PostgreSQL similarity to blue tokai coffee | Result                      |
| --------------------------------- | ------------------- | ------------------------------------------ | --------------------------- |
| UPI/DR/41029384/BLUE TOKAI COFFEE | blue tokai coffee   | 1                                          | Reuse confirmation          |
| POS BLUE TOKAI BLR 8821           | blue tokai          | 0.6111                                     | Review                      |
| BLUE TOKAI COFFEE X               | blue tokai coffee x | 0.9000                                     | Auto-link if uniquely best  |
| BEAN ROASTERS                     | bean roasters       | 0.0323                                     | Create a provisional master |

A trigram is a group of three characters. PostgreSQL pads word boundaries, so the word “blue” contributes groups including “blu” and “lue”. Shared groups increase similarity. A score of 0.90 does **not** mean a 90% probability of correctness.

In [MdmService](../../apps/api/src/modules/mdm/mdm.service.ts), trace `resolveOrSuggest` → `assign` → `rank` → `decide`.

1. The unique B-tree key pairs owner and normalized text. Reusing a pending alias also preserves uncertainty on retry.
2. The PostgreSQL `%` operator filters at 0.55 using a transaction-local setting. The GIN index maps trigrams to possible rows. PostgreSQL may prefer a sequential scan on small tables. The last score above was measured directly and falls outside this filter.
3. Take the best alias score per active shop, then return up to three shops. Otherwise three aliases for one shop could consume the whole list.
4. A unique best score of at least 0.85 auto-links. A high tie or a score from 0.55 to below 0.85 leaves the merchant ID empty for review. No qualifying match creates a rank-zero provisional shop linked to a pending alias. A user confirmation raises trust to one.

## 3. Follow the write path

[Shared schemas](../../packages/shared/src/mdm.ts) validate incoming data at runtime. TypeScript types disappear when compiled. A valid UUID still needs an ownership check. The NestJS [controller](../../apps/api/src/modules/mdm/mdm.controller.ts) passes authenticated identity to the service. Look for the owner predicates in the Drizzle queries.

[Ledger entry](../../apps/api/src/modules/ledger/ledger.service.ts) uses the supplied expense merchant. [Statement posting](../../apps/api/src/modules/ingestion/post.ts) uses an expense description during commit. Parsing a file alone creates no shops. Passing the same database transaction into matching lets a failed post roll back related merchant writes.

The alias ID tells us which observations to correct if someone reassigns just one spelling. The merchant ID supports grouping by shop. Maintaining both costs extra writes. Review updates linked transactions and staging together. An explicit category wins. Only confirmed aliases can provide defaults for future uncategorized expenses. Earlier categories stay intact.

## 4. Rehearse a merge

In **Ledger → Manage merchants**, use Review to confirm or reassign a description. Set a default in Directory. Use **Scan past expenses** for unlinked older expenses, including legacy imports. Use Merge only when two entire shop records represent one entity.

Predict the result of merging B into A. B has a confirmed name and no category. A is provisional with a category. A's ID survives, B supplies the name and A supplies the category. Equal trust favors A. An explicit name overrides both. A missing target category falls back to B's.

Preview reads the plan. The UI sends its digest with confirmation. Another tab changing the winning name makes the server reject that stale plan with HTTP 409. Preview again. The digest covers the proposed outcome and source aliases, including counts of linked rows. It cannot detect every substitution with identical counts.

A per-user advisory lock serializes competing directory writes. Locking both owned rows in ascending ID order avoids opposite lock ordering. In one transaction the service moves aliases, transactions and staging references, marks B merged and appends the decision. A failure before commit rolls everything back. Inspect History and compare account balances before and after.

**Scaling trade-off.** A large scan can delay other writes for that user. The screen loads the active directory and latest 50 events. At larger volumes, measure lock waits and query plans before introducing paginated reads and resumable scan batches.

## 5. Verify and explain

Local verification used Node 24, pnpm 10 and disposable PostgreSQL with pg_trgm. Apply [migration 0008](../../apps/api/drizzle/0008_merchant_directory.sql) via `pnpm --filter @spendwise/api db:migrate` with DATABASE_URL pointing to the intended database. Use a separate migrated disposable database for TEST_DATABASE_URL before running `pnpm --filter @spendwise/api test:integration`. Run `pnpm test` for workspace unit tests.

Read the [integration scenario](../../apps/api/test/integration/mdm.integration.test.ts) and [browser exercise](../../apps/web/tests/merchants.spec.ts). Browser tests create synthetic users. Use an isolated loopback stack, set MDM_E2E to isolated and MDM_TEST_API to the local API URL ending in /api/v1, and point Playwright's baseURL at that web instance.

**Checkpoint.** Explain these three cases aloud before reading the answers.

1. Two different shops score 0.91 each. What should the system persist?
2. A second user submits the same normalized text. Can the first user's confirmation help?
3. An alias was assigned to the wrong chain. Other aliases are correct. Which action minimizes the correction?

**Answers.** Store a pending alias without choosing either shop. Resolve independently within the second user's directory. Reassign only the incorrect alias and verify the associated staging and transaction references, historical categories and balances.
