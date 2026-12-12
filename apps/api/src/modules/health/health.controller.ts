import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { HealthCheckStatus } from '@spendwise/shared';
import { DatabaseService } from '../../database/database.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly databaseService: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: 'Service and database readiness check' })
  async check(): Promise<HealthCheckStatus> {
    const dbState = await this.databaseService.ping();

    return {
      status: dbState === 'ok' ? 'ok' : 'degraded',
      service: 'spendwise-api',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      checks: {
        database: dbState,
      },
    };
  }
}
