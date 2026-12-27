import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpStatus } from '@nestjs/common';
import { extractPgErrorCode, mapPgErrorToHttp } from '../src/common/utils/pg-error.util';

test('extractPgErrorCode unwraps nested Drizzle cause chains', () => {
  const wrapped = new Error('Failed query: insert ...', {
    cause: { code: '23505', detail: 'duplicate key value' },
  });
  assert.equal(extractPgErrorCode(wrapped), '23505');
  assert.equal(mapPgErrorToHttp(wrapped)?.status, HttpStatus.CONFLICT);

  const overflow = { cause: { cause: { code: '22003' } } };
  assert.equal(mapPgErrorToHttp(overflow)?.status, HttpStatus.BAD_REQUEST);
  assert.equal(mapPgErrorToHttp(overflow)?.code, 'NUMERIC_OUT_OF_RANGE');

  const badDate = { code: '22007' };
  assert.equal(mapPgErrorToHttp(badDate)?.code, 'INVALID_DATE');

  const checkFail = { code: '23514' };
  assert.equal(mapPgErrorToHttp(checkFail)?.code, 'CONSTRAINT_VIOLATION');

  assert.equal(mapPgErrorToHttp(new Error('ordinary error')), null);
});
