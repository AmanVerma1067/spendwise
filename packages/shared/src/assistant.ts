import { z } from 'zod';

export const ConfirmCategorySchema = z
  .object({ categoryId: z.string().uuid(), confirm: z.literal(true) })
  .strict();
export type ConfirmCategoryDto = z.infer<typeof ConfirmCategorySchema>;
export const ChatSchema = z.object({
  answer: z.string(),
  source: z.string(),
  period: z.string(),
  degraded: z.boolean(),
  citations: z
    .array(
      z.object({
        documentId: z.string().uuid(),
        chunkIndex: z.number().int(),
        excerpt: z.string(),
      }),
    )
    .max(5),
});
export const AnomaliesSchema = z.array(
  z.object({ category: z.string(), month: z.string(), spent: z.string(), currency: z.string() }),
);
export const SuggestionsSchema = z.array(
  z.object({
    transactionId: z.string().uuid(),
    proposedCategory: z.string(),
    confidence: z.number().min(0).max(1),
    reason: z.string(),
    description: z.string(),
  }),
);
export const ExtractionSchema = z.object({
  kind: z.enum(['receipt', 'payslip']),
  amount: z.string().regex(/^\d+\.\d{2}$/),
  date: z.string().date(),
  description: z.string(),
  confidence: z.number().min(0).max(1),
  warnings: z.array(z.string()),
});
