import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateRecurringRuleDto,
  CreateRecurringRuleSchema,
  type CreditHealthDto,
  type RecurringRuleDto,
  type UpcomingObligationsDto,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CreditService } from './credit.service';

@ApiTags('credit & recurring')
@Controller()
export class CreditController {
  constructor(
    private readonly creditService: CreditService,
    private readonly configService: ConfigService,
  ) {}

  @Get('credit/health')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Evaluate credit card utilization (<30%) and EMI ceiling guardrails' })
  async getCreditHealth(@CurrentUser() user: AuthenticatedUser): Promise<CreditHealthDto> {
    return this.creditService.getCreditHealth(user.id);
  }

  @Post('recurring')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a recurring bill, EMI, or income schedule' })
  async createRecurring(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateRecurringRuleSchema)) dto: CreateRecurringRuleDto,
  ): Promise<RecurringRuleDto> {
    return this.creditService.createRecurringRule(user.id, dto);
  }

  @Get('recurring')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List active recurring rules' })
  async listRecurring(@CurrentUser() user: AuthenticatedUser): Promise<RecurringRuleDto[]> {
    return this.creditService.listRecurringRules(user.id);
  }

  @Get('recurring/upcoming')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List upcoming financial obligations in the next 30 days' })
  async getUpcoming(@CurrentUser() user: AuthenticatedUser): Promise<UpcomingObligationsDto> {
    return this.creditService.getUpcomingObligations(user.id, 30);
  }

  @Delete('recurring/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete an owned recurring rule' })
  async deleteRecurring(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ deleted: boolean }> {
    return this.creditService.deleteRecurringRule(user.id, id);
  }

  @Post('internal/recurring/run')
  @ApiOperation({ summary: 'Cron-triggered idempotent runner for due recurring rules' })
  async runRecurringCron(@Headers('x-cron-secret') secret?: string): Promise<{
    processed: number;
    skipped: number;
    failed: number;
    failures: Array<{ ruleId: string; reason: string }>;
  }> {
    const expected = this.configService.get<string>('CRON_SECRET');
    if (!expected || !secret) {
      throw new UnauthorizedException('Invalid cron secret');
    }
    const a = Buffer.from(secret, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid cron secret');
    }
    return this.creditService.runDueRecurringRules();
  }
}
