import { z } from 'zod';
import {
  AccountType,
  AccountWallTag,
  BucketType,
  CategoryKind,
  DocumentCategory,
  InsurancePolicyType,
  LifeStageMode,
  RecurringCadence,
  SUPPORTED_CURRENCY_CODES,
  TaxRegime,
  TransactionType,
} from './enums.js';

export const DecimalMoneyStringSchema = z
  .string()
  .regex(/^-?\d+(\.\d{1,2})?$/, 'Must be a valid decimal monetary amount with up to 2 decimals');

export const NonNegativeDecimalMoneyStringSchema = z
  .string()
  .regex(
    /^\d+(\.\d{1,2})?$/,
    'Must be a non-negative decimal monetary amount with up to 2 decimals',
  );

export const PositiveDecimalMoneyStringSchema = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, 'Must be a positive decimal monetary amount with up to 2 decimals')
  .refine((val) => Number(val) > 0, 'Amount must be greater than zero');

export const IsoCalendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine((raw) => {
    const [y, m, d] = raw.split('-').map(Number);
    if (!y || !m || !d) return false;
    const candidate = new Date(Date.UTC(y, m - 1, d));
    return (
      candidate.getUTCFullYear() === y &&
      candidate.getUTCMonth() === m - 1 &&
      candidate.getUTCDate() === d
    );
  }, 'Date must be a valid calendar date');

export const CreateAccountSchema = z.object({
  name: z.string().trim().min(1).max(120),
  institutionName: z.string().trim().max(120).optional(),
  accountType: z.nativeEnum(AccountType),
  wallTag: z.nativeEnum(AccountWallTag),
  bucketType: z.nativeEnum(BucketType).optional(),
  currency: z.enum(SUPPORTED_CURRENCY_CODES).default('INR'),
  openingBalance: DecimalMoneyStringSchema.default('0.00'),
  creditLimit: PositiveDecimalMoneyStringSchema.optional(),
  collateralFdAccountId: z.string().uuid().optional(),
  nomineeAdded: z.boolean().default(false),
});

export const UpdateAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    institutionName: z.string().trim().max(120).nullable().optional(),
    wallTag: z.nativeEnum(AccountWallTag).optional(),
    bucketType: z.nativeEnum(BucketType).nullable().optional(),
    creditLimit: PositiveDecimalMoneyStringSchema.nullable().optional(),
    collateralFdAccountId: z.string().uuid().nullable().optional(),
    nomineeAdded: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, 'At least one field must be provided');

export const CreateTransactionSchema = z
  .object({
    accountId: z.string().uuid(),
    counterpartyAccountId: z.string().uuid().optional(),
    transactionType: z.nativeEnum(TransactionType),
    amount: PositiveDecimalMoneyStringSchema,
    currency: z.enum(SUPPORTED_CURRENCY_CODES).default('INR'),
    occurredAt: z.string().datetime(),
    categoryId: z.string().uuid().optional(),
    merchantRaw: z.string().trim().max(160).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    const requiresCounterparty =
      data.transactionType === TransactionType.TRANSFER ||
      data.transactionType === TransactionType.CREDIT_CARD_PAYMENT;

    if (requiresCounterparty && !data.counterpartyAccountId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['counterpartyAccountId'],
        message: 'Transfers and credit card payments require a counterpartyAccountId',
      });
    }

    if (data.counterpartyAccountId && data.counterpartyAccountId === data.accountId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['counterpartyAccountId'],
        message: 'counterpartyAccountId must differ from accountId',
      });
    }
  });

export const StrategyProfileSchema = z.object({
  lifeStageMode: z.nativeEnum(LifeStageMode),
  currency: z.enum(SUPPORTED_CURRENCY_CODES).default('INR'),
  monthlySurvivalBaseline: PositiveDecimalMoneyStringSchema,
  emergencyTargetMonths: z.number().int().min(1).max(24).default(6),
  emiCeilingPct: z.number().min(5).max(60).default(30),
  creditUtilizationAlertPct: z.number().min(5).max(90).default(30),
  autoSweepMinThreshold: DecimalMoneyStringSchema.optional(),
  peLowBand: z.number().positive().max(100).optional(),
  peHighBand: z.number().positive().max(100).optional(),
});

export const CreateBucketSchema = z.object({
  bucketType: z.nativeEnum(BucketType),
  name: z.string().trim().min(1).max(120),
  targetAmount: PositiveDecimalMoneyStringSchema,
  targetDate: IsoCalendarDateSchema.optional(),
});

export const SipProjectionRequestSchema = z.object({
  monthlySip: PositiveDecimalMoneyStringSchema,
  annualStepUpPct: z.number().min(0).max(50).default(10),
  annualReturnPct: z.number().min(1).max(30).default(12),
  years: z.number().int().min(1).max(50).default(10),
});

export const XirrRequestSchema = z.object({
  cashflows: z
    .array(
      z.object({
        amount: z.number().refine((v) => v !== 0, 'Cashflow amount cannot be zero'),
        date: IsoCalendarDateSchema,
      }),
    )
    .min(2),
});

export const CreateRecurringRuleSchema = z.object({
  accountId: z.string().uuid(),
  counterpartyAccountId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(120),
  transactionType: z.nativeEnum(TransactionType),
  amount: PositiveDecimalMoneyStringSchema,
  currency: z.enum(SUPPORTED_CURRENCY_CODES).default('INR'),
  cadence: z.nativeEnum(RecurringCadence).default(RecurringCadence.MONTHLY),
  nextDueAt: z.string().datetime(),
  isEmi: z.boolean().default(false),
});

export const CreateSalaryRecordSchema = z.object({
  payMonth: IsoCalendarDateSchema,
  grossPay: PositiveDecimalMoneyStringSchema,
  basicPay: DecimalMoneyStringSchema.default('0.00'),
  allowances: DecimalMoneyStringSchema.default('0.00'),
  epfEmployee: DecimalMoneyStringSchema.default('0.00'),
  epfEmployer: DecimalMoneyStringSchema.default('0.00'),
  professionalTax: DecimalMoneyStringSchema.default('0.00'),
  tdsDeducted: DecimalMoneyStringSchema.default('0.00'),
  conditionalBonus: NonNegativeDecimalMoneyStringSchema.default('0.00'),
  netCredited: PositiveDecimalMoneyStringSchema,
});

export const IndiaTaxEstimateRequestSchema = z.object({
  grossAnnualIncome: PositiveDecimalMoneyStringSchema,
  oldRegimeDeductions: DecimalMoneyStringSchema.default('0.00'),
});

export const UpdateTaxChecklistSchema = z.object({
  taxYear: z.string().default('2026-27'),
  preferredRegime: z.nativeEnum(TaxRegime).default(TaxRegime.NEW),
  form16Verified: z.boolean().default(false),
  form26asReconciled: z.boolean().default(false),
  aisVerified: z.boolean().default(false),
});

export const CreateInsurancePolicySchema = z.object({
  policyType: z.nativeEnum(InsurancePolicyType),
  insurerName: z.string().trim().min(1).max(120),
  sumInsured: PositiveDecimalMoneyStringSchema,
  annualPremium: DecimalMoneyStringSchema.default('0.00'),
  roomRentCap: z.string().trim().max(80).optional(),
  copayPct: z.number().min(0).max(100).optional(),
  waitingPeriodMonths: z.number().int().min(0).max(60).optional(),
  renewalDate: IsoCalendarDateSchema.optional(),
  nomineeAdded: z.boolean().default(false),
});

export const UpsertEpfAccountSchema = z.object({
  uanNumberMasked: z.string().trim().max(32).optional(),
  currentBalance: DecimalMoneyStringSchema.default('0.00'),
  nomineeAdded: z.boolean().default(false),
});

export const CreatePresignedUploadSchema = z.object({
  category: z.nativeEnum(DocumentCategory),
  filename: z.string().trim().min(1).max(160),
  mimeType: z
    .enum([
      'application/pdf',
      'text/csv',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/png',
      'image/jpeg',
    ])
    .default('application/pdf'),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(20 * 1024 * 1024),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
});

export const CsvImportRowDecisionSchema = z
  .object({
    rowNumber: z.number().int().min(2),
    transactionType: z.enum([
      TransactionType.INCOME,
      TransactionType.EXPENSE,
      TransactionType.TRANSFER,
      TransactionType.CREDIT_CARD_PAYMENT,
    ]),
    counterpartyAccountId: z.string().uuid().optional(),
    skip: z.boolean().optional(),
    matchExistingTransactionId: z.string().uuid().optional(),
    allowDuplicateTransfer: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    const needsCounterparty =
      !data.skip &&
      (data.transactionType === TransactionType.TRANSFER ||
        data.transactionType === TransactionType.CREDIT_CARD_PAYMENT);
    if (needsCounterparty && !data.counterpartyAccountId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['counterpartyAccountId'],
        message: 'Transfers and credit card payments require a counterpartyAccountId',
      });
    }
    if (data.matchExistingTransactionId && data.allowDuplicateTransfer) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['matchExistingTransactionId'],
        message: 'Cannot both match an existing transaction and allow a duplicate transfer',
      });
    }
  });

export const CsvImportRequestSchema = z.object({
  accountId: z.string().uuid(),
  csvContent: z
    .string()
    .min(1)
    .max(2 * 1024 * 1024),
  previewDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  rowDecisions: z.array(CsvImportRowDecisionSchema).max(5000).optional(),
});

export const CsvImportCommitRequestSchema = z.object({
  accountId: z.string().uuid(),
  csvContent: z
    .string()
    .min(1)
    .max(2 * 1024 * 1024),
  previewDigest: z.string().regex(/^[a-f0-9]{64}$/i, 'previewDigest is required to commit CSV'),
  rowDecisions: z.array(CsvImportRowDecisionSchema).max(5000).optional(),
});

export const RegisterSchema = z.object({
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(80),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include at least one letter')
    .regex(/\d/, 'Password must include at least one number'),
  defaultCurrency: z.enum(SUPPORTED_CURRENCY_CODES).default('INR'),
});

export const LoginSchema = z.object({
  email: z.string().trim().email('Valid email address is required').toLowerCase(),
  password: z.string().min(1, 'Password is required').max(128),
});

export const RefreshTokenSchema = z.object({
  refreshToken: z.string().trim().min(16, 'Refresh token is required'),
});

export const LogoutSchema = z.object({
  refreshToken: z.string().trim().min(16).optional(),
});

export type RegisterDto = z.infer<typeof RegisterSchema>;
export type LoginDto = z.infer<typeof LoginSchema>;
export type RefreshTokenDto = z.infer<typeof RefreshTokenSchema>;
export type LogoutDto = z.infer<typeof LogoutSchema>;

export const CreateCategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.nativeEnum(CategoryKind),
  isEssential: z.boolean().default(false),
  monthlyBudgetLimit: PositiveDecimalMoneyStringSchema.optional(),
  icon: z.string().trim().max(40).optional(),
});

export const TransactionFilterSchema = z.object({
  accountId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  transactionType: z.nativeEnum(TransactionType).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const MonthlySummaryQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be in YYYY-MM format')
    .optional(),
});

export type CreateCategoryDto = z.infer<typeof CreateCategorySchema>;
export type TransactionFilterDto = z.infer<typeof TransactionFilterSchema>;
export type MonthlySummaryQueryDto = z.infer<typeof MonthlySummaryQuerySchema>;

export type CreateAccountDto = z.infer<typeof CreateAccountSchema>;
export type UpdateAccountDto = z.infer<typeof UpdateAccountSchema>;
export type CreateTransactionDto = z.infer<typeof CreateTransactionSchema>;
export type StrategyProfileDto = z.infer<typeof StrategyProfileSchema>;
export type CreateBucketDto = z.infer<typeof CreateBucketSchema>;
export type SipProjectionRequestDto = z.infer<typeof SipProjectionRequestSchema>;
export type XirrRequestDto = z.infer<typeof XirrRequestSchema>;
export type CreateRecurringRuleDto = z.infer<typeof CreateRecurringRuleSchema>;
export type CreateSalaryRecordDto = z.infer<typeof CreateSalaryRecordSchema>;
export type IndiaTaxEstimateRequestDto = z.infer<typeof IndiaTaxEstimateRequestSchema>;
export type UpdateTaxChecklistDto = z.infer<typeof UpdateTaxChecklistSchema>;
export type CreateInsurancePolicyDto = z.infer<typeof CreateInsurancePolicySchema>;
export type UpsertEpfAccountDto = z.infer<typeof UpsertEpfAccountSchema>;
export type CreatePresignedUploadDto = z.infer<typeof CreatePresignedUploadSchema>;
export type CsvImportRowDecisionDto = z.infer<typeof CsvImportRowDecisionSchema>;
export type CsvImportRequestDto = z.infer<typeof CsvImportRequestSchema>;
export type CsvImportCommitRequestDto = z.infer<typeof CsvImportCommitRequestSchema>;
