import assert from 'node:assert/strict';
import test from 'node:test';
import { IndiaTax2026_27Service } from '../src/modules/planning/india-tax-2026-27.service';
import { PlanningService } from '../src/modules/planning/planning.service';

test('IndiaTax2026_27Service applies 87A rebate up to 12L taxable under New Regime and marks estimate', () => {
  const res = IndiaTax2026_27Service.estimate({
    grossAnnualIncome: '1275000.00',
    oldRegimeDeductions: '150000.00',
  });

  assert.equal(res.taxYear, '2026-27');
  assert.equal(res.isEstimate, true);
  assert.equal(res.newRegimeTax, '0.00');
  assert.ok(Number(res.oldRegimeTax) > 0);
  assert.equal(res.recommendedRegime, 'NEW');
});

test('IndiaTax2026_27Service compares New vs Old Regime at higher income', () => {
  const res = IndiaTax2026_27Service.estimate({
    grossAnnualIncome: '2075000.00',
    oldRegimeDeductions: '0.00',
  });

  assert.ok(Number(res.newRegimeTax) > 0);
  assert.ok(Number(res.oldRegimeTax) > Number(res.newRegimeTax));
  assert.equal(res.recommendedRegime, 'NEW');
});

test('PlanningService excludes conditionalBonus from guaranteedMonthlyTakeHome', () => {
  const guaranteed = PlanningService.computeGuaranteedMonthlyTakeHome('165000.00', '100000.00');
  assert.equal(guaranteed, '65000.00');
});
