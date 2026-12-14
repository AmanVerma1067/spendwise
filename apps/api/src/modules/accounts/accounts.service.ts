import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type AccountDto,
  AccountType,
  type AccountSummaryDto,
  AccountWallTag,
  type CreateAccountDto,
  type UpdateAccountDto,
} from '@spendwise/shared';
import { and, asc, eq } from 'drizzle-orm';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, users } from '../../database/schema';

@Injectable()
export class AccountsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async create(userId: string, dto: CreateAccountDto): Promise<AccountDto> {
    if (dto.collateralFdAccountId) {
      await this.assertValidCollateralFd(userId, dto.collateralFdAccountId);
    }

    const normalizedOpening = formatMinorToMoney(parseMoneyToMinor(dto.openingBalance));
    const normalizedLimit = dto.creditLimit
      ? formatMinorToMoney(parseMoneyToMinor(dto.creditLimit))
      : null;

    const [created] = await this.databaseService.db
      .insert(accounts)
      .values({
        userId,
        name: dto.name,
        institutionName: dto.institutionName ?? null,
        accountType: dto.accountType,
        wallTag: dto.wallTag,
        bucketType: dto.bucketType ?? null,
        currency: dto.currency,
        currentBalance: normalizedOpening,
        creditLimit: normalizedLimit,
        collateralFdAccountId: dto.collateralFdAccountId ?? null,
        nomineeAdded: dto.nomineeAdded,
        nomineeUpdatedAt: dto.nomineeAdded ? new Date() : null,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create account');
    }

    return this.toDto(created);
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
    const existing = await this.findOne(userId, accountId);

    if (dto.collateralFdAccountId) {
      if (dto.collateralFdAccountId === accountId) {
        throw new BadRequestException('An account cannot reference itself as collateral');
      }
      await this.assertValidCollateralFd(userId, dto.collateralFdAccountId);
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
      updatePayload.collateralFdAccountId = dto.collateralFdAccountId;
    }
    if (dto.nomineeAdded !== undefined && dto.nomineeAdded !== existing.nomineeAdded) {
      updatePayload.nomineeAdded = dto.nomineeAdded;
      updatePayload.nomineeUpdatedAt = new Date();
    }

    const [updated] = await this.databaseService.db
      .update(accounts)
      .set(updatePayload)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .returning();

    if (!updated) {
      throw new NotFoundException('Account not found');
    }

    return this.toDto(updated);
  }

  async archive(userId: string, accountId: string): Promise<AccountDto> {
    await this.findOne(userId, accountId);

    const [archived] = await this.databaseService.db
      .update(accounts)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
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
    let missingNomineeCount = 0;

    for (const acc of items) {
      const balMinor = parseMoneyToMinor(acc.currentBalance);
      const isCreditCard =
        acc.accountType === AccountType.CREDIT_CARD_UNSECURED ||
        acc.accountType === AccountType.CREDIT_CARD_FD_BACKED ||
        acc.wallTag === AccountWallTag.CREDIT_LIABILITY;

      if (!isCreditCard && !acc.nomineeAdded && acc.accountType !== AccountType.CASH_WALLET) {
        missingNomineeCount += 1;
      }

      if (isCreditCard) {
        // Credit card balances stored negative (debt) or positive liability are summed as positive liability
        const liability = balMinor < 0n ? -balMinor : balMinor;
        creditLiabilityMinor += liability;
        continue;
      }

      if (
        acc.accountType === AccountType.COLLATERAL_FD ||
        acc.wallTag === AccountWallTag.COLLATERAL_LOCKED
      ) {
        lockedCollateralMinor += balMinor;
        continue;
      }

      if (acc.wallTag === AccountWallTag.INVESTMENTS) {
        investedMinor += balMinor;
        continue;
      }

      if (acc.wallTag === AccountWallTag.EMERGENCY_SHIELD) {
        emergencyShieldMinor += balMinor;
        liquidMinor += balMinor;
        continue;
      }

      // INCOME_BILLS liquid accounts
      liquidMinor += balMinor;
    }

    const netWorthMinor =
      liquidMinor + lockedCollateralMinor + investedMinor - creditLiabilityMinor;

    return {
      currency: defaultCurrency,
      liquidCash: formatMinorToMoney(liquidMinor),
      emergencyShieldCash: formatMinorToMoney(emergencyShieldMinor),
      lockedCollateral: formatMinorToMoney(lockedCollateralMinor),
      investedTotal: formatMinorToMoney(investedMinor),
      creditLiability: formatMinorToMoney(creditLiabilityMinor),
      netWorth: formatMinorToMoney(netWorthMinor),
      activeAccountCount: items.length,
      missingNomineeCount,
    };
  }

  private async assertValidCollateralFd(userId: string, fdAccountId: string): Promise<void> {
    const [fd] = await this.databaseService.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, fdAccountId), eq(accounts.userId, userId)))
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
