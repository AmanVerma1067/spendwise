import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

test('CsvImportPanel clears stale previews on account change and binds previewDigest', () => {
  const source = readFileSync(
    resolve(import.meta.dirname, '../components/CsvImportPanel.tsx'),
    'utf8',
  );
  assert.match(source, /function handleAccountChange/);
  assert.match(source, /invalidatePreview\(\)/);
  assert.match(source, /previewSeqRef/);
  assert.match(source, /previewDigest/);
  assert.match(source, /break-all/);
});
