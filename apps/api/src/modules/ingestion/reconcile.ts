import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  IngestionBatchStatus as Status,
  type BatchSummary,
  type Reconciliation,
  type ReviewIngestionDto,
  type StagedRow,
} from '@spendwise/shared';
import { and, eq, inArray, isNotNull, or, sql, asc } from 'drizzle-orm';
import {
  parseMoneyToMinor as minor,
  formatMinorToMoney as money,
} from '../../common/utils/money.util';
import { canonicalJsonStringify } from '../../common/utils/uuid.util';
import {
  ingestionBatches as batches,
  staging,
  quarantine,
  transactions as ledger,
} from '../../database/schema';
import { wasImportedFromSameStatementAccount } from '../documents/csv-import.service';
import { sha256Hex } from '../auth/crypto.util';
import type { DbTransaction } from '../ledger/ledger.service';

export type Batch = typeof batches.$inferSelect;
export function summary({ userId, updatedAt, createdAt, status, ...batch }: Batch): BatchSummary {
  return { ...batch, status: status as Status, createdAt: createdAt.toISOString() };
}
export function signed(row: StagedRow) {
  return row.direction === 'CREDIT' ? minor(row.amount) : -minor(row.amount);
}
export function totals(batch: BatchSummary, rows: StagedRow[]) {
  const first = rows[0],
    last = rows.at(-1);
  const openingInferred = batch.openingBalance === null && !!first?.runningBalance;
  const openingBalance =
    batch.openingBalance ??
    (first?.runningBalance ? money(minor(first.runningBalance) - signed(first)) : null);
  const closingBalance = batch.closingBalance ?? last?.runningBalance ?? null;
  let movement = 0n,
    remaining = 0n;
  for (const row of rows) {
    movement += signed(row);
    if (!row.isDuplicate && !row.transactionId) remaining += signed(row);
  }
  const discrepancy =
    closingBalance && openingBalance
      ? money(minor(closingBalance) - minor(openingBalance) - movement)
      : null;
  const verification: Reconciliation['verification'] =
    discrepancy === null ? 'UNVERIFIED' : discrepancy === '0.00' ? 'BALANCED' : 'DISCREPANCY';
  return {
    openingBalance,
    openingInferred,
    closingBalance,
    statementMovement: money(movement),
    remainingToPost: money(remaining),
    discrepancy,
    verification,
  };
}

export async function reconcile(tx: DbTransaction, batch: Batch): Promise<Reconciliation> {
  const { userId, id, accountId } = batch;
  const source = await tx
    .select()
    .from(staging)
    .where(and(eq(staging.userId, userId), eq(staging.batchId, id)))
    .orderBy(asc(staging.rowNumber));
  const rejected = await tx
    .select()
    .from(quarantine)
    .where(and(eq(quarantine.userId, userId), eq(quarantine.batchId, id)))
    .orderBy(asc(quarantine.rowNumber));
  const rows: StagedRow[] = source.map(({ userId, batchId, legacyHash, occurredAt, ...row }) => ({
    ...row,
    occurredAt: occurredAt.toISOString(),
    duplicateOfRowId: null,
    candidates: [],
  }));
  if (rows.length && batch.status !== Status.CURATED_APPLIED) {
    // Include historical CSV v1 postings as well as previous links from the other leg.
    const hashes = source.flatMap((r) =>
      r.legacyHash ? [r.externalRefHash, r.legacyHash] : [r.externalRefHash],
    );
    const dates = source.map((r) => r.occurredAt.getTime());
    const day = 86400000;
    const history = await tx
      .select()
      .from(ledger)
      .where(
        and(
          eq(ledger.userId, userId),
          or(eq(ledger.accountId, accountId), eq(ledger.counterpartyAccountId, accountId)),
          or(
            inArray(ledger.externalRefHash, hashes),
            and(
              isNotNull(ledger.counterpartyAccountId),
              sql`${ledger.occurredAt} between ${new Date(Math.min(...dates) - 3 * day).toISOString()} and ${new Date(Math.max(...dates) + 4 * day).toISOString()}`,
            ),
          ),
        ),
      )
      .orderBy(asc(ledger.id));
    // A movement may have one observation from each account, plus exact replays.
    // Remember previously used sides across batches, even when the source references differ.
    const observed = await tx
      .select({ id: staging.transactionId })
      .from(staging)
      .innerJoin(
        batches,
        and(
          eq(batches.userId, userId),
          eq(batches.id, staging.batchId),
          eq(batches.accountId, accountId),
        ),
      )
      .where(
        and(
          eq(staging.userId, userId),
          isNotNull(staging.transactionId),
          sql`${staging.occurredAt} between ${new Date(Math.min(...dates) - 6 * day).toISOString()} and ${new Date(Math.max(...dates) + 7 * day).toISOString()}`,
        ),
      );
    const usedSide = new Set(observed.map((s) => s.id));
    const links = await tx
      .select({ hash: staging.externalRefHash, tx: ledger })
      .from(staging)
      .innerJoin(
        batches,
        and(
          eq(batches.userId, userId),
          eq(batches.id, staging.batchId),
          eq(batches.accountId, accountId),
        ),
      )
      .innerJoin(ledger, and(eq(ledger.userId, userId), eq(ledger.id, staging.transactionId)))
      .where(and(eq(staging.userId, userId), inArray(staging.externalRefHash, hashes)));
    const byHash = new Map<string, Map<string, (typeof history)[number]>>();
    function record(hash: string | null, t: (typeof history)[number]) {
      if (!hash) return;
      const group = byHash.get(hash) ?? new Map();
      group.set(t.id, t);
      byHash.set(hash, group);
    }
    for (const t of history) record(t.externalRefHash, t);
    for (const link of links) record(link.hash, link.tx);
    const byAmount = new Map<string, typeof history>();
    for (const t of history) {
      if (
        !t.counterpartyAccountId ||
        usedSide.has(t.id) ||
        wasImportedFromSameStatementAccount(t, accountId)
      )
        continue;
      const group = byAmount.get(t.amount) ?? [];
      group.push(t);
      byAmount.set(t.amount, group);
    }
    let candidateCount = 0;
    const seen = new Map<string, string>();
    for (const [i, row] of rows.entries()) {
      const prior = seen.get(row.externalRefHash);
      const equal = byHash.get(row.externalRefHash);
      const exact = equal?.values().next().value;
      row.isDuplicate = false;
      if (prior) {
        row.isDuplicate = true;
        row.duplicateOfRowId = prior;
        continue;
      }
      seen.set(row.externalRefHash, row.id);
      if (exact && row.referenceNo) {
        row.isDuplicate = true;
        row.transactionId = exact.id;
        row.transactionType = exact.transactionType as StagedRow['transactionType'];
        continue;
      }
      // A reference-free collision or similar linked movement requires a choice.
      const candidates = new Map<string, (typeof history)[number]>();
      const legacy = byHash.get(source[i]!.legacyHash ?? '');
      for (const group of [legacy, equal])
        if (group) for (const [id, tx] of group) candidates.set(id, tx);
      for (const t of byAmount.get(row.amount) ?? []) {
        if (
          t.currency.trim() !== row.currency ||
          (row.direction === 'DEBIT') !== (t.accountId === accountId)
        )
          continue;
        if (
          Math.abs(
            Date.parse(row.occurredAt) - Date.parse(t.occurredAt.toISOString().slice(0, 10)),
          ) <=
          3 * day
        )
          candidates.set(t.id, t);
      }
      candidateCount += candidates.size;
      if (candidateCount > 25000)
        throw new ConflictException('Too many possible matches. Use a smaller statement period.');
      row.candidates = [...candidates.values()].map((t) => ({
        transactionId: t.id,
        transactionType: t.transactionType as NonNullable<StagedRow['transactionType']>,
        otherAccountId: t.accountId === accountId ? t.counterpartyAccountId : t.accountId,
        date: t.occurredAt.toISOString().slice(0, 10),
        description: t.merchantRaw,
      }));
    }
  }
  const result = {
    batch: summary(batch),
    rows,
    quarantine: rejected.map(({ userId, batchId, resolvedAt, ...q }) => ({
      ...q,
      resolvedAt: resolvedAt?.toISOString() ?? null,
    })),
    ...totals(summary(batch), rows),
  };
  return { ...result, snapshot: sha256Hex(canonicalJsonStringify(result)) };
}

export function project(view: Reconciliation, review: ReviewIngestionDto) {
  if (view.snapshot !== review.snapshot)
    throw new ConflictException('Statement or matches changed. Refresh and review again.');
  if (view.batch.status !== Status.STAGING_PARSED || !view.rows.length)
    throw new ConflictException('Resolve every open row before review');
  const decisions = new Map(review.decisions.map((d) => [d.rowId, d]));
  if (decisions.size !== review.decisions.length)
    throw new BadRequestException('Repeated decision');
  const used = new Set(view.rows.flatMap((r) => (r.transactionId ? [r.transactionId] : [])));
  for (const row of view.rows) {
    if (row.isDuplicate) continue;
    const d = decisions.get(row.id);
    if (!d) throw new BadRequestException('Review every new row');
    decisions.delete(row.id);
    if (
      (row.direction === 'CREDIT' && d.transactionType === 'EXPENSE') ||
      (row.direction === 'DEBIT' && d.transactionType === 'INCOME') ||
      d.counterpartyAccountId === view.batch.accountId
    )
      throw new BadRequestException('Incompatible direction or counterparty');
    row.transactionType = d.transactionType;
    if (d.matchTransactionId) {
      const match = row.candidates.find((c) => c.transactionId === d.matchTransactionId);
      if (
        !match ||
        match.transactionType !== d.transactionType ||
        match.otherAccountId !== (d.counterpartyAccountId ?? null) ||
        used.has(match.transactionId)
      )
        throw new BadRequestException('Incompatible or already used match');
      used.add(match.transactionId);
      row.transactionId = match.transactionId;
      row.isDuplicate = true;
    } else if (row.candidates.length && !d.confirmSeparate)
      throw new ConflictException('Confirm a match or a separate movement');
  }
  if (decisions.size) throw new BadRequestException('Unexpected decision');
  return { ...view, ...totals(view.batch, view.rows) };
}
