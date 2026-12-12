import assert from 'node:assert/strict';
import test from 'node:test';

test('SpendWise web shell baseline check', () => {
  assert.equal(typeof 'SpendWise', 'string');
});
