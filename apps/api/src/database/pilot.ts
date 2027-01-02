import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

const migrationConfig = { migrationsFolder: './drizzle' };

/** Only the single-service pilot may initialize its own dedicated, empty database. */
export async function initializePilotDatabase(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || !URL.canParse(connectionString))
    throw new Error('The pilot requires DATABASE_URL');
  const url = new URL(connectionString);
  if (url.pathname !== '/spendwise_pilot' || url.hostname.includes('-pooler.')) {
    throw new Error('Use a direct connection to the dedicated spendwise_pilot database');
  }

  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 15000,
    lock_timeout: 30000,
  });
  try {
    await client.connect();
    // A session lock serializes competing first boots and is released on disconnect.
    await client.query("SELECT pg_advisory_lock(hashtext('spendwise-pilot-init'))");
    const {
      rows: [target],
    } = await client.query(`
      SELECT current_database() AS name,
        to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS journal,
        to_regclass('public.users') IS NOT NULL AS users,
        EXISTS (
          SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')
            AND (schemaname, tablename) <> ('drizzle','__drizzle_migrations')
        ) AS populated
    `);
    if (target.name !== 'spendwise_pilot') throw new Error('Unexpected pilot database');

    const applied = target.journal
      ? (
          await client.query(
            'SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id',
          )
        ).rows
      : [];
    if (!target.populated && applied.length === 0 && process.env.PILOT_INIT_EMPTY === 'true') {
      await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
      await migrate(drizzle(client), migrationConfig);
      return;
    }

    // Updates to existing databases require a separate, reviewed migration.
    const expected = readMigrationFiles(migrationConfig);
    if (
      !target.users ||
      applied.length !== expected.length ||
      expected.some(
        (migration, index) =>
          migration.hash !== applied[index].hash ||
          migration.folderMillis !== Number(applied[index].created_at),
      )
    ) {
      throw new Error(
        'Pilot database is not empty or migrations differ. Check the target and journal.',
      );
    }
  } finally {
    await client.end();
  }
}
