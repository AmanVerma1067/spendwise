import { sql } from 'drizzle-orm';

/**
 * Canonicalizes UUID strings for consistent equality checks, Map lookups,
 * deterministic lock ordering, row fingerprints, and request hashes.
 */
export function normalizeUuid(id: string): string {
  return id.trim().toLowerCase();
}

/**
 * Deterministic JSON serialization with recursively sorted object keys so
 * logically identical request payloads always hash identically.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  const entries = sortedKeys.map(
    (key) => `${JSON.stringify(key)}:${canonicalJsonStringify(record[key])}`,
  );
  return `{${entries.join(',')}}`;
}

/**
 * Acquires a PostgreSQL transaction-scoped advisory lock keyed by (userId, idempotencyKey).
 * Serializes concurrent retries even when requests touch disjoint account sets or create
 * brand-new resources that cannot yet be row-locked. Automatically released on COMMIT/ROLLBACK.
 */
export async function acquireIdempotencyLock(
  tx: { execute: (query: ReturnType<typeof sql>) => Promise<unknown> },
  userId: string,
  idempotencyKey: string,
): Promise<void> {
  const lockScope = `idem:${normalizeUuid(userId)}:${idempotencyKey}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockScope}, 0))`);
}
