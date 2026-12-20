import { Injectable } from '@nestjs/common';
import type { IndiaTaxEstimateRequestDto, IndiaTaxEstimateResponseDto } from '@spendwise/shared';

@Injectable()
export class IndiaTax2026_27Service {
  static estimate(dto: IndiaTaxEstimateRequestDto): IndiaTaxEstimateResponseDto {
    const gross = Number(dto.grossAnnualIncome);
    const oldDeductions = Number(dto.oldRegimeDeductions ?? '0');

    const newRegimeTax = IndiaTax2026_27Service.computeNewRegimeTax(gross);
    const oldRegimeTax = IndiaTax2026_27Service.computeOldRegimeTax(gross, oldDeductions);

    const recommendedRegime = newRegimeTax <= oldRegimeTax ? 'NEW' : 'OLD';
    const estimatedSavings = Math.abs(newRegimeTax - oldRegimeTax);

    return {
      taxYear: '2026-27',
      isEstimate: true,
      disclaimer:
        'Estimate only — verify with official Income Tax Portal filings or a qualified Chartered Accountant.',
      grossAnnualIncome: gross.toFixed(2),
      newRegimeTax: newRegimeTax.toFixed(2),
      oldRegimeTax: oldRegimeTax.toFixed(2),
      recommendedRegime,
      estimatedSavings: estimatedSavings.toFixed(2),
    };
  }

  static computeNewRegimeTax(grossAnnualIncome: number): number {
    const standardDeduction = 75_000;
    const taxable = Math.max(0, grossAnnualIncome - standardDeduction);

    const slabs: Array<{ upTo: number; rate: number }> = [
      { upTo: 400_000, rate: 0 },
      { upTo: 800_000, rate: 0.05 },
      { upTo: 1_200_000, rate: 0.1 },
      { upTo: 1_600_000, rate: 0.15 },
      { upTo: 2_000_000, rate: 0.2 },
      { upTo: 2_400_000, rate: 0.25 },
      { upTo: Infinity, rate: 0.3 },
    ];

    let tax = IndiaTax2026_27Service.applyProgressiveSlabs(taxable, slabs);

    // Section 87A rebate up to ₹12L taxable income under New Regime
    if (taxable <= 1_200_000) {
      tax = 0;
    }

    return Math.round(tax * 1.04 * 100) / 100;
  }

  static computeOldRegimeTax(grossAnnualIncome: number, extraDeductions: number): number {
    const standardDeduction = 50_000;
    const taxable = Math.max(
      0,
      grossAnnualIncome - standardDeduction - Math.max(0, extraDeductions),
    );

    const slabs: Array<{ upTo: number; rate: number }> = [
      { upTo: 250_000, rate: 0 },
      { upTo: 500_000, rate: 0.05 },
      { upTo: 1_000_000, rate: 0.2 },
      { upTo: Infinity, rate: 0.3 },
    ];

    let tax = IndiaTax2026_27Service.applyProgressiveSlabs(taxable, slabs);

    // Section 87A rebate up to ₹5L taxable income under Old Regime
    if (taxable <= 500_000) {
      tax = 0;
    }

    return Math.round(tax * 1.04 * 100) / 100;
  }

  private static applyProgressiveSlabs(
    taxable: number,
    slabs: Array<{ upTo: number; rate: number }>,
  ): number {
    let prev = 0;
    let total = 0;
    for (const slab of slabs) {
      if (taxable <= prev) break;
      const portion = Math.min(taxable, slab.upTo) - prev;
      total += portion * slab.rate;
      prev = slab.upTo;
    }
    return total;
  }
}
