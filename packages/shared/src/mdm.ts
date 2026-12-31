import { z } from 'zod';
import { MerchantReviewStatus } from './enums.js';
const id = z.string().uuid().toLowerCase();
const name = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((v) => !v.includes('\0'));
export const MerchantSchema = z.object({
  id,
  name: z.string(),
  defaultCategoryId: id.nullable(),
  trustRank: z.number().int(),
  status: z.nativeEnum(MerchantReviewStatus),
  mergedIntoId: id.nullable(),
});
export const CandidateSchema = z.object({ id, name: z.string(), score: z.number().min(0).max(1) });
export const AliasSchema = z.object({
  id,
  merchantId: id.nullable(),
  raw: z.string(),
  normalized: z.string(),
  status: z.nativeEnum(MerchantReviewStatus),
  candidates: z.array(CandidateSchema).max(3),
});
export const DirectorySchema = z.object({
  merchants: MerchantSchema.array(),
  aliases: AliasSchema.array(),
  history: z.array(
    z.object({
      id,
      action: z.string(),
      targetId: id,
      sourceId: id.nullable(),
      rule: z.string(),
      before: z.record(z.unknown()),
      createdAt: z.string(),
    }),
  ),
});
export const ResolveMerchantSchema = z
  .object({
    descriptor: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .refine((s) => !s.includes('\0')),
  })
  .strict();
export const ReviewAliasSchema = z.union([
  z.object({ merchantId: id }).strict(),
  z.object({ newName: name }).strict(),
]);
export const UpdateMerchantSchema = z.object({ name, defaultCategoryId: id.nullable() }).strict();
export const MergeMerchantSchema = z
  .object({
    sourceId: id,
    targetId: id,
    overrideName: name.optional(),
    previewDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .refine((v) => v.sourceId !== v.targetId, 'Choose distinct merchants');
export const MergePreviewSchema = z.object({
  previewDigest: z.string(),
  source: MerchantSchema,
  target: MerchantSchema,
  name: z.string(),
  defaultCategoryId: id.nullable(),
  rule: z.string(),
  aliases: z.number(),
  transactions: z.number(),
  stagedRows: z.number(),
});
export type MerchantDto = z.infer<typeof MerchantSchema>;
export type MerchantCandidate = z.infer<typeof CandidateSchema>;
export type MerchantAliasDto = z.infer<typeof AliasSchema>;
export type MerchantDirectory = z.infer<typeof DirectorySchema>;
export type ReviewAliasDto = z.infer<typeof ReviewAliasSchema>;
export type UpdateMerchantDto = z.infer<typeof UpdateMerchantSchema>;
export type MergeMerchantDto = z.infer<typeof MergeMerchantSchema>;
export type MergePreviewDto = z.infer<typeof MergePreviewSchema>;
export type ResolveMerchantDto = z.infer<typeof ResolveMerchantSchema>;
