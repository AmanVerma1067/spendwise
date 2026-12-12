import assert from 'node:assert/strict';
import test from 'node:test';
import { TransactionType } from './enums.js';
import { CreateTransactionSchema } from './schemas.js';

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222';

test('CreateTransactionSchema rejects TRANSFER without counterpartyAccountId', () => {
  const result = CreateTransactionSchema.safeParse({
    accountId: ACCOUNT_A,
    transactionType: TransactionType.TRANSFER,
    amount: '1000.00',
    occurredAt: '2026-12-01T10:00:00.000Z',
  });
  assert.equal(result.success, false);
});

test('CreateTransactionSchema rejects self-transfer with identical counterpartyAccountId', () => {
  const result = CreateTransactionSchema.safeParse({
    accountId: ACCOUNT_A,
    counterpartyAccountId: ACCOUNT_A,
    transactionType: TransactionType.CREDIT_CARD_PAYMENT,
    amount: '2500.50',
    occurredAt: '2026-12-01T10:00:00.000Z',
  });
  assert.equal(result.success, false);
});

test('CreateTransactionSchema accepts valid CREDIT_CARD_PAYMENT between distinct accounts', () => {
  const result = CreateTransactionSchema.safeParse({
    accountId: ACCOUNT_A,
    counterpartyAccountId: ACCOUNT_B,
    transactionType: TransactionType.CREDIT_CARD_PAYMENT,
    amount: '2500.50',
    occurredAt: '2026-12-01T10:00:00.000Z',
  });
  assert.equal(result.success, true);
});
