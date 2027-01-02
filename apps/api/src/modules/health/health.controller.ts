import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { HealthCheckStatus } from '@spendwise/shared';
import { DatabaseService } from '../../database/database.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly databaseService: DatabaseService) {}

  @Get()
  @ApiOperation({ summary: 'Legacy database status with HTTP 200 even when degraded' })
  async check(): Promise<HealthCheckStatus> {
    return this.status(await this.databaseService.ping());
  }

  @Get('live')
  @ApiOperation({ summary: 'Process liveness without a database query' })
  live(): HealthCheckStatus {
    return this.status('skipped');
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness with a PostgreSQL connectivity check' })
  @ApiServiceUnavailableResponse({ description: 'Database unavailable' })
  async ready(): Promise<HealthCheckStatus> {
    const result = await this.check();
    if (result.status === 'degraded') {
      throw new ServiceUnavailableException('Database unavailable');
    }
    return result;
  }

  private status(dbState: 'ok' | 'error' | 'skipped'): HealthCheckStatus {
    return {
      status: dbState === 'error' ? 'degraded' : 'ok',
      service: 'spendwise-api',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      checks: {
        database: dbState,
      },
    };
  }
}
