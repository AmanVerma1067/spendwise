import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { TransactionType } from '@spendwise/shared';
import { formatMinorToMoney, parseMoneyToMinor } from '../src/common/utils/money.util';
import { canonicalJsonStringify } from '../src/common/utils/uuid.util';
import type { DatabaseService } from '../src/database/database.service';
import { sha256Hex } from '../src/modules/auth/crypto.util';
import { LedgerService } from '../src/modules/ledger/ledger.service';

const ACC_CHECKING = '11111111-1111-4111-8111-111111111111';
const ACC_SAVINGS = '22222222-2222-4222-8222-222222222222';
const ACC_CARD = '33333333-3333-4333-8333-333333333333';

test('TRANSFER keeps net liquid cash delta at 0.00', () => {
  const deltas = LedgerService.computeBalanceDeltas({
    accountId: ACC_CHECKING,
    counterpartyAccountId: ACC_SAVINGS,
    transactionType: TransactionType.TRANSFER,
    amount: '2000.00',
    currency: 'INR',
    occurredAt: '2026-12-01T10:00:00.000Z',
  });

  assert.equal(deltas.get(ACC_CHECKING), -200000n);
  assert.equal(deltas.get(ACC_SAVINGS), 200000n);
  const netDelta = (deltas.get(ACC_CHECKING) ?? 0n) + (deltas.get(ACC_SAVINGS) ?? 0n);
  assert.equal(netDelta, 0n);
});

test('Credit card EXPENSE followed by CREDIT_CARD_PAYMENT settles liability to 0.00', () => {
  let checkingMinor = parseMoneyToMinor('20000.00');
  let cardMinor = parseMoneyToMinor('0.00');

  const expenseDeltas = LedgerService.computeBalanceDeltas({
    accountId: ACC_CARD,
    transactionType: TransactionType.EXPENSE,
    amount: '1500.00',
    currency: 'INR',
    occurredAt: '2026-12-02T10:00:00.000Z',
  });
  cardMinor += expenseDeltas.get(ACC_CARD) ?? 0n;
  assert.equal(formatMinorToMoney(cardMinor), '-1500.00');

  const settlementDeltas = LedgerService.computeBalanceDeltas({
    accountId: ACC_CHECKING,
    counterpartyAccountId: ACC_CARD,
    transactionType: TransactionType.CREDIT_CARD_PAYMENT,
    amount: '1500.00',
    currency: 'INR',
    occurredAt: '2026-12-05T10:00:00.000Z',
  });
  checkingMinor += settlementDeltas.get(ACC_CHECKING) ?? 0n;
  cardMinor += settlementDeltas.get(ACC_CARD) ?? 0n;

  assert.equal(formatMinorToMoney(checkingMinor), '18500.00');
  assert.equal(formatMinorToMoney(cardMinor), '0.00');
});

test('LedgerService.createTransaction replays identical Idempotency-Key and rejects mismatched payload', async () => {
  const dto = {
    accountId: ACC_CHECKING,
    transactionType: TransactionType.EXPENSE,
    amount: '250.00',
    currency: 'INR' as const,
    occurredAt: '2026-12-03T09:00:00.000Z',
  };

  const cachedResponse = {
    id: 'tx-cached-1',
    userId: 'user-1',
    accountId: ACC_CHECKING,
    counterpartyAccountId: null,
    categoryId: null,
    transactionType: TransactionType.EXPENSE,
    amount: '250.00',
    currency: 'INR',
    occurredAt: dto.occurredAt,
    merchantRaw: null,
    notes: null,
    createdAt: dto.occurredAt,
    updatedAt: dto.occurredAt,
  };

  const expectedHash = sha256Hex(
    canonicalJsonStringify({
      method: 'POST',
      path: '/api/v1/transactions',
      body: { ...dto, categoryId: undefined, counterpartyAccountId: undefined },
    }),
  );

  let insertCalled = false;
  let advisoryLockCalled = false;
  const txMock = {
    execute: async () => {
      advisoryLockCalled = true;
    },
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [
            {
              id: 'idem-1',
              userId: 'user-1',
              idempotencyKey: 'key-123',
              requestMethod: 'POST',
              requestPath: '/api/v1/transactions',
              requestHash: expectedHash,
              responseBody: cachedResponse,
              expiresAt: new Date(Date.now() + 60_000),
            },
          ],
        }),
      }),
    }),
    insert: () => {
      insertCalled = true;
      return { values: async () => undefined };
    },
  };

  const dbMock = {
    db: {
      transaction: async <T>(cb: (tx: typeof txMock) => Promise<T>) => cb(txMock),
    },
  } as unknown as DatabaseService;

  const service = new LedgerService(dbMock);

  const replayed = await service.createTransaction('user-1', dto, 'key-123');
  assert.equal(replayed.id, 'tx-cached-1');
  assert.equal(advisoryLockCalled, true);
  assert.equal(insertCalled, false);

  await assert.rejects(
    () => service.createTransaction('user-1', { ...dto, amount: '999.00' }, 'key-123'),
    ConflictException,
  );
});

test('LedgerService.computeBalanceDeltas normalizes UUID case and rejects self-transfer alias', () => {
  const lowerA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const lowerB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const upperA = lowerA.toUpperCase();
  const upperB = lowerB.toUpperCase();
  const deltas = LedgerService.computeBalanceDeltas({
    accountId: upperA,
    counterpartyAccountId: upperB,
    transactionType: TransactionType.TRANSFER,
    amount: '150.00',
    currency: 'INR',
    occurredAt: '2026-12-03T09:00:00.000Z',
  });

  assert.equal(deltas.get(lowerA), -15000n);
  assert.equal(deltas.get(lowerB), 15000n);
  assert.equal(deltas.has(upperA), false);

  assert.throws(
    () =>
      LedgerService.computeBalanceDeltas({
        accountId: lowerA,
        counterpartyAccountId: upperA,
        transactionType: TransactionType.TRANSFER,
        amount: '10.00',
        currency: 'INR',
        occurredAt: '2026-12-03T09:00:00.000Z',
      }),
    BadRequestException,
  );
});

test('LedgerService cursor encode/decode round-trips and rejects malformed cursor', () => {
  const encoded = LedgerService.encodeCursor({
    occurredAt: '2026-12-10T12:00:00.000Z',
    id: ACC_CHECKING,
  });
  const decoded = LedgerService.decodeCursor(encoded);
  assert.equal(decoded.id, ACC_CHECKING);
  assert.equal(decoded.occurredAt, '2026-12-10T12:00:00.000Z');

  assert.throws(() => LedgerService.decodeCursor('not-valid-base64-json'), BadRequestException);
});
