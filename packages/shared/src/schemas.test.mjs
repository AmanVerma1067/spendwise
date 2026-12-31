import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AccountType,
  AccountWallTag,
  BucketType,
  CategoryKind,
  CreateAccountSchema,
  CreateBucketSchema,
  CreateCategorySchema,
  CreateInsurancePolicySchema,
  CreatePresignedUploadSchema,
  CreateRecurringRuleSchema,
  CreateSalaryRecordSchema,
  CreateTransactionSchema,
  CsvImportRequestSchema,
  DocumentCategory,
  IndiaTaxEstimateRequestSchema,
  InsurancePolicyType,
  LifeStageMode,
  LoginSchema,
  MonthlySummaryQuerySchema,
  RecurringCadence,
  RegisterSchema,
  SipProjectionRequestSchema,
  StrategyProfileSchema,
  TransactionFilterSchema,
  TransactionType,
  UpdateAccountSchema,
  XirrRequestSchema,
} from '../dist/index.js';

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

test('RegisterSchema rejects weak password without numbers', () => {
  const result = RegisterSchema.safeParse({
    email: 'USER@Example.com',
    displayName: 'Alex',
    password: 'passwordonly',
  });
  assert.equal(result.success, false);
});

test('RegisterSchema normalizes email and accepts strong password', () => {
  const result = RegisterSchema.safeParse({
    email: '  USER@Example.com ',
    displayName: 'Alex',
    password: 'StrongPass123',
  });
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.email, 'user@example.com');
    assert.equal(result.data.defaultCurrency, 'INR');
  }
});

test('LoginSchema requires valid email and non-empty password', () => {
  assert.equal(LoginSchema.safeParse({ email: 'bad', password: '123' }).success, false);
  assert.equal(LoginSchema.safeParse({ email: 'a@b.com', password: '' }).success, false);
  assert.equal(LoginSchema.safeParse({ email: 'a@b.com', password: 'secret' }).success, true);
});

test('CreateAccountSchema and UpdateAccountSchema validate collateral and empty updates', () => {
  const valid = CreateAccountSchema.safeParse({
    name: 'Secured Card',
    accountType: AccountType.CREDIT_CARD_FD_BACKED,
    wallTag: AccountWallTag.CREDIT_LIABILITY,
    creditLimit: '25000.00',
  });
  assert.equal(valid.success, true);
  assert.equal(UpdateAccountSchema.safeParse({}).success, false);
  assert.equal(UpdateAccountSchema.safeParse({ nomineeAdded: true }).success, true);
});

test('CreateCategorySchema and TransactionFilterSchema validate defaults and limits', () => {
  const cat = CreateCategorySchema.safeParse({
    name: 'Groceries',
    kind: CategoryKind.EXPENSE,
    isEssential: true,
    monthlyBudgetLimit: '8000.00',
  });
  assert.equal(cat.success, true);

  const filter = TransactionFilterSchema.safeParse({ limit: '50' });
  assert.equal(filter.success, true);
  if (filter.success) {
    assert.equal(filter.data.limit, 50);
  }
  assert.equal(TransactionFilterSchema.safeParse({ limit: 500 }).success, false);
});

test('MonthlySummaryQuerySchema validates YYYY-MM format', () => {
  assert.equal(MonthlySummaryQuerySchema.safeParse({ month: '2026-12' }).success, true);
  assert.equal(MonthlySummaryQuerySchema.safeParse({ month: '2026-13' }).success, false);
  assert.equal(MonthlySummaryQuerySchema.safeParse({}).success, true);
});

test('StrategyProfileSchema, CreateBucketSchema, and XirrRequestSchema validate inputs', () => {
  assert.equal(
    StrategyProfileSchema.safeParse({
      lifeStageMode: LifeStageMode.TIGHT_MARGIN_INTERN,
      monthlySurvivalBaseline: '18000.00',
      emergencyTargetMonths: 3,
    }).success,
    true,
  );
  assert.equal(
    CreateBucketSchema.safeParse({
      bucketType: BucketType.NEAR_TERM_GOALS,
      name: 'Relocation Fund',
      targetAmount: '50000.00',
      targetDate: '2027-06-01',
    }).success,
    true,
  );
  assert.equal(
    SipProjectionRequestSchema.safeParse({ monthlySip: '5000.00', years: 10 }).success,
    true,
  );
  assert.equal(
    XirrRequestSchema.safeParse({ cashflows: [{ amount: -100, date: '2026-01-01' }] }).success,
    false,
  );
});

test('CreateRecurringRuleSchema validates EMI and cadence defaults', () => {
  const res = CreateRecurringRuleSchema.safeParse({
    accountId: ACCOUNT_A,
    title: 'Education Loan EMI',
    transactionType: TransactionType.EXPENSE,
    amount: '4500.00',
    nextDueAt: '2026-12-25T09:00:00.000Z',
    isEmi: true,
  });
  assert.equal(res.success, true);
  if (res.success) {
    assert.equal(res.data.cadence, RecurringCadence.MONTHLY);
  }
});

test('CreateSalaryRecordSchema, IndiaTaxEstimateRequestSchema, and CreateInsurancePolicySchema validate inputs', () => {
  assert.equal(
    CreateSalaryRecordSchema.safeParse({
      payMonth: '2026-12-01',
      grossPay: '75000.00',
      netCredited: '65000.00',
      conditionalBonus: '100000.00',
    }).success,
    true,
  );
  assert.equal(
    IndiaTaxEstimateRequestSchema.safeParse({ grossAnnualIncome: '1200000.00' }).success,
    true,
  );
  assert.equal(
    CreateInsurancePolicySchema.safeParse({
      policyType: InsurancePolicyType.HEALTH_PERSONAL,
      insurerName: 'Generic Health Co',
      sumInsured: '500000.00',
      roomRentCap: 'No cap',
      copayPct: 0,
    }).success,
    true,
  );
});

test('CreatePresignedUploadSchema and CsvImportRequestSchema validate vault and CSV payloads', () => {
  assert.equal(
    CreatePresignedUploadSchema.safeParse({
      category: DocumentCategory.PAYSLIP,
      filename: 'nov_payslip.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 102400,
    }).success,
    true,
  );
  assert.equal(
    CsvImportRequestSchema.safeParse({
      accountId: ACCOUNT_A,
      csvContent: 'txn_date,description\n2026-11-01,Test',
    }).success,
    true,
  );
});

test('Statement requests require explicit decisions, canonical fields and mutually exclusive resolution', async () => {
  const {
    CreateIngestionBatchSchema,
    ResolveQuarantineSchema,
    IngestionDecisionSchema,
    CommitIngestionSchema,
  } = await import('../dist/index.js');
  const id = '11111111-1111-4111-8111-111111111111';
  assert.ok(
    CreateIngestionBatchSchema.safeParse({ accountId: id, documentId: id, openingBalance: '-1.00' })
      .success,
  );
  assert.ok(
    !CreateIngestionBatchSchema.safeParse({ accountId: id, documentId: id, userId: id }).success,
  );
  assert.ok(!ResolveQuarantineSchema.safeParse({ action: 'DISMISS', reason: ' ' }).success);
  assert.ok(
    !ResolveQuarantineSchema.safeParse({ action: 'DISMISS', reason: 'Malformed', fields: {} })
      .success,
  );
  assert.ok(!IngestionDecisionSchema.safeParse({ rowId: id, transactionType: 'TRANSFER' }).success);
  assert.ok(
    !IngestionDecisionSchema.safeParse({
      rowId: id,
      transactionType: 'EXPENSE',
      counterpartyAccountId: id,
    }).success,
  );
  assert.ok(
    !CommitIngestionSchema.safeParse({
      snapshot: 'a'.repeat(64),
      decisions: [],
      confirm: false,
      acknowledgeDiscrepancy: false,
    }).success,
  );
});

test('merchant actions reject self-merge, forged trust and ambiguous reassignment', async () => {
  const { MergeMerchantSchema, ReviewAliasSchema, UpdateMerchantSchema } =
    await import('../dist/index.js');
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  assert.equal(
    MergeMerchantSchema.safeParse({ sourceId: id, targetId: id.toUpperCase() }).success,
    false,
  );
  assert.equal(ReviewAliasSchema.safeParse({ merchantId: id, newName: 'Coffee' }).success, false);
  assert.equal(
    UpdateMerchantSchema.safeParse({ name: 'Coffee', defaultCategoryId: null, trustRank: 99 })
      .success,
    false,
  );
  assert.ok(ReviewAliasSchema.safeParse({ newName: 'Coffee' }).success);
});

test('Assistant requires explicit confirmation and rejects invalid OCR values', async () => {
  const { ConfirmCategorySchema, ExtractionSchema } = await import('../dist/index.js');
  const categoryId = '01234567-1234-4234-9234-012345678901';
  assert.ok(ConfirmCategorySchema.safeParse({ categoryId, confirm: true }).success);
  for (const confirm of [false, undefined, 'true'])
    assert.ok(!ConfirmCategorySchema.safeParse({ categoryId, confirm }).success);
  const draft = {
    kind: 'receipt',
    amount: '340.00',
    confidence: 0.9,
    description: 'Coffee',
    warnings: [],
    date: '2026-11-02',
  };
  assert.ok(ExtractionSchema.safeParse(draft).success);
  assert.ok(!ExtractionSchema.safeParse({ ...draft, confidence: 1.1 }).success);
});
