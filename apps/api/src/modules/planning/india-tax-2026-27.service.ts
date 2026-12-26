import { BadRequestException, Injectable } from '@nestjs/common';
import type { IndiaTaxEstimateRequestDto, IndiaTaxEstimateResponseDto } from '@spendwise/shared';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { MAX_NUMERIC_18_2_MINOR } from '../documents/csv-parser.util';

/**
 * Computes percentage of minor units with deterministic round-half-up arithmetic.
 */
function mulPctMinor(amountMinor: bigint, pctNumerator: bigint, pctDenominator = 100n): bigint {
  if (amountMinor <= 0n) return 0n;
  const prod = amountMinor * pctNumerator;
  return (prod + pctDenominator / 2n) / pctDenominator;
}

function applyProgressiveSlabsMinor(
  taxableMinor: bigint,
  slabs: Array<{ upToMinor: bigint | null; ratePct: bigint }>,
): bigint {
  let prev = 0n;
  let total = 0n;
  for (const slab of slabs) {
    if (taxableMinor <= prev) break;
    const cap =
      slab.upToMinor === null
        ? taxableMinor
        : taxableMinor < slab.upToMinor
          ? taxableMinor
          : slab.upToMinor;
    const portion = cap - prev;
    total += mulPctMinor(portion, slab.ratePct, 100n);
    prev = slab.upToMinor ?? taxableMinor;
  }
  return total;
}

@Injectable()
export class IndiaTax2026_27Service {
  static estimate(dto: IndiaTaxEstimateRequestDto): IndiaTaxEstimateResponseDto {
    const grossMinor = parseMoneyToMinor(dto.grossAnnualIncome);
    const oldDeductionsMinor = parseMoneyToMinor(dto.oldRegimeDeductions ?? '0');

    if (grossMinor <= 0n || grossMinor > MAX_NUMERIC_18_2_MINOR) {
      throw new BadRequestException('grossAnnualIncome is out of supported precision bounds');
    }
    if (oldDeductionsMinor < 0n || oldDeductionsMinor > MAX_NUMERIC_18_2_MINOR) {
      throw new BadRequestException('oldRegimeDeductions is out of supported precision bounds');
    }

    const newRegimeTaxMinor = IndiaTax2026_27Service.computeNewRegimeTaxMinor(grossMinor);
    const oldRegimeTaxMinor = IndiaTax2026_27Service.computeOldRegimeTaxMinor(
      grossMinor,
      oldDeductionsMinor,
    );

    const recommendedRegime = newRegimeTaxMinor <= oldRegimeTaxMinor ? 'NEW' : 'OLD';
    const diffMinor =
      newRegimeTaxMinor >= oldRegimeTaxMinor
        ? newRegimeTaxMinor - oldRegimeTaxMinor
        : oldRegimeTaxMinor - newRegimeTaxMinor;

    return {
      taxYear: '2026-27',
      isEstimate: true,
      disclaimer:
        'Estimate only — verify with official Income Tax Portal filings or a qualified Chartered Accountant.',
      grossAnnualIncome: formatMinorToMoney(grossMinor),
      newRegimeTax: formatMinorToMoney(newRegimeTaxMinor),
      oldRegimeTax: formatMinorToMoney(oldRegimeTaxMinor),
      recommendedRegime,
      estimatedSavings: formatMinorToMoney(diffMinor),
    };
  }

  /**
   * Tax Year 2026-27 New Regime estimate in exact BigInt minor units.
   * Includes ₹75,000 standard deduction, Section 87A rebate up to ₹12L taxable income,
   * and marginal relief capping tax before cess at (taxable - ₹12L) per Income-tax Act 2025 s.156.
   */
  static computeNewRegimeTaxMinor(grossAnnualIncomeMinor: bigint): bigint {
    const standardDeductionMinor = 75_000_00n;
    const rebateLimitMinor = 1_200_000_00n;
    const taxable =
      grossAnnualIncomeMinor > standardDeductionMinor
        ? grossAnnualIncomeMinor - standardDeductionMinor
        : 0n;

    if (taxable <= rebateLimitMinor) {
      return 0n;
    }

    const slabTax = applyProgressiveSlabsMinor(taxable, [
      { upToMinor: 400_000_00n, ratePct: 0n },
      { upToMinor: 800_000_00n, ratePct: 5n },
      { upToMinor: 1_200_000_00n, ratePct: 10n },
      { upToMinor: 1_600_000_00n, ratePct: 15n },
      { upToMinor: 2_000_000_00n, ratePct: 20n },
      { upToMinor: 2_400_000_00n, ratePct: 25n },
      { upToMinor: null, ratePct: 30n },
    ]);

    // Marginal relief: tax payable before cess cannot exceed income above ₹12,00,000.
    const excessAboveRebate = taxable - rebateLimitMinor;
    const taxBeforeCess = slabTax > excessAboveRebate ? excessAboveRebate : slabTax;

    // 4% Health & Education Cess.
    return taxBeforeCess + mulPctMinor(taxBeforeCess, 4n, 100n);
  }

  static computeOldRegimeTaxMinor(
    grossAnnualIncomeMinor: bigint,
    extraDeductionsMinor: bigint,
  ): bigint {
    const standardDeductionMinor = 50_000_00n;
    const deductions =
      standardDeductionMinor + (extraDeductionsMinor > 0n ? extraDeductionsMinor : 0n);
    const taxable = grossAnnualIncomeMinor > deductions ? grossAnnualIncomeMinor - deductions : 0n;

    if (taxable <= 500_000_00n) {
      return 0n;
    }

    const taxBeforeCess = applyProgressiveSlabsMinor(taxable, [
      { upToMinor: 250_000_00n, ratePct: 0n },
      { upToMinor: 500_000_00n, ratePct: 5n },
      { upToMinor: 1_000_000_00n, ratePct: 20n },
      { upToMinor: null, ratePct: 30n },
    ]);

    return taxBeforeCess + mulPctMinor(taxBeforeCess, 4n, 100n);
  }

  static computeNewRegimeTax(grossAnnualIncome: number): number {
    return Number(
      formatMinorToMoney(
        IndiaTax2026_27Service.computeNewRegimeTaxMinor(
          parseMoneyToMinor(grossAnnualIncome.toFixed(2)),
        ),
      ),
    );
  }

  static computeOldRegimeTax(grossAnnualIncome: number, extraDeductions: number): number {
    return Number(
      formatMinorToMoney(
        IndiaTax2026_27Service.computeOldRegimeTaxMinor(
          parseMoneyToMinor(grossAnnualIncome.toFixed(2)),
          parseMoneyToMinor(extraDeductions.toFixed(2)),
        ),
      ),
    );
  }
}
