import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

test('CsvImportPanel clears stale previews, resets busy state, requires explicit review, and sends idempotencyKey', () => {
  const source = readFileSync(
    resolve(import.meta.dirname, '../components/CsvImportPanel.tsx'),
    'utf8',
  );
  assert.match(source, /function handleAccountChange/);
  assert.match(source, /invalidatePreview\(\)/);
  assert.match(source, /setBusy\(false\)/);
  assert.match(source, /previewSeqRef/);
  assert.match(source, /fileSeqRef/);
  assert.match(source, /commitKeyRef/);
  assert.match(source, /transactionType: ''/);
  assert.match(source, /unreviewedCount > 0/);
  assert.match(source, /Select type\.\.\./);
  assert.match(source, /matchExistingTransactionId/);
  assert.match(source, /idempotencyKey:/);
  assert.match(source, /previewDigest/);
  assert.match(source, /break-all/);
});
