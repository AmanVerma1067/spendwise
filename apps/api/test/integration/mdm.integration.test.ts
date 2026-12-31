import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { DirectorySchema, TransactionType } from '@spendwise/shared';
import {
  accounts,
  categories,
  documents,
  ingestionBatches,
  staging,
  users,
} from '../../src/database/schema';
import { MdmService } from '../../src/modules/mdm/mdm.service';
import { LedgerService } from '../../src/modules/ledger/ledger.service';
import {
  cleanupSyntheticUsers,
  createIsolatedDatabaseService,
  openVerifiedObserverPool,
  requireLocalTestDatabaseUrl,
} from './test-db.helper';

test('Merchant resolution, tenant scope and concurrent audited merge preserve the ledger', async () => {
  const url = requireLocalTestDatabaseUrl();
  const { pool, close } = await openVerifiedObserverPool(url, [
    'merchant_master',
    'merchant_aliases',
    'merchant_audit_logs',
  ]);
  const db = createIsolatedDatabaseService(url, 'sw_test_mdm');
  const user = randomUUID(),
    other = randomUUID(),
    accountId = randomUUID(),
    categoryId = randomUUID(),
    documentId = randomUUID(),
    batchId = randomUUID();
  const mdm = new MdmService(db);
  try {
    await db.db.insert(users).values(
      [user, other].map((id) => ({
        id,
        email: id + '@example.test',
        displayName: 'Fixture',
        passwordHash: 'fixture',
      })),
    );
    await db.db
      .insert(categories)
      .values({ userId: user, id: categoryId, name: 'Coffee', kind: 'EXPENSE' });
    await db.db.insert(accounts).values({
      userId: user,
      id: accountId,
      name: 'Checking',
      accountType: 'BANK_CHECKING',
      wallTag: 'INCOME_BILLS',
      currentBalance: '100.00',
    });
    const raw = 'UPI/DR/41029384/BLUE TOKAI COFFEE';
    const [first, second] = await Promise.all([
      mdm.resolveOrSuggest(user, raw),
      mdm.resolveOrSuggest(user, raw),
    ]);
    assert.equal(first.id, second.id);
    assert.equal(first.status, 'NEEDS_REVIEW');
    const sourceId = first.merchantId!;
    await mdm.review(user, first.id, { merchantId: sourceId });
    await mdm.update(user, sourceId, { name: 'Blue Tokai Coffee', defaultCategoryId: categoryId });
    assert.equal((await mdm.resolveOrSuggest(user, 'blue tokai coffee')).status, 'CONFIRMED');
    const similar = await mdm.resolveOrSuggest(user, 'POS BLUE TOKAI BLR 8821');
    assert.equal(similar.status, 'NEEDS_REVIEW');
    assert.equal(similar.candidates[0]?.id, sourceId);
    assert.equal(similar.merchantId, null);
    assert.deepEqual(
      (await mdm.directory(user)).aliases.find((a) => a.id === similar.id)?.candidates,
      similar.candidates,
    );
    await mdm.review(user, similar.id, { merchantId: sourceId });
    assert.equal((await mdm.resolveOrSuggest(user, 'Blue Tokai Coffee X')).status, 'AUTO_MATCHED');
    const foreign = await mdm.resolveOrSuggest(other, raw);
    assert.notEqual(foreign.merchantId, sourceId);
    await assert.rejects(
      mdm.review(other, first.id, { merchantId: foreign.merchantId! }),
      NotFoundException,
    );
    await assert.rejects(
      mdm.update(other, foreign.merchantId!, { name: 'Other', defaultCategoryId: categoryId }),
      NotFoundException,
    );
    await assert.rejects(
      mdm.merge(user, { sourceId, targetId: foreign.merchantId! }),
      NotFoundException,
    );
    await assert.rejects(mdm.merge(user, { sourceId, targetId: sourceId }));
    const targetId = (await mdm.resolveOrSuggest(user, 'Bean Roasters')).merchantId!;
    const payment = await new LedgerService(db).createTransaction(
      user,
      {
        accountId,
        merchantRaw: raw,
        transactionType: TransactionType.EXPENSE,
        currency: 'INR',
        occurredAt: '2026-11-02T00:00:00.000Z',
        amount: '10.00',
      },
      randomUUID(),
    );
    assert.equal(payment.merchantId, sourceId);
    assert.equal(payment.categoryId, categoryId);
    await db.db.insert(documents).values({
      id: documentId,
      userId: user,
      s3Key: 'users/' + user + '/documents/' + documentId + '/sample.csv',
      category: 'STATEMENT',
      originalFilename: 'sample.csv',
      mimeType: 'text/csv',
      sizeBytes: 1,
    });
    await db.db.insert(ingestionBatches).values({
      id: batchId,
      userId: user,
      accountId,
      documentId,
      currency: 'INR',
      fileSha256: 'a'.repeat(64),
      parserVersion: 'fixture',
    });
    await db.db.insert(staging).values({
      userId: user,
      batchId,
      rowNumber: 3,
      transactionId: payment.id,
      merchantId: sourceId,
      occurredAt: new Date(payment.occurredAt),
      amount: '10.00',
      currency: 'INR',
      description: raw,
      referenceNo: 'sample',
      externalRefHash: 'fixture',
      direction: 'DEBIT',
    });
    const ledgerState = async () =>
      (
        await pool.query(
          'select t.id, t.amount,t.merchant_raw,t.category_id,t.transaction_type,c.current_balance from transactions t join accounts c on c.id=t.account_id and c.user_id=t.user_id where t.user_id=$1 order by t.id',
          [user],
        )
      ).rows;
    const before = await ledgerState();
    const args = { sourceId, targetId };
    const plan = await mdm.merge(user, args, true);
    assert.equal(plan.name, 'Blue Tokai Coffee');
    assert.equal(plan.defaultCategoryId, categoryId);
    assert.equal(plan.transactions, 1);
    assert.equal(plan.stagedRows, 1);
    assert.equal(
      (await mdm.merge(user, { ...args, overrideName: 'Override' }, true)).name,
      'Override',
    );
    await mdm.update(user, sourceId, { name: 'Updated Coffee', defaultCategoryId: categoryId });
    await assert.rejects(
      mdm.merge(user, { ...args, previewDigest: plan.previewDigest }),
      ConflictException,
    );
    const results = await Promise.allSettled([mdm.merge(user, args), mdm.merge(user, args)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.ok(
      results.some((r) => r.status === 'rejected' && r.reason instanceof ConflictException),
    );
    assert.deepEqual(await ledgerState(), before);
    for (const table of ['merchant_aliases', 'transactions', 'ingestion_staging_rows']) {
      const rows = await pool.query('select merchant_id from ' + table + ' where user_id=$1', [
        user,
      ]);
      assert.ok(rows.rowCount && rows.rows.every((r) => r.merchant_id === targetId));
    }
    const directory = DirectorySchema.parse(await mdm.directory(user));
    assert.equal(directory.merchants.length, 1);
    assert.equal(directory.merchants[0]?.defaultCategoryId, categoryId);
    const history = directory.history.filter((h) => h.action === 'MERGE');
    assert.equal(history.length, 1);
    assert.equal(history[0]?.sourceId, sourceId);
    assert.equal(history[0]?.targetId, targetId);
    await assert.rejects(
      pool.query("update merchant_audit_logs set rule='changed' where user_id=$1", [user]),
      /append-only/,
    );
    await assert.rejects(
      pool.query('delete from merchant_audit_logs where user_id=$1', [user]),
      /append-only/,
    );
    assert.equal((await mdm.directory(other)).history.length, 0);
    const third = await mdm.resolveOrSuggest(user, 'Unrelated Shop');
    await mdm.review(user, third.id, { merchantId: third.merchantId! });
    const tie = await mdm.merge(user, { sourceId: third.merchantId!, targetId }, true);
    assert.equal(tie.name, 'Updated Coffee');
    assert.equal(tie.defaultCategoryId, categoryId);
    await mdm.review(user, first.id, { merchantId: third.merchantId! });
    const linked = await pool.query(
      'select t.merchant_id as payment, s.merchant_id as stage from transactions t join ingestion_staging_rows s on s.transaction_id=t.id and s.user_id=t.user_id where t.user_id=$1 order by t.id',
      [user],
    );
    assert.deepEqual(linked.rows, [{ payment: third.merchantId, stage: third.merchantId }]);
    assert.deepEqual(await ledgerState(), before);
    await pool.query(
      "insert into transactions(user_id,account_id,amount,currency,transaction_type,occurred_at,merchant_raw) values($1,$2,'1.00','INR','EXPENSE','2026-11-01','Legacy Shop')",
      [user, accountId],
    );
    assert.deepEqual(await mdm.scan(user), { indexed: 1 });
    assert.deepEqual(await mdm.scan(user), { indexed: 0 });
    const ledger = new LedgerService(db);
    const page = await ledger.findAll(user, { limit: 5 });
    const legacy = page.items.find((row) => row.merchantRaw === 'Legacy Shop')!;
    assert.equal(legacy.merchantReviewStatus, 'NEEDS_REVIEW');
    await assert.rejects(ledger.confirmCategory(other, legacy.id, categoryId), NotFoundException);
    const [foreignCategory] = await db.db
      .insert(categories)
      .values({ userId: other, name: 'Other', kind: 'EXPENSE' })
      .returning();
    await assert.rejects(
      ledger.confirmCategory(user, legacy.id, foreignCategory!.id),
      NotFoundException,
    );
    const prior = await ledgerState();
    const confirmations = await Promise.allSettled([
      ledger.confirmCategory(user, legacy.id, categoryId),
      ledger.confirmCategory(user, legacy.id, categoryId),
    ]);
    assert.equal(confirmations.filter((r) => r.status === 'fulfilled').length, 1);
    assert.ok(
      confirmations.some((r) => r.status === 'rejected' && r.reason instanceof ConflictException),
    );
    assert.deepEqual(
      await ledgerState(),
      prior.map((row) => (row.id === legacy.id ? { ...row, category_id: categoryId } : row)),
    );
  } finally {
    await pool.query('delete from ingestion_batches where user_id=$1', [user]);
    await cleanupSyntheticUsers(pool, [user, other]);
    await db.onModuleDestroy();
    await close();
  }
});
