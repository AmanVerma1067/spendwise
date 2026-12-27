import assert from 'node:assert/strict';
import test from 'node:test';
import { QUEUE_NAMES } from './index';

test('QUEUE_NAMES registers expected Phase 1-3 BullMQ queue identifiers without duplicates', () => {
  const names = Object.values(QUEUE_NAMES);
  assert.equal(names.length, 4);
  assert.equal(new Set(names).size, 4);
  assert.deepEqual(names, [
    'statement-ingestion',
    'recurring-transactions',
    'mdm-enrichment',
    'document-ocr',
  ]);
});
