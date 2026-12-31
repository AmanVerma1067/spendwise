import assert from 'node:assert/strict';
import test from 'node:test';
import { decide, normalizeMerchantDescriptor as normalize } from '../src/modules/mdm/matching';
test('merchant normalization preserves identifying words and removes channel noise', () => {
  assert.equal(normalize('UPI/DR/41029384/BLUE TOKAI COFFEE'), 'blue tokai coffee');
  assert.equal(normalize('POS BLUE TOKAI BLR 8821'), 'blue tokai');
  assert.equal(normalize('  POs / café   noir / TID 889991 '), 'café noir');
  assert.equal(normalize('7-Eleven'), '7 eleven');
  assert.equal(normalize('UPI/DR/41029384'), '');
});
test('inclusive thresholds, no candidates and ties', () => {
  assert.equal(decide([]), 'PROPOSE');
  assert.equal(decide([0.54999]), 'PROPOSE');
  assert.equal(decide([0.55]), 'NEEDS_REVIEW');
  assert.equal(decide([0.84999]), 'NEEDS_REVIEW');
  assert.equal(decide([0.85]), 'AUTO_MATCHED');
  assert.equal(decide([0.9, 0.9]), 'NEEDS_REVIEW');
});
