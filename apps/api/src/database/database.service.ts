import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: Pool;
  public readonly db: NodePgDatabase<typeof schema>;

  constructor(private readonly configService: ConfigService) {
    const connectionString =
      this.configService.get<string>('DATABASE_URL') ??
      'postgresql://spendwise_user:change_me_local_only@localhost:5432/spendwise_db';

    this.pool = new Pool({
      connectionString,
      max: 10,
      connectionTimeoutMillis: 2000,
    });
    // An idle connection can fail when PostgreSQL restarts. pg removes it from the pool.
    this.pool.on('error', () => {
      console.warn('Idle database connection lost');
    });

    this.db = drizzle(this.pool, { schema });
  }

  async ping(): Promise<'ok' | 'error'> {
    try {
      // pg supports a per-query timeout beyond the fields declared by QueryConfig.
      const probe = { text: 'SELECT 1', query_timeout: 2000 };
      await this.pool.query(probe);
      return 'ok';
    } catch {
      return 'error';
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
