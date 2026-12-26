import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountType, AccountWallTag, RecurringCadence, TransactionType } from '@spendwise/shared';
import type { DatabaseService } from '../src/database/database.service';
import { CreditService } from '../src/modules/credit/credit.service';
import type { LedgerService } from '../src/modules/ledger/ledger.service';

test('computeCreditHealth fires utilization alert at 30.01% and stays clear at 29.99%', () => {
  const result = CreditService.computeCreditHealth({
    currency: 'INR',
    utilizationThresholdPct: 30,
    emiCeilingPct: 30,
    monthlyGuaranteedIncomeMinor: 10000000n,
    accounts: [
      {
        id: 'c1',
        name: 'Card Just Over',
        accountType: AccountType.CREDIT_CARD_UNSECURED,
        wallTag: AccountWallTag.CREDIT_LIABILITY,
        currency: 'INR',
        currentBalance: '-3001.00',
        creditLimit: '10000.00',
        isArchived: false,
      },
      {
        id: 'c2',
        name: 'Card Just Under',
        accountType: AccountType.CREDIT_CARD_FD_BACKED,
        wallTag: AccountWallTag.CREDIT_LIABILITY,
        currency: 'INR',
        currentBalance: '-2999.00',
        creditLimit: '10000.00',
        isArchived: false,
      },
    ],
    emiRules: [],
  });

  const over = result.cards.find((c) => c.accountId === 'c1');
  const under = result.cards.find((c) => c.accountId === 'c2');

  assert.equal(over?.utilizationPct, 30.01);
  assert.equal(over?.utilizationAlert, true);
  assert.ok(over?.minimumDueWarning);

  assert.equal(under?.utilizationPct, 29.99);
  assert.equal(under?.utilizationAlert, false);
});

test('computeCreditHealth flags EMI ceiling alert when EMIs exceed 30% of income', () => {
  const result = CreditService.computeCreditHealth({
    currency: 'INR',
    utilizationThresholdPct: 30,
    emiCeilingPct: 30,
    monthlyGuaranteedIncomeMinor: 5000000n,
    accounts: [],
    emiRules: [
      {
        amount: '16000.00',
        cadence: RecurringCadence.MONTHLY,
        isEmi: true,
        isActive: true,
      },
    ],
  });

  assert.equal(result.monthlyEmiTotal, '16000.00');
  assert.equal(result.emiRatioPct, 32);
  assert.equal(result.emiCeilingAlert, true);
});

test('runDueRecurringRules uses deterministic idempotency key and advances nextDueAt', async () => {
  const dueDate = new Date('2026-12-10T09:00:00.000Z');
  const seenKeys: string[] = [];
  let updatedNextDue: Date | null = null;
  let selectCall = 0;

  const txMock = {
    select: () => ({
      from: () => ({
        where: () => ({
          for: () => ({
            limit: async () => [
              {
                id: 'rule-1',
                userId: 'user-1',
                accountId: 'acc-1',
                counterpartyAccountId: null,
                categoryId: null,
                title: 'Fiber Internet',
                transactionType: TransactionType.EXPENSE,
                amount: '999.00',
                currency: 'INR',
                cadence: RecurringCadence.MONTHLY,
                nextDueAt: dueDate,
                isEmi: false,
                isActive: true,
              },
            ],
          }),
        }),
      }),
    }),
    update: () => ({
      set: (values: { nextDueAt: Date }) => ({
        where: async () => {
          updatedNextDue = values.nextDueAt;
        },
      }),
    }),
  };

  const dbMock = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: async () => {
              selectCall += 1;
              return selectCall === 1 ? [{ id: 'rule-1' }] : [];
            },
          }),
        }),
      }),
      transaction: async <T>(cb: (tx: typeof txMock) => Promise<T>) => cb(txMock),
    },
  } as unknown as DatabaseService;

  const ledgerMock = {
    createTransactionInTx: async (_tx: unknown, _uid: string, _dto: unknown, key?: string) => {
      if (key) seenKeys.push(key);
      return {};
    },
  } as unknown as LedgerService;

  const service = new CreditService(dbMock, ledgerMock);
  const res = await service.runDueRecurringRules(new Date('2026-12-14T00:00:00.000Z'));

  assert.equal(res.processed, 1);
  assert.equal(res.failed, 0);
  assert.equal(res.skipped, 0);
  assert.deepEqual(seenKeys, ['recurring:rule-1:2026-12-10T09:00:00.000Z']);
  assert.equal((updatedNextDue as Date | null)?.toISOString().slice(0, 7), '2027-01');
});

test('advanceNextDueAt clamps month-end and leap-day dates properly', () => {
  assert.equal(
    CreditService.advanceNextDueAt(new Date('2027-01-31T09:00:00.000Z'), RecurringCadence.MONTHLY)
      .toISOString()
      .slice(0, 10),
    '2027-02-28',
  );
  assert.equal(
    CreditService.advanceNextDueAt(new Date('2028-01-31T09:00:00.000Z'), RecurringCadence.MONTHLY)
      .toISOString()
      .slice(0, 10),
    '2028-02-29',
  );
  assert.equal(
    CreditService.advanceNextDueAt(new Date('2028-02-29T09:00:00.000Z'), RecurringCadence.YEARLY)
      .toISOString()
      .slice(0, 10),
    '2029-02-28',
  );
});
