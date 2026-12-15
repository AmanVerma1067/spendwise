import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type MonthlySummaryDto,
  type MonthlySummaryQueryDto,
  MonthlySummaryQuerySchema,
  type SafeToSpendDto,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AnalyticsService } from './analytics.service';

@ApiTags('analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('monthly-summary')
  @ApiOperation({ summary: 'Deterministic monthly income, expense, and category breakdown' })
  async getMonthlySummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(MonthlySummaryQuerySchema)) query: MonthlySummaryQueryDto,
  ): Promise<MonthlySummaryDto> {
    return this.analyticsService.getMonthlySummary(user.id, query.month);
  }

  @Get('safe-to-spend')
  @ApiOperation({ summary: 'Deterministic Daily Safe-to-Spend indicator' })
  async getSafeToSpend(@CurrentUser() user: AuthenticatedUser): Promise<SafeToSpendDto> {
    return this.analyticsService.getSafeToSpend(user.id);
  }
}
