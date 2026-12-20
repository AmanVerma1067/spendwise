import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AccountType,
  AccountWallTag,
  type CreateRecurringRuleDto,
  type CreditCardHealthDto,
  type CreditHealthDto,
  RecurringCadence,
  type RecurringRuleDto,
  TransactionType,
  type UpcomingObligationsDto,
} from '@spendwise/shared';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { DatabaseService } from '../../database/database.service';
import {
  accounts,
  recurringRules,
  strategyProfiles,
  transactions,
  users,
} from '../../database/schema';
import { LedgerService } from '../ledger/ledger.service';

export interface CreditCardAccountInput {
  id: string;
  name: string;
  accountType: string;
  wallTag: string;
  currency: string;
  currentBalance: string;
  creditLimit: string | null;
  isArchived: boolean;
}

export interface EmiRuleInput {
  amount: string;
  cadence: string;
  isEmi: boolean;
  isActive: boolean;
}

@Injectable()
export class CreditService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly ledgerService: LedgerService,
  ) {}

  async getCreditHealth(userId: string): Promise<CreditHealthDto> {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30);

    const [[profile], [userRow], accountRows, ruleRows, incomeRows] = await Promise.all([
      this.databaseService.db
        .select()
        .from(strategyProfiles)
        .where(eq(strategyProfiles.userId, userId))
        .limit(1),
      this.databaseService.db
        .select({ defaultCurrency: users.defaultCurrency })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1),
      this.databaseService.db
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false))),
      this.databaseService.db
        .select()
        .from(recurringRules)
        .where(and(eq(recurringRules.userId, userId), eq(recurringRules.isActive, true))),
      this.databaseService.db
        .select({ amount: transactions.amount })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.transactionType, TransactionType.INCOME),
            gte(transactions.occurredAt, thirtyDaysAgo),
          ),
        ),
    ]);

    const currency = profile?.currency.trim() ?? userRow?.defaultCurrency.trim() ?? 'INR';
    const utilizationThresholdPct = profile ? Number(profile.creditUtilizationAlertPct) : 30;
    const emiCeilingPct = profile ? Number(profile.emiCeilingPct) : 30;

    let incomeMinor = 0n;
    for (const row of incomeRows) {
      incomeMinor += parseMoneyToMinor(row.amount);
    }

    return CreditService.computeCreditHealth({
      currency,
      utilizationThresholdPct,
      emiCeilingPct,
      monthlyGuaranteedIncomeMinor: incomeMinor,
      accounts: accountRows.map((a) => ({
        id: a.id,
        name: a.name,
        accountType: a.accountType,
        wallTag: a.wallTag,
        currency: a.currency.trim(),
        currentBalance: a.currentBalance,
        creditLimit: a.creditLimit,
        isArchived: a.isArchived,
      })),
      emiRules: ruleRows.map((r) => ({
        amount: r.amount,
        cadence: r.cadence,
        isEmi: r.isEmi,
        isActive: r.isActive,
      })),
    });
  }

  async createRecurringRule(
    userId: string,
    dto: CreateRecurringRuleDto,
  ): Promise<RecurringRuleDto> {
    const [acc] = await this.databaseService.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.id, dto.accountId), eq(accounts.userId, userId)))
      .limit(1);

    if (!acc) {
      throw new NotFoundException('Referenced account not found');
    }

    const [created] = await this.databaseService.db
      .insert(recurringRules)
      .values({
        userId,
        accountId: dto.accountId,
        counterpartyAccountId: dto.counterpartyAccountId ?? null,
        categoryId: dto.categoryId ?? null,
        title: dto.title,
        transactionType: dto.transactionType,
        amount: formatMinorToMoney(parseMoneyToMinor(dto.amount)),
        currency: dto.currency,
        cadence: dto.cadence,
        nextDueAt: new Date(dto.nextDueAt),
        isEmi: dto.isEmi,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create recurring rule');
    }

    return this.toRuleDto(created);
  }

  async listRecurringRules(userId: string): Promise<RecurringRuleDto[]> {
    const rows = await this.databaseService.db
      .select()
      .from(recurringRules)
      .where(and(eq(recurringRules.userId, userId), eq(recurringRules.isActive, true)))
      .orderBy(asc(recurringRules.nextDueAt));

    return rows.map((row) => this.toRuleDto(row));
  }

  async getUpcomingObligations(userId: string, daysAhead = 30): Promise<UpcomingObligationsDto> {
    const horizon = new Date();
    horizon.setUTCDate(horizon.getUTCDate() + daysAhead);

    const [[userRow], rows] = await Promise.all([
      this.databaseService.db
        .select({ defaultCurrency: users.defaultCurrency })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1),
      this.databaseService.db
        .select()
        .from(recurringRules)
        .where(
          and(
            eq(recurringRules.userId, userId),
            eq(recurringRules.isActive, true),
            lte(recurringRules.nextDueAt, horizon),
          ),
        )
        .orderBy(asc(recurringRules.nextDueAt)),
    ]);

    let totalMinor = 0n;
    for (const row of rows) {
      if (
        row.transactionType === TransactionType.EXPENSE ||
        row.transactionType === TransactionType.CREDIT_CARD_PAYMENT
      ) {
        totalMinor += parseMoneyToMinor(row.amount);
      }
    }

    return {
      currency: userRow?.defaultCurrency.trim() ?? 'INR',
      totalUpcomingAmount: formatMinorToMoney(totalMinor),
      items: rows.map((row) => this.toRuleDto(row)),
    };
  }

  async deleteRecurringRule(userId: string, ruleId: string): Promise<{ deleted: boolean }> {
    const deleted = await this.databaseService.db
      .delete(recurringRules)
      .where(and(eq(recurringRules.id, ruleId), eq(recurringRules.userId, userId)))
      .returning({ id: recurringRules.id });

    if (deleted.length === 0) {
      throw new NotFoundException('Recurring rule not found');
    }
    return { deleted: true };
  }

  async runDueRecurringRules(now = new Date()): Promise<{ processed: number }> {
    const dueRules = await this.databaseService.db
      .select()
      .from(recurringRules)
      .where(and(eq(recurringRules.isActive, true), lte(recurringRules.nextDueAt, now)))
      .orderBy(asc(recurringRules.nextDueAt));

    let processed = 0;
    for (const rule of dueRules) {
      const idempotencyKey = CreditService.buildRecurringIdempotencyKey(rule.id, rule.nextDueAt);

      await this.ledgerService.createTransaction(
        rule.userId,
        {
          accountId: rule.accountId,
          counterpartyAccountId: rule.counterpartyAccountId ?? undefined,
          categoryId: rule.categoryId ?? undefined,
          transactionType: rule.transactionType as TransactionType,
          amount: rule.amount,
          currency: rule.currency.trim() as CreateRecurringRuleDto['currency'],
          occurredAt: rule.nextDueAt.toISOString(),
          merchantRaw: rule.title,
          notes: 'Recurring schedule',
        },
        idempotencyKey,
      );

      const nextDueAt = CreditService.advanceNextDueAt(rule.nextDueAt, rule.cadence);
      await this.databaseService.db
        .update(recurringRules)
        .set({ nextDueAt, lastRunAt: now, updatedAt: now })
        .where(eq(recurringRules.id, rule.id));

      processed += 1;
    }

    return { processed };
  }

  static computeCreditHealth(input: {
    currency: string;
    utilizationThresholdPct: number;
    emiCeilingPct: number;
    monthlyGuaranteedIncomeMinor: bigint;
    accounts: CreditCardAccountInput[];
    emiRules: EmiRuleInput[];
  }): CreditHealthDto {
    const cards: CreditCardHealthDto[] = [];

    for (const acc of input.accounts) {
      if (acc.isArchived) continue;
      const isCard =
        acc.accountType === AccountType.CREDIT_CARD_UNSECURED ||
        acc.accountType === AccountType.CREDIT_CARD_FD_BACKED ||
        acc.wallTag === AccountWallTag.CREDIT_LIABILITY;
      if (!isCard) continue;

      const balMinor = parseMoneyToMinor(acc.currentBalance);
      const liabilityMinor = balMinor < 0n ? -balMinor : balMinor;
      const limitMinor = acc.creditLimit ? parseMoneyToMinor(acc.creditLimit) : null;

      const utilizationPct =
        limitMinor && limitMinor > 0n
          ? Math.round((Number(liabilityMinor) / Number(limitMinor)) * 10000) / 100
          : null;

      const utilizationAlert =
        utilizationPct !== null && utilizationPct > input.utilizationThresholdPct;

      cards.push({
        accountId: acc.id,
        name: acc.name,
        accountType: acc.accountType,
        currency: acc.currency,
        currentLiability: formatMinorToMoney(liabilityMinor),
        creditLimit: acc.creditLimit,
        utilizationPct,
        utilizationAlert,
        minimumDueWarning:
          liabilityMinor > 0n
            ? 'Pay 100% Total Due before due date to avoid revolving interest.'
            : null,
      });
    }

    let monthlyEmiMinor = 0n;
    for (const rule of input.emiRules) {
      if (!rule.isActive || !rule.isEmi) continue;
      const amt = parseMoneyToMinor(rule.amount);
      if (rule.cadence === RecurringCadence.QUARTERLY) {
        monthlyEmiMinor += amt / 3n;
      } else if (rule.cadence === RecurringCadence.YEARLY) {
        monthlyEmiMinor += amt / 12n;
      } else {
        monthlyEmiMinor += amt;
      }
    }

    const emiRatioPct =
      input.monthlyGuaranteedIncomeMinor > 0n
        ? Math.round(
            (Number(monthlyEmiMinor) / Number(input.monthlyGuaranteedIncomeMinor)) * 10000,
          ) / 100
        : 0;

    const emiCeilingAlert =
      input.monthlyGuaranteedIncomeMinor > 0n && emiRatioPct > input.emiCeilingPct;

    return {
      currency: input.currency,
      utilizationThresholdPct: input.utilizationThresholdPct,
      emiCeilingPct: input.emiCeilingPct,
      monthlyGuaranteedIncome: formatMinorToMoney(input.monthlyGuaranteedIncomeMinor),
      monthlyEmiTotal: formatMinorToMoney(monthlyEmiMinor),
      emiRatioPct,
      emiCeilingAlert,
      cards,
    };
  }

  static buildRecurringIdempotencyKey(ruleId: string, nextDueAt: Date): string {
    return `recurring:${ruleId}:${nextDueAt.toISOString()}`;
  }

  static advanceNextDueAt(current: Date, cadence: string): Date {
    const next = new Date(current.getTime());
    if (cadence === RecurringCadence.QUARTERLY) {
      next.setUTCMonth(next.getUTCMonth() + 3);
    } else if (cadence === RecurringCadence.YEARLY) {
      next.setUTCFullYear(next.getUTCFullYear() + 1);
    } else {
      next.setUTCMonth(next.getUTCMonth() + 1);
    }
    return next;
  }

  private toRuleDto(row: typeof recurringRules.$inferSelect): RecurringRuleDto {
    return {
      id: row.id,
      userId: row.userId,
      accountId: row.accountId,
      counterpartyAccountId: row.counterpartyAccountId,
      categoryId: row.categoryId,
      title: row.title,
      transactionType: row.transactionType,
      amount: row.amount,
      currency: row.currency.trim(),
      cadence: row.cadence,
      nextDueAt: row.nextDueAt.toISOString(),
      isEmi: row.isEmi,
      isActive: row.isActive,
      lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
    };
  }
}
