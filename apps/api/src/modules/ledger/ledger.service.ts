import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateTransactionDto,
  type CursorPage,
  type TransactionDto,
  type TransactionFilterDto,
  TransactionType,
} from '@spendwise/shared';
import { and, asc, desc, eq, gte, inArray, lt, lte, or } from 'drizzle-orm';
import { isCreditCardAccount } from '../../common/utils/account-policy.util';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import {
  acquireIdempotencyLock,
  canonicalJsonStringify,
  normalizeUuid,
} from '../../common/utils/uuid.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, categories, idempotencyKeys, transactions } from '../../database/schema';
import { sha256Hex } from '../auth/crypto.util';

interface LedgerCursor {
  occurredAt: string;
  id: string;
}

export type DbTransaction = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

@Injectable()
export class LedgerService {
  constructor(private readonly databaseService: DatabaseService) {}

  async createTransaction(
    userId: string,
    dto: CreateTransactionDto,
    idempotencyKey?: string,
  ): Promise<TransactionDto> {
    return this.databaseService.db.transaction(async (tx) =>
      this.createTransactionInTx(tx, userId, dto, idempotencyKey),
    );
  }

  /**
   * Transaction-aware ledger writer so callers (including recurring jobs) can compose
   * account mutations, ledger insert, and idempotency claims atomically.
   */
  async createTransactionInTx(
    tx: DbTransaction,
    userId: string,
    dto: CreateTransactionDto,
    idempotencyKey?: string,
  ): Promise<TransactionDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalDto: CreateTransactionDto = {
      ...dto,
      accountId: normalizeUuid(dto.accountId),
      counterpartyAccountId: dto.counterpartyAccountId
        ? normalizeUuid(dto.counterpartyAccountId)
        : undefined,
      categoryId: dto.categoryId ? normalizeUuid(dto.categoryId) : undefined,
      amount: formatMinorToMoney(parseMoneyToMinor(dto.amount)),
    };

    const normalizedKey = idempotencyKey?.trim() || undefined;
    const requestHash = normalizedKey
      ? sha256Hex(
          canonicalJsonStringify({
            method: 'POST',
            path: '/api/v1/transactions',
            body: canonicalDto,
          }),
        )
      : undefined;

    if (normalizedKey && requestHash) {
      // Serialize concurrent claims per (userId, idempotencyKey) BEFORE locking accounts.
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
          if (
            existingKey.requestHash !== requestHash ||
            existingKey.requestMethod !== 'POST' ||
            existingKey.requestPath !== '/api/v1/transactions'
          ) {
            throw new ConflictException('Idempotency-Key reused with different request payload');
          }
          return existingKey.responseBody as TransactionDto;
        }
      }
    }

    const deltas = LedgerService.computeBalanceDeltas(canonicalDto);
    const sortedAccountIds = Array.from(
      new Set(
        canonicalDto.counterpartyAccountId
          ? [canonicalDto.accountId, canonicalDto.counterpartyAccountId]
          : [canonicalDto.accountId],
      ),
    ).sort();

    // Lock affected accounts in deterministic ascending canonical UUID order to prevent deadlocks.
    const lockedAccounts = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, canonicalUserId), inArray(accounts.id, sortedAccountIds)))
      .orderBy(asc(accounts.id))
      .for('update');

    if (lockedAccounts.length !== sortedAccountIds.length) {
      throw new NotFoundException('Referenced account not found');
    }

    const lockedById = new Map(lockedAccounts.map((acc) => [normalizeUuid(acc.id), acc]));
    for (const deltaKey of deltas.keys()) {
      if (!lockedById.has(deltaKey)) {
        throw new InternalServerErrorException('Missing locked account leg for balance delta');
      }
    }

    for (const acc of lockedAccounts) {
      if (acc.isArchived) {
        throw new BadRequestException(`Account "${acc.name}" is archived`);
      }
      if (acc.currency.trim().toUpperCase() !== canonicalDto.currency.toUpperCase()) {
        throw new BadRequestException(
          `Currency mismatch: transaction currency ${canonicalDto.currency} does not match account "${acc.name}" (${acc.currency.trim()})`,
        );
      }
    }

    if (canonicalDto.transactionType === TransactionType.CREDIT_CARD_PAYMENT) {
      const sourceAcc = lockedById.get(canonicalDto.accountId)!;
      const targetAcc = lockedById.get(canonicalDto.counterpartyAccountId!)!;
      if (isCreditCardAccount(sourceAcc)) {
        throw new BadRequestException('CREDIT_CARD_PAYMENT source account cannot be a credit card');
      }
      if (!isCreditCardAccount(targetAcc)) {
        throw new BadRequestException(
          'CREDIT_CARD_PAYMENT counterpartyAccountId must be a credit card account',
        );
      }
    }

    if (canonicalDto.categoryId) {
      const [cat] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(eq(categories.id, canonicalDto.categoryId), eq(categories.userId, canonicalUserId)),
        )
        .limit(1);
      if (!cat) {
        throw new NotFoundException('Referenced category not found');
      }
    }

    const now = new Date();
    for (const acc of lockedAccounts) {
      const canonicalId = normalizeUuid(acc.id);
      const delta = deltas.get(canonicalId);
      if (delta && delta !== 0n) {
        const nextBalance = formatMinorToMoney(parseMoneyToMinor(acc.currentBalance) + delta);
        await tx
          .update(accounts)
          .set({ currentBalance: nextBalance, updatedAt: now })
          .where(and(eq(accounts.id, acc.id), eq(accounts.userId, canonicalUserId)));
      }
    }

    const [inserted] = await tx
      .insert(transactions)
      .values({
        userId: canonicalUserId,
        accountId: canonicalDto.accountId,
        counterpartyAccountId: canonicalDto.counterpartyAccountId ?? null,
        categoryId: canonicalDto.categoryId ?? null,
        transactionType: canonicalDto.transactionType,
        amount: canonicalDto.amount,
        currency: canonicalDto.currency,
        occurredAt: new Date(canonicalDto.occurredAt),
        merchantRaw: canonicalDto.merchantRaw ?? null,
        notes: canonicalDto.notes ?? null,
      })
      .returning();

    if (!inserted) {
      throw new Error('Failed to insert transaction');
    }

    const dtoResult = this.toDto(inserted);

    if (normalizedKey && requestHash) {
      await tx.insert(idempotencyKeys).values({
        userId: canonicalUserId,
        idempotencyKey: normalizedKey,
        requestMethod: 'POST',
        requestPath: '/api/v1/transactions',
        requestHash,
        responseStatus: 201,
        responseBody: dtoResult,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
    }

    return dtoResult;
  }

  async findAll(userId: string, filter: TransactionFilterDto): Promise<CursorPage<TransactionDto>> {
    const canonicalUserId = normalizeUuid(userId);
    const conditions = [eq(transactions.userId, canonicalUserId)];

    if (filter.accountId) {
      const canonicalAccountId = normalizeUuid(filter.accountId);
      const accountMatch = or(
        eq(transactions.accountId, canonicalAccountId),
        eq(transactions.counterpartyAccountId, canonicalAccountId),
      );
      if (accountMatch) {
        conditions.push(accountMatch);
      }
    }

    if (filter.categoryId) {
      conditions.push(eq(transactions.categoryId, normalizeUuid(filter.categoryId)));
    }

    if (filter.transactionType) {
      conditions.push(eq(transactions.transactionType, filter.transactionType));
    }

    if (filter.from) {
      conditions.push(gte(transactions.occurredAt, new Date(filter.from)));
    }

    if (filter.to) {
      conditions.push(lte(transactions.occurredAt, new Date(filter.to)));
    }

    if (filter.cursor) {
      const decoded = LedgerService.decodeCursor(filter.cursor);
      const cursorDate = new Date(decoded.occurredAt);
      const keyset = or(
        lt(transactions.occurredAt, cursorDate),
        and(
          eq(transactions.occurredAt, cursorDate),
          lt(transactions.id, normalizeUuid(decoded.id)),
        ),
      );
      if (keyset) {
        conditions.push(keyset);
      }
    }

    const rows = await this.databaseService.db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.occurredAt), desc(transactions.id))
      .limit(filter.limit + 1);

    const hasMore = rows.length > filter.limit;
    const pageRows = hasMore ? rows.slice(0, filter.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];

    return {
      items: pageRows.map((row) => this.toDto(row)),
      hasMore,
      nextCursor:
        hasMore && lastRow
          ? LedgerService.encodeCursor({
              occurredAt: lastRow.occurredAt.toISOString(),
              id: lastRow.id,
            })
          : null,
    };
  }

  /**
   * Pure deterministic balance delta calculator using BigInt minor units and canonical UUID keys.
   */
  static computeBalanceDeltas(dto: CreateTransactionDto): Map<string, bigint> {
    const accountId = normalizeUuid(dto.accountId);
    const counterpartyAccountId = dto.counterpartyAccountId
      ? normalizeUuid(dto.counterpartyAccountId)
      : undefined;

    const amountMinor = parseMoneyToMinor(dto.amount);
    if (amountMinor <= 0n) {
      throw new BadRequestException('Transaction amount must be positive');
    }

    const deltas = new Map<string, bigint>();

    switch (dto.transactionType) {
      case TransactionType.INCOME:
      case TransactionType.INVESTMENT_REDEMPTION:
      case TransactionType.ADJUSTMENT:
        deltas.set(accountId, amountMinor);
        break;

      case TransactionType.EXPENSE:
      case TransactionType.INVESTMENT_CONTRIBUTION:
        deltas.set(accountId, -amountMinor);
        break;

      case TransactionType.TRANSFER:
      case TransactionType.CREDIT_CARD_PAYMENT:
        if (!counterpartyAccountId) {
          throw new BadRequestException(
            'Transfers and credit card payments require a counterpartyAccountId',
          );
        }
        if (counterpartyAccountId === accountId) {
          throw new BadRequestException('counterpartyAccountId must differ from accountId');
        }
        deltas.set(accountId, -amountMinor);
        deltas.set(counterpartyAccountId, amountMinor);
        break;
    }

    return deltas;
  }

  static encodeCursor(cursor: LedgerCursor): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
  }

  static decodeCursor(raw: string): LedgerCursor {
    try {
      const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as LedgerCursor;
      if (!parsed.occurredAt || !parsed.id || Number.isNaN(Date.parse(parsed.occurredAt))) {
        throw new Error('Invalid cursor fields');
      }
      return parsed;
    } catch {
      throw new BadRequestException('Invalid pagination cursor');
    }
  }

  private toDto(row: typeof transactions.$inferSelect): TransactionDto {
    return {
      id: row.id,
      userId: row.userId,
      accountId: row.accountId,
      counterpartyAccountId: row.counterpartyAccountId,
      categoryId: row.categoryId,
      transactionType: row.transactionType,
      amount: row.amount,
      currency: row.currency.trim(),
      occurredAt: row.occurredAt.toISOString(),
      merchantRaw: row.merchantRaw,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
