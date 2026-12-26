import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AccountDto,
  type AccountSummaryDto,
  type CreateAccountDto,
  CreateAccountSchema,
  type UpdateAccountDto,
  UpdateAccountSchema,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AccountsService } from './accounts.service';

@ApiTags('accounts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Client-generated UUID preventing duplicate account creation on retry',
  })
  @ApiOperation({ summary: 'Create a new account or credit card' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateAccountSchema)) dto: CreateAccountDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<AccountDto> {
    return this.accountsService.create(user.id, dto, idempotencyKey);
  }

  @Get()
  @ApiOperation({ summary: 'List authenticated user accounts' })
  async findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('includeArchived') includeArchived?: string,
  ): Promise<AccountDto[]> {
    return this.accountsService.findAll(user.id, includeArchived === 'true');
  }

  @Get('summary')
  @ApiOperation({
    summary: 'Deterministic summary of liquid cash, locked collateral, and net worth',
  })
  async getSummary(@CurrentUser() user: AuthenticatedUser): Promise<AccountSummaryDto> {
    return this.accountsService.getSummary(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single owned account by ID' })
  async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AccountDto> {
    return this.accountsService.findOne(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update account metadata or nominee flag' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateAccountSchema)) dto: UpdateAccountDto,
  ): Promise<AccountDto> {
    return this.accountsService.update(user.id, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Archive an owned account' })
  async archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AccountDto> {
    return this.accountsService.archive(user.id, id);
  }
}
