import assert from 'node:assert/strict';
import test from 'node:test';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { HttpExceptionEnvelopeFilter } from '../src/common/filters/http-exception.filter';
import { ResponseEnvelopeInterceptor } from '../src/common/interceptors/response-envelope.interceptor';
import { DatabaseService } from '../src/database/database.service';
import { HealthController } from '../src/modules/health/health.controller';

test('HTTP probes distinguish liveness, database failure and recovery', async (t) => {
  let state = 'error';
  const ping = t.mock.fn(async () => state);
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [{ provide: DatabaseService, useValue: { ping } }],
  }).compile();
  const app = moduleRef.createNestApplication();
  t.after(() => app.close());
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new HttpExceptionEnvelopeFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  await app.init();
  const http = request(app.getHttpServer());
  const live = await http.get('/api/v1/health/live').expect(200);
  assert.equal(live.body.data.checks.database, 'skipped');
  assert.equal(ping.mock.callCount(), 0);
  const legacy = await http.get('/api/v1/health').expect(200);
  assert.equal(legacy.body.data.status, 'degraded');
  const unavailable = await http.get('/api/v1/health/ready').expect(503);
  assert.equal(unavailable.body.error.code, 'SERVICE_UNAVAILABLE');
  state = 'ok';
  const recovered = await http.get('/api/v1/health/ready').expect(200);
  assert.equal(recovered.body.data.checks.database, 'ok');
});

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
