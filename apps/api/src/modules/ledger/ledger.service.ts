import {
  BadRequestException,
  ConflictException,
  Injectable,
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
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, categories, idempotencyKeys, transactions } from '../../database/schema';
import { sha256Hex } from '../auth/crypto.util';

interface LedgerCursor {
  occurredAt: string;
  id: string;
}

@Injectable()
export class LedgerService {
  constructor(private readonly databaseService: DatabaseService) {}

  async createTransaction(
    userId: string,
    dto: CreateTransactionDto,
    idempotencyKey?: string,
  ): Promise<TransactionDto> {
    const normalizedKey = idempotencyKey?.trim() || undefined;
    const requestHash = normalizedKey
      ? sha256Hex(
          JSON.stringify({
            method: 'POST',
            path: '/api/v1/transactions',
            body: dto,
          }),
        )
      : undefined;

    const sortedAccountIds = Array.from(
      new Set(
        dto.counterpartyAccountId
          ? [dto.accountId, dto.counterpartyAccountId]
          : [dto.accountId],
      ),
    ).sort();

    return this.databaseService.db.transaction(async (tx) => {
      if (normalizedKey && requestHash) {
        const [existingKey] = await tx
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.userId, userId),
              eq(idempotencyKeys.idempotencyKey, normalizedKey),
            ),
          )
          .limit(1);

        if (existingKey) {
          if (existingKey.requestHash !== requestHash) {
            throw new ConflictException('Idempotency-Key reused with different request payload');
          }
          return existingKey.responseBody as TransactionDto;
        }
      }

      // Lock affected accounts in deterministic ascending UUID order to prevent deadlocks.
      const lockedAccounts = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, userId), inArray(accounts.id, sortedAccountIds)))
        .orderBy(asc(accounts.id))
        .for('update');

      if (lockedAccounts.length !== sortedAccountIds.length) {
        throw new NotFoundException('Referenced account not found');
      }

      for (const acc of lockedAccounts) {
        if (acc.isArchived) {
          throw new BadRequestException(`Account "${acc.name}" is archived`);
        }
      }

      if (dto.categoryId) {
        const [cat] = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.id, dto.categoryId), eq(categories.userId, userId)))
          .limit(1);
        if (!cat) {
          throw new NotFoundException('Referenced category not found');
        }
      }

      const deltas = LedgerService.computeBalanceDeltas(dto);
      const now = new Date();

      for (const acc of lockedAccounts) {
        const delta = deltas.get(acc.id);
        if (delta && delta !== 0n) {
          const nextBalance = formatMinorToMoney(parseMoneyToMinor(acc.currentBalance) + delta);
          await tx
            .update(accounts)
            .set({ currentBalance: nextBalance, updatedAt: now })
            .where(and(eq(accounts.id, acc.id), eq(accounts.userId, userId)));
        }
      }

      const normalizedAmount = formatMinorToMoney(parseMoneyToMinor(dto.amount));
      const [inserted] = await tx
        .insert(transactions)
        .values({
          userId,
          accountId: dto.accountId,
          counterpartyAccountId: dto.counterpartyAccountId ?? null,
          categoryId: dto.categoryId ?? null,
          transactionType: dto.transactionType,
          amount: normalizedAmount,
          currency: dto.currency,
          occurredAt: new Date(dto.occurredAt),
          merchantRaw: dto.merchantRaw ?? null,
          notes: dto.notes ?? null,
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed to insert transaction');
      }

      const dtoResult = this.toDto(inserted);

      if (normalizedKey && requestHash) {
        await tx.insert(idempotencyKeys).values({
          userId,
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
    });
  }

  async findAll(userId: string, filter: TransactionFilterDto): Promise<CursorPage<TransactionDto>> {
    const conditions = [eq(transactions.userId, userId)];

    if (filter.accountId) {
      const accountMatch = or(
        eq(transactions.accountId, filter.accountId),
        eq(transactions.counterpartyAccountId, filter.accountId),
      );
      if (accountMatch) {
        conditions.push(accountMatch);
      }
    }

    if (filter.categoryId) {
      conditions.push(eq(transactions.categoryId, filter.categoryId));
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
        and(eq(transactions.occurredAt, cursorDate), lt(transactions.id, decoded.id)),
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
   * Pure deterministic balance delta calculator using BigInt minor units.
   */
  static computeBalanceDeltas(dto: CreateTransactionDto): Map<string, bigint> {
    const amountMinor = parseMoneyToMinor(dto.amount);
    if (amountMinor <= 0n) {
      throw new BadRequestException('Transaction amount must be positive');
    }

    const deltas = new Map<string, bigint>();

    switch (dto.transactionType) {
      case TransactionType.INCOME:
      case TransactionType.INVESTMENT_REDEMPTION:
      case TransactionType.ADJUSTMENT:
        deltas.set(dto.accountId, amountMinor);
        break;

      case TransactionType.EXPENSE:
      case TransactionType.INVESTMENT_CONTRIBUTION:
        deltas.set(dto.accountId, -amountMinor);
        break;

      case TransactionType.TRANSFER:
      case TransactionType.CREDIT_CARD_PAYMENT:
        if (!dto.counterpartyAccountId) {
          throw new BadRequestException(
            'Transfers and credit card payments require a counterpartyAccountId',
          );
        }
        if (dto.counterpartyAccountId === dto.accountId) {
          throw new BadRequestException('counterpartyAccountId must differ from accountId');
        }
        deltas.set(dto.accountId, -amountMinor);
        deltas.set(dto.counterpartyAccountId, amountMinor);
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
