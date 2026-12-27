/**
 * Shared safety helpers for isolated local PostgreSQL integration tests.
 *
 * Guarantees:
 * - Never reads .env or falls back to an application default URL.
 * - Rejects remote hosts and non-dedicated DB names before opening a socket.
 * - Verifies actual current_database(), owner, schema, and required tables.
 * - Closes pools at most once even if setup or tests fail.
 */

import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { DatabaseService } from '../../src/database/database.service';

export const DEDICATED_TEST_DB_PATTERN = /^spendwise_test(?:_[a-z0-9_]+)?$/;
const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export interface VerifiedTestDbTarget {
  connectionString: string;
  databaseName: string;
  roleName: string;
  hostOverride: string | null;
}

export function requireLocalTestDatabaseUrl(rawOverride?: string): string {
  const url = (rawOverride ?? process.env.TEST_DATABASE_URL)?.trim();
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is required for integration tests. ' +
        'Refusing to fall back to .env or DatabaseService default URL.',
    );
  }
  validateLocalTestDatabaseUrl(url);
  return url;
}

export function validateLocalTestDatabaseUrl(rawUrl: string): VerifiedTestDbTarget {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid PostgreSQL connection URL.');
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(
      `TEST_DATABASE_URL must use postgres:// or postgresql:// (got ${parsed.protocol}).`,
    );
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  if (!DEDICATED_TEST_DB_PATTERN.test(databaseName)) {
    throw new Error(
      `Refusing to use database "${databaseName}". ` +
        'Use a dedicated database named spendwise_test or spendwise_test_<suffix>.',
    );
  }

  const hostOverride = parsed.searchParams.get('host');
  if (hostOverride) {
    const isUnixSocket = hostOverride.startsWith('/');
    const isLocalHostOverride = ALLOWED_LOCAL_HOSTS.has(hostOverride.toLowerCase());
    if (!isUnixSocket && !isLocalHostOverride) {
      throw new Error(
        `Refusing non-local TEST_DATABASE_URL host override "${hostOverride}". Only local Unix sockets or loopback hosts are permitted.`,
      );
    }
  } else {
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_LOCAL_HOSTS.has(host)) {
      throw new Error(
        `Refusing non-local TEST_DATABASE_URL host "${host}". Only loopback hosts or local Unix sockets are permitted.`,
      );
    }
  }

  const roleName = decodeURIComponent(parsed.username || '');
  if (!roleName) {
    throw new Error('TEST_DATABASE_URL must specify an explicit database user.');
  }

  return {
    connectionString: rawUrl,
    databaseName,
    roleName,
    hostOverride,
  };
}

export function withApplicationName(connectionString: string, applicationName: string): string {
  const parsed = new URL(connectionString);
  parsed.searchParams.set('application_name', applicationName);
  return parsed.toString();
}

export function createIsolatedDatabaseService(
  connectionString: string,
  appName: string,
): DatabaseService {
  const targetUrl = withApplicationName(connectionString, appName);
  const config = new ConfigService({ DATABASE_URL: targetUrl });
  return new DatabaseService(config);
}

export function createCloseOnce(pool: Pool): () => Promise<void> {
  let closed = false;
  return async () => {
    if (closed) {
      return;
    }
    closed = true;
    await pool.end();
  };
}

export async function openVerifiedObserverPool(
  rawUrl: string,
  requiredTables: string[],
): Promise<{
  pool: Pool;
  close: () => Promise<void>;
  target: VerifiedTestDbTarget;
}> {
  const target = validateLocalTestDatabaseUrl(rawUrl);
  const pool = new Pool({
    connectionString: withApplicationName(
      target.connectionString,
      `sw_obs_${randomUUID().slice(0, 8)}`,
    ),
    max: 6,
    connectionTimeoutMillis: 3000,
  });
  const close = createCloseOnce(pool);

  try {
    const identity = await pool.query<{
      db: string;
      usr: string;
      schema_name: string;
      db_owner: string;
    }>(
      `SELECT current_database() AS db,
              current_user AS usr,
              current_schema() AS schema_name,
              pg_get_userbyid(d.datdba) AS db_owner
         FROM pg_database d
        WHERE d.datname = current_database()`,
    );
    const row = identity.rows[0];
    if (!row) {
      throw new Error('Failed to verify PostgreSQL database identity.');
    }
    if (row.db !== target.databaseName || !DEDICATED_TEST_DB_PATTERN.test(row.db)) {
      throw new Error(
        `Connected database "${row.db}" does not match expected dedicated test database "${target.databaseName}".`,
      );
    }
    if (row.usr !== target.roleName) {
      throw new Error(
        `Connected role "${row.usr}" does not match expected role "${target.roleName}".`,
      );
    }
    if (row.db_owner !== row.usr) {
      throw new Error(
        `Test role "${row.usr}" does not own database "${row.db}" (owner: "${row.db_owner}").`,
      );
    }
    if (row.schema_name !== 'public') {
      throw new Error(`Expected current_schema() = "public", got "${row.schema_name}".`);
    }

    if (requiredTables.length > 0) {
      const tableRes = await pool.query<{ table_name: string }>(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name = ANY($1::text[])`,
        [requiredTables],
      );
      const present = new Set(tableRes.rows.map((r) => r.table_name));
      for (const req of requiredTables) {
        if (!present.has(req)) {
          throw new Error(
            `Required table "${req}" is missing in "${row.db}". Run migrations with DATABASE_URL="$TEST_DATABASE_URL" pnpm db:migrate.`,
          );
        }
      }
    }

    return { pool, close, target };
  } catch (err) {
    await close();
    throw err;
  }
}

export async function waitForLockWaiters(
  observerPool: Pool,
  appNames: string[],
  deadlineMs = 5000,
): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  let lastSnapshot: Array<{
    application_name: string;
    wait_event_type: string | null;
    wait_event: string | null;
    state: string | null;
  }> = [];

  while (Date.now() < deadline) {
    const res = await observerPool.query<{
      application_name: string;
      wait_event_type: string | null;
      wait_event: string | null;
      state: string | null;
    }>(
      `SELECT application_name, wait_event_type, wait_event, state
         FROM pg_stat_activity
        WHERE datname = current_database()
          AND application_name = ANY($1::text[])`,
      [appNames],
    );
    lastSnapshot = res.rows;
    const waiting = new Set(
      res.rows
        .filter((r) => r.wait_event_type === 'Lock' && r.state === 'active')
        .map((r) => r.application_name),
    );
    if (appNames.every((name) => waiting.has(name))) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  throw new Error(
    `Timed out after ${deadlineMs}ms waiting for lock waiters ${appNames.join(', ')}. Last pg_stat_activity: ${JSON.stringify(lastSnapshot)}`,
  );
}

export async function cleanupSyntheticUsers(pool: Pool, userIds: string[]): Promise<void> {
  if (userIds.length === 0) {
    return;
  }
  await pool.query(`DELETE FROM transactions WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await pool.query(`DELETE FROM recurring_rules WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await pool.query(`DELETE FROM idempotency_keys WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await pool.query(`DELETE FROM accounts WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
}

export function attachRejectionGuard<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {
    // Rejection is inspected via Promise.allSettled; attaching early prevents unhandledRejection events.
  });
  return promise;
}
