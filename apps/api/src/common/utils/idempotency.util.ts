import { ConflictException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { DatabaseService } from '../../database/database.service';
import { idempotencyKeys } from '../../database/schema';
import { sha256Hex } from '../../modules/auth/crypto.util';
import { acquireIdempotencyLock, canonicalJsonStringify, normalizeUuid } from './uuid.util';

export type IdempotencyTx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

export interface ClaimIdempotencyParams {
  userId: string;
  idempotencyKey?: string;
  method: string;
  path: string;
  body: unknown;
  /** Optional legacy JSON hashes accepted for pre-upgrade unexpired keys. */
  legacyHashes?: string[];
}

export interface ClaimedIdempotencyContext<T> {
  key: string;
  requestHash: string;
  method: string;
  path: string;
  replayed?: T;
}

export async function claimIdempotency<T>(
  tx: IdempotencyTx,
  params: ClaimIdempotencyParams,
): Promise<ClaimedIdempotencyContext<T> | null> {
  const normalizedKey = params.idempotencyKey?.trim() || undefined;
  if (!normalizedKey) {
    return null;
  }

  const canonicalUserId = normalizeUuid(params.userId);
  const requestHash = sha256Hex(
    canonicalJsonStringify({
      method: params.method,
      path: params.path,
      body: params.body,
    }),
  );

  await acquireIdempotencyLock(tx, canonicalUserId, normalizedKey);

  const [existingKey] = await tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, canonicalUserId),
        eq(idempotencyKeys.idempotencyKey, normalizedKey),
      ),
    )
    .limit(1);

  if (existingKey) {
    if (existingKey.expiresAt.getTime() <= Date.now()) {
      await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.id, existingKey.id));
    } else {
      const hashMatches =
        existingKey.requestHash === requestHash ||
        (params.legacyHashes?.includes(existingKey.requestHash) ?? false);
      if (
        !hashMatches ||
        existingKey.requestMethod !== params.method ||
        existingKey.requestPath !== params.path
      ) {
        throw new ConflictException('Idempotency-Key reused with different request payload');
      }
      return {
        key: normalizedKey,
        requestHash,
        method: params.method,
        path: params.path,
        replayed: existingKey.responseBody as T,
      };
    }
  }

  return {
    key: normalizedKey,
    requestHash,
    method: params.method,
    path: params.path,
  };
}

export async function storeIdempotencyResponse<T>(
  tx: IdempotencyTx,
  userId: string,
  claim: ClaimedIdempotencyContext<T> | null,
  responseStatus: number,
  responseBody: T,
  ttlMs = 24 * 60 * 60 * 1000,
): Promise<void> {
  if (!claim) {
    return;
  }
  await tx.insert(idempotencyKeys).values({
    userId: normalizeUuid(userId),
    idempotencyKey: claim.key,
    requestMethod: claim.method,
    requestPath: claim.path,
    requestHash: claim.requestHash,
    responseStatus,
    responseBody,
    expiresAt: new Date(Date.now() + ttlMs),
  });
}
