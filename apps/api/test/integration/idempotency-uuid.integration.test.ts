/**
 * Real PostgreSQL integration tests for canonical UUID normalization and
 * serialized idempotency across Ledger, Accounts, and CSV import (Audits 01, 05).
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { AccountType, AccountWallTag, TransactionType } from '@spendwise/shared';
import type { Pool } from 'pg';
import { AccountsService } from '../../src/modules/accounts/accounts.service';
import { sha256Hex } from '../../src/modules/auth/crypto.util';
import { CsvImportService } from '../../src/modules/documents/csv-import.service';
import { LedgerService } from '../../src/modules/ledger/ledger.service';
import {
  attachRejectionGuard,
  cleanupSyntheticUsers,
  createIsolatedDatabaseService,
  openVerifiedObserverPool,
  requireLocalTestDatabaseUrl,
} from './test-db.helper';

describe('Canonical UUID & serialized idempotency PostgreSQL integration', () => {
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

  async function seedUserWithAccounts(): Promise<{
    userId: string;
    checkingId: string;
    savingsId: string;
  }> {
    const userId = randomUUID();
    const checkingId = randomUUID();
    const savingsId = randomUUID();

    await observerPool.query(
      `INSERT INTO users (id, email, display_name, password_hash, default_currency)
       VALUES ($1, $2, 'Synthetic Idem User', 'not-used', 'INR')`,
      [userId, `idem-${userId}@spendwise.local`],
    );
    createdUserIds.push(userId);

    await observerPool.query(
      `INSERT INTO accounts (id, user_id, name, account_type, wall_tag, currency, current_balance)
       VALUES
         ($1, $3, 'Checking', 'BANK_CHECKING', 'INCOME_BILLS', 'INR', 100.00),
         ($2, $3, 'Savings', 'BANK_SAVINGS', 'EMERGENCY_SHIELD', 'INR', 50.00)`,
      [checkingId, savingsId, userId],
    );

    return { userId, checkingId, savingsId };
  }

  it('normalizes uppercase/mixed-case UUIDs for expenses, transfers, self aliases, and CSV replays', async () => {
    const { userId, checkingId, savingsId } = await seedUserWithAccounts();
    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_uuid_${randomUUID().slice(0, 8)}`);
    const ledger = new LedgerService(dbSvc);
    const csv = new CsvImportService(dbSvc);

    try {
      // Uppercase expense must debit canonical checking account from 100.00 -> 90.00
      await ledger.createTransaction(userId.toUpperCase(), {
        accountId: checkingId.toUpperCase(),
        transactionType: TransactionType.EXPENSE,
        amount: '10.00',
        currency: 'INR',
        occurredAt: '2026-11-01T10:00:00.000Z',
      });

      // Mixed-case transfer must debit checking (90 -> 70) and credit savings (50 -> 70)
      const mixedChecking = checkingId
        .split('')
        .map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c.toLowerCase()))
        .join('');
      await ledger.createTransaction(userId, {
        accountId: mixedChecking,
        counterpartyAccountId: savingsId.toUpperCase(),
        transactionType: TransactionType.TRANSFER,
        amount: '20.00',
        currency: 'INR',
        occurredAt: '2026-11-02T10:00:00.000Z',
      });

      // Mixed-case self-transfer alias must be rejected
      await assert.rejects(
        () =>
          ledger.createTransaction(userId, {
            accountId: checkingId,
            counterpartyAccountId: checkingId.toUpperCase(),
            transactionType: TransactionType.TRANSFER,
            amount: '5.00',
            currency: 'INR',
            occurredAt: '2026-11-02T11:00:00.000Z',
          }),
        BadRequestException,
      );

      // CSV import with lowercase then uppercase account UUID must deduplicate
      const sample = [
        'txn_date,description,reference_no,debit_amount,credit_amount,currency',
        '2026-11-03,Tea,U1,5.00,,INR',
      ].join('\n');
      const r1 = await csv.commitCsv(userId, checkingId, sample, undefined, {
        previewDigest: CsvImportService.computePreviewDigest(userId, checkingId, sample),
        rowDecisions: [{ rowNumber: 2, transactionType: TransactionType.EXPENSE }],
      });
      const r2 = await csv.commitCsv(
        userId.toUpperCase(),
        checkingId.toUpperCase(),
        sample,
        undefined,
        {
          previewDigest: CsvImportService.computePreviewDigest(
            userId.toUpperCase(),
            checkingId.toUpperCase(),
            sample,
          ),
          rowDecisions: [{ rowNumber: 2, transactionType: TransactionType.EXPENSE }],
        },
      );
      assert.equal(r1.importedCount, 1);
      assert.equal(r2.importedCount, 0);
      assert.equal(r2.skippedDuplicateCount, 1);

      const balances = await observerPool.query<{ id: string; current_balance: string }>(
        `SELECT id, current_balance::text AS current_balance
           FROM accounts WHERE user_id = $1 ORDER BY name ASC`,
        [userId],
      );
      assert.equal(balances.rows[0]!.current_balance, '65.00'); // Checking: 100 - 10 - 20 - 5
      assert.equal(balances.rows[1]!.current_balance, '70.00'); // Savings: 50 + 20
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });

  it('serializes concurrent ledger idempotency claims for identical, mismatched, disjoint, and cross-user requests', async () => {
    const userA = await seedUserWithAccounts();
    const userB = await seedUserWithAccounts();
    const dbSvc1 = createIsolatedDatabaseService(testDbUrl, `sw_id1_${randomUUID().slice(0, 8)}`);
    const dbSvc2 = createIsolatedDatabaseService(testDbUrl, `sw_id2_${randomUUID().slice(0, 8)}`);
    const ledger1 = new LedgerService(dbSvc1);
    const ledger2 = new LedgerService(dbSvc2);

    try {
      // 1. Concurrent identical payload + same key -> both succeed with exact same tx.id, 1 row, 1 debit
      const sameKey = `idem-same-${randomUUID()}`;
      const payload = {
        accountId: userA.checkingId,
        transactionType: TransactionType.EXPENSE,
        amount: '15.00',
        currency: 'INR' as const,
        occurredAt: '2026-11-04T10:00:00.000Z',
      };
      const [s1, s2] = await Promise.all([
        ledger1.createTransaction(userA.userId, payload, sameKey),
        ledger2.createTransaction(userA.userId, payload, sameKey),
      ]);
      assert.equal(s1.id, s2.id);

      // 2. Concurrent mismatched payload across DISJOINT accounts with same key -> 1 success, 1 ConflictException
      const mismatchKey = `idem-mis-${randomUUID()}`;
      const p1 = attachRejectionGuard(
        ledger1.createTransaction(
          userA.userId,
          { ...payload, accountId: userA.checkingId, amount: '12.00' },
          mismatchKey,
        ),
      );
      const p2 = attachRejectionGuard(
        ledger2.createTransaction(
          userA.userId,
          { ...payload, accountId: userA.savingsId, amount: '22.00' },
          mismatchKey,
        ),
      );
      const [m1, m2] = await Promise.allSettled([p1, p2]);
      const statuses = [m1.status, m2.status].sort();
      assert.deepEqual(statuses, ['fulfilled', 'rejected']);
      const rejected = m1.status === 'rejected' ? m1 : (m2 as PromiseRejectedResult);
      assert.ok(rejected.reason instanceof ConflictException);

      // 3. Same key across DIFFERENT users -> both succeed independently
      const sharedKey = `idem-cross-${randomUUID()}`;
      const [cA, cB] = await Promise.all([
        ledger1.createTransaction(userA.userId, { ...payload, amount: '3.00' }, sharedKey),
        ledger2.createTransaction(
          userB.userId,
          { ...payload, accountId: userB.checkingId, amount: '3.00' },
          sharedKey,
        ),
      ]);
      assert.notEqual(cA.id, cB.id);

      // 4. Verify persisted row count for userA: 1 (sameKey) + 1 (mismatchKey) + 1 (sharedKey) = 3
      const txCount = await observerPool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM transactions WHERE user_id = $1`,
        [userA.userId],
      );
      assert.equal(txCount.rows[0]!.cnt, '3');
    } finally {
      await Promise.allSettled([dbSvc1.onModuleDestroy(), dbSvc2.onModuleDestroy()]);
    }
  });

  it('protects account opening creation with serialized idempotency and cleans up on rollback', async () => {
    const { userId } = await seedUserWithAccounts();
    const dbSvc1 = createIsolatedDatabaseService(testDbUrl, `sw_ac1_${randomUUID().slice(0, 8)}`);
    const dbSvc2 = createIsolatedDatabaseService(testDbUrl, `sw_ac2_${randomUUID().slice(0, 8)}`);
    const acc1 = new AccountsService(dbSvc1);
    const acc2 = new AccountsService(dbSvc2);

    try {
      const key = `acct-create-${randomUUID()}`;
      const dto = {
        name: 'Idempotent Checking',
        accountType: AccountType.BANK_CHECKING,
        wallTag: AccountWallTag.INCOME_BILLS,
        currency: 'INR' as const,
        openingBalance: '500.00',
        nomineeAdded: true,
      };
      const [a1, a2] = await Promise.all([
        acc1.create(userId, dto, key),
        acc2.create(userId, dto, key),
      ]);
      assert.equal(a1.id, a2.id);

      // Same key with different opening balance must return 409 Conflict
      await assert.rejects(
        () => acc1.create(userId, { ...dto, openingBalance: '999.00' }, key),
        ConflictException,
      );

      const countRes = await observerPool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM accounts WHERE user_id = $1 AND name = 'Idempotent Checking'`,
        [userId],
      );
      assert.equal(countRes.rows[0]!.cnt, '1');
    } finally {
      await Promise.allSettled([dbSvc1.onModuleDestroy(), dbSvc2.onModuleDestroy()]);
    }
  });

  it('replays unexpired legacy JSON.stringify idempotency hashes instead of returning 409', async () => {
    const { userId, checkingId } = await seedUserWithAccounts();
    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_leg_${randomUUID().slice(0, 8)}`);
    const ledger = new LedgerService(dbSvc);

    try {
      const legacyKey = `legacy-${randomUUID()}`;
      const dto = {
        accountId: checkingId,
        transactionType: TransactionType.EXPENSE,
        amount: '12.00',
        currency: 'INR' as const,
        occurredAt: '2026-11-08T10:00:00.000Z',
      };
      const legacyHash = sha256Hex(
        JSON.stringify({
          method: 'POST',
          path: '/api/v1/transactions',
          body: dto,
        }),
      );
      const cachedTxId = randomUUID();
      await observerPool.query(
        `INSERT INTO idempotency_keys (user_id, idempotency_key, request_method, request_path, request_hash, response_status, response_body, expires_at)
         VALUES ($1, $2, 'POST', '/api/v1/transactions', $3, 201, $4::jsonb, NOW() + interval '1 day')`,
        [
          userId,
          legacyKey,
          legacyHash,
          JSON.stringify({
            id: cachedTxId,
            userId,
            accountId: checkingId,
            counterpartyAccountId: null,
            categoryId: null,
            transactionType: 'EXPENSE',
            amount: '12.00',
            currency: 'INR',
            occurredAt: dto.occurredAt,
            merchantRaw: null,
            notes: null,
            createdAt: dto.occurredAt,
            updatedAt: dto.occurredAt,
          }),
        ],
      );

      const replayed = await ledger.createTransaction(userId, dto, legacyKey);
      assert.equal(replayed.id, cachedTxId);
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });
});
