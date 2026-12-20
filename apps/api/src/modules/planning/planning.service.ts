import { Injectable } from '@nestjs/common';
import {
  AccountType,
  AccountWallTag,
  type CreateInsurancePolicyDto,
  type CreateSalaryRecordDto,
  type EpfAccountDto,
  type HygieneOverviewDto,
  type InsurancePolicyDto,
  type SalaryRecordDto,
  type TaxChecklistDto,
  type UpdateTaxChecklistDto,
  type UpsertEpfAccountDto,
} from '@spendwise/shared';
import { and, desc, eq } from 'drizzle-orm';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import { DatabaseService } from '../../database/database.service';
import {
  accounts,
  epfAccounts,
  insurancePolicies,
  salaryRecords,
  taxProfiles,
} from '../../database/schema';

@Injectable()
export class PlanningService {
  constructor(private readonly databaseService: DatabaseService) {}

  async createSalary(userId: string, dto: CreateSalaryRecordDto): Promise<SalaryRecordDto> {
    const [created] = await this.databaseService.db
      .insert(salaryRecords)
      .values({
        userId,
        payMonth: dto.payMonth,
        grossPay: formatMinorToMoney(parseMoneyToMinor(dto.grossPay)),
        basicPay: formatMinorToMoney(parseMoneyToMinor(dto.basicPay)),
        allowances: formatMinorToMoney(parseMoneyToMinor(dto.allowances)),
        epfEmployee: formatMinorToMoney(parseMoneyToMinor(dto.epfEmployee)),
        epfEmployer: formatMinorToMoney(parseMoneyToMinor(dto.epfEmployer)),
        professionalTax: formatMinorToMoney(parseMoneyToMinor(dto.professionalTax)),
        tdsDeducted: formatMinorToMoney(parseMoneyToMinor(dto.tdsDeducted)),
        conditionalBonus: formatMinorToMoney(parseMoneyToMinor(dto.conditionalBonus)),
        netCredited: formatMinorToMoney(parseMoneyToMinor(dto.netCredited)),
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create salary record');
    }

    return PlanningService.toSalaryDto(created);
  }

  async listSalaries(userId: string): Promise<SalaryRecordDto[]> {
    const rows = await this.databaseService.db
      .select()
      .from(salaryRecords)
      .where(eq(salaryRecords.userId, userId))
      .orderBy(desc(salaryRecords.payMonth));

    return rows.map((row) => PlanningService.toSalaryDto(row));
  }

  async getTaxChecklist(userId: string): Promise<TaxChecklistDto> {
    const [row] = await this.databaseService.db
      .select()
      .from(taxProfiles)
      .where(eq(taxProfiles.userId, userId))
      .limit(1);

    return {
      taxYear: row?.taxYear ?? '2026-27',
      preferredRegime: row?.preferredRegime ?? 'NEW',
      form16Verified: row?.checklistJson.form16Verified ?? false,
      form26asReconciled: row?.checklistJson.form26asReconciled ?? false,
      aisVerified: row?.checklistJson.aisVerified ?? false,
    };
  }

  async updateTaxChecklist(userId: string, dto: UpdateTaxChecklistDto): Promise<TaxChecklistDto> {
    const checklistJson = {
      form16Verified: dto.form16Verified,
      form26asReconciled: dto.form26asReconciled,
      aisVerified: dto.aisVerified,
    };

    await this.databaseService.db
      .insert(taxProfiles)
      .values({
        userId,
        taxYear: dto.taxYear,
        preferredRegime: dto.preferredRegime,
        checklistJson,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: taxProfiles.userId,
        set: {
          taxYear: dto.taxYear,
          preferredRegime: dto.preferredRegime,
          checklistJson,
          updatedAt: new Date(),
        },
      });

    return {
      taxYear: dto.taxYear,
      preferredRegime: dto.preferredRegime,
      ...checklistJson,
    };
  }

  async createInsurancePolicy(
    userId: string,
    dto: CreateInsurancePolicyDto,
  ): Promise<InsurancePolicyDto> {
    const [created] = await this.databaseService.db
      .insert(insurancePolicies)
      .values({
        userId,
        policyType: dto.policyType,
        insurerName: dto.insurerName,
        sumInsured: formatMinorToMoney(parseMoneyToMinor(dto.sumInsured)),
        annualPremium: formatMinorToMoney(parseMoneyToMinor(dto.annualPremium)),
        roomRentCap: dto.roomRentCap ?? null,
        copayPct: dto.copayPct !== undefined ? dto.copayPct.toFixed(2) : null,
        waitingPeriodMonths: dto.waitingPeriodMonths ?? null,
        renewalDate: dto.renewalDate ?? null,
        nomineeAdded: dto.nomineeAdded,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create insurance policy');
    }

    return this.toPolicyDto(created);
  }

  async upsertEpfAccount(userId: string, dto: UpsertEpfAccountDto): Promise<EpfAccountDto> {
    const balance = formatMinorToMoney(parseMoneyToMinor(dto.currentBalance));
    await this.databaseService.db
      .insert(epfAccounts)
      .values({
        userId,
        uanNumberMasked: dto.uanNumberMasked ?? null,
        currentBalance: balance,
        nomineeAdded: dto.nomineeAdded,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: epfAccounts.userId,
        set: {
          uanNumberMasked: dto.uanNumberMasked ?? null,
          currentBalance: balance,
          nomineeAdded: dto.nomineeAdded,
          updatedAt: new Date(),
        },
      });

    return {
      userId,
      uanNumberMasked: dto.uanNumberMasked ?? null,
      currentBalance: balance,
      transferReminderNote:
        'Lifelong UAN rule: always transfer EPF on job change — never withdraw.',
      nomineeAdded: dto.nomineeAdded,
    };
  }

  async getHygieneOverview(userId: string): Promise<HygieneOverviewDto> {
    const [accountRows, policyRows, [epfRow]] = await Promise.all([
      this.databaseService.db
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false))),
      this.databaseService.db
        .select()
        .from(insurancePolicies)
        .where(eq(insurancePolicies.userId, userId)),
      this.databaseService.db
        .select()
        .from(epfAccounts)
        .where(eq(epfAccounts.userId, userId))
        .limit(1),
    ]);

    const nomineeItems: HygieneOverviewDto['nomineeItems'] = [];

    for (const acc of accountRows) {
      const isCard =
        acc.accountType === AccountType.CREDIT_CARD_UNSECURED ||
        acc.accountType === AccountType.CREDIT_CARD_FD_BACKED ||
        acc.wallTag === AccountWallTag.CREDIT_LIABILITY;
      if (isCard || acc.accountType === AccountType.CASH_WALLET) continue;

      nomineeItems.push({
        id: acc.id,
        label: acc.name,
        kind: acc.accountType,
        nomineeAdded: acc.nomineeAdded,
      });
    }

    for (const pol of policyRows) {
      nomineeItems.push({
        id: pol.id,
        label: `${pol.insurerName} (${pol.policyType})`,
        kind: 'INSURANCE',
        nomineeAdded: pol.nomineeAdded,
      });
    }

    if (epfRow) {
      nomineeItems.push({
        id: epfRow.userId,
        label: `EPF UAN ${epfRow.uanNumberMasked ?? '(unmasked)'}`,
        kind: 'EPF',
        nomineeAdded: epfRow.nomineeAdded,
      });
    }

    const nomineeMissingCount = nomineeItems.filter((item) => !item.nomineeAdded).length;

    return {
      nomineeMissingCount,
      nomineeItems,
      epf: epfRow
        ? {
            userId: epfRow.userId,
            uanNumberMasked: epfRow.uanNumberMasked,
            currentBalance: epfRow.currentBalance,
            transferReminderNote:
              'Lifelong UAN rule: always transfer EPF on job change — never withdraw.',
            nomineeAdded: epfRow.nomineeAdded,
          }
        : null,
      policies: policyRows.map((p) => this.toPolicyDto(p)),
    };
  }

  /**
   * Computes guaranteed monthly take-home by strictly excluding conditional bonuses.
   */
  static computeGuaranteedMonthlyTakeHome(netCredited: string, conditionalBonus: string): string {
    const netMinor = parseMoneyToMinor(netCredited);
    const bonusMinor = parseMoneyToMinor(conditionalBonus);
    const guaranteed = netMinor > bonusMinor ? netMinor - bonusMinor : 0n;
    return formatMinorToMoney(guaranteed);
  }

  private static toSalaryDto(row: typeof salaryRecords.$inferSelect): SalaryRecordDto {
    return {
      id: row.id,
      userId: row.userId,
      payMonth: row.payMonth,
      grossPay: row.grossPay,
      basicPay: row.basicPay,
      allowances: row.allowances,
      epfEmployee: row.epfEmployee,
      epfEmployer: row.epfEmployer,
      professionalTax: row.professionalTax,
      tdsDeducted: row.tdsDeducted,
      conditionalBonus: row.conditionalBonus,
      netCredited: row.netCredited,
      guaranteedMonthlyTakeHome: PlanningService.computeGuaranteedMonthlyTakeHome(
        row.netCredited,
        row.conditionalBonus,
      ),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toPolicyDto(row: typeof insurancePolicies.$inferSelect): InsurancePolicyDto {
    return {
      id: row.id,
      userId: row.userId,
      policyType: row.policyType,
      insurerName: row.insurerName,
      sumInsured: row.sumInsured,
      annualPremium: row.annualPremium,
      roomRentCap: row.roomRentCap,
      copayPct: row.copayPct ? Number(row.copayPct) : null,
      waitingPeriodMonths: row.waitingPeriodMonths,
      renewalDate: row.renewalDate,
      nomineeAdded: row.nomineeAdded,
    };
  }
}
