# Phase 1: Core Finance, Deterministic Ledger & Mobile Dashboard

**Goal:** Deliver a usable, cross-device synchronized daily finance tracker answering Questions 1–4 (_How much do I have? How much did I earn/spend? Where is it going? What is coming up?_).

---

## Milestone 1.1: Authentication & Multi-User Isolation

- [x] `[Shared]` `[P0]` Define `RegisterSchema`, `LoginSchema`, `AuthSessionResponse`, and `UserProfileDto` in `packages/shared`.
- [x] `[Backend]` `[P0]` Implement Drizzle tables `users` and `refresh_sessions` and generate initial SQL migration.
- [x] `[Backend]` `[P0]` Build `AuthModule` with `Argon2id` password hashing, short-lived access JWT (`15m`), rotating refresh tokens (`7d`), and session revocation (`POST /api/v1/auth/logout`).
- [x] `[Backend]` `[P0]` Add `JwtAuthGuard`, `@CurrentUser()` decorator, and per-IP auth rate limiting.
- [x] `[Frontend]` `[P0]` Build mobile-first `/login` and `/register` pages with accessible form validation and session token refresh interceptor.

### Milestone 1.1 Definition of Done & Verification Tests

- **DoD:** Users can register, sign in across two browsers/devices, refresh tokens seamlessly, and revoke sessions.
- **Verification Tests:**
  - Unit & Supertest: reject weak passwords (`400`), reject invalid credentials (`401`), verify rotated refresh token invalidates previous token (`401`).
  - Mobile Viewport (`375x812`): forms fit without horizontal overflow and inputs support browser autofill.

---

## Milestone 1.2: Accounts, 3-Account Wall & FD-Backed Collateral

- [x] `[Shared]` `[P0]` Finalize `CreateAccountSchema`, `UpdateAccountSchema`, and `AccountSummaryDto` (separating liquid vs. locked vs. liability vs. invested).
- [x] `[Backend]` `[P0]` Add `accounts` Drizzle schema + constraints (`credit_limit > 0`, `collateral_fd_account_id <> id`) and generate migration.
- [x] `[Backend]` `[P0]` Implement `AccountsModule` (`POST/GET/PATCH/DELETE /api/v1/accounts`) with strict `user_id` ownership checks and nominee flag metadata.
- [x] `[Backend]` `[P0]` Implement deterministic `GET /api/v1/accounts/summary` computing Liquid Cash, Locked Collateral (`COLLATERAL_FD`), Credit Liability, and Net Worth.
- [x] `[Frontend]` `[P0]` Build `/accounts` management UI grouped by 3-Account Wall (`INCOME_BILLS`, `EMERGENCY_SHIELD`, `INVESTMENTS`, plus Credit & Collateral).

### Milestone 1.2 Definition of Done & Verification Tests

- **DoD:** Users can create bank accounts, secured/unsecured credit cards, and FDs; locked collateral FDs are never counted inside Liquid Emergency Cash.
- **Verification Tests:**
  - Supertest ownership test: User B requesting User A's `accountId` receives `404`.
  - Accounting test: User with `15,000` savings + `25,000` `COLLATERAL_FD` reports `15,000` Liquid Cash and `25,000` Locked Collateral.

---

## Milestone 1.3: Deterministic Ledger, Transfers & Credit-Card Settlements

- [x] `[Shared]` `[P0]` Finalize `CreateTransactionSchema`, `TransactionFilterSchema`, and `CursorPage<TransactionDto>`.
- [x] `[Backend]` `[P0]` Add `categories`, `transactions`, and `idempotency_keys` Drizzle tables + `CHECK` constraints + partial unique index on `external_ref_hash`.
- [x] `[Backend]` `[P0]` Implement `LedgerService` inside `db.transaction()` with ascending UUID `SELECT ... FOR UPDATE` row locking and `Idempotency-Key` replay handling.
- [x] `[Backend]` `[P0]` Implement `GET /api/v1/transactions` with keyset cursor pagination `(occurred_at DESC, id DESC)` and filters (account, category, type, date range).
- [x] `[Backend]` `[P1]` Seed default generic starter categories on user registration (customizable/deletable per user).
- [x] `[Frontend]` `[P0]` Wire the mobile Quick-Add FAB (`2–3` tap flow) to `POST /api/v1/transactions` with client-generated `Idempotency-Key`.
- [x] `[Frontend]` `[P0]` Build `/transactions` cursor-paginated timeline with clear badges distinguishing `TRANSFER` and `CREDIT_CARD_PAYMENT` from `EXPENSE`.

### Milestone 1.3 Definition of Done & Verification Tests

- **DoD:** Every balance change is atomic, idempotent, and obeys transfer and credit-card settlement invariants.
- **Verification Tests (Mandatory Accounting Edge Cases):**
  - `TRANSFER` between two owned accounts changes net liquid cash by `0.00` and monthly income/expense by `0.00`.
  - Credit card `EXPENSE` (`1,500`) + subsequent `CREDIT_CARD_PAYMENT` (`1,500`) leaves monthly expense at `1,500` (not `3,000`) and card liability at `0.00`.
  - Concurrent `POST /transactions` requests on the same account preserve exact final balance without lost updates.
  - Duplicate `Idempotency-Key` returns cached response with zero duplicate DB rows; reusing same key with mismatched payload returns `409 Conflict`.

---

## Milestone 1.4: Monthly Cashflow, Budgets & Mobile Safe-to-Spend Dashboard

- [x] `[Shared]` `[P0]` Define `MonthlySummaryDto`, `CategorySpendDto`, and `SafeToSpendDto` contracts.
- [x] `[Backend]` `[P0]` Implement deterministic SQL aggregation endpoint `GET /api/v1/analytics/monthly-summary?month=YYYY-MM` (income, expense, savings rate, category breakdown, budget utilization).
- [x] `[Backend]` `[P0]` Implement `GET /api/v1/analytics/safe-to-spend` using user's liquid checking balance, remaining days in month, and upcoming unpaid essentials.
- [x] `[Frontend]` `[P0]` Replace `/` overview placeholders with live Daily Safe-to-Spend card, Monthly Income vs. Spend summary, Top Categories chart, and PWA offline shell polish.
- [x] `[Frontend]` `[P1]` Add Playwright E2E smoke suite running at `375x812` mobile viewport and `1280x800` desktop viewport.

### Milestone 1.4 Definition of Done & Verification Tests

- **DoD:** Overview page accurately answers Questions 1–4 from live PostgreSQL state and works smoothly on mobile and desktop viewports.
- **Verification Tests:**
  - Integration test verifying `monthly-summary` excludes `TRANSFER` and `CREDIT_CARD_PAYMENT`.
  - Playwright mobile E2E (`375x812`): register -> add checking + credit card -> log expense -> pay card -> verify dashboard totals and zero console errors.
