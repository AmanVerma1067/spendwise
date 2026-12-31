import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { CsvImportService } from '../src/modules/documents/csv-import.service';
import { readStatement, validateRow } from '../src/modules/ingestion/statement';
import { StatementQueue } from '../src/modules/ingestion/statement.queue';

const csv = readFileSync(
  resolve(__dirname, '../../../../data/samples/sample_bank_statement.csv'),
  'utf8',
);
const id = '11111111-1111-4111-8111-111111111111';
test('BOM, aliased headers, semicolons, quoted fields and CSV v1 fingerprints', async () => {
  const aliased = csv
    .replaceAll(',', ';')
    .replace('txn_date', 'value_date')
    .replace('description', 'narration')
    .replace('debit_amount', 'withdrawal')
    .replace('credit_amount', 'deposit');
  const rows = await readStatement(
    Buffer.from('\uFEFF' + aliased.replace('GROCERY FRESH MART POS 8812', '"A;B"')),
    false,
  );
  assert.equal(rows[5]!.fields.description, 'A;B');
  const result = validateRow(id, 'INR', rows[0]!.fields, 0);
  assert.ok(result.ok);
  assert.equal(
    result.value.externalRefHash,
    CsvImportService.parseCsvRows(id, csv, new Set()).validRows[0]!.externalRefHash,
  );
  assert.equal(validateRow(id, 'USD', rows[0]!.fields, 0).ok, false);
  assert.equal(
    validateRow(id, 'INR', { ...rows[0]!.fields, running_balance: 'oops' }, 0).ok,
    false,
  );
  await assert.rejects(readStatement(Buffer.from('invalid\nrow'), false));
  await assert.rejects(readStatement(Buffer.from(csv), true));
});
test('Queue callback fails closed for expired jobs', () => {
  assert.throws(() => new StatementQueue().verify(id, id, '0000000000000', '0'.repeat(64)));
});
test('XLSX serial dates and blank cells yield the same seven canonical rows as the CSV', async () => {
  const book = readFileSync(
    resolve(__dirname, '../../../../data/samples/sample_bank_statement.xlsx'),
  );
  const expected = await readStatement(Buffer.from(csv), false);
  const actual = await readStatement(book, true);
  assert.deepEqual(
    actual.map((r) => r.fields),
    expected.map((r) => r.fields),
  );
  assert.ok(actual.every((r) => !r.wrongWidth));
});
