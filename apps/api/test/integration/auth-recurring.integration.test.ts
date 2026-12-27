/**
 * Real PostgreSQL integration tests for Auth refresh revocation persistence (Audit 07)
 * and Recurring rule ownership, atomicity, concurrency, and failure isolation (Audit 06).
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RecurringCadence, TransactionType } from '@spendwise/shared';
import type { Pool } from 'pg';
import { AuthService } from '../../src/modules/auth/auth.service';
import { CreditService } from '../../src/modules/credit/credit.service';
import { LedgerService } from '../../src/modules/ledger/ledger.service';
import {
  cleanupSyntheticUsers,
  createIsolatedDatabaseService,
  openVerifiedObserverPool,
  requireLocalTestDatabaseUrl,
} from './test-db.helper';

describe('Auth revocation & recurring isolation PostgreSQL integration', () => {
  let testDbUrl = '';
  let observerPool: Pool;
  let closeObserver: () => Promise<void> = async () => undefined;
  const createdUserIds: string[] = [];

  before(async () => {
    testDbUrl = requireLocalTestDatabaseUrl();
    const verified = await openVerifiedObserverPool(testDbUrl, [
      'users',
      'refresh_sessions',
      'accounts',
      'categories',
      'transactions',
      'idempotency_keys',
      'recurring_rules',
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

  it('commits refresh session revocation on token replay before throwing 401', async () => {
    const dbSvc = createIsolatedDatabaseService(testDbUrl, `sw_auth_${randomUUID().slice(0, 8)}`);
    const cfg = new ConfigService({
      JWT_SECRET: 'test-access-secret-value-at-least-32-chars',
      JWT_REFRESH_SECRET: 'test-refresh-secret-value-at-least-32-chars',
      JWT_EXPIRES_IN: '15m',
      JWT_REFRESH_EXPIRES_IN: '7d',
    });
    const auth = new AuthService(dbSvc, cfg);

    try {
      const email = `auth-${randomUUID()}@spendwise.local`;
      const reg = await auth.register({
        email,
        displayName: 'Auth Test',
        password: 'Password123',
        defaultCurrency: 'INR',
      });
      createdUserIds.push(reg.user.id);

      // Rotate once -> oldToken becomes revoked, successor becomes active
      const rotated = await auth.refresh(reg.tokens.refreshToken);

      // Replay old token -> MUST throw 401 AND commit revocation of ALL sessions including successor
      await assert.rejects(() => auth.refresh(reg.tokens.refreshToken), UnauthorizedException);

      // Verify persisted state on INDEPENDENT observerPool
      const activeRes = await observerPool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM refresh_sessions
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [reg.user.id],
      );
      assert.equal(activeRes.rows[0]!.cnt, '0');

      // Successor token must also be rejected now
      await assert.rejects(() => auth.refresh(rotated.tokens.refreshToken), UnauthorizedException);

      // Multi-device logout test: register two sessions, logout one -> other remains active
      const device1 = await auth.login({ email, password: 'Password123' });
      const device2 = await auth.login({ email, password: 'Password123' });
      await auth.logout(reg.user.id, device1.tokens.refreshToken);

      const device2Refreshed = await auth.refresh(device2.tokens.refreshToken);
      assert.ok(device2Refreshed.tokens.accessToken);
    } finally {
      await dbSvc.onModuleDestroy();
    }
  });

  it('validates recurring ownership/shape, isolates broken rules, and processes concurrent cron runs once', async () => {
    const userA = randomUUID();
    const userB = randomUUID();
    const accA = randomUUID();
    const accB = randomUUID();
    const catB = randomUUID();

    await observerPool.query(
      `INSERT INTO users (id, email, display_name, password_hash, default_currency)
       VALUES
         ($1, $3, 'User A', 'x', 'INR'),
         ($2, $4, 'User B', 'x', 'INR')`,
      [userA, userB, `rec-a-${userA}@spendwise.local`, `rec-b-${userB}@spendwise.local`],
    );
    createdUserIds.push(userA, userB);

    await observerPool.query(
      `INSERT INTO accounts (id, user_id, name, account_type, wall_tag, currency, current_balance)
       VALUES
         ($1, $3, 'A Checking', 'BANK_CHECKING', 'INCOME_BILLS', 'INR', 5000.00),
         ($2, $4, 'B Checking', 'BANK_CHECKING', 'INCOME_BILLS', 'INR', 5000.00)`,
      [accA, accB, userA, userB],
    );

    await observerPool.query(
      `INSERT INTO categories (id, user_id, name, kind, is_essential)
       VALUES ($1, $2, 'Utilities', 'EXPENSE', true)`,
      [catB, userB],
    );

    const dbSvc1 = createIsolatedDatabaseService(testDbUrl, `sw_rec1_${randomUUID().slice(0, 8)}`);
    const dbSvc2 = createIsolatedDatabaseService(testDbUrl, `sw_rec2_${randomUUID().slice(0, 8)}`);
    const credit1 = new CreditService(dbSvc1, new LedgerService(dbSvc1));
    const credit2 = new CreditService(dbSvc2, new LedgerService(dbSvc2));

    try {
      // Cross-user counterparty/category and malformed TRANSFER must be rejected
      await assert.rejects(
        () =>
          credit1.createRecurringRule(userA, {
            accountId: accA,
            counterpartyAccountId: accB,
            title: 'Bad Cross User',
            transactionType: TransactionType.TRANSFER,
            amount: '100.00',
            currency: 'INR',
            cadence: RecurringCadence.MONTHLY,
            nextDueAt: '2026-11-01T00:00:00.000Z',
            isEmi: false,
          }),
        NotFoundException,
      );
      await assert.rejects(
        () =>
          credit1.createRecurringRule(userA, {
            accountId: accA,
            categoryId: catB,
            title: 'Bad Cross Cat',
            transactionType: TransactionType.EXPENSE,
            amount: '100.00',
            currency: 'INR',
            cadence: RecurringCadence.MONTHLY,
            nextDueAt: '2026-11-01T00:00:00.000Z',
            isEmi: false,
          }),
        NotFoundException,
      );
      await assert.rejects(
        () =>
          credit1.createRecurringRule(userA, {
            accountId: accA,
            title: 'Transfer Missing Leg',
            transactionType: TransactionType.TRANSFER,
            amount: '100.00',
            currency: 'INR',
            cadence: RecurringCadence.MONTHLY,
            nextDueAt: '2026-11-01T00:00:00.000Z',
            isEmi: false,
          }),
        BadRequestException,
      );

      // Seed a legacy invalid rule for User A directly (simulating pre-fix data) + valid due rule for User B
      await observerPool.query(
        `INSERT INTO recurring_rules (id, user_id, account_id, counterparty_account_id, title, transaction_type, amount, currency, cadence, next_due_at, is_active)
         VALUES
           ($1, $2, $3, $4, 'Legacy Bad Rule', 'TRANSFER', 500.00, 'INR', 'MONTHLY', '2026-11-01T00:00:00.000Z', true)`,
        [randomUUID(), userA, accA, accB],
      );

      const ruleB = await credit1.createRecurringRule(userB, {
        accountId: accB,
        categoryId: catB,
        title: 'Valid Internet Bill',
        transactionType: TransactionType.EXPENSE,
        amount: '999.00',
        currency: 'INR',
        cadence: RecurringCadence.MONTHLY,
        nextDueAt: '2026-11-02T00:00:00.000Z',
        isEmi: false,
      });
      assert.ok(ruleB.id);

      // Concurrent cron runners -> User A fails in isolation, User B's bill runs EXACTLY ONCE!
      const [run1, run2] = await Promise.all([
        credit1.runDueRecurringRules(new Date('2026-11-10T00:00:00.000Z')),
        credit2.runDueRecurringRules(new Date('2026-11-10T00:00:00.000Z')),
      ]);

      assert.equal(run1.processed + run2.processed, 1);
      assert.ok(run1.failed + run2.failed >= 1);

      const bBalance = await observerPool.query<{ current_balance: string }>(
        `SELECT current_balance::text AS current_balance FROM accounts WHERE id = $1`,
        [accB],
      );
      assert.equal(bBalance.rows[0]!.current_balance, '4001.00');

      const txCountB = await observerPool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM transactions WHERE user_id = $1`,
        [userB],
      );
      assert.equal(txCountB.rows[0]!.cnt, '1');
    } finally {
      await Promise.allSettled([dbSvc1.onModuleDestroy(), dbSvc2.onModuleDestroy()]);
    }
  });
});
