import { Body, Controller, Get, Headers, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateTransactionDto,
  CreateTransactionSchema,
  type CursorPage,
  type TransactionDto,
  type TransactionFilterDto,
  TransactionFilterSchema,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { LedgerService } from './ledger.service';

@ApiTags('transactions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('transactions')
export class LedgerController {
  constructor(private readonly ledgerService: LedgerService) {}

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Client-generated UUID ensuring retry safety on mobile networks',
  })
  @ApiOperation({ summary: 'Record an atomic ledger entry, transfer, or credit-card settlement' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateTransactionSchema)) dto: CreateTransactionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<TransactionDto> {
    return this.ledgerService.createTransaction(user.id, dto, idempotencyKey);
  }

  @Get()
  @ApiOperation({ summary: 'List ledger entries with keyset cursor pagination' })
  async findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(TransactionFilterSchema)) filter: TransactionFilterDto,
  ): Promise<CursorPage<TransactionDto>> {
    return this.ledgerService.findAll(user.id, filter);
  }
}
