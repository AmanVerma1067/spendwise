import { z } from 'zod';
import { IngestionBatchStatus } from './enums.js';

const id = z.string().uuid().toLowerCase();
const money = z.string().regex(/^-?\d+\.\d{2}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const balance = z.string().regex(/^-?\d{1,16}\.\d{2}$/);
const direction = z.enum(['DEBIT', 'CREDIT']);
const classification = z.enum(['INCOME', 'EXPENSE', 'TRANSFER', 'CREDIT_CARD_PAYMENT']);
export const CreateIngestionBatchSchema = z
  .object({
    accountId: id,
    documentId: id,
    openingBalance: balance.optional(),
    closingBalance: balance.optional(),
  })
  .strict();

export const StatementFieldsSchema = z
  .object({
    txn_date: z.string(),
    description: z.string(),
    reference_no: z.string(),
    debit_amount: z.string(),
    credit_amount: z.string(),
    currency: z.string(),
    running_balance: z.string(),
  })
  .strict();
export const ResolveQuarantineSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('FIX'),
      fields: StatementFieldsSchema.refine(
        (fields) => Object.values(fields).every((v) => v.length <= 2048 && !v.includes('\0')),
        'Invalid statement field',
      ),
    })
    .strict(),
  z.object({ action: z.literal('DISMISS'), reason: z.string().trim().min(1).max(500) }).strict(),
]);

export const IngestionDecisionSchema = z
  .object({
    rowId: id,
    transactionType: classification,
    counterpartyAccountId: id.optional(),
    matchTransactionId: id.optional(),
    confirmSeparate: z.literal(true).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const linked = ['TRANSFER', 'CREDIT_CARD_PAYMENT'].includes(value.transactionType);
    if (linked !== Boolean(value.counterpartyAccountId))
      ctx.addIssue({
        code: 'custom',
        message: 'Supply another account only for transfers and card payments',
      });
    if (value.matchTransactionId && value.confirmSeparate)
      ctx.addIssue({ code: 'custom', message: 'Choose either a match or a separate movement' });
  });
export const ReviewIngestionSchema = z
  .object({
    snapshot: digest,
    decisions: z.array(IngestionDecisionSchema).max(5000),
  })
  .strict();
export const CommitIngestionSchema = ReviewIngestionSchema.extend({
  confirm: z.literal(true),
  acknowledgeDiscrepancy: z.boolean(),
});
export const BatchSummarySchema = z.object({
  id,
  accountId: id,
  documentId: id,
  fileSha256: digest,
  status: z.nativeEnum(IngestionBatchStatus),
  currency: z.string(),
  parserVersion: z.string(),
  totalRows: count,
  stagedRows: count,
  quarantinedRows: count,
  curatedRows: count,
  createdAt: z.string(),
  failure: z.string().nullable(),
  openingBalance: money.nullable(),
  closingBalance: money.nullable(),
});
export const StagedRowSchema = z.object({
  merchantId: id.nullable().optional(),
  id,
  rowNumber: count,
  occurredAt: z.string(),
  description: z.string(),
  referenceNo: z.string(),
  amount: money,
  currency: z.string(),
  direction,
  runningBalance: money.nullable(),
  externalRefHash: digest,
  transactionType: classification.nullable(),
  transactionId: id.nullable(),
  isDuplicate: z.boolean(),
  duplicateOfRowId: id.nullable(),
  candidates: z.array(
    z.object({
      transactionId: id,
      transactionType: classification,
      otherAccountId: id.nullable(),
      date: z.string(),
      description: z.string().nullable(),
    }),
  ),
});
export const QuarantineRowSchema = z.object({
  id,
  rowNumber: count,
  rawRow: z.array(z.string()),
  fields: StatementFieldsSchema,
  errorCode: z.string(),
  errorMessage: z.string(),
  resolution: z.enum(['OPEN', 'FIXED', 'DISMISSED']),
  reason: z.string().nullable(),
  resolvedAt: z.string().nullable(),
});
export const ReconciliationSchema = z.object({
  batch: BatchSummarySchema,
  rows: z.array(StagedRowSchema),
  quarantine: z.array(QuarantineRowSchema),
  snapshot: digest,
  openingBalance: money.nullable(),
  closingBalance: money.nullable(),
  openingInferred: z.boolean(),
  statementMovement: money,
  remainingToPost: money,
  discrepancy: money.nullable(),
  verification: z.enum(['BALANCED', 'DISCREPANCY', 'UNVERIFIED']),
});
export const IngestionResultSchema = z.object({
  batchId: id,
  inserted: count,
  matched: count,
  remainingToPost: money,
});
export type CreateIngestionBatchDto = z.infer<typeof CreateIngestionBatchSchema>;
export type StatementFields = z.infer<typeof StatementFieldsSchema>;
export type ResolveQuarantineDto = z.infer<typeof ResolveQuarantineSchema>;
export type IngestionDecision = z.infer<typeof IngestionDecisionSchema>;
export type ReviewIngestionDto = z.infer<typeof ReviewIngestionSchema>;
export type CommitIngestionDto = z.infer<typeof CommitIngestionSchema>;
export type BatchSummary = z.infer<typeof BatchSummarySchema>;
export type StagedRow = z.infer<typeof StagedRowSchema>;
export type QuarantineRow = z.infer<typeof QuarantineRowSchema>;
export type Reconciliation = z.infer<typeof ReconciliationSchema>;
export type IngestionResult = z.infer<typeof IngestionResultSchema>;
