import { Injectable } from '@nestjs/common';
import {
  type CategorySpendDto,
  type MonthlySummaryDto,
  type SafeToSpendDto,
  TransactionType,
} from '@spendwise/shared';
import { and, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import {
  collectPledgedFdIds,
  isCreditCardAccount,
  isLiquidCheckingAccount,
  isLiquidEmergencyAccount,
  splitCreditCardBalance,
} from '../../common/utils/account-policy.util';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, categories, recurringRules, transactions, users } from '../../database/schema';

export interface SummaryTxInput {
  transactionType: string;
  amount: string;
  categoryId: string | null;
}

export interface SummaryCategoryInput {
  id: string;
  name: string;
  isEssential: boolean;
  monthlyBudgetLimit: string | null;
}

export interface SafeToSpendAccountInput {
  id?: string;
  accountType: string;
  wallTag: string;
  collateralFdAccountId?: string | null;
  currentBalance: string;
  isArchived: boolean;
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async getMonthlySummary(userId: string, month?: string): Promise<MonthlySummaryDto> {
    const targetMonth = month ?? new Date().toISOString().slice(0, 7);
    const [yearStr, monthStr] = targetMonth.split('-');
    const year = Number(yearStr);
    const monthIndex = Number(monthStr) - 1;
    const start = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));

    const [userRow] = await this.databaseService.db
      .select({ defaultCurrency: users.defaultCurrency })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const reportingCurrency = userRow?.defaultCurrency.trim() ?? 'INR';

    const [groupedRows, catRows] = await Promise.all([
      // SQL GROUP BY returns one row per (transaction_type, category_id) instead of transferring
      // every individual transaction over the wire; keeps currency strictly filtered.
      this.databaseService.db
        .select({
          transactionType: transactions.transactionType,
          // Keep PostgreSQL's unbounded numeric sum as text so sums > NUMERIC(18,2) never overflow.
          amount: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
          categoryId: transactions.categoryId,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.currency, reportingCurrency),
            inArray(transactions.transactionType, [
              TransactionType.INCOME,
              TransactionType.EXPENSE,
            ]),
            gte(transactions.occurredAt, start),
            lt(transactions.occurredAt, end),
          ),
        )
        .groupBy(transactions.transactionType, transactions.categoryId),
      this.databaseService.db
        .select({
          id: categories.id,
          name: categories.name,
          isEssential: categories.isEssential,
          monthlyBudgetLimit: categories.monthlyBudgetLimit,
        })
        .from(categories)
        .where(eq(categories.userId, userId)),
    ]);

    return AnalyticsService.computeMonthlySummary(
      targetMonth,
      reportingCurrency,
      groupedRows,
      catRows,
    );
  }

  async getSafeToSpend(userId: string, asOfDate = new Date()): Promise<SafeToSpendDto> {
    const endOfMonth = new Date(
      Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() + 1, 0, 23, 59, 59, 999),
    );

    const [[userRow], accountRows, dueRuleRows] = await Promise.all([
      this.databaseService.db
        .select({ defaultCurrency: users.defaultCurrency })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1),
      this.databaseService.db
        .select({
          id: accounts.id,
          accountType: accounts.accountType,
          wallTag: accounts.wallTag,
          collateralFdAccountId: accounts.collateralFdAccountId,
          currentBalance: accounts.currentBalance,
          currency: accounts.currency,
          isArchived: accounts.isArchived,
        })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false))),
      // Upcoming unpaid recurring obligations due before end of current UTC month.
      // Only deduct obligations funded from liquid INCOME_BILLS checking accounts.
      this.databaseService.db
        .select({
          accountId: recurringRules.accountId,
          amount: recurringRules.amount,
          currency: recurringRules.currency,
          transactionType: recurringRules.transactionType,
        })
        .from(recurringRules)
        .where(
          and(
            eq(recurringRules.userId, userId),
            eq(recurringRules.isActive, true),
            lte(recurringRules.nextDueAt, endOfMonth),
          ),
        ),
    ]);

    const currency = userRow?.defaultCurrency.trim() ?? 'INR';
    const matchingAccounts = accountRows.filter(
      (a) => a.currency.trim().toUpperCase() === currency.toUpperCase(),
    );
    const pledgedFdIds = collectPledgedFdIds(matchingAccounts);
    const checkingAccountIds = new Set(
      matchingAccounts
        .filter((a) => isLiquidCheckingAccount(a, pledgedFdIds))
        .map((a) => a.id.trim().toLowerCase()),
    );

    let upcomingUnpaidMinor = 0n;
    for (const rule of dueRuleRows) {
      if (rule.currency.trim().toUpperCase() !== currency.toUpperCase()) continue;
      if (!checkingAccountIds.has(rule.accountId.trim().toLowerCase())) continue;
      if (
        rule.transactionType === TransactionType.EXPENSE ||
        rule.transactionType === TransactionType.CREDIT_CARD_PAYMENT
      ) {
        upcomingUnpaidMinor += parseMoneyToMinor(rule.amount);
      }
    }

    return AnalyticsService.computeSafeToSpend(
      asOfDate,
      currency,
      matchingAccounts,
      upcomingUnpaidMinor,
    );
  }

  /**
   * Deterministic monthly cashflow aggregation.
   * Strictly excludes TRANSFER and CREDIT_CARD_PAYMENT from income/expense totals.
   */
  static computeMonthlySummary(
    month: string,
    currency: string,
    txRows: SummaryTxInput[],
    catRows: SummaryCategoryInput[],
  ): MonthlySummaryDto {
    let incomeMinor = 0n;
    let expenseMinor = 0n;
    const categoryTotals = new Map<string, bigint>();
    const categoryMap = new Map(catRows.map((cat) => [cat.id, cat]));

    for (const tx of txRows) {
      const amountMinor = parseMoneyToMinor(tx.amount);
      if (tx.transactionType === TransactionType.INCOME) {
        incomeMinor += amountMinor;
      } else if (tx.transactionType === TransactionType.EXPENSE) {
        expenseMinor += amountMinor;
        const key = tx.categoryId ?? '__uncategorized__';
        categoryTotals.set(key, (categoryTotals.get(key) ?? 0n) + amountMinor);
      }
      // TRANSFER, CREDIT_CARD_PAYMENT, INVESTMENT_*, ADJUSTMENT never affect monthly spend/income
    }

    const netSavingsMinor = incomeMinor - expenseMinor;
    const savingsRatePct =
      incomeMinor > 0n
        ? Math.round((Number(netSavingsMinor) / Number(incomeMinor)) * 1000) / 10
        : 0;

    const categoryBreakdown: CategorySpendDto[] = Array.from(categoryTotals.entries())
      .map(([key, spentMinor]) => {
        const meta = key === '__uncategorized__' ? undefined : categoryMap.get(key);
        const limitMinor = meta?.monthlyBudgetLimit
          ? parseMoneyToMinor(meta.monthlyBudgetLimit)
          : null;
        const utilizationPct =
          limitMinor && limitMinor > 0n
            ? Math.round((Number(spentMinor) / Number(limitMinor)) * 1000) / 10
            : null;

        return {
          categoryId: meta?.id ?? null,
          categoryName: meta?.name ?? 'Uncategorized',
          isEssential: meta?.isEssential ?? false,
          spent: formatMinorToMoney(spentMinor),
          monthlyBudgetLimit: meta?.monthlyBudgetLimit ?? null,
          utilizationPct,
        };
      })
      .sort((a, b) => Number(parseMoneyToMinor(b.spent) - parseMoneyToMinor(a.spent)));

    return {
      month,
      currency,
      totalIncome: formatMinorToMoney(incomeMinor),
      totalExpense: formatMinorToMoney(expenseMinor),
      netSavings: formatMinorToMoney(netSavingsMinor),
      savingsRatePct,
      categories: categoryBreakdown,
    };
  }

  /**
   * Deterministic Daily Safe-to-Spend based on liquid INCOME_BILLS balance
   * divided across remaining days in the current UTC month.
   */
  static computeSafeToSpend(
    asOfDate: Date,
    currency: string,
    accountRows: SafeToSpendAccountInput[],
    upcomingUnpaidObligationsMinor = 0n,
  ): SafeToSpendDto {
    let checkingMinor = 0n;
    let emergencyMinor = 0n;
    let liabilityMinor = 0n;

    const pledgedFdIds = collectPledgedFdIds(accountRows);
    for (const acc of accountRows) {
      if (acc.isArchived) continue;
      const balMinor = parseMoneyToMinor(acc.currentBalance);
      if (isCreditCardAccount(acc)) {
        liabilityMinor += splitCreditCardBalance(balMinor).liabilityMinor;
        continue;
      }

      if (isLiquidCheckingAccount(acc, pledgedFdIds)) {
        checkingMinor += balMinor;
      } else if (isLiquidEmergencyAccount(acc, pledgedFdIds)) {
        emergencyMinor += balMinor;
      }
    }

    const year = asOfDate.getUTCFullYear();
    const month = asOfDate.getUTCMonth();
    const todayDay = asOfDate.getUTCDate();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const remainingDaysInMonth = Math.max(1, daysInMonth - todayDay + 1);

    const spendableMinor = checkingMinor - upcomingUnpaidObligationsMinor;
    const dailyMinor = spendableMinor > 0n ? spendableMinor / BigInt(remainingDaysInMonth) : 0n;

    return {
      currency,
      asOfDate: asOfDate.toISOString().slice(0, 10),
      remainingDaysInMonth,
      liquidCheckingBalance: formatMinorToMoney(checkingMinor),
      emergencyShieldBalance: formatMinorToMoney(emergencyMinor),
      creditLiability: formatMinorToMoney(liabilityMinor),
      dailySafeToSpend: formatMinorToMoney(dailyMinor),
    };
  }
}
