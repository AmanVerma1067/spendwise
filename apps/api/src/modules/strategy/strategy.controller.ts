import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type BucketDto,
  type CreateBucketDto,
  CreateBucketSchema,
  type SipProjectionDto,
  type SipProjectionRequestDto,
  SipProjectionRequestSchema,
  type StrategyOverviewDto,
  type StrategyProfileDto,
  StrategyProfileSchema,
  type XirrRequestDto,
  XirrRequestSchema,
  type XirrResponseDto,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { StrategyService } from './strategy.service';

@ApiTags('strategy')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('strategy')
export class StrategyController {
  constructor(private readonly strategyService: StrategyService) {}

  @Put('profile')
  @ApiOperation({
    summary: 'Configure Life-Stage Mode, survival baseline, and 3-Bucket thresholds',
  })
  async upsertProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(StrategyProfileSchema)) dto: StrategyProfileDto,
  ): Promise<StrategyOverviewDto> {
    return this.strategyService.upsertProfile(user.id, dto);
  }

  @Get('overview')
  @ApiOperation({
    summary: 'Evaluate 3-Bucket progress, Auto-Sweep warnings, and inflation guardrails',
  })
  async getOverview(
    @CurrentUser() user: AuthenticatedUser,
    @Query('currentPe') currentPe?: string,
  ): Promise<StrategyOverviewDto> {
    const peNum = currentPe !== undefined && currentPe !== '' ? Number(currentPe) : undefined;
    return this.strategyService.getOverview(
      user.id,
      peNum !== undefined && Number.isFinite(peNum) ? peNum : undefined,
    );
  }

  @Post('buckets')
  @ApiOperation({ summary: 'Create a Bucket 2 or Bucket 3 goal' })
  async createBucket(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateBucketSchema)) dto: CreateBucketDto,
  ): Promise<BucketDto> {
    return this.strategyService.createBucket(user.id, dto);
  }

  @Get('buckets')
  @ApiOperation({ summary: 'List user financial buckets' })
  async listBuckets(@CurrentUser() user: AuthenticatedUser): Promise<BucketDto[]> {
    return this.strategyService.listBuckets(user.id);
  }

  @Post('calculators/sip')
  @ApiOperation({ summary: 'Deterministic Step-Up SIP projection and Rule of 72' })
  computeSip(
    @Body(new ZodValidationPipe(SipProjectionRequestSchema)) dto: SipProjectionRequestDto,
  ): SipProjectionDto {
    return StrategyService.computeStepUpSipProjection(dto);
  }

  @Post('calculators/xirr')
  @ApiOperation({ summary: 'Deterministic XIRR for irregular investment cashflows' })
  computeXirr(
    @Body(new ZodValidationPipe(XirrRequestSchema)) dto: XirrRequestDto,
  ): XirrResponseDto {
    return StrategyService.computeXirr(dto);
  }
}
