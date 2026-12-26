/**
 * Negative safety checks for the integration test database validator.
 * Runs locally without dialing any remote host.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { requireLocalTestDatabaseUrl, validateLocalTestDatabaseUrl } from './test-db.helper';

describe('integration harness safety validation', () => {
  it('rejects missing TEST_DATABASE_URL without falling back', () => {
    const prev = process.env.TEST_DATABASE_URL;
    delete process.env.TEST_DATABASE_URL;
    try {
      assert.throws(() => requireLocalTestDatabaseUrl(''), /TEST_DATABASE_URL is required/);
    } finally {
      if (prev !== undefined) {
        process.env.TEST_DATABASE_URL = prev;
      }
    }
  });

  it('rejects database names that merely contain "test" as a substring', () => {
    assert.throws(
      () => validateLocalTestDatabaseUrl('postgresql://sw_test@localhost/my_contest_prod'),
      /Refusing to use database/,
    );
    assert.throws(
      () => validateLocalTestDatabaseUrl('postgresql://sw_test@localhost/spendwise_db'),
      /Refusing to use database/,
    );
  });

  it('rejects remote hosts and remote host overrides before connecting', () => {
    assert.throws(
      () => validateLocalTestDatabaseUrl('postgresql://sw_test@db.example.com/spendwise_test'),
      /Refusing non-local/,
    );
    assert.throws(
      () =>
        validateLocalTestDatabaseUrl(
          'postgresql://sw_test@localhost/spendwise_test?host=remote.example.com',
        ),
      /Refusing non-local/,
    );
  });

  it('accepts dedicated local test database names on loopback or Unix socket', () => {
    const unix = validateLocalTestDatabaseUrl(
      'postgresql://sw_test@localhost/spendwise_test_phase0?host=/tmp/sw-sock',
    );
    assert.equal(unix.databaseName, 'spendwise_test_phase0');
    assert.equal(unix.roleName, 'sw_test');
    assert.equal(unix.hostOverride, '/tmp/sw-sock');

    const loopback = validateLocalTestDatabaseUrl(
      'postgresql://sw_test@127.0.0.1:5432/spendwise_test',
    );
    assert.equal(loopback.databaseName, 'spendwise_test');
  });
});
