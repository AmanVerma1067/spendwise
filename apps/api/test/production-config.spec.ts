import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  apiPort,
  trustedProxies,
  validateProductionConfig,
} from '../src/common/config/production-config.guard';

test('production rejects unsafe defaults without exposing values', () => {
  const secret = () => randomBytes(32).toString('hex');
  const env = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://db/spendwise_test',
    CORS_ORIGINS: 'https://web.invalid',
    JWT_SECRET: secret(),
    JWT_REFRESH_SECRET: secret(),
    CRON_SECRET: secret(),
    S3_ENDPOINT: 'https://storage.invalid',
    S3_BUCKET: 'test-documents',
    S3_ACCESS_KEY: secret(),
    S3_SECRET_KEY: secret(),
  };
  validateProductionConfig(env);
  const pilot = {
    NODE_ENV: 'production',
    SPENDWISE_PILOT: 'true',
    DATABASE_URL: 'postgresql://db/spendwise_pilot',
    JWT_SECRET: secret(),
    JWT_REFRESH_SECRET: secret(),
    CRON_SECRET: secret(),
    REGISTRATION_INVITE: secret(),
  };
  validateProductionConfig(pilot);
  for (const invite of [
    '',
    'short',
    pilot.JWT_SECRET,
    pilot.JWT_REFRESH_SECRET,
    pilot.CRON_SECRET,
  ]) {
    assert.throws(
      () => validateProductionConfig({ ...pilot, REGISTRATION_INVITE: invite }),
      /REGISTRATION_INVITE/,
    );
  }
  assert.throws(
    () => validateProductionConfig({ ...pilot, SPENDWISE_PILOT: 'false' }),
    /S3_ENDPOINT/,
  );
  for (const [key, value] of Object.entries({
    DATABASE_URL: 'postgresql://user:change_me_local_only@localhost/db',
    CORS_ORIGINS: '*',
    JWT_SECRET: 'replace_with_random_64_char_hex_string',
    JWT_REFRESH_SECRET: env.JWT_SECRET,
    CRON_SECRET: '',
    S3_ENDPOINT: 'http://localhost:9000',
    S3_ACCESS_KEY: 'spendwise_minio',
    S3_SECRET_KEY: 'change_me_minio_secret',
    INGESTION_JOB_SECRET: 'short',
  })) {
    assert.throws(
      () => validateProductionConfig({ ...env, [key]: value }),
      (error: Error) => {
        assert.ok(error.message.includes(key));
        if (value) assert.ok(!error.message.includes(value));
        return true;
      },
    );
  }
});

test('assigned ports and explicit proxy addresses are validated', () => {
  assert.equal(apiPort({ PORT: '8080', APP_PORT: '4000' }), 8080);
  assert.equal(apiPort({ APP_PORT: '4001' }), 4001);
  assert.equal(apiPort({}), 4000);
  for (const PORT of ['0', '65536', '1.5', '']) assert.throws(() => apiPort({ PORT }));
  assert.deepEqual(trustedProxies({}), []);
  assert.deepEqual(trustedProxies({ TRUST_PROXY_IPS: '127.0.0.1, ::1' }), ['127.0.0.1', '::1']);
  assert.throws(() => trustedProxies({ TRUST_PROXY_IPS: 'true' }));
});
