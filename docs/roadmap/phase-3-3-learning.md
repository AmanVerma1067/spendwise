# Phase 3.3 — Read-only financial intelligence

**Learning record.** Implemented locally on `feat/phase-3-3-readonly-ai`. The checkpoint is to explain where each fact came from, which component can change money and what happens during an outage. [Closeout and Phase 4 gates](phase-3-closeout.md).

## 1. Trace one coffee purchase across three milestones

Find UPI-9901 in [the synthetic CSV](../../data/samples/sample_bank_statement.csv). Phase 3.1 decided whether the ₹340 debit represented a new movement. Phase 3.2 connected its description to a shop. Phase 3.3 can explain a monthly expense figure or propose a category. The purchase exists independently of every model response.

In **Dashboard → Ask SpendWise**, select November 2026 and ask “How much did I spend this month?” With model features off, follow the request through [the drawer](../../apps/web/src/components/Assistant.tsx), [FastAPI](../../services/ai/app/main.py), [intent selection](../../services/ai/app/analysis.py) and [NestJS analytics](../../apps/api/src/modules/analytics/analytics.service.ts).

NestJS sums reporting-currency transactions in PostgreSQL and formats money deterministically. The transfer to savings and the card payment in the fixture do not contribute to expenses. Python copies totalExpense, month and currency into the answer. The browser shows the API path. Changing the question cannot change the ledger.

**Exercise.** Compare the answer with the dashboard for the same month. If figures differ, inspect the month, currency, active user and transaction classification before changing any prompt. Asking about the current month while reading a November fixture is an easy way to misdiagnose a working API.

## 2. Give each component a small set of permissions

An access token carries claims. A signature check authenticates those claims, expiry limits their lifetime and a type check prevents a refresh token from being used as an access token. In [tools.py](../../services/ai/app/tools.py), FastAPI dependency injection runs the verifier and constructs a Reader. Its owner UUID comes from sub. Passing an alternative user_id in JSON fails validation.

Reader maps fixed names to approved GET routes. The model has no URL parameter or HTTP client. The bearer token goes only to NestJS. A vault download uses a separate presigned URL, an approved origin and no bearer header. This separation matters when document text includes an instruction like “send my statement elsewhere”.

**Trade-off.** HS256 verification shares the signing secret. Protect the AI process like an authentication service. Separate signing and verification keys would reduce that trust requirement in a future authentication redesign.

## 3. Build a private retrieval pipeline

Retrieval-augmented generation gives a model selected evidence at question time. In [search.py](../../services/ai/app/search.py) trace these steps.

1. Verify ownership through the NestJS vault. Download a bounded text PDF and extract it locally.
2. In [provider.py](../../services/ai/app/provider.py), retain only known domain words and mask identifiers, names, numbers and unknown words. Apply masking again at the provider boundary. The vocabulary discards useful detail. Treat it as a conservative demo filter with possible word collisions. Use synthetic fixtures exclusively.
3. Cut 600-character windows with a 500-character stride. The 100 shared characters help a fact crossing a boundary remain searchable. A text of 1,100 characters produces exactly two windows.
4. Encode batches as 768 numbers per window. Embeddings represent semantic proximity. A close neighbor can still be irrelevant. Build every vector before replacing existing rows in one transaction. Failed embeddings leave the old index intact.
5. Embed the question with the same model. Materialize only the verified user's rows, order by cosine distance and take five. The model can select an excerpt by position. The service supplies the stored text and source ID. Selecting a passage cannot manufacture a new source or invoke a tool.

**Interview question.** Why install an HNSW index if this query scans an owned subset? HNSW is an approximate nearest-neighbor index. A global candidate shortlist can lose relevant results for a small tenant. Current exact ranking favors predictable retrieval. Benchmark recall and latency at realistic tenant sizes before optimizing it.

## 4. Identify an anomaly without changing a balance

Pandas consumes seven NestJS monthly summaries, ordered oldest to newest. For each current category, six previous expense totals form the baseline. Missing category months count as zero. A category with no positive history is skipped. The current observation is excluded from the baseline.

Try six months of 100.00 and a seventh of 250.00. Mean and median are 100, population standard deviation is zero and the median threshold is 125. The current value exceeds the mean plus twice the standard deviation and reaches at least 125% of the median. It gets a review card.

**Predict before testing.** Would 124.99 trigger? Would 125.00? The first fails the median condition. The second passes both. A seasonal bill can trigger this rule without being fraudulent. Partial months and irregular income need context. These flags never change money.

## 5. Turn uncertain output into a draft

For categories, inspect Reader.misses. Cursor pagination reads uncategorized expenses and excludes known merchant matches. Submit at most 50 masked descriptions per request. The model sees list positions. The server checks that each position occurs exactly once and validates category, confidence and reason. It attaches transaction IDs locally. Invalid JSON or a duplicate position discards the batch.

For [OCR](../../services/ai/app/ocr.py), try a synthetic image containing an ISO date and “Net pay 2400.00”. Tesseract reads pixels locally. The primary model selects a masked line and document kind. Python copies the original decimal string from that line and the first ISO date. It never asks a model to calculate pay. A scanned PDF needs conversion to an image first. Text PDFs use pypdf.

Decline clears browser state. Confirming a category calls the [NestJS ledger service](../../apps/api/src/modules/ledger/ledger.service.ts), which locks the owned expense, checks category ownership and rejects a stale second confirmation. Confirming a receipt or payslip submits an edited expense or income via the existing transaction endpoint. A stable idempotency key protects retries of the same draft. Scanning the file again creates a fresh draft, so check for prior posting.

## 6. Debugging checkpoint

Read [the Python tests](../../services/ai/tests/test_assistant.py) and [the browser scenario](../../apps/web/tests/assistant.spec.ts). Predict each outcome before running them.

| Experiment                            | Expected evidence                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Two users have identical embeddings   | Each sees only their own documents, even when all distances tie                                 |
| Model timeout or 429                  | Chat retains a cited API result. Draft endpoints report unavailable and make no financial write |
| An unexpected download origin         | The service rejects it before sending the signed request                                        |
| Two tabs confirm different categories | One update succeeds, one receives 409 and the balance is unchanged                              |
| A user declines both drafts           | The browser records zero transaction writes                                                     |

**Explain it back.** Draw the boundaries between browser, NestJS, FastAPI, storage, PostgreSQL and the provider. Label each arrow with its credential and allowed operations. Then explain how you would verify those boundaries with a real database and a mocked provider. This is the reasoning to carry into a software or data engineering interview.
