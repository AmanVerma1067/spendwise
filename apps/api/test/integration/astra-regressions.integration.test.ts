/**
 * Real PostgreSQL integration tests for P0-01 (incoming transfer direction & paired reconciliation),
 * P0-02 (strict CSV review decisions & reference-free duplicates), and P0-03 (collateral FD races).
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AccountType, AccountWallTag, TransactionType } from '@spendwise/shared';
import type { Pool } from 'pg';
import { AccountsService } from '../../src/modules/accounts/accounts.service';
import { AnalyticsService } from '../../src/modules/analytics/analytics.service';
import { sha256Hex } from '../../src/modules/auth/crypto.util';
import { CreditService } from '../../src/modules/credit/credit.service';
import { CsvImportService } from '../../src/modules/documents/csv-import.service';
import { LedgerService } from '../../src/modules/ledger/ledger.service';
import { StrategyService } from '../../src/modules/strategy/strategy.service';
import {
  attachRejectionGuard,
  cleanupSyntheticUsers,
  createIsolatedDatabaseService,
  openVerifiedObserverPool,
  requireLocalTestDatabaseUrl,
  waitForLockWaiters,
} from './test-db.helper';

describe('Astra review regression suite (P0-01, P0-02, P0-03, P1)', () => {
  let testDbUrl = '';
  let observerPool: Pool;
  let closeObserver: () => Promise<void> = async () => undefined;
  const createdUserIds: string[] = [];

  before(async () => {
    testDbUrl = requireLocalTestDatabaseUrl();
    const verified = await openVerifiedObserverPool(testDbUrl, [
      'users',
      'accounts',
      'transactions',
      'recurring_rules',
      'salary_records',
      'idempotency_keys',
    ]);
    observerPool = verified.pool;
    closeObserver = verified.close;
  });

  after(async () => {
    try {
      if (observerPool) {
        await cleanupSyntheticUsers(observerPool, createdUserIds);
      }
    } finally {
      await closeObserver();
    }
  });

  async function seedUser(defaultCurrency = 'INR'): Promise<string> {
    const userId = randomUUID();
    await observerPool.query(
      `INSERT INTO users (id, email, display_name, password_hash, default_currency)
       VALUES ($1, $2, 'Astra Regression User', 'x', $3)`,
      [userId, `astra-${userId}@spendwise.local`, defaultCurrency],
    );
    createdUserIds.push(userId);
    return userId;
  }

  async function seedAccount(
    userId: string,
    name: string,
    accountType: AccountType,
    wallTag: AccountWallTag,
    balance: string,
    currency = 'INR',
    creditLimit: string | null = null,
  ): Promise<string> {
    const id = randomUUID();
    await observerPool.query(
      `INSERT INTO accounts (id, user_id, name, account_type, wall_tag, currency, current_balance, credit_limit)
       VALUES ($1, $2, $3, $4, $5, $6, $7::numeric(18,2), $8::numeric(18,2))`,
      [id, userId, name, accountType, wallTag, currency, balance, creditLimit],
    );
    return id;
  }

  it('P0-01: incoming CREDIT transfer credits receiver & debits sender, paired statements record ONE movement, card-side settlement works', async () => {
    const userId = await seedUser();
    const receiverId = await seedAccount(
      userId,
      'Receiver',
      AccountType.BANK_SAVINGS,
      AccountWallTag.EMERGENCY_SHIELD,
      '100.00',
    );
    const senderId = await seedAccount(
      userId,
      'Sender',
      AccountType.BANK_CHECKING,
      AccountWallTag.INCOME_BILLS,
      '200.00',
    );
    const cardId = await seedAccount(
      userId,
      'Card',
      AccountType.CREDIT_CARD_UNSECURED,
      AccountWallTag.CREDIT_LIABILITY,
      '-50.00',
      'INR',
      '5000.00',
    );

    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_p01_${randomUUID().slice(0, 8)}`);
    const csv = new CsvImportService(dbSvc);

    try {
      // 1. Incoming CREDIT of 10.00 reviewed as TRANSFER on Receiver (100 -> 110) from Sender (200 -> 190)
      const creditCsv = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-05,NEFT FROM CHECKING,REF-T1,,10.00,INR',
      ].join('\n');
      const p1 = await csv.previewCsv(userId, receiverId, creditCsv);
      const c1 = await csv.commitCsv(userId, receiverId, creditCsv, undefined, {
        previewDigest: p1.previewDigest,
        rowDecisions: [
          {
            rowNumber: 2,
            transactionType: TransactionType.TRANSFER,
            counterpartyAccountId: senderId,
          },
        ],
      });
      assert.equal(c1.importedCount, 1);

      // 2. Now import the DEBIT side on Sender statement -> MUST raise 409 listing candidate ID until confirmed
      const debitCsv = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-05,NEFT TO SAVINGS,REF-S1,10.00,,INR',
      ].join('\n');
      const p2 = await csv.previewCsv(userId, senderId, debitCsv);
      assert.equal(p2.validRows[0]?.suggestedMatchTransactionIds?.length, 1);
      const candidateId = p2.validRows[0]!.suggestedMatchTransactionIds![0]!;

      await assert.rejects(
        () =>
          csv.commitCsv(userId, senderId, debitCsv, undefined, {
            previewDigest: p2.previewDigest,
            rowDecisions: [
              {
                rowNumber: 2,
                transactionType: TransactionType.TRANSFER,
                counterpartyAccountId: receiverId,
              },
            ],
          }),
        ConflictException,
      );

      // Confirm explicit matchExistingTransactionId -> 0 new inserts, 1 matched
      const c2 = await csv.commitCsv(userId, senderId, debitCsv, undefined, {
        previewDigest: p2.previewDigest,
        rowDecisions: [
          {
            rowNumber: 2,
            transactionType: TransactionType.TRANSFER,
            counterpartyAccountId: receiverId,
            matchExistingTransactionId: candidateId,
          },
        ],
      });
      assert.equal(c2.importedCount, 0);
      assert.equal(c2.skippedDuplicateCount, 1);

      // 3. Card-side CREDIT settlement of 50.00 from Sender -> Sender 140.00, Card 0.00
      const cardCsv = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-06,PAYMENT RECEIVED,CC-IN-1,,50.00,INR',
      ].join('\n');
      const p3 = await csv.previewCsv(userId, cardId, cardCsv);
      const c3 = await csv.commitCsv(userId, cardId, cardCsv, undefined, {
        previewDigest: p3.previewDigest,
        rowDecisions: [
          {
            rowNumber: 2,
            transactionType: TransactionType.CREDIT_CARD_PAYMENT,
            counterpartyAccountId: senderId,
          },
        ],
      });
      assert.equal(c3.importedCount, 1);

      const balRes = await observerPool.query<{ name: string; bal: string }>(
        `SELECT name, current_balance::text AS bal FROM accounts WHERE user_id = $1`,
        [userId],
      );
      const bals = new Map(balRes.rows.map((r) => [r.name, r.bal]));
      assert.equal(bals.get('Receiver'), '110.00');
      assert.equal(bals.get('Sender'), '140.00');
      assert.equal(bals.get('Card'), '0.00');

      const txCnt = await observerPool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM transactions WHERE user_id = $1`,
        [userId],
      );
      assert.equal(txCnt.rows[0]!.cnt, '2'); // 1 transfer + 1 card payment
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });

  it('P0-02: rejects missing digest, missing/duplicate/unknown/contradictory decisions, and preserves reference-free duplicates for review', async () => {
    const userId = await seedUser();
    const accId = await seedAccount(
      userId,
      'Checking',
      AccountType.BANK_CHECKING,
      AccountWallTag.INCOME_BILLS,
      '100.00',
    );
    const otherId = await seedAccount(
      userId,
      'Other',
      AccountType.BANK_SAVINGS,
      AccountWallTag.EMERGENCY_SHIELD,
      '0.00',
    );
    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_p02_${randomUUID().slice(0, 8)}`);
    const csv = new CsvImportService(dbSvc);

    try {
      const twoCoffees = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-01,Coffee,,10.00,,INR',
        '2026-11-01,Coffee,,10.00,,INR',
      ].join('\n');
      const prev = await csv.previewCsv(userId, accId, twoCoffees);
      assert.equal(prev.validRows.length, 2);
      assert.equal(prev.duplicateCount, 0);
      assert.ok(prev.validRows.every((r) => r.needsReview === true));

      // Missing digest rejected
      await assert.rejects(() => csv.commitCsv(userId, accId, twoCoffees), BadRequestException);
      // Missing decisions rejected
      await assert.rejects(
        () =>
          csv.commitCsv(userId, accId, twoCoffees, undefined, {
            previewDigest: prev.previewDigest,
          }),
        BadRequestException,
      );
      // Duplicate decision for same row rejected
      await assert.rejects(
        () =>
          csv.commitCsv(userId, accId, twoCoffees, undefined, {
            previewDigest: prev.previewDigest,
            rowDecisions: [
              { rowNumber: 2, transactionType: TransactionType.EXPENSE },
              { rowNumber: 2, transactionType: TransactionType.INCOME },
            ],
          }),
        BadRequestException,
      );
      // Unknown row number rejected
      await assert.rejects(
        () =>
          csv.commitCsv(userId, accId, twoCoffees, undefined, {
            previewDigest: prev.previewDigest,
            rowDecisions: [
              { rowNumber: 2, transactionType: TransactionType.EXPENSE },
              { rowNumber: 3, transactionType: TransactionType.EXPENSE },
              { rowNumber: 12, transactionType: TransactionType.EXPENSE },
            ],
          }),
        BadRequestException,
      );
      // Contradictory DEBIT -> INCOME rejected
      await assert.rejects(
        () =>
          csv.commitCsv(userId, accId, twoCoffees, undefined, {
            previewDigest: prev.previewDigest,
            rowDecisions: [
              { rowNumber: 2, transactionType: TransactionType.INCOME },
              { rowNumber: 3, transactionType: TransactionType.EXPENSE },
            ],
          }),
        BadRequestException,
      );
      // Non-linked EXPENSE with counterpartyAccountId rejected
      await assert.rejects(
        () =>
          csv.commitCsv(userId, accId, twoCoffees, undefined, {
            previewDigest: prev.previewDigest,
            rowDecisions: [
              {
                rowNumber: 2,
                transactionType: TransactionType.EXPENSE,
                counterpartyAccountId: otherId,
              },
              { rowNumber: 3, transactionType: TransactionType.EXPENSE },
            ],
          }),
        BadRequestException,
      );

      // Explicit confirmation of BOTH reference-free purchases imports both (100 -> 80)
      const ok = await csv.commitCsv(userId, accId, twoCoffees, undefined, {
        previewDigest: prev.previewDigest,
        rowDecisions: [
          { rowNumber: 2, transactionType: TransactionType.EXPENSE },
          { rowNumber: 3, transactionType: TransactionType.EXPENSE },
        ],
      });
      assert.equal(ok.importedCount, 2);

      // Replay of the exact same file skips both (balance stays 80.00)
      const replayPrev = await csv.previewCsv(userId, accId, twoCoffees);
      assert.equal(replayPrev.duplicateCount, 2);
      const replay = await csv.commitCsv(userId, accId, twoCoffees, undefined, {
        previewDigest: replayPrev.previewDigest,
        rowDecisions: [],
      });
      assert.equal(replay.importedCount, 0);
      assert.equal(replay.skippedDuplicateCount, 2);
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });

  it('P0-03: rejects linking ordinary FD and serializes concurrent secured-card creation vs FD archival', async () => {
    const userId = await seedUser();
    const ordinaryFd = await seedAccount(
      userId,
      'Ordinary FD',
      AccountType.FIXED_DEPOSIT,
      AccountWallTag.EMERGENCY_SHIELD,
      '900.00',
    );
    const collateralFd = await seedAccount(
      userId,
      'Locked FD',
      AccountType.COLLATERAL_FD,
      AccountWallTag.COLLATERAL_LOCKED,
      '1000.00',
    );

    const runTag = randomUUID().slice(0, 8);
    const appA = `sw_col_a_${runTag}`;
    const appB = `sw_col_b_${runTag}`;
    const dbA = createIsolatedDatabaseService(testDbUrl, appA);
    const dbB = createIsolatedDatabaseService(testDbUrl, appB);
    const accountsA = new AccountsService(dbA);
    const accountsB = new AccountsService(dbB);
    const lockClient = await observerPool.connect();
    let lockHeld = false;
    let pCreate: Promise<unknown> | undefined;
    let pArchive: Promise<unknown> | undefined;
    let settled: PromiseSettledResult<unknown>[] = [];

    try {
      // Linking ordinary FD tagged EMERGENCY_SHIELD must fail loudly
      await assert.rejects(
        () =>
          accountsA.create(userId, {
            name: 'Bad Secured Card',
            accountType: AccountType.CREDIT_CARD_FD_BACKED,
            wallTag: AccountWallTag.CREDIT_LIABILITY,
            currency: 'INR',
            openingBalance: '0.00',
            creditLimit: '900.00',
            collateralFdAccountId: ordinaryFd,
            nomineeAdded: false,
          }),
        BadRequestException,
      );

      // Hold FOR UPDATE on collateralFd, queue both create & archive, release lock
      await lockClient.query('BEGIN');
      lockHeld = true;
      await lockClient.query(`SELECT id FROM accounts WHERE id = $1 FOR UPDATE`, [collateralFd]);

      pCreate = attachRejectionGuard(
        accountsA.create(userId, {
          name: 'Secured Card',
          accountType: AccountType.CREDIT_CARD_FD_BACKED,
          wallTag: AccountWallTag.CREDIT_LIABILITY,
          currency: 'INR',
          openingBalance: '0.00',
          creditLimit: '1000.00',
          collateralFdAccountId: collateralFd,
          nomineeAdded: false,
        }),
      );
      pArchive = attachRejectionGuard(accountsB.archive(userId, collateralFd));

      await waitForLockWaiters(observerPool, [appA, appB], 5000);
      await lockClient.query('COMMIT');
      lockHeld = false;

      settled = await Promise.allSettled([pCreate, pArchive]);
      const statuses = settled.map((s) => s.status).sort();
      // Exactly one succeeds and the other is cleanly rejected — never both!
      assert.deepEqual(statuses, ['fulfilled', 'rejected']);

      const badState = await observerPool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
           FROM accounts card
           JOIN accounts fd ON fd.id = card.collateral_fd_account_id
          WHERE card.user_id = $1 AND card.is_archived = false AND fd.is_archived = true`,
        [userId],
      );
      assert.equal(badState.rows[0]!.cnt, '0');
    } finally {
      if (lockHeld) {
        try {
          await lockClient.query('ROLLBACK');
        } catch {
          // ignore
        }
      }
      lockClient.release();
      if (pCreate && pArchive && settled.length === 0) {
        await Promise.allSettled([pCreate, pArchive]);
      }
      await Promise.allSettled([dbA.onModuleDestroy(), dbB.onModuleDestroy()]);
    }
  });

  it('P1: isolates strategy currency, excludes future salaries, handles huge SQL sums, and reserves checking-only obligations', async () => {
    const userId = await seedUser('INR');
    const checkingId = await seedAccount(
      userId,
      'Checking',
      AccountType.BANK_CHECKING,
      AccountWallTag.INCOME_BILLS,
      '200.00',
      'INR',
    );
    const emergencyId = await seedAccount(
      userId,
      'Emergency INR',
      AccountType.BANK_SAVINGS,
      AccountWallTag.EMERGENCY_SHIELD,
      '900.00',
      'INR',
    );
    await seedAccount(
      userId,
      'Emergency USD',
      AccountType.BANK_SAVINGS,
      AccountWallTag.EMERGENCY_SHIELD,
      '50.00',
      'USD',
    );

    // Future salary (2099-01-01) must NOT inflate CreditService guaranteed income
    await observerPool.query(
      `INSERT INTO salary_records (user_id, pay_month, gross_pay, net_credited, conditional_bonus)
       VALUES ($1, '2099-01-01', 100000.00, 90000.00, 0.00)`,
      [userId],
    );

    // Recurring expense funded from EMERGENCY_SHIELD must NOT reduce checking Safe-to-Spend
    await observerPool.query(
      `INSERT INTO recurring_rules (user_id, account_id, title, transaction_type, amount, currency, cadence, next_due_at, is_active)
       VALUES ($1, $2, 'Shield Expense', 'EXPENSE', 50.00, 'INR', 'MONTHLY', '2026-12-28T00:00:00Z', true)`,
      [userId, emergencyId],
    );

    // Two 6e15 INR income rows in the same month must NOT overflow SQL SUM
    await observerPool.query(
      `INSERT INTO transactions (user_id, account_id, transaction_type, amount, currency, occurred_at)
       VALUES
         ($1, $2, 'INCOME', 6000000000000000.00, 'INR', '2026-10-10T00:00:00Z'),
         ($1, $3, 'INCOME', 6000000000000000.00, 'INR', '2026-10-11T00:00:00Z')`,
      [userId, checkingId, emergencyId],
    );

    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_p1_${randomUUID().slice(0, 8)}`);
    try {
      const strategy = new StrategyService(dbSvc);
      const overview = await strategy.getOverview(userId);
      assert.equal(overview.bucketProgress.bucket1Current, '900.00'); // USD 50 excluded

      const credit = new CreditService(dbSvc, new LedgerService(dbSvc));
      const creditHealth = await credit.getCreditHealth(userId, new Date('2026-12-27T00:00:00Z'));
      assert.equal(creditHealth.monthlyGuaranteedIncome, '0.00'); // 2099 salary excluded

      const analytics = new AnalyticsService(dbSvc);
      const safe = await analytics.getSafeToSpend(userId, new Date('2026-12-27T00:00:00Z'));
      // 5 days remaining (27..31), checking 200.00 -> 40.00/day (50.00 from emergency NOT deducted)
      assert.equal(safe.dailySafeToSpend, '40.00');

      const octSummary = await analytics.getMonthlySummary(userId, '2026-10');
      assert.equal(octSummary.totalIncome, '12000000000000000.00');
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });

  it('keeps two genuine same-payer same-day transfers with distinct references (PAY1 & PAY2 -> 80/20)', async () => {
    const userId = await seedUser();
    const senderId = await seedAccount(
      userId,
      'Sender',
      AccountType.BANK_CHECKING,
      AccountWallTag.INCOME_BILLS,
      '100.00',
    );
    const receiverId = await seedAccount(
      userId,
      'Receiver',
      AccountType.BANK_SAVINGS,
      AccountWallTag.EMERGENCY_SHIELD,
      '0.00',
    );

    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_pay2_${randomUUID().slice(0, 8)}`);
    const csv = new CsvImportService(dbSvc);

    try {
      const file1 = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-02,Transfer 1,PAY1,10.00,,INR',
      ].join('\n');
      const p1 = await csv.previewCsv(userId, senderId, file1);
      const c1 = await csv.commitCsv(userId, senderId, file1, undefined, {
        previewDigest: p1.previewDigest,
        rowDecisions: [
          {
            rowNumber: 2,
            transactionType: TransactionType.TRANSFER,
            counterpartyAccountId: receiverId,
          },
        ],
      });
      assert.equal(c1.importedCount, 1);

      const file2 = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-02,Transfer 2,PAY2,10.00,,INR',
      ].join('\n');
      const p2 = await csv.previewCsv(userId, senderId, file2);
      assert.equal(p2.validRows[0]?.suggestedMatchTransactionIds, undefined);
      const c2 = await csv.commitCsv(userId, senderId, file2, undefined, {
        previewDigest: p2.previewDigest,
        rowDecisions: [
          {
            rowNumber: 2,
            transactionType: TransactionType.TRANSFER,
            counterpartyAccountId: receiverId,
          },
        ],
      });
      assert.equal(c2.importedCount, 1);

      const balRes = await observerPool.query<{ name: string; bal: string }>(
        `SELECT name, current_balance::text AS bal FROM accounts WHERE user_id = $1`,
        [userId],
      );
      const bals = new Map(balRes.rows.map((r) => [r.name, r.bal]));
      assert.equal(bals.get('Sender'), '80.00');
      assert.equal(bals.get('Receiver'), '20.00');
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });

  it('recognizes historical un-suffixed reference-free hash so legacy replay does not double-charge', async () => {
    const userId = await seedUser();
    const accId = await seedAccount(
      userId,
      'Checking',
      AccountType.BANK_CHECKING,
      AccountWallTag.INCOME_BILLS,
      '90.00',
    );
    const legacyHash = sha256Hex(`${accId}|2026-11-02||10.00|EXPENSE|Tea`);
    await observerPool.query(
      `INSERT INTO transactions (user_id, account_id, transaction_type, amount, currency, occurred_at, merchant_raw, external_ref_hash)
       VALUES ($1, $2, 'EXPENSE', 10.00, 'INR', '2026-11-02T00:00:00Z', 'Tea', $3)`,
      [userId, accId, legacyHash],
    );

    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_legf_${randomUUID().slice(0, 8)}`);
    const csv = new CsvImportService(dbSvc);

    try {
      const oneTea = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-02,Tea,,10.00,,INR',
      ].join('\n');
      const p1 = await csv.previewCsv(userId, accId, oneTea);
      assert.equal(p1.duplicateCount, 1);
      const c1 = await csv.commitCsv(userId, accId, oneTea, undefined, {
        previewDigest: p1.previewDigest,
        rowDecisions: [],
      });
      assert.equal(c1.importedCount, 0);
      assert.equal(c1.skippedDuplicateCount, 1);

      const twoTeas = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-02,Tea,,10.00,,INR',
        '2026-11-02,Tea,,10.00,,INR',
      ].join('\n');
      const p2 = await csv.previewCsv(userId, accId, twoTeas);
      assert.equal(p2.duplicateCount, 1);
      assert.equal(p2.validRows[0]?.isDuplicate, true);
      assert.equal(p2.validRows[1]?.isDuplicate, false);
      const c2 = await csv.commitCsv(userId, accId, twoTeas, undefined, {
        previewDigest: p2.previewDigest,
        rowDecisions: [{ rowNumber: 3, transactionType: TransactionType.EXPENSE }],
      });
      assert.equal(c2.importedCount, 1);
      assert.equal(c2.skippedDuplicateCount, 1);

      const bal = await observerPool.query<{ bal: string }>(
        `SELECT current_balance::text AS bal FROM accounts WHERE id = $1`,
        [accId],
      );
      assert.equal(bal.rows[0]!.bal, '80.00'); // 90 - 10 (only the 2nd genuine tea posted!)
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });
});
