import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  type CommitIngestionDto,
  type Reconciliation,
  ReconciliationSchema,
} from '@spendwise/shared';
import { accounts, documents, users } from '../../src/database/schema';
import type { DocumentsService } from '../../src/modules/documents/documents.service';
import { IngestionService } from '../../src/modules/ingestion/ingestion.service';
import { StatementQueue } from '../../src/modules/ingestion/statement.queue';
import {
  cleanupSyntheticUsers,
  createIsolatedDatabaseService,
  openVerifiedObserverPool,
  requireLocalTestDatabaseUrl,
} from './test-db.helper';

const sample = readFileSync(
  resolve(__dirname, '../../../../../data/samples/sample_bank_statement.csv'),
  'utf8',
);
const header = sample.split('\n')[0] + '\n';
function decisions(view: Reconciliation, savings: string, card: string): CommitIngestionDto {
  return {
    confirm: true,
    acknowledgeDiscrepancy: true,
    snapshot: view.snapshot,
    decisions: view.rows
      .filter((r) => !r.isDuplicate)
      .map((r) => {
        if (r.referenceNo === 'INT-5521')
          return { rowId: r.id, transactionType: 'TRANSFER', counterpartyAccountId: savings };
        if (r.referenceNo === 'CC-PAY-771')
          return {
            rowId: r.id,
            transactionType: 'CREDIT_CARD_PAYMENT',
            counterpartyAccountId: card,
          };
        return { rowId: r.id, transactionType: r.direction === 'CREDIT' ? 'INCOME' : 'EXPENSE' };
      }),
  };
}

test('Durable statement import with isolated users, repairs, concurrent replay and statement matching', async () => {
  const url = requireLocalTestDatabaseUrl();
  const { pool, close } = await openVerifiedObserverPool(url, [
    'ingestion_batches',
    'transactions',
    'ingestion_staging_rows',
    'ingestion_quarantine_rows',
  ]);
  const db = createIsolatedDatabaseService(url, 'sw_test_ingestion');
  const userId = randomUUID(),
    other = randomUUID(),
    accountId = randomUUID(),
    savings = randomUUID(),
    card = randomUUID();
  const sources = new Map<string, string>();
  const vault = {
    async getPresignedDownload(owner: string, id: string) {
      const text = sources.get(id);
      if (!text || owner !== userId) throw new NotFoundException();
      return {
        document: {
          category: 'STATEMENT',
          originalFilename: 'sample.csv',
          mimeType: 'text/csv',
          sizeBytes: Buffer.byteLength(text),
        },
        downloadUrl: 'data:text/csv;base64,' + Buffer.from(text).toString('base64'),
      };
    },
  } as unknown as DocumentsService;
  const queue = new StatementQueue();
  queue.enqueue = async () => false;
  const service = new IngestionService(db, vault, queue);
  async function upload(text: string, target = accountId, key = randomUUID()) {
    const documentId = randomUUID();
    sources.set(documentId, text);
    await db.db.insert(documents).values({
      id: documentId,
      userId,
      s3Key: 'users/' + userId + '/documents/' + documentId + '/sample.csv',
      category: 'STATEMENT',
      originalFilename: 'sample.csv',
      mimeType: 'text/csv',
      sizeBytes: Buffer.byteLength(text),
    });
    return service.create(userId, { accountId: target, documentId }, key);
  }
  try {
    await db.db.insert(users).values(
      [userId, other].map((id) => ({
        id,
        displayName: 'Fixture',
        email: id + '@example.test',
        passwordHash: 'fixture',
      })),
    );
    await db.db.insert(accounts).values([
      {
        userId,
        id: accountId,
        name: 'Checking',
        accountType: 'BANK_CHECKING',
        wallTag: 'INCOME_BILLS',
        currentBalance: '17450.00',
      },
      {
        userId,
        id: savings,
        name: 'Savings',
        accountType: 'BANK_SAVINGS',
        wallTag: 'EMERGENCY_SHIELD',
      },
      {
        userId,
        id: card,
        name: 'Card',
        accountType: 'CREDIT_CARD_UNSECURED',
        wallTag: 'CREDIT_LIABILITY',
        currentBalance: '-8450.00',
      },
    ]);
    const key = randomUUID();
    const batch = await upload(sample, accountId, key);
    assert.equal(batch.status, 'PARTIAL_WITH_QUARANTINE');
    assert.equal(
      (await service.create(userId, { accountId, documentId: batch.documentId }, key)).id,
      batch.id,
    );
    await assert.rejects(upload(sample), ConflictException);
    await assert.rejects(service.view(other, batch.id), NotFoundException);
    const first = ReconciliationSchema.parse(await service.view(userId, batch.id));
    assert.equal(first.rows.length, 6);
    const q = first.quarantine[0]!;
    assert.equal(q.errorCode, 'INVALID_DATE');
    await assert.rejects(
      service.resolve(other, q.id, { action: 'DISMISS', reason: 'Fixture' }),
      NotFoundException,
    );
    const fix = await service.resolve(userId, q.id, {
      action: 'FIX',
      fields: { ...q.fields, txn_date: '2026-11-13' },
    });
    assert.equal(fix.quarantine[0]?.errorCode, 'INVALID_AMOUNT');
    const view = await service.resolve(userId, q.id, {
      action: 'DISMISS',
      reason: 'Synthetic bad row',
    });
    assert.equal(view.quarantine[0]!.rawRow[0], 'INVALID_DATE');
    assert.deepEqual(
      [view.openingBalance, view.closingBalance, view.statementMovement, view.discrepancy],
      ['17450.00', '55319.50', '37869.50', '0.00'],
    );
    const body = decisions(view, savings, card);
    await assert.rejects(
      service.commit(userId, batch.id, { ...body, decisions: [] }, randomUUID()),
    );
    await assert.rejects(
      service.commit(userId, batch.id, decisions(view, savings, savings), randomUUID()),
    );
    const count = async () =>
      Number(
        (await pool.query('select count(*) from transactions where user_id=$1', [userId])).rows[0]
          .count,
      );
    assert.equal(await count(), 0);
    const commitKey = randomUUID();
    const [one, two] = await Promise.all(
      [1, 2].map(() => service.commit(userId, batch.id, body, commitKey)),
    );
    assert.deepEqual(one, two);
    assert.equal(one?.inserted, 6);
    await assert.rejects(service.commit(userId, batch.id, body, randomUUID()), ConflictException);
    assert.equal(await count(), 6);
    const mapped = await pool.query(
      'select s.row_number from ingestion_staging_rows s join transactions t on s.user_id=t.user_id and s.transaction_id=t.id and s.merchant_id=t.merchant_id where s.user_id=$1 order by s.row_number',
      [userId],
    );
    assert.deepEqual(
      mapped.rows.map((row) => row.row_number),
      [3, 5, 7],
    );
    const balances = await pool.query(
      'select name,current_balance from accounts where user_id=$1',
      [userId],
    );
    assert.deepEqual(Object.fromEntries(balances.rows.map((a) => [a.name, a.current_balance])), {
      Checking: '55319.50',
      Savings: '15000.00',
      Card: '0.00',
    });
    assert.equal(
      (
        await pool.query(
          "select sum(amount) as total from transactions where user_id=$1 and transaction_type='EXPENSE'",
          [userId],
        )
      ).rows[0].total,
      '3680.50',
    );
    const overlap = await upload(sample.split('\n').slice(0, 7).join('\n'));
    const matched = await service.view(userId, overlap.id);
    assert.equal(matched.remainingToPost, '0.00');
    assert.equal(matched.statementMovement, '37869.50');
    assert.equal(
      (await service.commit(userId, overlap.id, decisions(matched, savings, card), randomUUID()))
        .inserted,
      0,
    );
    const opposite = await upload(
      header + '2026-11-04,Incoming,CREDIT1,,15000.00,15000.00,INR',
      savings,
    );
    const oppositeView = await service.view(userId, opposite.id);
    const row = oppositeView.rows[0]!;
    const link: CommitIngestionDto = {
      ...decisions(oppositeView, savings, card),
      decisions: [{ rowId: row.id, transactionType: 'TRANSFER', counterpartyAccountId: accountId }],
    };
    await assert.rejects(
      service.commit(userId, opposite.id, link, randomUUID()),
      ConflictException,
    );
    link.decisions[0]!.matchTransactionId = row.candidates[0]!.transactionId;
    assert.equal((await service.view(userId, opposite.id, link)).remainingToPost, '0.00');
    assert.equal((await service.commit(userId, opposite.id, link, randomUUID())).matched, 1);
    assert.equal(await count(), 6);
    const anotherCredit = await upload(
      header + '2026-11-04,Incoming,CREDIT2,,15000.00,30000.00,INR',
      savings,
    );
    const newCredit = await service.view(userId, anotherCredit.id);
    assert.equal(newCredit.rows[0]!.candidates.length, 0);
    const again = await upload(header + '2026-11-03,Another transfer,INT-5522,15000.00,,,INR');
    const extra = await service.view(userId, again.id);
    assert.equal(extra.rows[0]!.candidates.length, 0);
    assert.equal(extra.verification, 'UNVERIFIED');
    const separate: CommitIngestionDto = {
      ...decisions(extra, savings, card),
      decisions: [
        {
          rowId: extra.rows[0]!.id,
          transactionType: 'TRANSFER',
          counterpartyAccountId: savings,
          confirmSeparate: true,
        },
      ],
    };
    await assert.rejects(
      service.commit(
        userId,
        again.id,
        { ...separate, acknowledgeDiscrepancy: false },
        randomUUID(),
      ),
    );
    assert.equal((await service.commit(userId, again.id, separate, randomUUID())).inserted, 1);
    const bad = await upload(header + sample.split('\n')[7]!);
    assert.equal(bad.status, 'FAILED');
    const broken = (await service.view(userId, bad.id)).quarantine[0]!;
    const repaired = await service.resolve(userId, broken.id, {
      action: 'FIX',
      fields: { ...broken.fields, txn_date: '2026-11-10', debit_amount: '1.00' },
    });
    assert.equal(repaired.batch.stagedRows, 1);
    await assert.rejects(
      service.resolve(userId, broken.id, { action: 'DISMISS', reason: 'duplicate' }),
      ConflictException,
    );
    const hash = createHash('sha256')
      .update(accountId + '|2026-11-02||10.00|EXPENSE|Tea')
      .digest('hex');
    await pool.query(
      "insert into transactions(user_id,account_id,amount,currency,transaction_type,occurred_at,external_ref_hash) values($1,$2,'10.00','INR','EXPENSE','2026-11-02',$3)",
      [userId, accountId, hash],
    );
    const legacy = await upload(header + '2026-11-02,Tea,,10.00,,,INR');
    const tea = await service.view(userId, legacy.id),
      teaBody = decisions(tea, savings, card);
    await assert.rejects(
      service.commit(userId, legacy.id, teaBody, randomUUID()),
      ConflictException,
    );
    teaBody.decisions[0]!.matchTransactionId = tea.rows[0]!.candidates[0]!.transactionId;
    assert.equal((await service.commit(userId, legacy.id, teaBody, randomUUID())).inserted, 0);
    const repeated = await upload(header + '2026-11-02,Tea,,10.00,,,INR\n');
    const repeatedView = await service.view(userId, repeated.id);
    const newPurchase = decisions(repeatedView, savings, card);
    newPurchase.decisions[0]!.confirmSeparate = true;
    assert.equal(
      (await service.commit(userId, repeated.id, newPurchase, randomUUID())).inserted,
      1,
    );
    const repeatedAgain = await upload(header + '2026-11-02,Tea,,10.00,,,INR\r\n');
    const multiple = await service.view(userId, repeatedAgain.id);
    assert.equal(multiple.rows[0]!.candidates.length, 2);
    const more = decisions(multiple, savings, card);
    more.decisions[0]!.confirmSeparate = true;
    assert.equal((await service.commit(userId, repeatedAgain.id, more, randomUUID())).inserted, 1);
    const discrepancy = await upload(
      header + '2026-11-15,Book,B1,10.00,,90.00,INR\n2026-11-16,Book,B2,10.00,,86.00,INR',
    );
    const mismatch = await service.view(userId, discrepancy.id);
    assert.equal(mismatch.verification, 'DISCREPANCY');
    assert.equal(mismatch.discrepancy, '6.00');
    await assert.rejects(
      service.commit(
        userId,
        discrepancy.id,
        { ...decisions(mismatch, savings, card), acknowledgeDiscrepancy: false },
        randomUUID(),
      ),
    );
    const concurrent = await Promise.all([
      upload(header + '2026-12-01,Coffee,RACE,2.00,,,INR'),
      upload(header + '2026-12-01,Coffee,RACE,2.00,,,INR\n'),
    ]);
    const before = await Promise.all(concurrent.map((b) => service.view(userId, b.id)));
    const results = await Promise.allSettled(
      before.map((v) =>
        service.commit(userId, v.batch.id, decisions(v, savings, card), randomUUID()),
      ),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(
      results.filter((r) => r.status === 'rejected' && r.reason instanceof ConflictException)
        .length,
      1,
    );
    queue.enqueue = async () => true;
    const queued = await upload(header + '2026-11-02,Tea,TEA2,10.00,,,INR');
    assert.equal(queued.status, 'RAW_UPLOADED');
    await Promise.all([service.parse(userId, queued.id), service.parse(userId, queued.id)]);
    assert.equal((await service.view(userId, queued.id)).rows.length, 1);
  } finally {
    await pool.query('delete from ingestion_batches where user_id=$1', [userId]);
    await cleanupSyntheticUsers(pool, [userId, other]);
    await db.onModuleDestroy();
    await close();
  }
});
