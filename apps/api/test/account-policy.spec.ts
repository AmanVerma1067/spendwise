import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { type AccountDto, AccountType, AccountWallTag } from '@spendwise/shared';
import {
  assertValidAccountClassification,
  isLiquidEmergencyAccount,
  splitCreditCardBalance,
} from '../src/common/utils/account-policy.util';
import { AccountsService } from '../src/modules/accounts/accounts.service';
import { AnalyticsService } from '../src/modules/analytics/analytics.service';
import { CreditService } from '../src/modules/credit/credit.service';
import { StrategyService } from '../src/modules/strategy/strategy.service';

function acct(overrides: Partial<AccountDto>): AccountDto {
  const now = '2026-12-01T00:00:00.000Z';
  return {
    id: '11111111-1111-4111-8111-111111111111',
    userId: 'user-1',
    name: 'Acct',
    institutionName: null,
    accountType: AccountType.BANK_CHECKING,
    wallTag: AccountWallTag.INCOME_BILLS,
    bucketType: null,
    currency: 'INR',
    currentBalance: '0.00',
    creditLimit: null,
    collateralFdAccountId: null,
    nomineeAdded: true,
    nomineeUpdatedAt: now,
    isArchived: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('account policy blocks misclassified collateral, EPF, and unlinked secured cards', () => {
  assert.throws(
    () =>
      assertValidAccountClassification({
        accountType: AccountType.COLLATERAL_FD,
        wallTag: AccountWallTag.EMERGENCY_SHIELD,
      }),
    BadRequestException,
  );
  assert.throws(
    () =>
      assertValidAccountClassification({
        accountType: AccountType.RETIREMENT_EPF,
        wallTag: AccountWallTag.EMERGENCY_SHIELD,
      }),
    BadRequestException,
  );
  assert.throws(
    () =>
      assertValidAccountClassification(
        {
          accountType: AccountType.CREDIT_CARD_FD_BACKED,
          wallTag: AccountWallTag.CREDIT_LIABILITY,
          collateralFdAccountId: null,
        },
        { requireCollateralForSecuredCard: true },
      ),
    BadRequestException,
  );
  assert.throws(
    () =>
      assertValidAccountClassification({
        accountType: AccountType.BANK_SAVINGS,
        wallTag: AccountWallTag.CREDIT_LIABILITY,
      }),
    BadRequestException,
  );
});

test('COLLATERAL_FD tagged EMERGENCY_SHIELD is excluded from emergency cash across all views', () => {
  const legacyBadFd = acct({
    id: 'fd-1',
    accountType: AccountType.COLLATERAL_FD,
    wallTag: AccountWallTag.EMERGENCY_SHIELD,
    currentBalance: '25000.00',
  });
  const realSavings = acct({
    id: 'sav-1',
    accountType: AccountType.BANK_SAVINGS,
    wallTag: AccountWallTag.EMERGENCY_SHIELD,
    currentBalance: '15000.00',
  });

  assert.equal(isLiquidEmergencyAccount(legacyBadFd), false);
  assert.equal(isLiquidEmergencyAccount(realSavings), true);

  const summary = AccountsService.computeSummary([legacyBadFd, realSavings], 'INR');
  assert.equal(summary.emergencyShieldCash, '15000.00');
  assert.equal(summary.lockedCollateral, '25000.00');

  const safe = AnalyticsService.computeSafeToSpend(new Date('2026-12-01T00:00:00.000Z'), 'INR', [
    legacyBadFd,
    realSavings,
  ]);
  assert.equal(safe.emergencyShieldBalance, '15000.00');

  const strategy = StrategyService.evaluateBucketProgress({
    lifeStageMode: 'STABILIZING_EARLY_CAREER',
    monthlySurvivalBaseline: '10000.00',
    emergencyTargetMonths: 3,
    autoSweepMinThreshold: null,
    accounts: [legacyBadFd, realSavings],
    buckets: [],
  });
  assert.equal(strategy.bucket1Current, '15000.00');
});

test('credit card overpayment/refund is treated as surplus asset, not debt, preserving net worth', () => {
  const split = splitCreditCardBalance(10000n);
  assert.equal(split.liabilityMinor, 0n);
  assert.equal(split.surplusMinor, 10000n);

  const checking = acct({ id: 'c1', currentBalance: '26100.00' });
  const overpaidCard = acct({
    id: 'cc1',
    accountType: AccountType.CREDIT_CARD_UNSECURED,
    wallTag: AccountWallTag.CREDIT_LIABILITY,
    currentBalance: '100.00',
    creditLimit: '50000.00',
  });
  const summary = AccountsService.computeSummary([checking, overpaidCard], 'INR');
  assert.equal(summary.creditLiability, '0.00');
  assert.equal(summary.netWorth, '26200.00');
});

test('account summary never aggregates unlike currencies under one label', () => {
  const inr = acct({ id: 'a1', currency: 'INR', currentBalance: '10.00' });
  const usd = acct({ id: 'a2', currency: 'USD', currentBalance: '20.00' });
  const summary = AccountsService.computeSummary([inr, usd], 'INR');
  assert.equal(summary.liquidCash, '10.00');
  assert.equal(summary.netWorth, '10.00');
});

test('credit utilization alert fires inclusively at exact 30.00% boundary', () => {
  const health = CreditService.computeCreditHealth({
    currency: 'INR',
    utilizationThresholdPct: 30,
    emiCeilingPct: 30,
    monthlyGuaranteedIncomeMinor: 10000000n,
    accounts: [
      {
        id: 'cc-1',
        name: 'Card',
        accountType: AccountType.CREDIT_CARD_UNSECURED,
        wallTag: AccountWallTag.CREDIT_LIABILITY,
        currency: 'INR',
        currentBalance: '-3000.00',
        creditLimit: '10000.00',
        isArchived: false,
      },
    ],
    emiRules: [],
  });
  assert.equal(health.cards[0]!.utilizationPct, 30);
  assert.equal(health.cards[0]!.utilizationAlert, true);
});

test('credit utilization alert uses exact integer ratio so 299.99/1000.00 does not fire 30% alert', () => {
  const health = CreditService.computeCreditHealth({
    currency: 'INR',
    utilizationThresholdPct: 30,
    emiCeilingPct: 30,
    monthlyGuaranteedIncomeMinor: 10000000n,
    accounts: [
      {
        id: 'cc-border',
        name: 'Border Card',
        accountType: AccountType.CREDIT_CARD_UNSECURED,
        wallTag: AccountWallTag.CREDIT_LIABILITY,
        currency: 'INR',
        currentBalance: '-299.99',
        creditLimit: '1000.00',
        isArchived: false,
      },
    ],
    emiRules: [],
  });
  assert.equal(health.cards[0]!.utilizationAlert, false);
});

test('legacy ordinary FD actively pledged by a secured card is locked across summary, safe-to-spend, and strategy', () => {
  const pledgedFd = acct({
    id: '22222222-2222-4222-8222-222222222222',
    accountType: AccountType.FIXED_DEPOSIT,
    wallTag: AccountWallTag.EMERGENCY_SHIELD,
    currentBalance: '900.00',
  });
  const securedCard = acct({
    id: '33333333-3333-4333-8333-333333333333',
    accountType: AccountType.CREDIT_CARD_FD_BACKED,
    wallTag: AccountWallTag.CREDIT_LIABILITY,
    collateralFdAccountId: pledgedFd.id,
    currentBalance: '0.00',
    creditLimit: '900.00',
  });

  const summary = AccountsService.computeSummary([pledgedFd, securedCard], 'INR');
  assert.equal(summary.emergencyShieldCash, '0.00');
  assert.equal(summary.lockedCollateral, '900.00');

  const safe = AnalyticsService.computeSafeToSpend(new Date('2026-12-01T00:00:00.000Z'), 'INR', [
    pledgedFd,
    securedCard,
  ]);
  assert.equal(safe.emergencyShieldBalance, '0.00');

  const strategy = StrategyService.evaluateBucketProgress({
    lifeStageMode: 'STABILIZING_EARLY_CAREER',
    monthlySurvivalBaseline: '1000.00',
    emergencyTargetMonths: 3,
    autoSweepMinThreshold: null,
    accounts: [pledgedFd, securedCard],
    buckets: [],
  });
  assert.equal(strategy.bucket1Current, '0.00');
});

test('account policy rejects collateralFdAccountId on non-secured-card account types', () => {
  assert.throws(
    () =>
      assertValidAccountClassification({
        accountType: AccountType.BANK_CHECKING,
        wallTag: AccountWallTag.INCOME_BILLS,
        collateralFdAccountId: '22222222-2222-4222-8222-222222222222',
      }),
    BadRequestException,
  );
});
