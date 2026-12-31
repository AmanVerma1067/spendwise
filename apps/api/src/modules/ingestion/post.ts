import { lockDirectory, MdmService } from '../mdm/mdm.service';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  IngestionBatchStatus as Status,
  TransactionType,
  type CommitIngestionDto,
  type IngestionResult,
  type Reconciliation,
  type SUPPORTED_CURRENCY_CODES,
} from '@spendwise/shared';
import { and, eq, asc, inArray, sql } from 'drizzle-orm';
import { isCreditCardAccount } from '../../common/utils/account-policy.util';
import {
  parseMoneyToMinor as minor,
  formatMinorToMoney as money,
} from '../../common/utils/money.util';
import { accounts, ingestionBatches, staging, transactions } from '../../database/schema';
import { LedgerService, type DbTransaction } from '../ledger/ledger.service';
import { project, reconcile, type Batch } from './reconcile';
import { sha256Hex } from '../auth/crypto.util';

export async function post(
  tx: DbTransaction,
  batch: Batch,
  input: CommitIngestionDto,
): Promise<IngestionResult> {
  const { userId, accountId, id, currency } = batch;
  const decisions = new Map(input.decisions.map((d) => [d.rowId, d]));
  const ids = [
    ...new Set([
      accountId,
      ...input.decisions.flatMap((d) => (d.counterpartyAccountId ? [d.counterpartyAccountId] : [])),
    ]),
  ].sort();
  const locked = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), inArray(accounts.id, ids)))
    .orderBy(asc(accounts.id))
    .for('update');
  if (locked.length !== ids.length) throw new NotFoundException('Account not found');
  if (locked.some((a) => a.isArchived || a.currency.trim() !== currency))
    throw new BadRequestException('Inactive or incompatible account');
  const byId = new Map(locked.map((a) => [a.id, a]));
  await lockDirectory(tx, userId);
  const view = project(await reconcile(tx, batch), input);
  if (view.verification !== 'BALANCED' && !input.acknowledgeDiscrepancy)
    throw new BadRequestException('Acknowledge missing or conflicting balances');
  const deltas = new Map<string, bigint>();
  let inserted = 0;
  const byRow = new Map<string, Reconciliation['rows'][number]>();
  for (const row of view.rows) {
    const d = decisions.get(row.id);
    if (row.duplicateOfRowId) {
      const original = byRow.get(row.duplicateOfRowId)!;
      row.transactionId = original.transactionId;
      row.transactionType = original.transactionType;
    }
    if (!row.transactionId) {
      const other = d?.counterpartyAccountId;
      const incoming = other && row.direction === 'CREDIT';
      const payer = incoming ? other : accountId;
      const receiver = incoming ? accountId : other;
      if (
        row.transactionType === 'CREDIT_CARD_PAYMENT' &&
        (!receiver ||
          isCreditCardAccount(byId.get(payer)!) ||
          !isCreditCardAccount(byId.get(receiver)!))
      )
        throw new BadRequestException(
          'Card settlement requires a non-card payer and a card receiver',
        );
      const movement = {
        accountId: payer,
        counterpartyAccountId: receiver,
        amount: row.amount,
        transactionType: row.transactionType as TransactionType,
        currency: currency as (typeof SUPPORTED_CURRENCY_CODES)[number],
        occurredAt: row.occurredAt,
      };
      const alias =
        row.transactionType === 'EXPENSE'
          ? await MdmService.assign(tx, userId, row.description)
          : null;
      const categoryId = await MdmService.defaults(tx, userId, alias);
      const insert = async (externalRefHash: string) => {
        const [insertedRow] = await tx
          .insert(transactions)
          .values({
            ...movement,
            userId,
            occurredAt: new Date(row.occurredAt),
            categoryId,
            merchantId: alias?.merchantId,
            merchantAliasId: alias?.id,
            merchantRaw: row.description,
            notes: row.referenceNo ? 'CSV Ref: ' + row.referenceNo : 'Statement import',
            externalRefHash,
          })
          .onConflictDoNothing({
            target: [transactions.userId, transactions.accountId, transactions.externalRefHash],
            where: sql`${transactions.externalRefHash} IS NOT NULL`,
          })
          .returning({ id: transactions.id });
        return insertedRow;
      };
      // Preserve CSV v1 identity unless a reviewer has explicitly separated two
      // identical reference-free observations. The original stays on staging.
      let saved = await insert(row.externalRefHash);
      if (!saved && !row.referenceNo && row.candidates.length && d?.confirmSeparate) {
        saved = await insert(sha256Hex(row.externalRefHash + '|' + row.id));
      }
      if (!saved) throw new ConflictException('Posting changed. Refresh before retrying');
      row.transactionId = saved.id;
      inserted++;
      for (const [key, amount] of LedgerService.computeBalanceDeltas(movement))
        deltas.set(key, (deltas.get(key) ?? 0n) + amount);
    }
    byRow.set(row.id, row);
    await tx
      .update(staging)
      .set({
        merchantId: sql`(select merchant_id from transactions where user_id=${userId} and id=${row.transactionId})`,
        transactionId: row.transactionId,
        transactionType: row.transactionType,
        isDuplicate: row.isDuplicate,
      })
      .where(and(eq(staging.userId, userId), eq(staging.batchId, id), eq(staging.id, row.id)));
  }
  for (const a of locked) {
    if (!deltas.has(a.id)) continue;
    await tx
      .update(accounts)
      .set({
        currentBalance: money(minor(a.currentBalance) + (deltas.get(a.id) ?? 0n)),
        updatedAt: new Date(),
      })
      .where(and(eq(accounts.userId, userId), eq(accounts.id, a.id)));
  }
  await tx
    .update(ingestionBatches)
    .set({ status: Status.CURATED_APPLIED, curatedRows: view.rows.length, updatedAt: new Date() })
    .where(and(eq(ingestionBatches.userId, userId), eq(ingestionBatches.id, id)));
  return { batchId: id, inserted, matched: view.rows.length - inserted, remainingToPost: '0.00' };
}
