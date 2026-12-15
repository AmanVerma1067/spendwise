import assert from 'node:assert/strict';
import test from 'node:test';
import { Test } from '@nestjs/testing';
import { DatabaseService } from '../src/database/database.service';
import { HealthController } from '../src/modules/health/health.controller';

test('HealthController returns ok when database ping succeeds', async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [
      {
        provide: DatabaseService,
        useValue: { ping: async () => 'ok' },
      },
    ],
  }).compile();

  const controller = moduleRef.get(HealthController);
  const result = await controller.check();

  assert.equal(result.status, 'ok');
  assert.equal(result.service, 'spendwise-api');
  assert.equal(result.checks?.database, 'ok');
});

test('HealthController returns degraded when database ping fails', async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [
      {
        provide: DatabaseService,
        useValue: { ping: async () => 'error' },
      },
    ],
  }).compile();

  const controller = moduleRef.get(HealthController);
  const result = await controller.check();

  assert.equal(result.status, 'degraded');
  assert.equal(result.checks?.database, 'error');
});
