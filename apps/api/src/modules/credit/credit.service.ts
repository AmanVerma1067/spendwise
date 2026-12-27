import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type CreateRecurringRuleDto,
  type CreditCardHealthDto,
  type CreditHealthDto,
  RecurringCadence,
  type RecurringRuleDto,
  TransactionType,
  type UpcomingObligationsDto,
} from '@spendwise/shared';
import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import {
  isCreditCardAccount,
  splitCreditCardBalance,
} from '../../common/utils/account-policy.util';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { normalizeUuid } from '../../common/utils/uuid.util';
import { DatabaseService } from '../../database/database.service';
import {
  accounts,
  categories,
  recurringRules,
  salaryRecords,
  strategyProfiles,
  transactions,
  users,
} from '../../database/schema';
import { LedgerService } from '../ledger/ledger.service';
import { PlanningService } from '../planning/planning.service';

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

  async getCreditHealth(userId: string, now = new Date()): Promise<CreditHealthDto> {
    const canonicalUserId = normalizeUuid(userId);
    const thirtyDaysAgo = new Date(now.getTime());
    thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30);

    const [[profile], [userRow], accountRows, ruleRows, latestSalaryRows, incomeRows] =
      await Promise.all([
        this.databaseService.db
          .select()
          .from(strategyProfiles)
          .where(eq(strategyProfiles.userId, canonicalUserId))
          .limit(1),
        this.databaseService.db
          .select({ defaultCurrency: users.defaultCurrency })
          .from(users)
          .where(eq(users.id, canonicalUserId))
          .limit(1),
        this.databaseService.db
          .select()
          .from(accounts)
          .where(and(eq(accounts.userId, canonicalUserId), eq(accounts.isArchived, false))),
        this.databaseService.db
          .select()
          .from(recurringRules)
          .where(
            and(eq(recurringRules.userId, canonicalUserId), eq(recurringRules.isActive, true)),
          ),
        this.databaseService.db
          .select({
            netCredited: salaryRecords.netCredited,
            conditionalBonus: salaryRecords.conditionalBonus,
          })
          .from(salaryRecords)
          .where(
            and(
              eq(salaryRecords.userId, canonicalUserId),
              lte(salaryRecords.payMonth, now.toISOString().slice(0, 10)),
            ),
          )
          .orderBy(desc(salaryRecords.payMonth))
          .limit(1),
        // Bound income window to [now - 30d, now] so future-dated entries never inflate EMI affordability.
        this.databaseService.db
          .select({ amount: transactions.amount, currency: transactions.currency })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, canonicalUserId),
              eq(transactions.transactionType, TransactionType.INCOME),
              gte(transactions.occurredAt, thirtyDaysAgo),
              lte(transactions.occurredAt, now),
            ),
          ),
      ]);

    const currency = profile?.currency.trim() ?? userRow?.defaultCurrency.trim() ?? 'INR';
    const utilizationThresholdPct = profile ? Number(profile.creditUtilizationAlertPct) : 30;
    const emiCeilingPct = profile ? Number(profile.emiCeilingPct) : 30;

    let incomeMinor = 0n;
    if (latestSalaryRows[0]) {
      const guaranteed = PlanningService.computeGuaranteedMonthlyTakeHome(
        latestSalaryRows[0].netCredited,
        latestSalaryRows[0].conditionalBonus,
      );
      incomeMinor = parseMoneyToMinor(guaranteed);
    } else {
      for (const row of incomeRows) {
        if (row.currency.trim().toUpperCase() !== currency.toUpperCase()) continue;
        incomeMinor += parseMoneyToMinor(row.amount);
      }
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
      emiRules: ruleRows
        .filter((r) => r.currency.trim().toUpperCase() === currency.toUpperCase())
        .map((r) => ({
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
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(dto.accountId);
    const canonicalCounterpartyId = dto.counterpartyAccountId
      ? normalizeUuid(dto.counterpartyAccountId)
      : undefined;
    const canonicalCategoryId = dto.categoryId ? normalizeUuid(dto.categoryId) : undefined;

    const requiresCounterparty =
      dto.transactionType === TransactionType.TRANSFER ||
      dto.transactionType === TransactionType.CREDIT_CARD_PAYMENT;

    if (requiresCounterparty && !canonicalCounterpartyId) {
      throw new BadRequestException(
        'Transfers and credit card payments require a counterpartyAccountId',
      );
    }
    if (canonicalCounterpartyId && canonicalCounterpartyId === canonicalAccountId) {
      throw new BadRequestException('counterpartyAccountId must differ from accountId');
    }

    const [acc] = await this.databaseService.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)))
      .limit(1);

    if (!acc || acc.isArchived) {
      throw new NotFoundException('Referenced account not found');
    }
    if (acc.currency.trim().toUpperCase() !== dto.currency.toUpperCase()) {
      throw new BadRequestException(
        `Currency mismatch: rule currency ${dto.currency} does not match account currency ${acc.currency.trim()}`,
      );
    }

    if (canonicalCounterpartyId) {
      const [cp] = await this.databaseService.db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, canonicalCounterpartyId), eq(accounts.userId, canonicalUserId)))
        .limit(1);

      if (!cp || cp.isArchived) {
        throw new NotFoundException('Referenced counterparty account not found');
      }
      if (cp.currency.trim().toUpperCase() !== dto.currency.toUpperCase()) {
        throw new BadRequestException(
          `Currency mismatch: rule currency ${dto.currency} does not match counterparty currency ${cp.currency.trim()}`,
        );
      }
      if (dto.transactionType === TransactionType.CREDIT_CARD_PAYMENT) {
        if (isCreditCardAccount(acc)) {
          throw new BadRequestException('CREDIT_CARD_PAYMENT source cannot be a credit card');
        }
        if (!isCreditCardAccount(cp)) {
          throw new BadRequestException('CREDIT_CARD_PAYMENT counterparty must be a credit card');
        }
      }
    }

    if (canonicalCategoryId) {
      const [cat] = await this.databaseService.db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, canonicalCategoryId), eq(categories.userId, canonicalUserId)))
        .limit(1);

      if (!cat) {
        throw new NotFoundException('Referenced category not found');
      }
    }

    const [created] = await this.databaseService.db
      .insert(recurringRules)
      .values({
        userId: canonicalUserId,
        accountId: canonicalAccountId,
        counterpartyAccountId: canonicalCounterpartyId ?? null,
        categoryId: canonicalCategoryId ?? null,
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
      .where(
        and(eq(recurringRules.userId, normalizeUuid(userId)), eq(recurringRules.isActive, true)),
      )
      .orderBy(asc(recurringRules.nextDueAt));

    return rows.map((row) => this.toRuleDto(row));
  }

  async getUpcomingObligations(
    userId: string,
    daysAhead = 30,
    now = new Date(),
  ): Promise<UpcomingObligationsDto> {
    const canonicalUserId = normalizeUuid(userId);
    const horizon = new Date(now.getTime());
    horizon.setUTCDate(horizon.getUTCDate() + daysAhead);

    const [[userRow], rows] = await Promise.all([
      this.databaseService.db
        .select({ defaultCurrency: users.defaultCurrency })
        .from(users)
        .where(eq(users.id, canonicalUserId))
        .limit(1),
      this.databaseService.db
        .select()
        .from(recurringRules)
        .where(
          and(
            eq(recurringRules.userId, canonicalUserId),
            eq(recurringRules.isActive, true),
            lte(recurringRules.nextDueAt, horizon),
          ),
        )
        .orderBy(asc(recurringRules.nextDueAt)),
    ]);

    const currency = userRow?.defaultCurrency.trim() ?? 'INR';
    let totalMinor = 0n;
    for (const row of rows) {
      if (row.currency.trim().toUpperCase() !== currency.toUpperCase()) continue;
      if (
        row.transactionType === TransactionType.EXPENSE ||
        row.transactionType === TransactionType.CREDIT_CARD_PAYMENT
      ) {
        totalMinor += parseMoneyToMinor(row.amount);
      }
    }

    return {
      currency,
      totalUpcomingAmount: formatMinorToMoney(totalMinor),
      items: rows.map((row) => this.toRuleDto(row)),
    };
  }

  async deleteRecurringRule(userId: string, ruleId: string): Promise<{ deleted: boolean }> {
    const deleted = await this.databaseService.db
      .delete(recurringRules)
      .where(
        and(
          eq(recurringRules.id, normalizeUuid(ruleId)),
          eq(recurringRules.userId, normalizeUuid(userId)),
        ),
      )
      .returning({ id: recurringRules.id });

    if (deleted.length === 0) {
      throw new NotFoundException('Recurring rule not found');
    }
    return { deleted: true };
  }

  /**
   * Processes each due recurring rule in its own atomic transaction using FOR UPDATE SKIP LOCKED.
   * Failures are isolated per rule so one broken/invalid rule never blocks other users' bills.
   */
  async runDueRecurringRules(now = new Date()): Promise<{
    processed: number;
    skipped: number;
    failed: number;
    failures: Array<{ ruleId: string; reason: string }>;
  }> {
    const candidates = await this.databaseService.db
      .select({ id: recurringRules.id })
      .from(recurringRules)
      .where(and(eq(recurringRules.isActive, true), lte(recurringRules.nextDueAt, now)))
      .orderBy(asc(recurringRules.nextDueAt));

    let processed = 0;
    let skipped = 0;
    let failed = 0;
    const failures: Array<{ ruleId: string; reason: string }> = [];

    for (const candidate of candidates) {
      try {
        const outcome = await this.databaseService.db.transaction(async (tx) => {
          const [rule] = await tx
            .select()
            .from(recurringRules)
            .where(
              and(
                eq(recurringRules.id, candidate.id),
                eq(recurringRules.isActive, true),
                lte(recurringRules.nextDueAt, now),
              ),
            )
            .for('update', { skipLocked: true })
            .limit(1);

          if (!rule) {
            return 'skipped' as const;
          }

          const idempotencyKey = CreditService.buildRecurringIdempotencyKey(
            rule.id,
            rule.nextDueAt,
          );

          await this.ledgerService.createTransactionInTx(
            tx,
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
          await tx
            .update(recurringRules)
            .set({ nextDueAt, lastRunAt: now, updatedAt: now })
            .where(
              and(
                eq(recurringRules.id, rule.id),
                eq(recurringRules.userId, rule.userId),
                eq(recurringRules.nextDueAt, rule.nextDueAt),
              ),
            );

          return 'processed' as const;
        });

        if (outcome === 'processed') {
          processed += 1;
        } else {
          skipped += 1;
        }
      } catch (err) {
        failed += 1;
        failures.push({
          ruleId: candidate.id,
          reason: err instanceof Error ? err.name : 'UNKNOWN_ERROR',
        });
      }
    }

    return { processed, skipped, failed, failures };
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
      if (!isCreditCardAccount(acc)) continue;

      const balMinor = parseMoneyToMinor(acc.currentBalance);
      const liabilityMinor = splitCreditCardBalance(balMinor).liabilityMinor;
      const limitMinor = acc.creditLimit ? parseMoneyToMinor(acc.creditLimit) : null;

      const utilizationPct =
        limitMinor && limitMinor > 0n
          ? Math.round((Number(liabilityMinor) / Number(limitMinor)) * 10000) / 100
          : null;

      // Compare exact integer ratios (basis points) before display rounding so 299.99/1000.00
      // does not prematurely trigger a 30.00% alert.
      const thresholdBps = BigInt(Math.round(input.utilizationThresholdPct * 100));
      const utilizationAlert =
        limitMinor !== null &&
        limitMinor > 0n &&
        liabilityMinor * 10000n >= limitMinor * thresholdBps;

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

    const emiCeilingBps = BigInt(Math.round(input.emiCeilingPct * 100));
    const emiCeilingAlert =
      input.monthlyGuaranteedIncomeMinor > 0n &&
      monthlyEmiMinor * 10000n >= input.monthlyGuaranteedIncomeMinor * emiCeilingBps;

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
    return `recurring:${normalizeUuid(ruleId)}:${nextDueAt.toISOString()}`;
  }

  /**
   * Advances recurring schedule while clamping month-end and leap-day dates
   * (e.g., 2027-01-31 -> 2027-02-28, 2028-01-31 -> 2028-02-29).
   */
  static advanceNextDueAt(current: Date, cadence: string): Date {
    const year = current.getUTCFullYear();
    const month = current.getUTCMonth();
    const day = current.getUTCDate();
    const monthsToAdd =
      cadence === RecurringCadence.QUARTERLY ? 3 : cadence === RecurringCadence.YEARLY ? 12 : 1;

    const targetMonthIndex = month + monthsToAdd;
    const targetYear = year + Math.floor(targetMonthIndex / 12);
    const targetMonth = targetMonthIndex % 12;
    const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    const clampedDay = Math.min(day, lastDayOfTargetMonth);

    return new Date(
      Date.UTC(
        targetYear,
        targetMonth,
        clampedDay,
        current.getUTCHours(),
        current.getUTCMinutes(),
        current.getUTCSeconds(),
        current.getUTCMilliseconds(),
      ),
    );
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
