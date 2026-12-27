import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type AccountDto,
  AccountType,
  type AccountSummaryDto,
  AccountWallTag,
  type CreateAccountDto,
  type UpdateAccountDto,
} from '@spendwise/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  assertValidAccountClassification,
  collectPledgedFdIds,
  isCreditCardAccount,
  isInvestmentAccount,
  isLiquidEmergencyAccount,
  isLockedCollateralAccount,
  isLockedEpfAccount,
  splitCreditCardBalance,
} from '../../common/utils/account-policy.util';
import { claimIdempotency, storeIdempotencyResponse } from '../../common/utils/idempotency.util';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { normalizeUuid } from '../../common/utils/uuid.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, users } from '../../database/schema';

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

    return this.databaseService.db.transaction(async (tx) => {
      const claim = await claimIdempotency<AccountDto>(tx, {
        userId: canonicalUserId,
        idempotencyKey,
        method: 'POST',
        path: '/api/v1/accounts',
        body: {
          ...dto,
          openingBalance: normalizedOpening,
          creditLimit: normalizedLimit ?? undefined,
          collateralFdAccountId: canonicalCollateralId,
        },
      });
      if (claim?.replayed) {
        return claim.replayed;
      }

      assertValidAccountClassification(
        {
          accountType: dto.accountType,
          wallTag: dto.wallTag,
          collateralFdAccountId: canonicalCollateralId ?? null,
        },
        { requireCollateralForSecuredCard: true },
      );

      if (canonicalCollateralId) {
        await this.assertValidCollateralFdInTx(tx, canonicalUserId, canonicalCollateralId);
      }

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
      await storeIdempotencyResponse(tx, canonicalUserId, claim, 201, result);
      return result;
    });
  }

  async findAll(userId: string, includeArchived = false): Promise<AccountDto[]> {
    const canonicalUserId = normalizeUuid(userId);
    const condition = includeArchived
      ? eq(accounts.userId, canonicalUserId)
      : and(eq(accounts.userId, canonicalUserId), eq(accounts.isArchived, false));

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
      .where(
        and(eq(accounts.id, normalizeUuid(accountId)), eq(accounts.userId, normalizeUuid(userId))),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException('Account not found');
    }

    return this.toDto(row);
  }

  async update(userId: string, accountId: string, dto: UpdateAccountDto): Promise<AccountDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);
    const requestedCollateralId =
      dto.collateralFdAccountId !== undefined
        ? dto.collateralFdAccountId
          ? normalizeUuid(dto.collateralFdAccountId)
          : null
        : undefined;

    if (requestedCollateralId && requestedCollateralId === canonicalAccountId) {
      throw new BadRequestException('An account cannot reference itself as collateral');
    }

    return this.databaseService.db.transaction(async (tx) => {
      // Lock the target account and any requested collateral FD in deterministic ascending UUID order.
      const lockIds = Array.from(
        new Set(
          requestedCollateralId
            ? [canonicalAccountId, requestedCollateralId]
            : [canonicalAccountId],
        ),
      ).sort();

      const lockedRows = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, canonicalUserId), inArray(accounts.id, lockIds)))
        .orderBy(asc(accounts.id))
        .for('update');

      const existing = lockedRows.find((r) => normalizeUuid(r.id) === canonicalAccountId);
      if (!existing) {
        throw new NotFoundException('Account not found');
      }

      const nextCollateralId =
        requestedCollateralId !== undefined
          ? requestedCollateralId
          : existing.collateralFdAccountId;

      assertValidAccountClassification(
        {
          id: existing.id,
          accountType: existing.accountType,
          wallTag: dto.wallTag ?? existing.wallTag,
          collateralFdAccountId: nextCollateralId,
        },
        { requireCollateralForSecuredCard: true },
      );

      if (requestedCollateralId) {
        const fd = lockedRows.find((r) => normalizeUuid(r.id) === requestedCollateralId);
        this.assertLockedCollateralFdEligible(fd);
      }

      // Prevent retagging a pledged FD out of COLLATERAL_LOCKED while linked to an active secured card.
      if (
        dto.wallTag !== undefined &&
        dto.wallTag !== AccountWallTag.COLLATERAL_LOCKED &&
        existing.wallTag === AccountWallTag.COLLATERAL_LOCKED
      ) {
        const linked = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(
              eq(accounts.userId, canonicalUserId),
              eq(accounts.collateralFdAccountId, canonicalAccountId),
              eq(accounts.isArchived, false),
            ),
          )
          .for('share')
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

      const [updated] = await tx
        .update(accounts)
        .set(updatePayload)
        .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)))
        .returning();

      if (!updated) {
        throw new NotFoundException('Account not found');
      }

      return this.toDto(updated);
    });
  }

  async archive(userId: string, accountId: string): Promise<AccountDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);

    // Serialize archive against concurrent secured-card creation/relinking using the FD's FOR UPDATE lock.
    return this.databaseService.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)))
        .for('update')
        .limit(1);

      if (!existing) {
        throw new NotFoundException('Account not found');
      }

      const linkedCard = await tx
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

      const [archived] = await tx
        .update(accounts)
        .set({ isArchived: true, updatedAt: new Date() })
        .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)))
        .returning();

      if (!archived) {
        throw new NotFoundException('Account not found');
      }

      return this.toDto(archived);
    });
  }

  async getSummary(userId: string): Promise<AccountSummaryDto> {
    const canonicalUserId = normalizeUuid(userId);
    const [userRow] = await this.databaseService.db
      .select({ defaultCurrency: users.defaultCurrency })
      .from(users)
      .where(eq(users.id, canonicalUserId))
      .limit(1);

    const activeAccounts = await this.databaseService.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, canonicalUserId), eq(accounts.isArchived, false)));

    return AccountsService.computeSummary(
      activeAccounts.map((row) => this.toDto(row)),
      userRow?.defaultCurrency.trim() ?? 'INR',
    );
  }

  /**
   * Pure deterministic summary calculation separating liquid cash,
   * FD-backed locked collateral (including any FD actively pledged by a secured card),
   * invested capital, credit liability, and credit card overpayment surplus.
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
    const pledgedFdIds = collectPledgedFdIds(activeItems);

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

      if (isLockedCollateralAccount(acc, pledgedFdIds)) {
        lockedCollateralMinor += balMinor;
        continue;
      }

      if (isInvestmentAccount(acc, pledgedFdIds) || isLockedEpfAccount(acc)) {
        investedMinor += balMinor;
        continue;
      }

      if (isLiquidEmergencyAccount(acc, pledgedFdIds)) {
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

  private assertLockedCollateralFdEligible(fd: typeof accounts.$inferSelect | undefined): void {
    if (!fd || fd.isArchived) {
      throw new BadRequestException('Referenced collateral FD account was not found');
    }

    if (
      fd.accountType !== AccountType.COLLATERAL_FD ||
      fd.wallTag !== AccountWallTag.COLLATERAL_LOCKED
    ) {
      throw new BadRequestException(
        'collateralFdAccountId must reference an active COLLATERAL_FD account with wallTag COLLATERAL_LOCKED',
      );
    }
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

    this.assertLockedCollateralFdEligible(fd);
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
