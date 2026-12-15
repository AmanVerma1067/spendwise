import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountType, AccountWallTag, TransactionType } from '@spendwise/shared';
import { AnalyticsService } from '../src/modules/analytics/analytics.service';

test('computeMonthlySummary excludes TRANSFER and CREDIT_CARD_PAYMENT from totals', () => {
  const summary = AnalyticsService.computeMonthlySummary(
    '2026-12',
    'INR',
    [
      { transactionType: TransactionType.INCOME, amount: '50000.00', categoryId: null },
      { transactionType: TransactionType.EXPENSE, amount: '10000.00', categoryId: 'cat-rent' },
      { transactionType: TransactionType.EXPENSE, amount: '1500.00', categoryId: 'cat-dining' },
      { transactionType: TransactionType.TRANSFER, amount: '15000.00', categoryId: null },
      {
        transactionType: TransactionType.CREDIT_CARD_PAYMENT,
        amount: '1500.00',
        categoryId: null,
      },
    ],
    [
      {
        id: 'cat-rent',
        name: 'Rent & Utilities',
        isEssential: true,
        monthlyBudgetLimit: '12500.00',
      },
      {
        id: 'cat-dining',
        name: 'Dining & Coffee',
        isEssential: false,
        monthlyBudgetLimit: '3000.00',
      },
    ],
  );

  assert.equal(summary.totalIncome, '50000.00');
  assert.equal(summary.totalExpense, '11500.00');
  assert.equal(summary.netSavings, '38500.00');
  assert.equal(summary.savingsRatePct, 77);
  assert.equal(summary.categories.length, 2);
  assert.equal(summary.categories[0]?.categoryName, 'Rent & Utilities');
  assert.equal(summary.categories[0]?.utilizationPct, 80);
  assert.equal(summary.categories[1]?.categoryName, 'Dining & Coffee');
  assert.equal(summary.categories[1]?.utilizationPct, 50);
});

test('computeSafeToSpend divides liquid checking across remaining days and excludes collateral', () => {
  const result = AnalyticsService.computeSafeToSpend(
    new Date('2026-12-22T08:00:00.000Z'),
    'INR',
    [
      {
        accountType: AccountType.BANK_CHECKING,
        wallTag: AccountWallTag.INCOME_BILLS,
        currentBalance: '15000.00',
        isArchived: false,
      },
      {
        accountType: AccountType.BANK_SAVINGS,
        wallTag: AccountWallTag.EMERGENCY_SHIELD,
        currentBalance: '25000.00',
        isArchived: false,
      },
      {
        accountType: AccountType.COLLATERAL_FD,
        wallTag: AccountWallTag.COLLATERAL_LOCKED,
        currentBalance: '25000.00',
        isArchived: false,
      },
      {
        accountType: AccountType.CREDIT_CARD_FD_BACKED,
        wallTag: AccountWallTag.CREDIT_LIABILITY,
        currentBalance: '-3000.00',
        isArchived: false,
      },
    ],
  );

  assert.equal(result.remainingDaysInMonth, 10);
  assert.equal(result.liquidCheckingBalance, '15000.00');
  assert.equal(result.dailySafeToSpend, '1500.00');
  assert.equal(result.emergencyShieldBalance, '25000.00');
  assert.equal(result.creditLiability, '3000.00');
});

test('computeSafeToSpend floors dailySafeToSpend at 0.00 when checking is negative', () => {
  const result = AnalyticsService.computeSafeToSpend(
    new Date('2026-12-15T00:00:00.000Z'),
    'INR',
    [
      {
        accountType: AccountType.BANK_CHECKING,
        wallTag: AccountWallTag.INCOME_BILLS,
        currentBalance: '-200.00',
        isArchived: false,
      },
    ],
  );

  assert.equal(result.dailySafeToSpend, '0.00');
});
