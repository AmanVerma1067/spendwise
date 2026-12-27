import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AccountType,
  type BucketDto,
  type BucketProgressDto,
  type CreateBucketDto,
  LifeStageMode,
  type LifestyleInflationAlertDto,
  type SipProjectionDto,
  type SipProjectionRequestDto,
  type StrategyOverviewDto,
  type StrategyProfileDto,
  TransactionType,
  type ValuationGaugeDto,
  type XirrRequestDto,
  type XirrResponseDto,
} from '@spendwise/shared';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import {
  collectPledgedFdIds,
  isInvestmentAccount,
  isLiquidCheckingAccount,
  isLiquidEmergencyAccount,
} from '../../common/utils/account-policy.util';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, buckets, strategyProfiles, transactions, users } from '../../database/schema';

export interface StrategyAccountInput {
  id?: string;
  accountType: string;
  wallTag: string;
  bucketType: string | null;
  collateralFdAccountId?: string | null;
  currency?: string;
  currentBalance: string;
  isArchived: boolean;
}

export interface MonthlyIncomePoint {
  month: string;
  amountMinor: bigint;
}

@Injectable()
export class StrategyService {
  constructor(private readonly databaseService: DatabaseService) {}

  async upsertProfile(userId: string, dto: StrategyProfileDto): Promise<StrategyOverviewDto> {
    const normalizedBaseline = formatMinorToMoney(parseMoneyToMinor(dto.monthlySurvivalBaseline));
    const normalizedSweep = dto.autoSweepMinThreshold
      ? formatMinorToMoney(parseMoneyToMinor(dto.autoSweepMinThreshold))
      : null;

    await this.databaseService.db
      .insert(strategyProfiles)
      .values({
        userId,
        lifeStageMode: dto.lifeStageMode,
        currency: dto.currency,
        monthlySurvivalBaseline: normalizedBaseline,
        emergencyTargetMonths: dto.emergencyTargetMonths,
        emiCeilingPct: dto.emiCeilingPct.toFixed(2),
        creditUtilizationAlertPct: dto.creditUtilizationAlertPct.toFixed(2),
        autoSweepMinThreshold: normalizedSweep,
        peLowBand: dto.peLowBand !== undefined ? dto.peLowBand.toFixed(2) : null,
        peHighBand: dto.peHighBand !== undefined ? dto.peHighBand.toFixed(2) : null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: strategyProfiles.userId,
        set: {
          lifeStageMode: dto.lifeStageMode,
          currency: dto.currency,
          monthlySurvivalBaseline: normalizedBaseline,
          emergencyTargetMonths: dto.emergencyTargetMonths,
          emiCeilingPct: dto.emiCeilingPct.toFixed(2),
          creditUtilizationAlertPct: dto.creditUtilizationAlertPct.toFixed(2),
          autoSweepMinThreshold: normalizedSweep,
          peLowBand: dto.peLowBand !== undefined ? dto.peLowBand.toFixed(2) : null,
          peHighBand: dto.peHighBand !== undefined ? dto.peHighBand.toFixed(2) : null,
          updatedAt: new Date(),
        },
      });

    return this.getOverview(userId);
  }

  async createBucket(userId: string, dto: CreateBucketDto): Promise<BucketDto> {
    const [created] = await this.databaseService.db
      .insert(buckets)
      .values({
        userId,
        bucketType: dto.bucketType,
        name: dto.name,
        targetAmount: formatMinorToMoney(parseMoneyToMinor(dto.targetAmount)),
        targetDate: dto.targetDate ?? null,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create bucket');
    }

    return this.toBucketDto(created);
  }

  async listBuckets(userId: string): Promise<BucketDto[]> {
    const rows = await this.databaseService.db
      .select()
      .from(buckets)
      .where(eq(buckets.userId, userId))
      .orderBy(asc(buckets.createdAt));

    return rows.map((row) => this.toBucketDto(row));
  }

  async getOverview(userId: string, currentPe?: number): Promise<StrategyOverviewDto> {
    const now = new Date();
    const fourMonthsAgo = new Date(now.getTime());
    fourMonthsAgo.setUTCMonth(fourMonthsAgo.getUTCMonth() - 4);

    const [[profile], [userRow], accountRows, bucketRows, incomeRows] = await Promise.all([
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
        .select({
          id: accounts.id,
          accountType: accounts.accountType,
          wallTag: accounts.wallTag,
          bucketType: accounts.bucketType,
          collateralFdAccountId: accounts.collateralFdAccountId,
          currency: accounts.currency,
          currentBalance: accounts.currentBalance,
          isArchived: accounts.isArchived,
        })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false))),
      this.databaseService.db
        .select()
        .from(buckets)
        .where(eq(buckets.userId, userId))
        .orderBy(asc(buckets.createdAt)),
      this.databaseService.db
        .select({
          amount: transactions.amount,
          currency: transactions.currency,
          occurredAt: transactions.occurredAt,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.transactionType, TransactionType.INCOME),
            gte(transactions.occurredAt, fourMonthsAgo),
            lte(transactions.occurredAt, now),
          ),
        ),
    ]);

    const lifeStageMode = profile?.lifeStageMode ?? LifeStageMode.STABILIZING_EARLY_CAREER;
    const currency = (
      profile?.currency.trim() ??
      userRow?.defaultCurrency.trim() ??
      'INR'
    ).toUpperCase();
    const monthlySurvivalBaseline = profile?.monthlySurvivalBaseline ?? '0.00';
    const emergencyTargetMonths = profile?.emergencyTargetMonths ?? 6;
    const emiCeilingPct = profile ? Number(profile.emiCeilingPct) : 30;
    const creditUtilizationAlertPct = profile ? Number(profile.creditUtilizationAlertPct) : 30;
    const autoSweepMinThreshold = profile?.autoSweepMinThreshold ?? null;

    const matchingAccounts = accountRows.filter(
      (a) => a.currency.trim().toUpperCase() === currency,
    );

    const bucketProgress = StrategyService.evaluateBucketProgress({
      lifeStageMode,
      monthlySurvivalBaseline,
      emergencyTargetMonths,
      autoSweepMinThreshold,
      accounts: matchingAccounts,
      buckets: bucketRows.map((row) => this.toBucketDto(row)),
    });

    const monthlyIncomeTotals = new Map<string, bigint>();
    for (const row of incomeRows) {
      if (row.currency.trim().toUpperCase() !== currency) continue;
      const month = row.occurredAt.toISOString().slice(0, 7);
      monthlyIncomeTotals.set(
        month,
        (monthlyIncomeTotals.get(month) ?? 0n) + parseMoneyToMinor(row.amount),
      );
    }
    const sortedIncomePoints: MonthlyIncomePoint[] = Array.from(monthlyIncomeTotals.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, amountMinor]) => ({ month, amountMinor }));

    const lifestyleInflationAlert = StrategyService.evaluateLifestyleInflation(sortedIncomePoints);

    const lowBand = profile?.peLowBand ? Number(profile.peLowBand) : null;
    const highBand = profile?.peHighBand ? Number(profile.peHighBand) : null;
    const valuationGauge = StrategyService.evaluateValuationBand(
      currentPe ?? null,
      lowBand,
      highBand,
    );

    return {
      profileConfigured: Boolean(profile),
      lifeStageMode,
      currency,
      monthlySurvivalBaseline,
      emergencyTargetMonths,
      emiCeilingPct,
      creditUtilizationAlertPct,
      bucketProgress,
      lifestyleInflationAlert,
      valuationGauge,
    };
  }

  static evaluateBucketProgress(input: {
    lifeStageMode: string;
    monthlySurvivalBaseline: string;
    emergencyTargetMonths: number;
    autoSweepMinThreshold: string | null;
    accounts: StrategyAccountInput[];
    buckets: BucketDto[];
  }): BucketProgressDto {
    const baselineMinor = parseMoneyToMinor(input.monthlySurvivalBaseline);
    const bucket1TargetMinor = baselineMinor * BigInt(input.emergencyTargetMonths);

    let emergencyCurrentMinor = 0n;
    let liquidCheckingMinor = 0n;
    let bucket2Minor = 0n;
    let bucket3Minor = 0n;

    const pledgedFdIds = collectPledgedFdIds(input.accounts);
    for (const acc of input.accounts) {
      if (acc.isArchived) continue;
      const balMinor = parseMoneyToMinor(acc.currentBalance);

      if (isLiquidEmergencyAccount(acc, pledgedFdIds)) {
        emergencyCurrentMinor += balMinor;
      } else if (isLiquidCheckingAccount(acc, pledgedFdIds)) {
        liquidCheckingMinor += balMinor;
      } else if (isInvestmentAccount(acc, pledgedFdIds)) {
        if (
          acc.accountType === AccountType.FIXED_DEPOSIT ||
          acc.accountType === AccountType.DEBT_FUND
        ) {
          bucket2Minor += balMinor;
        } else if (
          acc.accountType === AccountType.INDEX_FUND ||
          acc.accountType === AccountType.RETIREMENT_EPF
        ) {
          bucket3Minor += balMinor;
        }
      }
    }

    const coveragePct =
      bucket1TargetMinor > 0n
        ? Math.min(
            100,
            Math.round((Number(emergencyCurrentMinor) / Number(bucket1TargetMinor)) * 1000) / 10,
          )
        : 0;

    const bucket1Full = bucket1TargetMinor > 0n && emergencyCurrentMinor >= bucket1TargetMinor;
    const bucket1Status = bucket1Full ? 'FULL' : 'BUILDING';

    let recommendedAction = 'ALLOCATE_SURPLUS_TO_BUCKET_1';
    if (bucket1Full) {
      recommendedAction = 'REDIRECT_SURPLUS_TO_BUCKET_2_OR_3';
    } else if (input.lifeStageMode === LifeStageMode.TIGHT_MARGIN_INTERN) {
      recommendedAction = 'KEEP_LIQUID_BUILD_SHIELD';
    }

    let autoSweepWarning: string | null = null;
    if (input.autoSweepMinThreshold) {
      const sweepMinor = parseMoneyToMinor(input.autoSweepMinThreshold);
      if (
        input.lifeStageMode === LifeStageMode.TIGHT_MARGIN_INTERN &&
        sweepMinor > liquidCheckingMinor
      ) {
        autoSweepWarning =
          'Tight-Margin Mode: Auto-Sweep FD threshold exceeds your current checking buffer and may reduce liquidity.';
      }
    }

    return {
      bucket1Target: formatMinorToMoney(bucket1TargetMinor),
      bucket1Current: formatMinorToMoney(emergencyCurrentMinor),
      bucket1CoveragePct: coveragePct,
      bucket1Status,
      redirectSurplusTriggered: bucket1Full,
      recommendedAction,
      autoSweep: {
        minThreshold: input.autoSweepMinThreshold,
        warning: autoSweepWarning,
      },
      bucket2Total: formatMinorToMoney(bucket2Minor),
      bucket3Total: formatMinorToMoney(bucket3Minor),
      buckets: input.buckets,
    };
  }

  static evaluateLifestyleInflation(points: MonthlyIncomePoint[]): LifestyleInflationAlertDto {
    if (points.length < 2) {
      return {
        triggered: false,
        latestMonthlyIncome: formatMinorToMoney(points[0]?.amountMinor ?? 0n),
        trailingAvgIncome: formatMinorToMoney(points[0]?.amountMinor ?? 0n),
        increasePct: 0,
        message: null,
      };
    }

    const latest = points[points.length - 1]!;
    const prior = points.slice(0, -1);
    const priorSum = prior.reduce((sum, p) => sum + p.amountMinor, 0n);
    const avgMinor = priorSum / BigInt(prior.length);

    if (avgMinor <= 0n) {
      return {
        triggered: false,
        latestMonthlyIncome: formatMinorToMoney(latest.amountMinor),
        trailingAvgIncome: '0.00',
        increasePct: 0,
        message: null,
      };
    }

    const increasePct =
      Math.round(((Number(latest.amountMinor) - Number(avgMinor)) / Number(avgMinor)) * 1000) / 10;
    const triggered = increasePct >= 15;

    return {
      triggered,
      latestMonthlyIncome: formatMinorToMoney(latest.amountMinor),
      trailingAvgIncome: formatMinorToMoney(avgMinor),
      increasePct,
      message: triggered
        ? `Monthly income rose ${increasePct}% above your trailing baseline. Consider locking part of the raise into Bucket 3 Step-Up SIPs.`
        : null,
    };
  }

  static evaluateValuationBand(
    currentPe: number | null,
    lowBand: number | null,
    highBand: number | null,
  ): ValuationGaugeDto {
    if (currentPe === null || lowBand === null || highBand === null || lowBand >= highBand) {
      return {
        currentPe,
        lowBand,
        highBand,
        signal: 'UNCONFIGURED',
      };
    }

    let signal: ValuationGaugeDto['signal'] = 'FAIR_STP';
    if (currentPe <= lowBand) {
      signal = 'UNDERVALUED_LUMPSUM';
    } else if (currentPe >= highBand) {
      signal = 'EXPENSIVE_CAUTIOUS_STP';
    }

    return { currentPe, lowBand, highBand, signal };
  }

  static computeStepUpSipProjection(dto: SipProjectionRequestDto): SipProjectionDto {
    const monthlyRate = dto.annualReturnPct / 100 / 12;
    let currentMonthlySip = Number(dto.monthlySip);
    let totalInvested = 0;
    let portfolioValue = 0;

    for (let year = 0; year < dto.years; year++) {
      for (let month = 0; month < 12; month++) {
        totalInvested += currentMonthlySip;
        portfolioValue = (portfolioValue + currentMonthlySip) * (1 + monthlyRate);
      }
      currentMonthlySip *= 1 + dto.annualStepUpPct / 100;
    }

    const totalInvestedMinor = Math.round(totalInvested * 100);
    const projectedMinor = Math.round(portfolioValue * 100);
    const estimatedGainMinor = projectedMinor - totalInvestedMinor;
    const ruleOf72Years = Math.round((72 / dto.annualReturnPct) * 10) / 10;

    return {
      totalInvested: (totalInvestedMinor / 100).toFixed(2),
      projectedValue: (projectedMinor / 100).toFixed(2),
      estimatedGain: (estimatedGainMinor / 100).toFixed(2),
      ruleOf72Years,
    };
  }

  static computeXirr(dto: XirrRequestDto): XirrResponseDto {
    const sorted = [...dto.cashflows]
      .map((cf) => ({
        amount: cf.amount,
        timeMs: Date.parse(`${cf.date}T00:00:00.000Z`),
      }))
      .sort((a, b) => a.timeMs - b.timeMs);

    const hasPositive = sorted.some((c) => c.amount > 0);
    const hasNegative = sorted.some((c) => c.amount < 0);
    if (!hasPositive || !hasNegative) {
      throw new BadRequestException(
        'XIRR requires at least one negative outflow and one positive inflow',
      );
    }

    if (sorted.some((c) => !Number.isFinite(c.amount) || Number.isNaN(c.timeMs))) {
      throw new BadRequestException('XIRR cashflows must contain finite amounts and valid dates');
    }

    const t0 = sorted[0]!.timeMs;
    const tLast = sorted[sorted.length - 1]!.timeMs;
    if (tLast <= t0) {
      throw new BadRequestException(
        'XIRR is indeterminate when all cashflows occur on the same date',
      );
    }
    const yearFractions = sorted.map((c) => (c.timeMs - t0) / (365 * 24 * 60 * 60 * 1000));

    const npv = (rate: number): number =>
      sorted.reduce((sum, cf, idx) => sum + cf.amount / Math.pow(1 + rate, yearFractions[idx]!), 0);

    // Bisection across [-0.99, 10.0] for guaranteed convergence
    let low = -0.99;
    let high = 10.0;
    let fLow = npv(low);
    let fHigh = npv(high);

    if (fLow * fHigh > 0) {
      throw new BadRequestException('Unable to converge XIRR for the given cashflows');
    }

    for (let i = 0; i < 100; i++) {
      const mid = (low + high) / 2;
      const fMid = npv(mid);
      if (Math.abs(fMid) < 1e-7) {
        return { annualizedReturnPct: Math.round(mid * 10000) / 100 };
      }
      if (fLow * fMid <= 0) {
        high = mid;
        fHigh = fMid;
      } else {
        low = mid;
        fLow = fMid;
      }
    }

    const approx = (low + high) / 2;
    return { annualizedReturnPct: Math.round(approx * 10000) / 100 };
  }

  private toBucketDto(row: typeof buckets.$inferSelect): BucketDto {
    return {
      id: row.id,
      userId: row.userId,
      bucketType: row.bucketType,
      name: row.name,
      targetAmount: row.targetAmount,
      targetDate: row.targetDate,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
