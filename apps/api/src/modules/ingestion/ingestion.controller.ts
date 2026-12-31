import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExcludeController,
  ApiHeader,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  BatchSummarySchema,
  CreateIngestionBatchSchema,
  CommitIngestionSchema,
  IngestionResultSchema,
  ReviewIngestionSchema,
  ResolveQuarantineSchema,
  ReconciliationSchema,
  type CreateIngestionBatchDto,
  type ReviewIngestionDto,
  type CommitIngestionDto,
  type ResolveQuarantineDto,
} from '@spendwise/shared';
import { z, type ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard, type AuthenticatedUser } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { IngestionService } from './ingestion.service';
import { StatementQueue } from './statement.queue';

const schema = (model: ZodTypeAny) =>
  zodToJsonSchema(model as unknown as Parameters<typeof zodToJsonSchema>[0], {
    target: 'openApi3',
    $refStrategy: 'none',
  }) as Record<string, unknown>;
const response = (model: ZodTypeAny, status = 200) =>
  ApiResponse({
    status,
    schema: schema(
      z.object({ data: model, meta: z.object({ requestId: z.string(), timestamp: z.string() }) }),
    ),
  });
const key = () =>
  ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  });
const param = () => Param('id', ParseUUIDPipe);
const requestKey = () => Headers('idempotency-key');
const requiredKey = new ZodValidationPipe(z.string().uuid());

@ApiTags('ingestion')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('ingestion')
export class IngestionController {
  constructor(private readonly service: IngestionService) {}
  @Get('batches')
  @response(BatchSummarySchema.array())
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.service.list(user.id);
  }

  @Post('batches')
  @key()
  @ApiBody({ schema: schema(CreateIngestionBatchSchema) })
  @response(BatchSummarySchema, 201)
  @ApiResponse({ status: 409, description: 'Duplicate file (error.batchId) or reused request key' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateIngestionBatchSchema)) body: CreateIngestionBatchDto,
    @requestKey() value: string,
  ) {
    return this.service.create(
      user.id,
      body,
      requiredKey.transform(value, { type: 'custom' }) as string,
    );
  }
  @Post('batches/:id/parse')
  @HttpCode(200)
  @response(BatchSummarySchema)
  parse(@CurrentUser() user: AuthenticatedUser, @param() id: string) {
    return this.service.parse(user.id, id);
  }
  @Get('batches/:id/reconcile')
  @response(ReconciliationSchema)
  reconcile(@CurrentUser() user: AuthenticatedUser, @param() id: string) {
    return this.service.view(user.id, id);
  }
  @Patch('quarantine/:rowId')
  @ApiBody({ schema: schema(ResolveQuarantineSchema) })
  @response(ReconciliationSchema)
  resolve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('rowId', ParseUUIDPipe) rowId: string,
    @Body(new ZodValidationPipe(ResolveQuarantineSchema)) body: ResolveQuarantineDto,
  ) {
    return this.service.resolve(user.id, rowId, body);
  }
  @Post('batches/:id/review')
  @HttpCode(200)
  @ApiBody({ schema: schema(ReviewIngestionSchema) })
  @response(ReconciliationSchema)
  review(
    @CurrentUser() user: AuthenticatedUser,
    @param() id: string,
    @Body(new ZodValidationPipe(ReviewIngestionSchema)) body: ReviewIngestionDto,
  ) {
    return this.service.view(user.id, id, body);
  }
  @Post('batches/:id/commit')
  @key()
  @ApiBody({ schema: schema(CommitIngestionSchema) })
  @response(IngestionResultSchema, 201)
  @ApiResponse({
    status: 409,
    description: 'Stale review, open resolution, already applied batch or request conflict',
  })
  commit(
    @CurrentUser() user: AuthenticatedUser,
    @param() id: string,
    @Body(new ZodValidationPipe(CommitIngestionSchema)) body: CommitIngestionDto,
    @requestKey() value: string,
  ) {
    return this.service.commit(
      user.id,
      id,
      body,
      requiredKey.transform(value, { type: 'custom' }) as string,
    );
  }
}

@ApiExcludeController()
@Controller('ingestion/jobs')
export class StatementJobController {
  constructor(
    private readonly service: IngestionService,
    private readonly queue: StatementQueue,
  ) {}
  @Post(':userId/:id')
  @HttpCode(204)
  async run(
    @Param('userId', ParseUUIDPipe) userId: string,
    @param() id: string,
    @Headers('x-job-expiry') expiry: string,
    @Headers('x-job-signature') signature: string,
  ) {
    this.queue.verify(userId, id, expiry, signature);
    await this.service.parse(userId, id);
  }
}
