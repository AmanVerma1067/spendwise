import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { AccountType, AccountWallTag, CreateSalaryRecordSchema } from '@spendwise/shared';
import { AnalyticsService } from '../src/modules/analytics/analytics.service';
import { IndiaTax2026_27Service } from '../src/modules/planning/india-tax-2026-27.service';
import { StrategyService } from '../src/modules/strategy/strategy.service';

test('IndiaTax2026_27Service preserves BigInt precision and applies New Regime marginal relief', () => {
  const exactHuge = IndiaTax2026_27Service.estimate({
    grossAnnualIncome: '9007199254740993.01',
    oldRegimeDeductions: '0.00',
  });
  assert.equal(exactHuge.grossAnnualIncome, '9007199254740993.01');

  const atLimit = IndiaTax2026_27Service.estimate({
    grossAnnualIncome: '1275000.00',
    oldRegimeDeductions: '0.00',
  });
  assert.equal(atLimit.newRegimeTax, '0.00');

  const oneRupeeOver = IndiaTax2026_27Service.estimate({
    grossAnnualIncome: '1275001.00',
    oldRegimeDeductions: '0.00',
  });
  // Marginal relief caps tax before cess at ₹1.00; with 4% cess = ₹1.04 (not ₹62,400.16)
  assert.equal(oneRupeeOver.newRegimeTax, '1.04');
});

test('StrategyService.computeXirr rejects same-day indeterminate cashflows', () => {
  assert.throws(
    () =>
      StrategyService.computeXirr({
        cashflows: [
          { amount: -1000, date: '2026-12-01' },
          { amount: 1000, date: '2026-12-01' },
        ],
      }),
    BadRequestException,
  );
});

test('AnalyticsService.computeSafeToSpend deducts upcoming unpaid recurring obligations', () => {
  const result = AnalyticsService.computeSafeToSpend(
    new Date('2026-12-22T00:00:00.000Z'), // 10 remaining days (22..31 inclusive)
    'INR',
    [
      {
        accountType: AccountType.BANK_CHECKING,
        wallTag: AccountWallTag.INCOME_BILLS,
        currentBalance: '1100.00',
        isArchived: false,
      },
    ],
    10000n, // ₹100.00 unpaid obligation due before month-end
  );
  assert.equal(result.remainingDaysInMonth, 10);
  assert.equal(result.liquidCheckingBalance, '1100.00');
  assert.equal(result.dailySafeToSpend, '100.00');
});

test('IsoCalendarDateSchema rejects impossible calendar dates like 2026-02-30', () => {
  const bad = CreateSalaryRecordSchema.safeParse({
    payMonth: '2026-02-30',
    grossPay: '50000.00',
    netCredited: '45000.00',
  });
  assert.equal(bad.success, false);
});
