import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateInsurancePolicyDto,
  CreateInsurancePolicySchema,
  type CreateSalaryRecordDto,
  CreateSalaryRecordSchema,
  type EpfAccountDto,
  type HygieneOverviewDto,
  type IndiaTaxEstimateRequestDto,
  IndiaTaxEstimateRequestSchema,
  type IndiaTaxEstimateResponseDto,
  type InsurancePolicyDto,
  type SalaryRecordDto,
  type TaxChecklistDto,
  type UpdateTaxChecklistDto,
  UpdateTaxChecklistSchema,
  type UpsertEpfAccountDto,
  UpsertEpfAccountSchema,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { IndiaTax2026_27Service } from './india-tax-2026-27.service';
import { PlanningService } from './planning.service';

@ApiTags('planning')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('planning')
export class PlanningController {
  constructor(private readonly planningService: PlanningService) {}

  @Post('salaries')
  @ApiOperation({ summary: 'Record monthly salary & separate conditional bonuses' })
  async createSalary(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateSalaryRecordSchema)) dto: CreateSalaryRecordDto,
  ): Promise<SalaryRecordDto> {
    return this.planningService.createSalary(user.id, dto);
  }

  @Get('salaries')
  @ApiOperation({ summary: 'List salary records' })
  async listSalaries(@CurrentUser() user: AuthenticatedUser): Promise<SalaryRecordDto[]> {
    return this.planningService.listSalaries(user.id);
  }

  @Post('tax/estimate')
  @ApiOperation({ summary: 'Estimate India Tax Year 2026-27 (New vs. Old Regime)' })
  estimateIndiaTax(
    @Body(new ZodValidationPipe(IndiaTaxEstimateRequestSchema)) dto: IndiaTaxEstimateRequestDto,
  ): IndiaTaxEstimateResponseDto {
    return IndiaTax2026_27Service.estimate(dto);
  }

  @Get('tax/checklist')
  @ApiOperation({ summary: 'Get Form 16 / 26AS / AIS reconciliation checklist' })
  async getTaxChecklist(@CurrentUser() user: AuthenticatedUser): Promise<TaxChecklistDto> {
    return this.planningService.getTaxChecklist(user.id);
  }

  @Put('tax/checklist')
  @ApiOperation({ summary: 'Update Form 16 / 26AS / AIS reconciliation checklist' })
  async updateTaxChecklist(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateTaxChecklistSchema)) dto: UpdateTaxChecklistDto,
  ): Promise<TaxChecklistDto> {
    return this.planningService.updateTaxChecklist(user.id, dto);
  }

  @Post('insurance')
  @ApiOperation({ summary: 'Add personal or employer health / term life policy' })
  async createInsurance(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateInsurancePolicySchema)) dto: CreateInsurancePolicyDto,
  ): Promise<InsurancePolicyDto> {
    return this.planningService.createInsurancePolicy(user.id, dto);
  }

  @Put('epf')
  @ApiOperation({ summary: 'Update lifelong EPF UAN tracker' })
  async upsertEpf(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpsertEpfAccountSchema)) dto: UpsertEpfAccountDto,
  ): Promise<EpfAccountDto> {
    return this.planningService.upsertEpfAccount(user.id, dto);
  }

  @Get('hygiene')
  @ApiOperation({ summary: 'Get Nominee Checklist, EPF UAN, and Insurance hygiene overview' })
  async getHygiene(@CurrentUser() user: AuthenticatedUser): Promise<HygieneOverviewDto> {
    return this.planningService.getHygieneOverview(user.id);
  }
}
