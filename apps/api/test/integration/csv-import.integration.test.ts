/**
 * Real PostgreSQL integration tests for CsvImportService.commitCsv (Phase 0.1 + Audit 02).
 *
 * Usage:
 *   TEST_DATABASE_URL="postgresql://sw_test@localhost/spendwise_test?host=/path/to/sock" \
 *     pnpm --filter @spendwise/api test:integration
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  AccountType,
  AccountWallTag,
  TransactionType,
  type CsvImportRowDecisionDto,
} from '@spendwise/shared';
import type { Pool } from 'pg';
import { AnalyticsService } from '../../src/modules/analytics/analytics.service';
import { CsvImportService } from '../../src/modules/documents/csv-import.service';
import {
  attachRejectionGuard,
  cleanupSyntheticUsers,
  createIsolatedDatabaseService,
  openVerifiedObserverPool,
  requireLocalTestDatabaseUrl,
  waitForLockWaiters,
} from './test-db.helper';

const SAME_FILE_DUPLICATE_CSV = [
  'txn_date,description,reference_no,debit_amount,credit_amount,currency',
  '2026-11-01,Tea,T1,10.00,,INR',
  '2026-11-01,Tea,T1,10.00,,INR',
].join('\n');

const DISTINCT_REFS_CSV = [
  'txn_date,description,reference_no,debit_amount,credit_amount,currency',
  '2026-11-01,Tea,T1,10.00,,INR',
  '2026-11-01,Tea,T2,10.00,,INR',
].join('\n');

const SINGLE_ROW_CSV = [
  'txn_date,description,reference_no,debit_amount,credit_amount,currency',
  '2026-11-01,Tea,T1,10.00,,INR',
].join('\n');

interface ObservedLedgerState {
  rowCount: number;
  amounts: string[];
  balance: string;
}

async function readLedgerState(
  observerPool: Pool,
  userId: string,
  accountId: string,
): Promise<ObservedLedgerState> {
  const txRes = await observerPool.query<{ amount: string }>(
    `SELECT amount::text AS amount
       FROM transactions
      WHERE user_id = $1 AND account_id = $2
      ORDER BY created_at ASC, id ASC`,
    [userId, accountId],
  );
  const accRes = await observerPool.query<{ current_balance: string }>(
    `SELECT current_balance::text AS current_balance
       FROM accounts
      WHERE id = $1 AND user_id = $2`,
    [accountId, userId],
  );
  assert.equal(accRes.rows.length, 1, 'Expected fixture account to exist');

  return {
    rowCount: txRes.rows.length,
    amounts: txRes.rows.map((row) => row.amount),
    balance: accRes.rows[0]!.current_balance,
  };
}

async function commitWithDefaults(
  service: CsvImportService,
  userId: string,
  accountId: string,
  csvContent: string,
) {
  const preview = await service.previewCsv(userId, accountId, csvContent);
  const rowDecisions: CsvImportRowDecisionDto[] = preview.validRows
    .filter((r) => !r.isDuplicate)
    .map((r) => ({
      rowNumber: r.rowNumber,
      transactionType: r.direction === 'CREDIT' ? TransactionType.INCOME : TransactionType.EXPENSE,
    }));
  return service.commitCsv(userId, accountId, csvContent, undefined, {
    previewDigest: preview.previewDigest,
    rowDecisions,
  });
}

describe('CsvImportService.commitCsv PostgreSQL integration', () => {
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

  async function seedOwnerAndCheckingAccount(
    openingBalance = '100.00',
  ): Promise<{ userId: string; accountId: string }> {
    const userId = randomUUID();
    const accountId = randomUUID();
    const email = `csv-test-${userId}@spendwise.local`;

    await observerPool.query(
      `INSERT INTO users (id, email, display_name, password_hash, default_currency)
       VALUES ($1, $2, 'Synthetic CSV Test User', 'not-used-in-service-test', 'INR')`,
      [userId, email],
    );
    createdUserIds.push(userId);

    await observerPool.query(
      `INSERT INTO accounts (id, user_id, name, account_type, wall_tag, currency, current_balance)
       VALUES ($1, $2, 'Synthetic Checking', 'BANK_CHECKING', 'INCOME_BILLS', 'INR', $3::numeric(18,2))`,
      [accountId, userId, openingBalance],
    );

    return { userId, accountId };
  }

  it('imports in-file duplicate reference only once, matches balance, and replays cleanly', async () => {
    const { userId, accountId } = await seedOwnerAndCheckingAccount('100.00');
    const databaseService = createIsolatedDatabaseService(
      testDbUrl,
      `sw_csv_dup_${randomUUID().slice(0, 8)}`,
    );
    const csvImportService = new CsvImportService(databaseService);

    try {
      const firstResult = await commitWithDefaults(
        csvImportService,
        userId,
        accountId,
        SAME_FILE_DUPLICATE_CSV,
      );
      const afterFirst = await readLedgerState(observerPool, userId, accountId);

      const replayResult = await commitWithDefaults(
        csvImportService,
        userId,
        accountId,
        SAME_FILE_DUPLICATE_CSV,
      );
      const afterReplay = await readLedgerState(observerPool, userId, accountId);

      const diag = `Observed state: ${JSON.stringify({
        firstResult,
        afterFirst,
        replayResult,
        afterReplay,
      })}`;

      const mismatches: string[] = [];
      if (afterFirst.rowCount !== 1)
        mismatches.push(`afterFirst.rowCount expected 1, got ${afterFirst.rowCount}`);
      if (afterFirst.amounts.length !== 1 || afterFirst.amounts[0] !== '10.00')
        mismatches.push(
          `afterFirst.amounts expected ["10.00"], got ${JSON.stringify(afterFirst.amounts)}`,
        );
      if (firstResult.importedCount !== 1)
        mismatches.push(`firstResult.importedCount expected 1, got ${firstResult.importedCount}`);
      if (firstResult.skippedDuplicateCount !== 1)
        mismatches.push(
          `firstResult.skippedDuplicateCount expected 1, got ${firstResult.skippedDuplicateCount}`,
        );
      if (firstResult.rejectedCount !== 0)
        mismatches.push(`firstResult.rejectedCount expected 0, got ${firstResult.rejectedCount}`);
      if (afterFirst.balance !== '90.00')
        mismatches.push(`afterFirst.balance expected "90.00", got "${afterFirst.balance}"`);
      if (afterReplay.rowCount !== 1)
        mismatches.push(`afterReplay.rowCount expected 1, got ${afterReplay.rowCount}`);
      if (replayResult.importedCount !== 0)
        mismatches.push(`replayResult.importedCount expected 0, got ${replayResult.importedCount}`);
      if (replayResult.skippedDuplicateCount !== 2)
        mismatches.push(
          `replayResult.skippedDuplicateCount expected 2, got ${replayResult.skippedDuplicateCount}`,
        );
      if (replayResult.rejectedCount !== 0)
        mismatches.push(`replayResult.rejectedCount expected 0, got ${replayResult.rejectedCount}`);
      if (JSON.stringify(afterReplay.amounts) !== JSON.stringify(['10.00']))
        mismatches.push(
          `afterReplay.amounts expected ["10.00"], got ${JSON.stringify(afterReplay.amounts)}`,
        );
      if (afterReplay.balance !== '90.00')
        mismatches.push(`afterReplay.balance expected "90.00", got "${afterReplay.balance}"`);

      assert.equal(mismatches.length, 0, `${mismatches.join('; ')} | ${diag}`);
    } finally {
      await databaseService.onModuleDestroy();
    }
  });

  it('control: imports two distinct references with equal amounts and debits balance twice', async () => {
    const { userId, accountId } = await seedOwnerAndCheckingAccount('100.00');
    const databaseService = createIsolatedDatabaseService(
      testDbUrl,
      `sw_csv_ctrl_${randomUUID().slice(0, 8)}`,
    );
    const csvImportService = new CsvImportService(databaseService);

    try {
      const result = await commitWithDefaults(
        csvImportService,
        userId,
        accountId,
        DISTINCT_REFS_CSV,
      );
      const afterCommit = await readLedgerState(observerPool, userId, accountId);
      const diag = `Observed state: ${JSON.stringify({ result, afterCommit })}`;

      assert.equal(afterCommit.rowCount, 2, diag);
      assert.deepEqual(afterCommit.amounts, ['10.00', '10.00'], diag);
      assert.equal(result.importedCount, 2, diag);
      assert.equal(result.skippedDuplicateCount, 0, diag);
      assert.equal(result.rejectedCount, 0, diag);
      assert.equal(afterCommit.balance, '80.00', diag);
    } finally {
      await databaseService.onModuleDestroy();
    }
  });

  it('concurrent single-row commits accept exactly one row and debit balance once', async () => {
    const { userId, accountId } = await seedOwnerAndCheckingAccount('100.00');
    const runTag = randomUUID().slice(0, 8);
    const appA = `sw_csv_w1_${runTag}`;
    const appB = `sw_csv_w2_${runTag}`;

    const dbA = createIsolatedDatabaseService(testDbUrl, appA);
    const dbB = createIsolatedDatabaseService(testDbUrl, appB);
    const writerA = new CsvImportService(dbA);
    const writerB = new CsvImportService(dbB);
    const lockClient = await observerPool.connect();

    let lockHeld = false;
    let pA: Promise<Awaited<ReturnType<CsvImportService['commitCsv']>>> | undefined;
    let pB: Promise<Awaited<ReturnType<CsvImportService['commitCsv']>>> | undefined;
    let barrierError: unknown;
    let settledA:
      PromiseSettledResult<Awaited<ReturnType<CsvImportService['commitCsv']>>> | undefined;
    let settledB:
      PromiseSettledResult<Awaited<ReturnType<CsvImportService['commitCsv']>>> | undefined;

    try {
      await lockClient.query('BEGIN');
      lockHeld = true;
      await lockClient.query(`SELECT id FROM accounts WHERE id = $1 AND user_id = $2 FOR UPDATE`, [
        accountId,
        userId,
      ]);

      const singleDigest = CsvImportService.computePreviewDigest(userId, accountId, SINGLE_ROW_CSV);
      const singleDecisions: CsvImportRowDecisionDto[] = [
        { rowNumber: 2, transactionType: TransactionType.EXPENSE },
      ];
      pA = attachRejectionGuard(
        writerA.commitCsv(userId, accountId, SINGLE_ROW_CSV, undefined, {
          previewDigest: singleDigest,
          rowDecisions: singleDecisions,
        }),
      );
      pB = attachRejectionGuard(
        writerB.commitCsv(userId, accountId, SINGLE_ROW_CSV, undefined, {
          previewDigest: singleDigest,
          rowDecisions: singleDecisions,
        }),
      );

      try {
        await waitForLockWaiters(observerPool, [appA, appB], 5000);
      } catch (err) {
        barrierError = err;
      }
    } finally {
      // Always release the blocker BEFORE awaiting writers so writers can terminate promptly.
      if (lockHeld) {
        try {
          await lockClient.query(barrierError ? 'ROLLBACK' : 'COMMIT');
        } catch {
          try {
            await lockClient.query('ROLLBACK');
          } catch {
            // Connection already closed.
          }
        }
        lockHeld = false;
      }
      lockClient.release();

      if (pA && pB) {
        [settledA, settledB] = await Promise.allSettled([pA, pB]);
      } else if (pA) {
        [settledA] = await Promise.allSettled([pA]);
      } else if (pB) {
        [settledB] = await Promise.allSettled([pB]);
      }

      await Promise.allSettled([dbA.onModuleDestroy(), dbB.onModuleDestroy()]);
    }

    if (barrierError) {
      const writerInfo = {
        writerA:
          settledA?.status === 'rejected'
            ? String((settledA.reason as Error)?.message ?? settledA.reason)
            : settledA?.status,
        writerB:
          settledB?.status === 'rejected'
            ? String((settledB.reason as Error)?.message ?? settledB.reason)
            : settledB?.status,
      };
      throw new Error(
        `Barrier failed: ${(barrierError as Error).message} | writers=${JSON.stringify(writerInfo)}`,
        { cause: barrierError },
      );
    }

    assert.equal(
      settledA?.status,
      'fulfilled',
      `Writer A failed: ${settledA?.status === 'rejected' ? String(settledA.reason) : 'missing'}`,
    );
    assert.equal(
      settledB?.status,
      'fulfilled',
      `Writer B failed: ${settledB?.status === 'rejected' ? String(settledB.reason) : 'missing'}`,
    );

    const resA = settledA.value;
    const resB = settledB.value;
    const finalState = await readLedgerState(observerPool, userId, accountId);

    const totalImported = resA.importedCount + resB.importedCount;
    const totalSkipped = resA.skippedDuplicateCount + resB.skippedDuplicateCount;
    const totalRejected = resA.rejectedCount + resB.rejectedCount;

    const diag = `Observed state: ${JSON.stringify({
      resA,
      resB,
      totalImported,
      totalSkipped,
      totalRejected,
      finalState,
    })}`;

    const mismatches: string[] = [];
    if (totalImported !== 1) mismatches.push(`totalImported expected 1, got ${totalImported}`);
    if (totalSkipped !== 1) mismatches.push(`totalSkipped expected 1, got ${totalSkipped}`);
    if (totalRejected !== 0) mismatches.push(`totalRejected expected 0, got ${totalRejected}`);
    if (finalState.rowCount !== 1)
      mismatches.push(`finalState.rowCount expected 1, got ${finalState.rowCount}`);
    if (finalState.amounts.length !== 1 || finalState.amounts[0] !== '10.00')
      mismatches.push(
        `finalState.amounts expected ["10.00"], got ${JSON.stringify(finalState.amounts)}`,
      );
    if (finalState.balance !== '90.00')
      mismatches.push(`finalState.balance expected "90.00", got "${finalState.balance}"`);

    assert.equal(mismatches.length, 0, `${mismatches.join('; ')} | ${diag}`);
  });

  it('handles overlapping files, mixed income/expense, rejected rows, and exact cents', async () => {
    const { userId, accountId } = await seedOwnerAndCheckingAccount('100.00');
    const databaseService = createIsolatedDatabaseService(
      testDbUrl,
      `sw_csv_ovlp_${randomUUID().slice(0, 8)}`,
    );
    const csvImportService = new CsvImportService(databaseService);

    try {
      const file1 = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-01,Coffee,R1,10.01,,INR',
        '2026-11-02,Refund,R2,,5.02,INR',
        'BAD_DATE,Malformed,R_BAD,abc,,INR',
      ].join('\n');
      const r1 = await commitWithDefaults(csvImportService, userId, accountId, file1);
      const s1 = await readLedgerState(observerPool, userId, accountId);
      assert.deepEqual(r1, { importedCount: 2, skippedDuplicateCount: 0, rejectedCount: 1 });
      assert.equal(s1.rowCount, 2);
      assert.equal(s1.balance, '95.01');

      const file2 = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-02,Refund,R2,,5.02,INR',
        '2026-11-03,ExactBig,R3,0.01,,INR',
      ].join('\n');
      const r2 = await commitWithDefaults(csvImportService, userId, accountId, file2);
      const s2 = await readLedgerState(observerPool, userId, accountId);
      assert.deepEqual(r2, { importedCount: 1, skippedDuplicateCount: 1, rejectedCount: 0 });
      assert.equal(s2.rowCount, 3);
      assert.equal(s2.balance, '95.00');

      const beforeNoop = await observerPool.query<{ updated_at: string }>(
        `SELECT updated_at::text AS updated_at FROM accounts WHERE id = $1`,
        [accountId],
      );
      const r3 = await commitWithDefaults(csvImportService, userId, accountId, file2);
      const afterNoop = await observerPool.query<{ updated_at: string }>(
        `SELECT updated_at::text AS updated_at FROM accounts WHERE id = $1`,
        [accountId],
      );
      assert.deepEqual(r3, { importedCount: 0, skippedDuplicateCount: 2, rejectedCount: 0 });
      assert.equal(afterNoop.rows[0]!.updated_at, beforeNoop.rows[0]!.updated_at);
    } finally {
      await databaseService.onModuleDestroy();
    }
  });

  it('rejects archived accounts and foreign users without writing rows or altering balances', async () => {
    const owner = await seedOwnerAndCheckingAccount('100.00');
    const foreign = await seedOwnerAndCheckingAccount('50.00');
    await observerPool.query(`UPDATE accounts SET is_archived = true WHERE id = $1`, [
      owner.accountId,
    ]);

    const databaseService = createIsolatedDatabaseService(
      testDbUrl,
      `sw_csv_auth_${randomUUID().slice(0, 8)}`,
    );
    const csvImportService = new CsvImportService(databaseService);

    try {
      await assert.rejects(
        () =>
          csvImportService.commitCsv(owner.userId, owner.accountId, SINGLE_ROW_CSV, undefined, {
            previewDigest: CsvImportService.computePreviewDigest(
              owner.userId,
              owner.accountId,
              SINGLE_ROW_CSV,
            ),
            rowDecisions: [{ rowNumber: 2, transactionType: TransactionType.EXPENSE }],
          }),
        BadRequestException,
      );
      await assert.rejects(
        () =>
          csvImportService.commitCsv(foreign.userId, owner.accountId, SINGLE_ROW_CSV, undefined, {
            previewDigest: CsvImportService.computePreviewDigest(
              foreign.userId,
              owner.accountId,
              SINGLE_ROW_CSV,
            ),
            rowDecisions: [{ rowNumber: 2, transactionType: TransactionType.EXPENSE }],
          }),
        NotFoundException,
      );
      const ownerState = await readLedgerState(observerPool, owner.userId, owner.accountId);
      assert.equal(ownerState.rowCount, 0);
      assert.equal(ownerState.balance, '100.00');
    } finally {
      await databaseService.onModuleDestroy();
    }
  });

  it('keeps independent tenants isolated when uploading identical CSV content', async () => {
    const tenantA = await seedOwnerAndCheckingAccount('100.00');
    const tenantB = await seedOwnerAndCheckingAccount('200.00');
    const databaseService = createIsolatedDatabaseService(
      testDbUrl,
      `sw_csv_ten_${randomUUID().slice(0, 8)}`,
    );
    const csvImportService = new CsvImportService(databaseService);

    try {
      const resA = await commitWithDefaults(
        csvImportService,
        tenantA.userId,
        tenantA.accountId,
        SINGLE_ROW_CSV,
      );
      const resB = await commitWithDefaults(
        csvImportService,
        tenantB.userId,
        tenantB.accountId,
        SINGLE_ROW_CSV,
      );
      assert.equal(resA.importedCount, 1);
      assert.equal(resB.importedCount, 1);
      assert.equal(
        (await readLedgerState(observerPool, tenantA.userId, tenantA.accountId)).balance,
        '90.00',
      );
      assert.equal(
        (await readLedgerState(observerPool, tenantB.userId, tenantB.accountId)).balance,
        '190.00',
      );
    } finally {
      await databaseService.onModuleDestroy();
    }
  });

  it('rolls back inserted rows atomically if balance update fails after insert', async () => {
    const { userId, accountId } = await seedOwnerAndCheckingAccount('100.00');
    const databaseService = createIsolatedDatabaseService(
      testDbUrl,
      `sw_csv_rb_${randomUUID().slice(0, 8)}`,
    );

    const originalTx = databaseService.db.transaction.bind(databaseService.db);
    (databaseService.db as { transaction: typeof databaseService.db.transaction }).transaction =
      (async (
        callback: Parameters<typeof originalTx>[0],
        config?: Parameters<typeof originalTx>[1],
      ) => {
        return originalTx(async (tx) => {
          const originalUpdate = tx.update.bind(tx);
          (tx as { update: typeof tx.update }).update = (() => {
            throw new Error('simulated failure after insert');
          }) as typeof tx.update;
          try {
            return await callback(tx);
          } finally {
            (tx as { update: typeof tx.update }).update = originalUpdate;
          }
        }, config);
      }) as typeof databaseService.db.transaction;

    const csvImportService = new CsvImportService(databaseService);
    try {
      await assert.rejects(
        () => commitWithDefaults(csvImportService, userId, accountId, SINGLE_ROW_CSV),
        /simulated failure after insert/,
      );
      const state = await readLedgerState(observerPool, userId, accountId);
      assert.equal(state.rowCount, 0);
      assert.equal(state.balance, '100.00');
    } finally {
      await databaseService.onModuleDestroy();
    }
  });

  it('commits reviewed sample_bank_statement.csv with transfer & card settlement -> 3680.50 expenses and rejects stale previewDigest', async () => {
    const { userId, accountId: checkingId } = await seedOwnerAndCheckingAccount('20000.00');
    const savingsId = randomUUID();
    const cardId = randomUUID();
    await observerPool.query(
      `INSERT INTO accounts (id, user_id, name, account_type, wall_tag, currency, current_balance)
       VALUES
         ($1, $3, 'Shield Savings', 'BANK_SAVINGS', 'EMERGENCY_SHIELD', 'INR', 5000.00),
         ($2, $3, 'Primary Card', 'CREDIT_CARD_UNSECURED', 'CREDIT_LIABILITY', 'INR', -8450.00)`,
      [savingsId, cardId, userId],
    );

    const csvPath = resolve(__dirname, '../../../../../data/samples/sample_bank_statement.csv');
    const sampleCsv = readFileSync(csvPath, 'utf8');

    const dbSvc = createIsolatedDatabaseService(
      testDbUrl,
      `sw_csv_rev_${randomUUID().slice(0, 8)}`,
    );
    const csvSvc = new CsvImportService(dbSvc);

    try {
      const preview = await csvSvc.previewCsv(userId, checkingId, sampleCsv);
      assert.equal(preview.validRows.length, 6);
      assert.equal(preview.rejectedRows.length, 1);
      assert.ok(preview.previewDigest);

      // Stale preview digest (e.g. from another account or edited file) must fail with 409
      await assert.rejects(
        () =>
          csvSvc.commitCsv(userId, savingsId, sampleCsv, undefined, {
            previewDigest: preview.previewDigest,
          }),
        ConflictException,
      );

      const transferRow = preview.validRows.find((r) => r.referenceNo === 'INT-5521')!;
      const cardPayRow = preview.validRows.find((r) => r.referenceNo === 'CC-PAY-771')!;
      const allDecisions: CsvImportRowDecisionDto[] = preview.validRows.map((r) => {
        if (r.rowNumber === transferRow.rowNumber) {
          return {
            rowNumber: r.rowNumber,
            transactionType: TransactionType.TRANSFER,
            counterpartyAccountId: savingsId,
          };
        }
        if (r.rowNumber === cardPayRow.rowNumber) {
          return {
            rowNumber: r.rowNumber,
            transactionType: TransactionType.CREDIT_CARD_PAYMENT,
            counterpartyAccountId: cardId,
          };
        }
        return {
          rowNumber: r.rowNumber,
          transactionType:
            r.direction === 'CREDIT' ? TransactionType.INCOME : TransactionType.EXPENSE,
        };
      });

      const commit = await csvSvc.commitCsv(userId, checkingId, sampleCsv, undefined, {
        previewDigest: preview.previewDigest,
        rowDecisions: allDecisions,
      });
      assert.deepEqual(commit, { importedCount: 6, skippedDuplicateCount: 0, rejectedCount: 1 });

      const expenseSum = await observerPool.query<{ total: string }>(
        `SELECT COALESCE(SUM(amount), 0)::numeric(18,2)::text AS total
           FROM transactions
          WHERE user_id = $1 AND transaction_type = 'EXPENSE'`,
        [userId],
      );
      assert.equal(expenseSum.rows[0]!.total, '3680.50');

      const analytics = new AnalyticsService(dbSvc);
      const summary = await analytics.getMonthlySummary(userId, '2026-11');
      assert.equal(summary.totalIncome, '65000.00');
      assert.equal(summary.totalExpense, '3680.50');
      assert.equal(summary.netSavings, '61319.50');

      const accRows = await observerPool.query<{ name: string; current_balance: string }>(
        `SELECT name, current_balance::text AS current_balance
           FROM accounts WHERE user_id = $1 ORDER BY name ASC`,
        [userId],
      );
      const balMap = new Map(accRows.rows.map((r) => [r.name, r.current_balance]));
      assert.equal(balMap.get('Shield Savings'), '20000.00'); // 5000 + 15000 transfer
      assert.equal(balMap.get('Primary Card'), '0.00'); // -8450 + 8450 settlement
      assert.equal(balMap.get('Synthetic Checking'), '57869.50'); // 20000 + 65000 - 340 - 15000 - 1200 - 8450 - 2140.50
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });
});
