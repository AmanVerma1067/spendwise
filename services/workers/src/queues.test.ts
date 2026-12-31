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

test('statement job calls only the scoped parser and propagates failures for retry', async (t) => {
  const { processStatement } = await import('./index');
  const job = { userId: 'user', id: 'batch', expiry: '12345', signature: 'fixture' };
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.ok(url.endsWith('/ingestion/jobs/user/batch'));
    assert.equal(init.method, 'POST');
    assert.deepEqual(init.headers, { 'x-job-expiry': '12345', 'x-job-signature': 'fixture' });
    assert.equal(init.body, undefined);
    return new Response(null, { status: 503 });
  });
  await assert.rejects(processStatement(job), /503/);
  assert.equal(fetchMock.mock.calls.length, 1);
});
