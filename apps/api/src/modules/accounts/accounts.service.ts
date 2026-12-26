import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AccountDto,
  AccountType,
  type AccountSummaryDto,
  AccountWallTag,
  type CreateAccountDto,
  type UpdateAccountDto,
} from '@spendwise/shared';
import { and, asc, eq } from 'drizzle-orm';
import {
  assertValidAccountClassification,
  isCreditCardAccount,
  isInvestmentAccount,
  isLiquidEmergencyAccount,
  isLockedCollateralAccount,
  isLockedEpfAccount,
  splitCreditCardBalance,
} from '../../common/utils/account-policy.util';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import {
  acquireIdempotencyLock,
  canonicalJsonStringify,
  normalizeUuid,
} from '../../common/utils/uuid.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, idempotencyKeys, users } from '../../database/schema';
import { sha256Hex } from '../auth/crypto.util';

@Injectable()
export class AccountsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async create(
    userId: string,
    dto: CreateAccountDto,
    idempotencyKey?: string,
  ): Promise<AccountDto> {
    const canonicalUserId = normalizeUuid(userId);
    const normalizedOpening = formatMinorToMoney(parseMoneyToMinor(dto.openingBalance));
    const normalizedLimit = dto.creditLimit
      ? formatMinorToMoney(parseMoneyToMinor(dto.creditLimit))
      : null;
    const canonicalCollateralId = dto.collateralFdAccountId
      ? normalizeUuid(dto.collateralFdAccountId)
      : undefined;

    const normalizedKey = idempotencyKey?.trim() || undefined;
    const requestHash = normalizedKey
      ? sha256Hex(
          canonicalJsonStringify({
            method: 'POST',
            path: '/api/v1/accounts',
            body: {
              ...dto,
              openingBalance: normalizedOpening,
              creditLimit: normalizedLimit ?? undefined,
              collateralFdAccountId: canonicalCollateralId,
            },
          }),
        )
      : undefined;

    return this.databaseService.db.transaction(async (tx) => {
      if (normalizedKey && requestHash) {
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
              existingKey.requestPath !== '/api/v1/accounts'
            ) {
              throw new ConflictException('Idempotency-Key reused with different request payload');
            }
            return existingKey.responseBody as AccountDto;
          }
        }
      }

      if (canonicalCollateralId) {
        await this.assertValidCollateralFdInTx(tx, canonicalUserId, canonicalCollateralId);
      }

      assertValidAccountClassification(
        {
          accountType: dto.accountType,
          wallTag: dto.wallTag,
          collateralFdAccountId: canonicalCollateralId ?? null,
        },
        { requireCollateralForSecuredCard: true },
      );

      const [created] = await tx
        .insert(accounts)
        .values({
          userId: canonicalUserId,
          name: dto.name,
          institutionName: dto.institutionName ?? null,
          accountType: dto.accountType,
          wallTag: dto.wallTag,
          bucketType: dto.bucketType ?? null,
          currency: dto.currency,
          currentBalance: normalizedOpening,
          creditLimit: normalizedLimit,
          collateralFdAccountId: canonicalCollateralId ?? null,
          nomineeAdded: dto.nomineeAdded,
          nomineeUpdatedAt: dto.nomineeAdded ? new Date() : null,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create account');
      }

      const result = this.toDto(created);

      if (normalizedKey && requestHash) {
        await tx.insert(idempotencyKeys).values({
          userId: canonicalUserId,
          idempotencyKey: normalizedKey,
          requestMethod: 'POST',
          requestPath: '/api/v1/accounts',
          requestHash,
          responseStatus: 201,
          responseBody: result,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        });
      }

      return result;
    });
  }

  async findAll(userId: string, includeArchived = false): Promise<AccountDto[]> {
    const condition = includeArchived
      ? eq(accounts.userId, userId)
      : and(eq(accounts.userId, userId), eq(accounts.isArchived, false));

    const rows = await this.databaseService.db
      .select()
      .from(accounts)
      .where(condition)
      .orderBy(asc(accounts.createdAt), asc(accounts.name));

    return rows.map((row) => this.toDto(row));
  }

  async findOne(userId: string, accountId: string): Promise<AccountDto> {
    const [row] = await this.databaseService.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);

    if (!row) {
      throw new NotFoundException('Account not found');
    }

    return this.toDto(row);
  }

  async update(userId: string, accountId: string, dto: UpdateAccountDto): Promise<AccountDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);
    const existing = await this.findOne(canonicalUserId, canonicalAccountId);

    const nextCollateralId =
      dto.collateralFdAccountId !== undefined
        ? dto.collateralFdAccountId
          ? normalizeUuid(dto.collateralFdAccountId)
          : null
        : existing.collateralFdAccountId;

    if (nextCollateralId && nextCollateralId === canonicalAccountId) {
      throw new BadRequestException('An account cannot reference itself as collateral');
    }

    assertValidAccountClassification(
      {
        accountType: existing.accountType,
        wallTag: dto.wallTag ?? existing.wallTag,
        collateralFdAccountId: nextCollateralId,
      },
      { requireCollateralForSecuredCard: true },
    );

    if (dto.collateralFdAccountId) {
      await this.assertValidCollateralFd(canonicalUserId, dto.collateralFdAccountId);
    }

    // Prevent retagging a pledged FD out of COLLATERAL_LOCKED while linked to an active secured card.
    if (
      dto.wallTag !== undefined &&
      dto.wallTag !== AccountWallTag.COLLATERAL_LOCKED &&
      existing.wallTag === AccountWallTag.COLLATERAL_LOCKED
    ) {
      const linked = await this.databaseService.db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, canonicalUserId),
            eq(accounts.collateralFdAccountId, canonicalAccountId),
            eq(accounts.isArchived, false),
          ),
        )
        .limit(1);
      if (linked.length > 0) {
        throw new BadRequestException(
          'Cannot change wallTag of a collateral FD while linked to an active secured card',
        );
      }
    }

    const updatePayload: Partial<typeof accounts.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (dto.name !== undefined) updatePayload.name = dto.name;
    if (dto.institutionName !== undefined) updatePayload.institutionName = dto.institutionName;
    if (dto.wallTag !== undefined) updatePayload.wallTag = dto.wallTag;
    if (dto.bucketType !== undefined) updatePayload.bucketType = dto.bucketType;
    if (dto.creditLimit !== undefined) {
      updatePayload.creditLimit = dto.creditLimit
        ? formatMinorToMoney(parseMoneyToMinor(dto.creditLimit))
        : null;
    }
    if (dto.collateralFdAccountId !== undefined) {
      updatePayload.collateralFdAccountId = nextCollateralId;
    }
    if (dto.nomineeAdded !== undefined && dto.nomineeAdded !== existing.nomineeAdded) {
      updatePayload.nomineeAdded = dto.nomineeAdded;
      updatePayload.nomineeUpdatedAt = new Date();
    }

    const [updated] = await this.databaseService.db
      .update(accounts)
      .set(updatePayload)
      .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)))
      .returning();

    if (!updated) {
      throw new NotFoundException('Account not found');
    }

    return this.toDto(updated);
  }

  async archive(userId: string, accountId: string): Promise<AccountDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);
    await this.findOne(canonicalUserId, canonicalAccountId);

    const linkedCard = await this.databaseService.db
      .select({ id: accounts.id, name: accounts.name })
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, canonicalUserId),
          eq(accounts.collateralFdAccountId, canonicalAccountId),
          eq(accounts.isArchived, false),
        ),
      )
      .limit(1);

    if (linkedCard.length > 0) {
      throw new BadRequestException(
        `Cannot archive collateral FD while linked to active secured card "${linkedCard[0]!.name}"`,
      );
    }

    const [archived] = await this.databaseService.db
      .update(accounts)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)))
      .returning();

    if (!archived) {
      throw new NotFoundException('Account not found');
    }

    return this.toDto(archived);
  }

  async getSummary(userId: string): Promise<AccountSummaryDto> {
    const [userRow] = await this.databaseService.db
      .select({ defaultCurrency: users.defaultCurrency })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const activeAccounts = await this.databaseService.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false)));

    return AccountsService.computeSummary(
      activeAccounts.map((row) => this.toDto(row)),
      userRow?.defaultCurrency.trim() ?? 'INR',
    );
  }

  /**
   * Pure deterministic summary calculation separating liquid cash,
   * FD-backed locked collateral, invested capital, and credit liability.
   */
  static computeSummary(items: AccountDto[], defaultCurrency: string): AccountSummaryDto {
    let liquidMinor = 0n;
    let emergencyShieldMinor = 0n;
    let lockedCollateralMinor = 0n;
    let investedMinor = 0n;
    let creditLiabilityMinor = 0n;
    let creditSurplusMinor = 0n;
    let missingNomineeCount = 0;

    const reportingCurrency = defaultCurrency.trim().toUpperCase();
    const activeItems = items.filter((acc) => !acc.isArchived);

    for (const acc of activeItems) {
      const isCard = isCreditCardAccount(acc);

      if (!isCard && !acc.nomineeAdded && acc.accountType !== AccountType.CASH_WALLET) {
        missingNomineeCount += 1;
      }

      // Never silently aggregate unlike currencies under a single currency label.
      if (acc.currency.trim().toUpperCase() !== reportingCurrency) {
        continue;
      }

      const balMinor = parseMoneyToMinor(acc.currentBalance);

      if (isCard) {
        const { liabilityMinor, surplusMinor } = splitCreditCardBalance(balMinor);
        creditLiabilityMinor += liabilityMinor;
        creditSurplusMinor += surplusMinor;
        continue;
      }

      if (isLockedCollateralAccount(acc)) {
        lockedCollateralMinor += balMinor;
        continue;
      }

      if (isInvestmentAccount(acc) || isLockedEpfAccount(acc)) {
        investedMinor += balMinor;
        continue;
      }

      if (isLiquidEmergencyAccount(acc)) {
        emergencyShieldMinor += balMinor;
        liquidMinor += balMinor;
        continue;
      }

      // INCOME_BILLS liquid accounts
      liquidMinor += balMinor;
    }

    const netWorthMinor =
      liquidMinor +
      lockedCollateralMinor +
      investedMinor +
      creditSurplusMinor -
      creditLiabilityMinor;

    return {
      currency: reportingCurrency,
      liquidCash: formatMinorToMoney(liquidMinor),
      emergencyShieldCash: formatMinorToMoney(emergencyShieldMinor),
      lockedCollateral: formatMinorToMoney(lockedCollateralMinor),
      investedTotal: formatMinorToMoney(investedMinor),
      creditLiability: formatMinorToMoney(creditLiabilityMinor),
      netWorth: formatMinorToMoney(netWorthMinor),
      activeAccountCount: activeItems.length,
      missingNomineeCount,
    };
  }

  private async assertValidCollateralFdInTx(
    tx: Pick<DatabaseService['db'], 'select'>,
    userId: string,
    fdAccountId: string,
  ): Promise<void> {
    const [fd] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, normalizeUuid(fdAccountId)), eq(accounts.userId, userId)))
      .for('update')
      .limit(1);

    if (!fd || fd.isArchived) {
      throw new BadRequestException('Referenced collateral FD account was not found');
    }

    if (
      fd.accountType !== AccountType.COLLATERAL_FD &&
      fd.accountType !== AccountType.FIXED_DEPOSIT
    ) {
      throw new BadRequestException(
        'collateralFdAccountId must reference a COLLATERAL_FD or FIXED_DEPOSIT account',
      );
    }
  }

  private async assertValidCollateralFd(userId: string, fdAccountId: string): Promise<void> {
    return this.assertValidCollateralFdInTx(this.databaseService.db, userId, fdAccountId);
  }

  private toDto(row: typeof accounts.$inferSelect): AccountDto {
    return {
      id: row.id,
      userId: row.userId,
      name: row.name,
      institutionName: row.institutionName,
      accountType: row.accountType,
      wallTag: row.wallTag,
      bucketType: row.bucketType,
      currency: row.currency.trim(),
      currentBalance: row.currentBalance,
      creditLimit: row.creditLimit,
      collateralFdAccountId: row.collateralFdAccountId,
      nomineeAdded: row.nomineeAdded,
      nomineeUpdatedAt: row.nomineeUpdatedAt ? row.nomineeUpdatedAt.toISOString() : null,
      isArchived: row.isArchived,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
