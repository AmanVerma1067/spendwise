import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { AccountType, AccountWallTag, LifeStageMode } from '@spendwise/shared';
import { StrategyService } from '../src/modules/strategy/strategy.service';

test('evaluateBucketProgress triggers redirect when Bucket 1 reaches 100% target', () => {
  const progress = StrategyService.evaluateBucketProgress({
    lifeStageMode: LifeStageMode.FULL_TIME_WEALTH_BUILDING,
    monthlySurvivalBaseline: '20000.00',
    emergencyTargetMonths: 3,
    autoSweepMinThreshold: null,
    accounts: [
      {
        accountType: AccountType.BANK_SAVINGS,
        wallTag: AccountWallTag.EMERGENCY_SHIELD,
        bucketType: null,
        currentBalance: '60000.00',
        isArchived: false,
      },
      {
        accountType: AccountType.INDEX_FUND,
        wallTag: AccountWallTag.INVESTMENTS,
        bucketType: null,
        currentBalance: '45000.00',
        isArchived: false,
      },
    ],
    buckets: [],
  });

  assert.equal(progress.bucket1Target, '60000.00');
  assert.equal(progress.bucket1Status, 'FULL');
  assert.equal(progress.bucket1CoveragePct, 100);
  assert.equal(progress.redirectSurplusTriggered, true);
  assert.equal(progress.recommendedAction, 'REDIRECT_SURPLUS_TO_BUCKET_2_OR_3');
  assert.equal(progress.bucket3Total, '45000.00');
});

test('TIGHT_MARGIN_INTERN mode warns when Auto-Sweep threshold exceeds checking buffer', () => {
  const progress = StrategyService.evaluateBucketProgress({
    lifeStageMode: LifeStageMode.TIGHT_MARGIN_INTERN,
    monthlySurvivalBaseline: '15000.00',
    emergencyTargetMonths: 3,
    autoSweepMinThreshold: '25000.00',
    accounts: [
      {
        accountType: AccountType.BANK_CHECKING,
        wallTag: AccountWallTag.INCOME_BILLS,
        bucketType: null,
        currentBalance: '10000.00',
        isArchived: false,
      },
    ],
    buckets: [],
  });

  assert.equal(progress.recommendedAction, 'KEEP_LIQUID_BUILD_SHIELD');
  assert.ok(progress.autoSweep.warning?.includes('Tight-Margin Mode'));
});

test('evaluateLifestyleInflation triggers when income rises >= 15% above trailing average', () => {
  const alert = StrategyService.evaluateLifestyleInflation([
    { month: '2026-09', amountMinor: 2500000n },
    { month: '2026-10', amountMinor: 2500000n },
    { month: '2026-11', amountMinor: 6000000n },
  ]);

  assert.equal(alert.triggered, true);
  assert.equal(alert.increasePct, 140);
  assert.ok(alert.message);
});

test('computeStepUpSipProjection and Rule of 72 produce deterministic projections', () => {
  const result = StrategyService.computeStepUpSipProjection({
    monthlySip: '5000.00',
    annualStepUpPct: 10,
    annualReturnPct: 12,
    years: 10,
  });

  assert.equal(result.ruleOf72Years, 6);
  assert.ok(Number(result.projectedValue) > Number(result.totalInvested));
  assert.equal(
    (Number(result.projectedValue) - Number(result.totalInvested)).toFixed(2),
    result.estimatedGain,
  );
});

test('computeXirr converges on irregular cashflows and rejects single-sign cashflows', () => {
  const res = StrategyService.computeXirr({
    cashflows: [
      { amount: -10000, date: '2025-01-01' },
      { amount: -5000, date: '2025-07-01' },
      { amount: 17000, date: '2026-01-01' },
    ],
  });

  assert.ok(res.annualizedReturnPct > 15 && res.annualizedReturnPct < 20);

  assert.throws(
    () =>
      StrategyService.computeXirr({
        cashflows: [
          { amount: -1000, date: '2025-01-01' },
          { amount: -1000, date: '2025-02-01' },
        ],
      }),
    BadRequestException,
  );
});

test('evaluateValuationBand classifies P/E bands cleanly', () => {
  assert.equal(StrategyService.evaluateValuationBand(18, 19, 25).signal, 'UNDERVALUED_LUMPSUM');
  assert.equal(StrategyService.evaluateValuationBand(22, 19, 25).signal, 'FAIR_STP');
  assert.equal(StrategyService.evaluateValuationBand(27, 19, 25).signal, 'EXPENSIVE_CAUTIOUS_STP');
});
