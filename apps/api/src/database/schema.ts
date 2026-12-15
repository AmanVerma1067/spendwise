import { desc, sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Core authentication, accounts, and tenant tables.
 * Additional Phase 1-3 tables are specified in docs/database/schema-design.md.
 */
export const accountTypeEnum = pgEnum('account_type', [
  'BANK_CHECKING',
  'BANK_SAVINGS',
  'CASH_WALLET',
  'CREDIT_CARD_UNSECURED',
  'CREDIT_CARD_FD_BACKED',
  'FIXED_DEPOSIT',
  'COLLATERAL_FD',
  'DEBT_FUND',
  'INDEX_FUND',
  'RETIREMENT_EPF',
]);

export const accountWallTagEnum = pgEnum('account_wall_tag', [
  'INCOME_BILLS',
  'EMERGENCY_SHIELD',
  'INVESTMENTS',
  'CREDIT_LIABILITY',
  'COLLATERAL_LOCKED',
]);

export const bucketTypeEnum = pgEnum('bucket_type', [
  'EMERGENCY_SHIELD',
  'NEAR_TERM_GOALS',
  'LONG_TERM_WEALTH',
]);

export const categoryKindEnum = pgEnum('category_kind', ['INCOME', 'EXPENSE']);

export const transactionTypeEnum = pgEnum('transaction_type', [
  'INCOME',
  'EXPENSE',
  'TRANSFER',
  'CREDIT_CARD_PAYMENT',
  'INVESTMENT_CONTRIBUTION',
  'INVESTMENT_REDEMPTION',
  'ADJUSTMENT',
]);

export const lifeStageModeEnum = pgEnum('life_stage_mode', [
  'TIGHT_MARGIN_INTERN',
  'STABILIZING_EARLY_CAREER',
  'FULL_TIME_WEALTH_BUILDING',
]);

export const bucketStatusEnum = pgEnum('bucket_status', ['BUILDING', 'FULL', 'PAUSED']);

export const recurringCadenceEnum = pgEnum('recurring_cadence', [
  'MONTHLY',
  'QUARTERLY',
  'YEARLY',
]);

export const taxRegimeEnum = pgEnum('tax_regime', ['NEW', 'OLD']);

export const insurancePolicyTypeEnum = pgEnum('insurance_policy_type', [
  'HEALTH_EMPLOYER',
  'HEALTH_PERSONAL',
  'TERM_LIFE',
]);

export const documentCategoryEnum = pgEnum('document_category', [
  'PAYSLIP',
  'STATEMENT',
  'INSURANCE',
  'TAX',
  'RECEIPT',
]);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  defaultCurrency: char('default_currency', { length: 3 }).notNull().default('INR'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const refreshSessions = pgTable(
  'refresh_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    userAgent: text('user_agent'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('refresh_sessions_user_id_idx').on(table.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    institutionName: text('institution_name'),
    accountType: accountTypeEnum('account_type').notNull(),
    wallTag: accountWallTagEnum('wall_tag').notNull(),
    bucketType: bucketTypeEnum('bucket_type'),
    currency: char('currency', { length: 3 }).notNull().default('INR'),
    currentBalance: numeric('current_balance', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    creditLimit: numeric('credit_limit', { precision: 18, scale: 2 }),
    collateralFdAccountId: uuid('collateral_fd_account_id').references(
      (): AnyPgColumn => accounts.id,
      { onDelete: 'set null' },
    ),
    nomineeAdded: boolean('nominee_added').notNull().default(false),
    nomineeUpdatedAt: timestamp('nominee_updated_at', { withTimezone: true }),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('accounts_user_archived_idx').on(table.userId, table.isArchived),
    index('accounts_user_wall_idx').on(table.userId, table.wallTag),
    check('accounts_credit_limit_positive_chk', sql`${table.creditLimit} IS NULL OR ${table.creditLimit} > 0`),
    check(
      'accounts_collateral_not_self_chk',
      sql`${table.collateralFdAccountId} IS NULL OR ${table.collateralFdAccountId} <> ${table.id}`,
    ),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: categoryKindEnum('kind').notNull(),
    isEssential: boolean('is_essential').notNull().default(false),
    monthlyBudgetLimit: numeric('monthly_budget_limit', { precision: 18, scale: 2 }),
    icon: text('icon'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('categories_user_name_kind_uidx').on(table.userId, sql`lower(${table.name})`, table.kind),
  ],
);

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    counterpartyAccountId: uuid('counterparty_account_id').references(() => accounts.id, {
      onDelete: 'restrict',
    }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    transactionType: transactionTypeEnum('transaction_type').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('INR'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    merchantRaw: text('merchant_raw'),
    notes: text('notes'),
    externalRefHash: text('external_ref_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('transactions_user_occurred_id_idx').on(
      table.userId,
      desc(table.occurredAt),
      desc(table.id),
    ),
    index('transactions_user_account_occurred_idx').on(
      table.userId,
      table.accountId,
      desc(table.occurredAt),
    ),
    uniqueIndex('transactions_external_ref_uidx')
      .on(table.userId, table.accountId, table.externalRefHash)
      .where(sql`${table.externalRefHash} IS NOT NULL`),
    check('transactions_amount_positive_chk', sql`${table.amount} > 0`),
    check(
      'transactions_counterparty_differs_chk',
      sql`${table.counterpartyAccountId} IS NULL OR ${table.counterpartyAccountId} <> ${table.accountId}`,
    ),
    check(
      'transactions_transfer_requires_counterparty_chk',
      sql`${table.transactionType} NOT IN ('TRANSFER', 'CREDIT_CARD_PAYMENT') OR ${table.counterpartyAccountId} IS NOT NULL`,
    ),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    requestMethod: text('request_method').notNull(),
    requestPath: text('request_path').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [uniqueIndex('idempotency_user_key_uidx').on(table.userId, table.idempotencyKey)],
);

export const strategyProfiles = pgTable('strategy_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  lifeStageMode: lifeStageModeEnum('life_stage_mode')
    .notNull()
    .default('STABILIZING_EARLY_CAREER'),
  currency: char('currency', { length: 3 }).notNull().default('INR'),
  monthlySurvivalBaseline: numeric('monthly_survival_baseline', {
    precision: 18,
    scale: 2,
  }).notNull(),
  emergencyTargetMonths: integer('emergency_target_months').notNull().default(6),
  emiCeilingPct: numeric('emi_ceiling_pct', { precision: 5, scale: 2 })
    .notNull()
    .default('30.00'),
  creditUtilizationAlertPct: numeric('credit_utilization_alert_pct', {
    precision: 5,
    scale: 2,
  })
    .notNull()
    .default('30.00'),
  autoSweepMinThreshold: numeric('auto_sweep_min_threshold', { precision: 18, scale: 2 }),
  peLowBand: numeric('pe_low_band', { precision: 6, scale: 2 }),
  peHighBand: numeric('pe_high_band', { precision: 6, scale: 2 }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const buckets = pgTable(
  'buckets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bucketType: bucketTypeEnum('bucket_type').notNull(),
    name: text('name').notNull(),
    targetAmount: numeric('target_amount', { precision: 18, scale: 2 }).notNull(),
    targetDate: date('target_date'),
    status: bucketStatusEnum('status').notNull().default('BUILDING'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('buckets_user_type_idx').on(table.userId, table.bucketType)],
);

export const recurringRules = pgTable(
  'recurring_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    counterpartyAccountId: uuid('counterparty_account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    transactionType: transactionTypeEnum('transaction_type').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('INR'),
    cadence: recurringCadenceEnum('cadence').notNull().default('MONTHLY'),
    nextDueAt: timestamp('next_due_at', { withTimezone: true }).notNull(),
    isEmi: boolean('is_emi').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('recurring_rules_user_due_idx').on(table.userId, table.isActive, table.nextDueAt),
    check('recurring_amount_positive_chk', sql`${table.amount} > 0`),
  ],
);

export const salaryRecords = pgTable(
  'salary_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    payMonth: date('pay_month').notNull(),
    grossPay: numeric('gross_pay', { precision: 18, scale: 2 }).notNull(),
    basicPay: numeric('basic_pay', { precision: 18, scale: 2 }).notNull().default('0.00'),
    allowances: numeric('allowances', { precision: 18, scale: 2 }).notNull().default('0.00'),
    epfEmployee: numeric('epf_employee', { precision: 18, scale: 2 }).notNull().default('0.00'),
    epfEmployer: numeric('epf_employer', { precision: 18, scale: 2 }).notNull().default('0.00'),
    professionalTax: numeric('professional_tax', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    tdsDeducted: numeric('tds_deducted', { precision: 18, scale: 2 }).notNull().default('0.00'),
    conditionalBonus: numeric('conditional_bonus', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    netCredited: numeric('net_credited', { precision: 18, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('salary_records_user_month_idx').on(table.userId, table.payMonth)],
);

export const taxProfiles = pgTable('tax_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  taxYear: text('tax_year').notNull().default('2026-27'),
  preferredRegime: taxRegimeEnum('preferred_regime').notNull().default('NEW'),
  checklistJson: jsonb('checklist_json')
    .$type<{ form16Verified: boolean; form26asReconciled: boolean; aisVerified: boolean }>()
    .notNull()
    .default({ form16Verified: false, form26asReconciled: false, aisVerified: false }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const insurancePolicies = pgTable(
  'insurance_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    policyType: insurancePolicyTypeEnum('policy_type').notNull(),
    insurerName: text('insurer_name').notNull(),
    sumInsured: numeric('sum_insured', { precision: 18, scale: 2 }).notNull(),
    annualPremium: numeric('annual_premium', { precision: 18, scale: 2 })
      .notNull()
      .default('0.00'),
    roomRentCap: text('room_rent_cap'),
    copayPct: numeric('copay_pct', { precision: 5, scale: 2 }),
    waitingPeriodMonths: integer('waiting_period_months'),
    renewalDate: date('renewal_date'),
    nomineeAdded: boolean('nominee_added').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('insurance_policies_user_idx').on(table.userId)],
);

export const epfAccounts = pgTable('epf_accounts', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  uanNumberMasked: text('uan_number_masked'),
  currentBalance: numeric('current_balance', { precision: 18, scale: 2 })
    .notNull()
    .default('0.00'),
  nomineeAdded: boolean('nominee_added').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: documentCategoryEnum('category').notNull(),
    s3Key: text('s3_key').notNull().unique(),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sha256: text('sha256'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('documents_user_idx').on(table.userId)],
);
