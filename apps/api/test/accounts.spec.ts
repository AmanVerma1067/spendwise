import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { type AccountDto, AccountType, AccountWallTag } from '@spendwise/shared';
import { formatMinorToMoney, parseMoneyToMinor } from '../src/common/utils/money.util';
import type { DatabaseService } from '../src/database/database.service';
import { AccountsService } from '../src/modules/accounts/accounts.service';

function makeAccount(overrides: Partial<AccountDto>): AccountDto {
  const now = new Date().toISOString();
  return {
    id: '11111111-1111-4111-8111-111111111111',
    userId: 'user-a',
    name: 'Test Account',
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

test('money minor-unit helpers avoid IEEE-754 float drift', () => {
  const total = parseMoneyToMinor('0.10') + parseMoneyToMinor('0.20');
  assert.equal(total, 30n);
  assert.equal(formatMinorToMoney(total), '0.30');
  assert.equal(formatMinorToMoney(parseMoneyToMinor('-1500.5')), '-1500.50');
});

test('AccountsService.findOne throws NotFoundException for non-owned account', async () => {
  const dbMock = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    },
  } as unknown as DatabaseService;

  const service = new AccountsService(dbMock);
  await assert.rejects(
    () => service.findOne('user-b', '11111111-1111-4111-8111-111111111111'),
    NotFoundException,
  );
});

test('AccountsService.update rejects self-referential collateralFdAccountId', async () => {
  const accountId = '11111111-1111-4111-8111-111111111111';
  const dbMock = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: accountId,
                userId: 'user-a',
                name: 'Secured Card',
                institutionName: null,
                accountType: AccountType.CREDIT_CARD_FD_BACKED,
                wallTag: AccountWallTag.CREDIT_LIABILITY,
                bucketType: null,
                currency: 'INR',
                currentBalance: '0.00',
                creditLimit: '25000.00',
                collateralFdAccountId: null,
                nomineeAdded: false,
                nomineeUpdatedAt: null,
                isArchived: false,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
          }),
        }),
      }),
    },
  } as unknown as DatabaseService;

  const service = new AccountsService(dbMock);
  await assert.rejects(
    () => service.update('user-a', accountId, { collateralFdAccountId: accountId }),
    BadRequestException,
  );
});

test('AccountsService.computeSummary isolates locked FD collateral from liquid emergency shield', () => {
  const items: AccountDto[] = [
    makeAccount({
      id: 'a1',
      name: 'Primary Checking',
      accountType: AccountType.BANK_CHECKING,
      wallTag: AccountWallTag.INCOME_BILLS,
      currentBalance: '10000.00',
      nomineeAdded: true,
    }),
    makeAccount({
      id: 'a2',
      name: 'Emergency Shield Savings',
      accountType: AccountType.BANK_SAVINGS,
      wallTag: AccountWallTag.EMERGENCY_SHIELD,
      currentBalance: '15000.00',
      nomineeAdded: false,
    }),
    makeAccount({
      id: 'a3',
      name: 'Secured Card Collateral FD',
      accountType: AccountType.COLLATERAL_FD,
      wallTag: AccountWallTag.COLLATERAL_LOCKED,
      currentBalance: '25000.00',
      nomineeAdded: true,
    }),
    makeAccount({
      id: 'a4',
      name: 'Direct Nifty 50 Index',
      accountType: AccountType.INDEX_FUND,
      wallTag: AccountWallTag.INVESTMENTS,
      currentBalance: '30000.00',
      nomineeAdded: false,
    }),
    makeAccount({
      id: 'a5',
      name: 'Secured Credit Card',
      accountType: AccountType.CREDIT_CARD_FD_BACKED,
      wallTag: AccountWallTag.CREDIT_LIABILITY,
      currentBalance: '-4500.00',
      creditLimit: '25000.00',
      collateralFdAccountId: 'a3',
      nomineeAdded: false,
    }),
  ];

  const summary = AccountsService.computeSummary(items, 'INR');

  assert.equal(summary.liquidCash, '25000.00');
  assert.equal(summary.emergencyShieldCash, '15000.00');
  assert.equal(summary.lockedCollateral, '25000.00');
  assert.equal(summary.investedTotal, '30000.00');
  assert.equal(summary.creditLiability, '4500.00');
  assert.equal(summary.netWorth, '75500.00');
  assert.equal(summary.activeAccountCount, 5);
  // Credit card does not count toward missing nominee; Emergency Shield + Index Fund do (2)
  assert.equal(summary.missingNomineeCount, 2);
});
