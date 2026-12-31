# SpendWise Phase 3.1 • From a bank statement to a ledger

**A self-study guide for Aman · 12 deep dives · code baseline `ab3cf3b`**

Start with a puzzle. A dashboard shows ₹27,130.50 of expenses. Every debit in the statement is present, the closing balance agrees to the paise, and the user insists the report is wrong. Where do you investigate first?

Keep [the synthetic CSV](../../data/samples/sample_bank_statement.csv) open beside this guide. Follow line 4 through the system, use line 6 to challenge your accounting assumptions, and use line 8 to break the pipeline safely. Each chapter ends with a small experiment. The [answer key](#answer-key) is at the end so you can read straight through without waiting for review.

| Foundations                             | Data processing                         | Operating the system                    |
| --------------------------------------- | --------------------------------------- | --------------------------------------- |
| [D1 Contracts](#d1-contracts)           | [D5 Orchestration](#d5-orchestration)   | [D9 Queues](#d9-queues)                 |
| [D2 PostgreSQL](#d2-postgresql)         | [D6 Quarantine](#d6-quarantine)         | [D10 React](#d10-react)                 |
| [D3 File ingestion](#d3-file-ingestion) | [D7 Reconciliation](#d7-reconciliation) | [D11 Testing](#d11-testing)             |
| [D4 Parsing](#d4-parsing)               | [D8 Atomic posting](#d8-atomic-posting) | [D12 System design](#d12-system-design) |

## The running example

| Line | What the bank observed                | What the reviewer confirms                      |
| ---- | ------------------------------------- | ----------------------------------------------- |
| 2    | Credit of 65000.00                    | Payroll income                                  |
| 3    | Debit of 340.00                       | Coffee expense                                  |
| 4    | Debit of 15000.00, reference INT-5521 | Transfer to an owned savings account            |
| 5    | Debit of 1200.00                      | Transit expense                                 |
| 6    | Debit of 8450.00                      | Settlement of an owned credit card              |
| 7    | Debit of 2140.50                      | Grocery expense                                 |
| 8    | INVALID_DATE and debit ABC            | Quarantine, then dismiss for the worked example |

A source row is evidence. The ledger describes what happened economically. A single transfer can produce a debit in one export and a credit in another.

```text
Private object → batch → parse → staged observations → review → ledger
                          │             ▲
                          └→ quarantine ┘ after successful repair
                                 └→ dismissed with reason
```

**ETL and ELT.** Extract, transform, load describes the path into the ledger. The system validates and normalizes each observation before posting. Extract, load, transform describes why SpendWise retains the private source before processing. Keeping the source costs storage and creates a privacy obligation. It also lets you reproduce a parsing bug after the original upload.

## D1 Contracts

**Question.** Who gets to say that the debit on line 4 is a transfer?

Read [the shared schemas](../../packages/shared/src/ingestion.ts), [the validation pipe](../../apps/api/src/common/pipes/zod-validation.pipe.ts) and [the controller](../../apps/api/src/modules/ingestion/ingestion.controller.ts#L115).

A contract specifies what information crosses a boundary, what it means and who supplies it. A DTO packages that information for transport. The bank supplies a direction. The user chooses a classification and another account. The server retrieves the amount, derives the owner from authentication and checks the proposed relationship.

Consider this existing declaration.

```ts
export type IngestionDecision = z.infer<typeof IngestionDecisionSchema>;
```

Read from the inside out. The schema is an executable value. TypeScript's `typeof` obtains its type, and `z.infer` extracts the validated output type. The compiler erases this type. At runtime, the NestJS pipe accepts `unknown`, calls `safeParse` and either returns normalized data or raises HTTP 400. A type assertion alone would perform no check.

| Expression        | Consequence for the caller                                                          |
| ----------------- | ----------------------------------------------------------------------------------- |
| `.optional()`     | May omit the property. JSON has no undefined value.                                 |
| `.nullable()`     | May send an explicit null. A required key still has to exist.                       |
| `.nullish()`      | Allows both absence and null.                                                       |
| `.strict()`       | Rejects extra keys, including an attempted amount override on a decision.           |
| `.superRefine()`  | Checks relationships between fields, such as whether a transfer has a counterparty. |
| `z.literal(true)` | Requires a deliberate affirmative value in the payload.                             |

The FIX and DISMISS requests form a **discriminated union**. Checking `body.action` narrows the TypeScript type. Inside FIX, the compiler knows that fields exist. Inside DISMISS, it knows that a reason exists. Independent optional properties would allow contradictory combinations.

**Code review.** A UUID can be syntactically valid and belong to another user. An INCOME decision can pass Zod and fail the stored debit check in [project](../../apps/api/src/modules/ingestion/reconcile.ts#L222). The published response schemas support typing and Swagger. Automatic runtime validation of every outgoing response would require an additional step.

**Try D1.** Predict what happens to a transfer without another account, income on line 4, and an empty decisions array on a batch containing only known duplicates. Identify the first layer that can decide each case.

## D2 PostgreSQL

**Question.** What exactly does one record in each table represent? Data engineers call this the table's _grain_.

Compare [the Drizzle definitions](../../apps/api/src/database/schema.ts#L412) with [migration 0007](../../apps/api/drizzle/0007_statement_ingestion.sql).

| Table                     | One record represents                     | Identity or relationship                  |
| ------------------------- | ----------------------------------------- | ----------------------------------------- |
| documents                 | A private vault object description        | Owner and document ID                     |
| ingestion_batches         | A statement imported for an account       | Unique owner, account and file digest     |
| ingestion_staging_rows    | A valid observation in that batch         | Unique owner, batch and row number        |
| ingestion_quarantine_rows | A rejected observation and its resolution | Same source coordinates, separate history |
| transactions              | A posted movement                         | Many observations can reference its ID    |

A primary key names a record. A foreign key guarantees the referenced record exists. A unique index prevents the same key from being stored twice, including when requests race. An ordinary index speeds selected lookups at the cost of disk space and extra write work. The staging transaction index helps answer which observations refer to a ledger movement.

The Drizzle expression `typeof staging.$inferInsert` gives TypeScript the shape accepted on insert. A database-generated UUID can be omitted. PostgreSQL still enforces the actual constraint when the insert executes. `NUMERIC(18,2)` permits 16 digits before the point and two after it. The backend converts decimal strings to integer minor units for arithmetic.

**A reporting trap.** Suppose checking and savings each supply a record for the same transfer. Joining transactions to staging yields two result rows. Summing the transaction amount after this join counts it twice. Aggregate at movement grain or use an existence check. `SUM(DISTINCT amount)` would collapse two genuine same-value transfers.

**Migration practice.** Read the generated SQL before applying it to a disposable local database. Check foreign keys, unique indexes and the migration journal. Apply it again to verify the migration runner recognizes it. Coordinate schema changes with the [team workflow](../collaboration/team-workflow-and-split.md). Preserve merged migrations.

**Try D2.** Repair line 8 successfully. Can it now appear in both row tables? Which count should decrease? Explain why a foreign key to an account alone cannot authorize an import.

## D3 File ingestion

**Question.** How does the API know which bytes were actually uploaded?

Follow [upload](../../apps/web/src/components/StatementImport.tsx#L155), [the vault service](../../apps/api/src/modules/documents/documents.service.ts) and [readSource](../../apps/api/src/modules/ingestion/source.ts).

1. The browser requests a short-lived upload URL for a STATEMENT. The API builds an owner-scoped object key and stores metadata.
2. The browser uploads directly to private storage. This saves an API upload hop. The storage service must allow the intended browser origin and method.
3. The browser supplies the document and account IDs to batch creation. The backend checks the account and the vault verifies ownership and performs a signed HEAD request.
4. The API reads a signed GET response, checks actual length and hashes the received bytes. A later parse fetch checks that digest again.

A **stream** delivers chunks over time. A Node **Buffer** represents bytes. `await reader.read()` suspends the function until another chunk is available. The code counts bytes as they arrive and collects them into a single buffer. This bounds input size, although memory still grows with concurrent imports and expanded workbooks.

HEAD can establish size. Two different objects can have equal length. A digest distinguishes changed bytes, while authorization determines who may read them. A presigned URL grants temporary access to anyone holding it. Keep URLs, tokens and raw financial rows out of logs.

**Design limit.** Metadata creation precedes the PUT. An interrupted upload can leave metadata without an object. The current production-readiness gate also covers changes during the signed PUT window. A production design could finalize a verified, immutable object version and retain that version ID.

**Try D3.** Predict the batch result for a renamed CSV, the same CSV saved with different line endings, and identical bytes imported to another owned account. Assume a fresh request key each time.

## D4 Parsing

**Question.** Which differences between files matter to the ledger?

Read [readStatement and validateRow](../../apps/api/src/modules/ingestion/statement.ts), [the CSV scanner](../../apps/api/src/modules/documents/csv-parser.util.ts), [the v1 validation loop](../../apps/api/src/modules/documents/csv-import.service.ts#L790) and [the workbook reader](../../apps/api/src/modules/ingestion/xlsx.ts).

A parser turns a byte sequence into records. A normalizer maps source conventions into one internal vocabulary. A validator decides which records satisfy the rules. Separating these steps lets two input formats share the same financial checks.

For example, a bank may call the columns `value_date`, `narration`, `withdrawal` and `deposit`. The mapping produces `txn_date`, `description`, `debit_amount` and `credit_amount`. A header that maps two columns to the same canonical name is ambiguous.

CSV parsing needs state. In a copy of line 3, change the description to `"Coffee, large"`. A comma inside quotes is data. Outside quotes it separates columns. A quoted newline changes the physical line count without ending the record. The parser preserves the starting line number. This is why splitting text on every comma and newline breaks lineage.

XLSX packages XML files inside a ZIP archive. A cell can hold text, a shared-string index or a number. Cell coordinates preserve missing columns. Without filling the empty debit cell on line 2, a parser could shift the credit into the wrong column. The reader converts supported Excel serial dates and keeps ordinary monetary cells as text.

**Limits.** The implementation accepts up to 2 MiB, 5,000 data records, 32 columns and 2,048 characters per field. The workbook reader bounds XML expansion and targets a single data sheet with the 1900 date system. Formulas and 1904 workbooks are rejected. Rejecting unsupported structures avoids silently guessing their meaning.

**Try D4.** In a scratch copy, quote a comma-containing description, populate both debit and credit on one row, then remove the date header. Predict which change should succeed, which should quarantine one row, and which should fail the batch. Compare [the CSV and XLSX parity test](../../apps/api/test/statement.spec.ts).

## D5 Orchestration

**Question.** Which component decides what happens next?

Start at [IngestionModule](../../apps/api/src/modules/ingestion/ingestion.module.ts), then trace [the controller](../../apps/api/src/modules/ingestion/ingestion.controller.ts) into [IngestionService](../../apps/api/src/modules/ingestion/ingestion.service.ts#L63).

A NestJS module connects providers and controllers. Dependency injection means Nest supplies the database, vault and queue to the service constructor. A test can replace the vault with a controlled fixture while retaining a real database. The controller handles HTTP concerns. The service sequences operations and owns state transitions.

```text
create → verify source → persist RAW_UPLOADED
                           ↓
                 direct or queued parse
                           ↓
        ┌──────────────────┼──────────────────────┐
     no valid rows      mixed results         all valid
        ↓                  ↓                      ↓
      FAILED     PARTIAL_WITH_QUARANTINE   STAGING_PARSED
                           ↓                      ↓
                       resolve all ───────→ review and commit
                                                  ↓
                                          CURATED_APPLIED
```

FAILED also covers an unusable header. A failed batch with individually rejected rows can recover through a valid repair. A missing header can leave no repairable rows, requiring a corrected source.

Notice how parsing happens before the transaction that saves row results. Holding database locks during a slow download would block other requests. The service locks the batch and checks its status again before insertion. Two parsers may spend CPU on the same file, but only the first can publish staged results.

**Try D5.** Imagine a crash after the raw batch commits and before the queue receives the job. What survives? Which endpoint can recover it? Why is the second status check necessary?

## D6 Quarantine

**Question.** What evidence should remain after someone fixes a bad record?

Open [resolve](../../apps/api/src/modules/ingestion/ingestion.service.ts#L186) and compare it with [the repair form](../../apps/web/src/components/StatementImport.tsx).

Line 8 contains two independent defects. The v1 validator stops at the first failed check for each record. An error code describes the first known problem. It cannot establish that every other field is valid.

| Action                             | Resolution | What remains visible                                    |
| ---------------------------------- | ---------- | ------------------------------------------------------- |
| Parse original line 8              | OPEN       | Original fields and INVALID_DATE                        |
| Supply a valid date only           | OPEN       | Edited fields and INVALID_AMOUNT                        |
| Also supply a valid positive debit | FIXED      | Original evidence, corrected fields and a staged record |
| Alternatively dismiss while open   | DISMISSED  | Original evidence, reason and resolution time           |

Try both branches on separate disposable accounts. Identical file bytes on the same account reopen the original batch. Correcting both fields can create a discrepancy because the supplied running balance may no longer agree with the repaired debit.

The service locks the parent batch before the rejected row. It checks that the resolution is still OPEN. A second reviewer acting on a resolved record receives a conflict. Inserting a corrected stage row and updating the resolution and counts happen within one transaction. If the insert fails, the row remains available for recovery.

**Audit limit.** The vault holds original bytes. Quarantine holds parsed source fields and the current editable fields. It does not retain a complete version history of every failed edit. If an enterprise requires that history, consider an append-only events table with actor, time and change reason. Minimize retained personal data.

**Try D6.** Two tabs display the same rejection. One fixes it successfully while the other dismisses it. Explain the two possible final outcomes and the outcome that must never occur.

## D7 Reconciliation

**Question.** How can the bank balance agree while the expense report is wrong?

Follow [totals](../../apps/api/src/modules/ingestion/reconcile.ts#L32), [reconcile](../../apps/api/src/modules/ingestion/reconcile.ts#L63) and [project](../../apps/api/src/modules/ingestion/reconcile.ts#L222). These functions answer different questions.

- **Totals** computes signed movement, balances, discrepancy and the amount still to post.
- **Reconcile** retrieves owned history, previously linked observations and candidates.
- **Project** checks the snapshot and applies decisions to the in-memory review. The preview does not update balances.

### Four identities

| Identify               | Evidence                                                 | Failure prevented                          |
| ---------------------- | -------------------------------------------------------- | ------------------------------------------ |
| One request            | Owner, key, method, path and request payload             | Reapplying a commit after a timeout        |
| One file               | Owner, account and digest of source bytes                | Reprocessing a renamed file as a new batch |
| One source observation | Batch and row, with fingerprints for overlapping exports | Losing the origin of a record              |
| One financial movement | Ledger ID and validated observation links                | Posting both sides of the same transfer    |

A JavaScript `Map` retrieves the decision for a row ID. If two decisions share a key, the second replaces the first. Comparing map size with input length detects that collision. Deleting each consumed key lets the service detect unexpected decisions afterward. A `Set` tracks which existing transactions have already been used in this review.

### Read the verified sample results

These values come from the [worked example and test record](phase-3-1-learning.md) and [database assertions](../../apps/api/test/integration/ingestion.integration.test.ts). Line 8 is dismissed and the linked accounts are confirmed.

| Measure                                                                      |       INR |
| ---------------------------------------------------------------------------- | --------: |
| Opening inferred from the first running balance and first signed observation |  17450.00 |
| Checking credits                                                             |  65000.00 |
| Checking debits                                                              |  27130.50 |
| Actual expenses                                                              |   3680.50 |
| Transfer                                                                     |  15000.00 |
| Card settlement                                                              |   8450.00 |
| Full checking movement                                                       | +37869.50 |
| Closing                                                                      |  55319.50 |
| Discrepancy                                                                  |      0.00 |

The backend computes discrepancy as closing minus opening minus full statement movement. It computes pending change from rows that still need a ledger effect. An existing transfer stays in full movement and contributes zero pending change. Once every observation is linked, the pending change is zero and full movement remains unchanged.

Opening inference assumes the first valid running balance follows the first movement. The example assumes oldest-first order. Missing endpoints can produce UNVERIFIED. A zero endpoint discrepancy does not establish that intermediate balances, classifications or every source record are correct.

### Three regressions worth remembering

**ING-01 • Missing genuine transfers.** A payer sends two transfers to the same account on one day with different references. Equal amount and day identify similarity. Automatically consuming an existing transaction can lose the second movement. The current workflow considers prior observations from the selected side, checks account roles and asks the reviewer to resolve uncertain candidates. The matching window extends three UTC days in either direction. A movement outside that window can require manual investigation.

**ING-02 • Historical replay.** A reference-free purchase previously had an unsuffixed fingerprint. Later software added occurrence numbers so two identical purchases could coexist. The very first occurrence then had a different key. The current workflow consults historical and current fingerprints. A reviewer can link or explicitly confirm a separate purchase. Document the fingerprint algorithm when changing it, even if no table column changes.

**ING-03 • Accidental approval.** Preselecting expense for every debit produced the opening puzzle. The checking account looked correct. The transfer and card settlement inflated consumption. The new form starts with blank choices. A card purchase records spending when incurred. Paying the bill reduces debt.

**Try D7.** Assume savings was imported first and already posted the linked transaction. Predict what happens to line 4 in full movement, pending change, spending and transaction count. Then describe the evidence that would change your answer for a second genuine transfer.

## D8 Atomic posting

**Question.** What if a failure occurs after payroll has been inserted but before the card payment is validated?

Read [commit](../../apps/api/src/modules/ingestion/ingestion.service.ts#L255), [the request claim helper](../../apps/api/src/common/utils/idempotency.util.ts), [post](../../apps/api/src/modules/ingestion/post.ts) and [the ledger rules](../../apps/api/src/modules/ledger/ledger.service.ts#L262).

A transaction groups changes into a single outcome. **Atomicity** gives all-or-nothing behavior. **Consistency** depends on constraints and correct application rules. **Isolation** controls what concurrent operations can observe and change. **Durability** protects committed changes through database recovery.

Trace the order in pseudocode.

```text
Begin transaction
  Serialize requests for this owner and key
  Replay a matching completed request, or reject conflicting reuse
  Lock the owned batch
  Lock every affected owned account in ascending UUID order
  Recompute matching evidence and check the snapshot
  Validate decisions, acknowledgments and account roles
  For each staged observation
    Link a confirmed movement or insert a new one
    Accumulate deltas only for successful inserts
    Save the transaction link
  Apply the account deltas
  Save completion and the replay response
Commit together
```

Drizzle's `.for('update')` requests a PostgreSQL row lock. Consistent lock ordering reduces the chance of one transfer holding checking while another holds savings and both wait for the other account. A unique index still guards conflicting inserts. `RETURNING` reports which inserts actually succeeded.

### A concurrency trace

| Time | Request A                  | Request B, overlapping batch                      |
| ---- | -------------------------- | ------------------------------------------------- |
| 1    | Reviews a new coffee debit | Reviews the same debit                            |
| 2    | Locks checking             | Waits for checking                                |
| 3    | Inserts and commits        | Acquires checking                                 |
| 4    | Receives success           | Recomputes matches and detects a changed snapshot |

B must refresh its review. A network retry using A's original key and payload follows another path and can replay the stored result. The request replay record has a finite lifetime. Batch status, stored links and uniqueness continue protecting the ledger afterward.

**Try D8.** Inspect the integration test that supplies savings as the card receiver. Predict what a separate database connection should see after the exception. Identify a second assertion beyond transaction count that would detect an incomplete rollback.

## D9 Queues

**Question.** What happens if a worker finishes its task but fails before reporting success?

Study [the queue producer](../../apps/api/src/modules/ingestion/statement.queue.ts), [the worker](../../services/workers/src/index.ts) and [the restricted callback](../../apps/api/src/modules/ingestion/ingestion.controller.ts#L148).

A queue lets work wait independently of the original HTTP request. The producer adds a job. Redis holds queue state. A BullMQ worker claims the job, invokes the parser and reports completion or failure. Design for repeated delivery because the worker can lose its connection after the API has already saved results.

| Direct path                                 | Queued path                                               |
| ------------------------------------------- | --------------------------------------------------------- |
| API processes a small statement immediately | API can return RAW_UPLOADED while work waits              |
| Fewer services and simpler debugging        | Retry scheduling, queue visibility and more failure modes |
| Request waits for parsing                   | UI polls for progress and can resume the batch            |

The API enables queue submission with INGESTION_JOB_SECRET. Job data contains IDs, a 15-minute expiry and a scoped signature. The worker calls a restricted parse endpoint with a 30-second timeout. The producer configures four attempts with exponential backoff starting at one second. A failed enqueue can fall back to synchronous parsing.

**Architecture insight.** The worker controls delivery. The API still performs CPU-intensive parsing. Adding workers alone can increase pressure on the API. Measure queue delay, parse duration, memory and API latency before deciding whether a separate parsing process is justified.

**Root-cause exercise.** A batch stays RAW_UPLOADED. Check whether the job was ever queued, whether workers are connected to the correct Redis instance, whether the callback base URL is reachable, whether the signature expired and whether object storage still serves the expected bytes. The owner can resume parsing. A malformed row belongs in quarantine. Repeated transport retries cannot repair its value.

**Try D9.** Explain how enqueue fallback and normal delivery might both run the same parser. Which persistent check prevents a second set of staged rows? Which operation can change balances?

## D10 React

**Question.** How do you keep a decision attached to the right statement when the UI changes?

Open [StatementImport](../../apps/web/src/components/StatementImport.tsx) beside [the API client](../../apps/web/src/lib/api-client.ts). Trace `upload → load → resolve → preview → confirm`.

A React component renders from state. Treat the last server response, unsaved user choices and the projected review as three distinct pieces of information. The server supplies observations and a snapshot. Choices are keyed by staged UUID. Preview sends choices for pending rows. The projected review shows the amount that would be applied. Confirmation includes the acknowledgment and a request key.

`useEffect` schedules polling while a batch is raw. Its cleanup clears the timer and aborts the old request. Otherwise, a slow response for account A could overwrite the screen after the user switches to B. Cancellation can stop the browser from waiting. It cannot undo a server transaction that already committed.

**Inspect in DevTools.** With synthetic data only, open the Network tab. Compare the review request with the commit request. Find the snapshot, classification, other account and request key. Verify that the decision does not submit the original monetary amount. Keep authorization headers and signed URLs out of screenshots.

**Try D10.** After previewing the transfer, change its receiving account. What should disappear from the UI? What should happen to the request key after a lost response to an unchanged commit?

## D11 Testing

**Question.** Which test could catch a defect that still returns HTTP 201?

| Layer               | Read this test                                                                            | What it can establish                                            |
| ------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Contract            | [Shared schemas](../../packages/shared/src/schemas.test.mjs)                              | Reject invalid field combinations                                |
| Parser              | [Statement tests](../../apps/api/test/statement.spec.ts)                                  | Equivalent canonical rows from CSV and XLSX                      |
| Database            | [Ingestion integration](../../apps/api/test/integration/ingestion.integration.test.ts)    | Real locks, rollback, ownership, replay and exact totals         |
| Historical behavior | [Regression tests](../../apps/api/test/integration/astra-regressions.integration.test.ts) | Same-side transfers and historical reference-free purchases      |
| Worker              | [Queue tests](../../services/workers/src/queues.test.ts)                                  | Restricted callback and retry signaling                          |
| Browser             | [Playwright flow](../../apps/web/tests/statement.spec.ts)                                 | Blank choices, repair, dismissal, confirmation and repeat upload |

**Testing method.** Start from a property that must remain true. For example, two concurrent retries of one confirmed import must have the same financial effect as one success. Arrange a synthetic user and known balances. Start both operations with the same request key. Inspect both responses and query the database independently. Assert stored transaction count, signed account balances, expense totals, links and completion status. A single response assertion cannot detect a double debit.

Reproduce the basic checks from the repository root with Node 24 and pnpm 10 after installing the workspace dependencies.

```sh
pnpm --filter @spendwise/shared test
pnpm --filter @spendwise/api test
pnpm --filter @spendwise/workers test
pnpm --filter @spendwise/web test
```

For integration tests use only a migrated disposable PostgreSQL database and explicit TEST_DATABASE_URL. The [test helper](../../apps/api/test/integration/test-db.helper.ts) checks the target. The [local setup guide](phase-3-1-learning.md) covers database setup, opt-in browser tests and the temporary bucket. Avoid pointing migrations or browser tests at an everyday database.

**Debugging drill.** If checking closes correctly but spending is inflated, inspect transaction types and expense aggregation first. If spending is correct but checking moved twice, compare successful inserts with applied deltas. If only the browser is wrong, compare its payload and displayed state against the stored rows. Find the earliest boundary where expected and actual behavior diverge.

**Try D11.** Design a regression test that passes with one genuine coffee purchase, two genuine identical purchases, and a reupload of those two. What evidence would you need when the bank supplies no reference?

## D12 System design

**Question.** How would you explain this system to a senior engineer responsible for reliability?

Start with the invariant. A confirmed economic movement may affect several accounts, yet each intended effect must occur once. Explain the evidence you retain, then the mechanisms that preserve that invariant under concurrency and failure. Finish with the limits of those mechanisms.

| Current choice                          | Benefit                                                | Pressure that could justify a change                                                 |
| --------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Bounded files buffered in the API       | Straightforward replay and validation                  | Concurrent memory use or large exports may justify streaming into isolated workers   |
| Manual recovery of stranded raw batches | Simple recovery without an extra service               | Frequent interrupted submissions may justify a transactional outbox and a dispatcher |
| One transaction for a confirmed batch   | Clear rollback and accounting consistency              | Long lock waits may justify bulk writes with the same atomic boundary                |
| Endpoint reconciliation                 | Detects disagreement with opening and closing evidence | Offset errors can cancel. Check each running balance for stronger diagnosis          |
| Explicit review of ambiguous matches    | Avoids silent loss of legitimate transfers             | High review volume may justify ranked evidence and better explanations               |

An **outbox** is a table of work to dispatch. Write a batch and its dispatch record in one database transaction. A separate process sends unsent entries and tracks delivery. This reduces the gap between saving a batch and enqueueing it. Consumers still need retry safety.

**What to measure in a production design.** Track time spent in RAW_UPLOADED, queue age, parse latency, rejection rates by error code, stale reviews, duplicate conflicts, transaction duration and account lock waits. Investigate trends by parser version. Keep raw descriptions, URLs and personal identifiers out of metric labels. These measures are proposals for future monitoring.

**Interview transfer.** In a hypothetical manufacturing system, two sensors may observe the same inspection. Two units may also produce identical readings. Identify the original report, individual observation, physical inspection and delivery attempt separately. Explain why grouping by timestamp and reading alone can erase legitimate events. That is the same reasoning as ING-01.

**Try D12.** Give a 90-second explanation of the pipeline. Then name one change you would make for a hundredfold increase in volume, what you would measure first and which accounting guarantee you refuse to weaken.

## Answer key

1. **Contracts.** Zod rejects a missing transfer counterparty. The service rejects income on a known debit. Empty decisions can be legitimate when a nonempty staged batch has no new rows and every other precondition holds.
2. **PostgreSQL.** FIXED evidence remains alongside the valid staged row. Open quarantine decreases and staged count increases. A foreign key proves existence. The service must also check the authenticated owner.
3. **Files.** A rename preserves bytes, so a new request for the same account conflicts with the existing batch. Changing line endings can create a new file digest while row fingerprints still match. Another owned account has its own file uniqueness scope. The importer still has to reconcile financial movements.
4. **Parsing.** A quoted comma succeeds. Two populated amount columns quarantine that record. No recognized date column makes the file unusable.
5. **Orchestration.** RAW_UPLOADED and the document reference survive. POST /api/v1/ingestion/batches/:id/parse can resume. The locked status check prevents two parsers from publishing the same batch.
6. **Quarantine.** The first successful resolution wins. The other request conflicts. A single source row must never end up both dismissed and posted as a newly repaired record.
7. **Reconciliation.** The checking debit remains in full movement. Confirming the existing transfer adds no pending debit, expense or ledger transaction. A distinct same-side reference is evidence for a separate movement. Review unresolved ambiguity.
8. **Posting.** The rejected card receiver aborts the whole commit. Earlier inserts remain invisible after rollback. Verify original balances, absent transaction links and a batch still available for review.
9. **Queues.** Enqueue can succeed while its reply is lost. Fallback and delivery can both parse. Only RAW_UPLOADED may publish under the batch lock. The confirmed commit changes balances.
10. **React.** Clear the old projection and acknowledgment when the decision changes. A new review gets a new request key. An unchanged retry after a lost response reuses the original key.
11. **Testing.** Retain source positions and occurrence fingerprints, check historical formats, verify the number of genuine movements and compare balances after replay. Independent bank references or human confirmation may be required when separate exports contain indistinguishable observations.
12. **Design.** A strong answer names the observed bottleneck, proposes one targeted change and describes a test that preserves correctness. For example, measure lock duration, batch inserts inside one transaction, then rerun concurrent replay and rollback tests.

## Final checkpoint and handoff

**Explain the opening puzzle.** The bank recorded five debits. Three were spending. Line 4 moved funds between owned accounts. Line 6 settled debt from purchases recorded earlier. The direction was correct in all five cases. The original error was treating direction as a final business classification.

**Capstone.** Draw the path of INT-5521 twice, first with checking imported before savings, then in reverse order. Mark the authenticated owner, source account, payer, receiver, batch IDs, staged row IDs, ledger ID and retry keys. Add a network failure immediately after commit. Explain why the final account balances should agree in both sequences. Then introduce a second genuine transfer and defend how you would avoid dropping it.

**Progress record.** D1–D12 are available together for independent study. The learner's capstone is pending. The [implementation record](phase-3-1-learning.md) contains the local setup and earlier verification. No Phase 3.2 implementation is included.

**Bridge to the next session.** The coffee purchase on line 3 introduces a new identity question. Two distinct purchases may refer to the same merchant. A merchant merge should preserve both purchases and every account balance. That distinction is the starting point for [Phase 3.2](phase-3-data-engineering-ai.md#milestone-32--match-merchants-and-review-uncertain-results).
