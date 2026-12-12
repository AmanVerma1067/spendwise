import { Test } from '@nestjs/testing';
import { DatabaseService } from '../src/database/database.service';
import { HealthController } from '../src/modules/health/health.controller';

describe('HealthController', () => {
  it('returns ok when database ping succeeds', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: DatabaseService,
          useValue: { ping: jest.fn().mockResolvedValue('ok') },
        },
      ],
    }).compile();

    const controller = moduleRef.get(HealthController);
    const result = await controller.check();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('spendwise-api');
    expect(result.checks?.database).toBe('ok');
  });

  it('returns degraded when database ping fails', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: DatabaseService,
          useValue: { ping: jest.fn().mockResolvedValue('error') },
        },
      ],
    }).compile();

    const controller = moduleRef.get(HealthController);
    const result = await controller.check();

    expect(result.status).toBe('degraded');
    expect(result.checks?.database).toBe('error');
  });
});
