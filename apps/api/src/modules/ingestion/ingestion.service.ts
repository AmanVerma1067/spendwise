import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IngestionBatchStatus as Status,
  type CommitIngestionDto,
  type CreateIngestionBatchDto,
  type IngestionResult,
  type ResolveQuarantineDto,
  type ReviewIngestionDto,
} from '@spendwise/shared';
import { and, desc, eq } from 'drizzle-orm';
import { claimIdempotency, storeIdempotencyResponse } from '../../common/utils/idempotency.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, ingestionBatches as batches, quarantine, staging } from '../../database/schema';
import { DocumentsService } from '../documents/documents.service';
import type { DbTransaction } from '../ledger/ledger.service';
import { post } from './post';
import { project, reconcile, summary } from './reconcile';
import { readSource } from './source';
import { readStatement, validateRow } from './statement';
import { StatementQueue } from './statement.queue';

const owned = (userId: string, id: string) => and(eq(batches.userId, userId), eq(batches.id, id));
async function lock(tx: DbTransaction, userId: string, id: string) {
  const [batch] = await tx.select().from(batches).where(owned(userId, id)).for('update');
  if (!batch) throw new NotFoundException('Batch not found');
  return batch;
}
function status(staged: number, open: number) {
  return staged === 0
    ? Status.FAILED
    : open
      ? Status.PARTIAL_WITH_QUARANTINE
      : Status.STAGING_PARSED;
}

@Injectable()
export class IngestionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly vault: DocumentsService,
    private readonly queue: StatementQueue,
  ) {}
  async list(userId: string) {
    return (
      await this.db.db
        .select()
        .from(batches)
        .where(eq(batches.userId, userId))
        .orderBy(desc(batches.createdAt))
        .limit(50)
    ).map(summary);
  }
  private async get(userId: string, id: string) {
    const [b] = await this.db.db.select().from(batches).where(owned(userId, id));
    if (!b) throw new NotFoundException('Batch not found');
    return b;
  }
  async create(userId: string, body: CreateIngestionBatchDto, idempotencyKey: string) {
    const { accountId, documentId } = body;
    const [account] = await this.db.db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, userId),
          eq(accounts.id, accountId),
          eq(accounts.isArchived, false),
        ),
      );
    if (!account) throw new NotFoundException('Account not found');
    const source = await readSource(this.vault, userId, documentId);
    const id = await this.db.db.transaction(async (tx) => {
      const claim = await claimIdempotency<{ id: string }>(tx, {
        userId,
        idempotencyKey,
        method: 'POST',
        path: '/api/v1/ingestion/batches',
        body,
      });
      if (claim?.replayed) return claim.replayed.id;
      const [batch] = await tx
        .insert(batches)
        .values({
          ...body,
          userId,
          fileSha256: source.fileSha256,
          parserVersion: 'statement-1/csv-v1-occurrence',
          currency: account.currency.trim(),
        })
        .onConflictDoNothing({ target: [batches.userId, batches.accountId, batches.fileSha256] })
        .returning();
      if (!batch) {
        const [existing] = await tx
          .select({ id: batches.id })
          .from(batches)
          .where(
            and(
              eq(batches.userId, userId),
              eq(batches.accountId, accountId),
              eq(batches.fileSha256, source.fileSha256),
            ),
          );
        throw new ConflictException({
          error: 'DUPLICATE_BATCH',
          batchId: existing?.id,
          message: 'This statement already has a batch',
        });
      }
      await storeIdempotencyResponse(tx, userId, claim, 201, { id: batch.id });
      return batch.id;
    });
    const batch = await this.get(userId, id);
    if (batch.status !== Status.RAW_UPLOADED || (await this.queue.enqueue(userId, id)))
      return summary(batch);
    return this.parse(userId, id, source);
  }
  async parse(userId: string, id: string, source?: Awaited<ReturnType<typeof readSource>>) {
    const batch = await this.get(userId, id);
    if (batch.status !== Status.RAW_UPLOADED) return summary(batch);
    const file = source ?? (await readSource(this.vault, userId, batch.documentId));
    if (batch.fileSha256 !== file.fileSha256)
      throw new ConflictException('Statement bytes changed');
    const valid: (typeof staging.$inferInsert)[] = [];
    const invalid: (typeof quarantine.$inferInsert)[] = [];
    const occurrences = new Map<string, number>();
    const seen = new Set<string>();
    let failure: string | null = null;
    let records: Awaited<ReturnType<typeof readStatement>> = [];
    try {
      records = await readStatement(file.bytes, file.xlsx);
    } catch (err) {
      failure =
        err instanceof BadRequestException
          ? err.message
          : 'Invalid or unsupported statement. Use UTF-8 CSV or a single data-only XLSX sheet.';
    }
    for (const { rowNumber, fields, rawRow, wrongWidth } of records) {
      const row = { userId, batchId: id, rowNumber };
      let parsed = validateRow(batch.accountId, batch.currency, fields, 0, wrongWidth);
      if (parsed.ok && parsed.value.legacyHash) {
        const key = parsed.value.legacyHash;
        const index = occurrences.get(key) ?? 0;
        occurrences.set(key, index + 1);
        if (index) parsed = validateRow(batch.accountId, batch.currency, fields, index);
      }
      if (parsed.ok) {
        const hash = parsed.value.externalRefHash;
        valid.push({ ...row, ...parsed.value, isDuplicate: seen.has(hash) });
        seen.add(hash);
      } else
        invalid.push({
          ...row,
          rawRow,
          fields,
          errorCode: parsed.errorCode,
          errorMessage: parsed.errorMessage,
        });
    }
    return this.db.db.transaction(async (tx) => {
      const current = await lock(tx, userId, id);
      if (current.status !== Status.RAW_UPLOADED) return summary(current);
      for (let i = 0; i < valid.length; i += 250)
        await tx.insert(staging).values(valid.slice(i, i + 250));
      for (let i = 0; i < invalid.length; i += 250)
        await tx.insert(quarantine).values(invalid.slice(i, i + 250));
      const [saved] = await tx
        .update(batches)
        .set({
          totalRows: records.length,
          stagedRows: valid.length,
          quarantinedRows: invalid.length,
          status: status(valid.length, invalid.length),
          failure,
          updatedAt: new Date(),
        })
        .where(owned(userId, id))
        .returning();
      return summary(saved!);
    });
  }
  async resolve(userId: string, rowId: string, body: ResolveQuarantineDto) {
    return this.db.db.transaction(async (tx) => {
      const where = and(eq(quarantine.userId, userId), eq(quarantine.id, rowId));
      const [lookup] = await tx.select({ id: quarantine.batchId }).from(quarantine).where(where);
      if (!lookup) throw new NotFoundException('Quarantine row not found');
      const batch = await lock(tx, userId, lookup.id);
      const [row] = await tx.select().from(quarantine).where(where).for('update');
      if (!row || row.resolution !== 'OPEN' || batch.status === Status.CURATED_APPLIED)
        throw new ConflictException('Row already resolved');
      const { id } = batch;
      if (body.action === 'FIX') {
        let parsed = validateRow(batch.accountId, batch.currency, body.fields, 0);
        if (parsed.ok && parsed.value.legacyHash) {
          const prior = await tx
            .select({ id: staging.id })
            .from(staging)
            .where(
              and(
                eq(staging.userId, userId),
                eq(staging.batchId, id),
                eq(staging.legacyHash, parsed.value.legacyHash),
              ),
            );
          parsed = validateRow(batch.accountId, batch.currency, body.fields, prior.length);
        }
        if (!parsed.ok) {
          await tx
            .update(quarantine)
            .set({
              fields: body.fields,
              errorCode: parsed.errorCode,
              errorMessage: parsed.errorMessage,
            })
            .where(where);
          return reconcile(tx, batch);
        }
        await tx
          .insert(staging)
          .values({ userId, batchId: id, rowNumber: row.rowNumber, ...parsed.value });
        await tx
          .update(quarantine)
          .set({ fields: body.fields, resolution: 'FIXED', resolvedAt: new Date() })
          .where(where);
      } else
        await tx
          .update(quarantine)
          .set({ resolution: 'DISMISSED', reason: body.reason, resolvedAt: new Date() })
          .where(where);
      const stagedRows = batch.stagedRows + Number(body.action === 'FIX'),
        quarantinedRows = batch.quarantinedRows - 1;
      const [saved] = await tx
        .update(batches)
        .set({
          stagedRows,
          quarantinedRows,
          status: status(stagedRows, quarantinedRows),
          updatedAt: new Date(),
        })
        .where(owned(userId, id))
        .returning();
      return reconcile(tx, saved!);
    });
  }
  async view(userId: string, id: string, review?: ReviewIngestionDto) {
    return this.db.db.transaction(async (tx) => {
      const data = await reconcile(tx, await lock(tx, userId, id));
      return review ? project(data, review) : data;
    });
  }
  async commit(userId: string, id: string, body: CommitIngestionDto, idempotencyKey: string) {
    if (!idempotencyKey || !body.confirm)
      throw new BadRequestException('Confirmation and Idempotency-Key required');
    return this.db.db.transaction(async (tx) => {
      const claim = await claimIdempotency<IngestionResult>(tx, {
        userId,
        idempotencyKey,
        method: 'POST',
        path: '/api/v1/ingestion/batches/' + id + '/commit',
        body,
      });
      if (claim?.replayed) return claim.replayed;
      const result = await post(tx, await lock(tx, userId, id), body);
      await storeIdempotencyResponse(tx, userId, claim, 201, result);
      return result;
    });
  }
}
