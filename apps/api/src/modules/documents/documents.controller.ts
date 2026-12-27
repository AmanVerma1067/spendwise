import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type CreatePresignedUploadDto,
  CreatePresignedUploadSchema,
  type CsvImportCommitRequestDto,
  CsvImportCommitRequestSchema,
  type CsvImportCommitResultDto,
  type CsvImportPreviewDto,
  type CsvImportRequestDto,
  CsvImportRequestSchema,
  type DocumentDto,
  type PresignedDownloadResponseDto,
  type PresignedUploadResponseDto,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsvImportService } from './csv-import.service';
import { DocumentsService } from './documents.service';

@ApiTags('documents')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly csvImportService: CsvImportService,
  ) {}

  @Post('presigned-upload')
  @ApiOperation({ summary: 'Create private vault document metadata and <=5m presigned PUT URL' })
  async createPresignedUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreatePresignedUploadSchema)) dto: CreatePresignedUploadDto,
  ): Promise<PresignedUploadResponseDto> {
    return this.documentsService.createPresignedUpload(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List owned vaulted documents' })
  async listDocuments(@CurrentUser() user: AuthenticatedUser): Promise<DocumentDto[]> {
    return this.documentsService.listDocuments(user.id);
  }

  @Get(':id/presigned-download')
  @ApiOperation({ summary: 'Issue <=5m presigned GET URL after ownership verification' })
  async getPresignedDownload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PresignedDownloadResponseDto> {
    return this.documentsService.getPresignedDownload(user.id, id);
  }

  @Post('csv/preview')
  @ApiOperation({ summary: 'Parse bank statement CSV, flag malformed rows, and detect duplicates' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['accountId', 'csvContent'],
      properties: {
        accountId: { type: 'string', format: 'uuid' },
        csvContent: { type: 'string', maxLength: 2097152 },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Parsed CSV preview with previewDigest' })
  @ApiResponse({ status: 400, description: 'Malformed CSV or invalid account input' })
  @ApiResponse({ status: 404, description: 'Target account not found' })
  async previewCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CsvImportRequestSchema)) dto: CsvImportRequestDto,
  ): Promise<CsvImportPreviewDto> {
    return this.csvImportService.previewCsv(user.id, dto.accountId, dto.csvContent);
  }

  @Post('csv/commit')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Client-generated UUID ensuring retry safety for CSV commits',
  })
  @ApiOperation({ summary: 'Commit reviewed non-duplicate CSV rows atomically to ledger' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['accountId', 'csvContent', 'previewDigest'],
      properties: {
        accountId: { type: 'string', format: 'uuid' },
        csvContent: { type: 'string', maxLength: 2097152 },
        previewDigest: { type: 'string', pattern: '^[a-fA-F0-9]{64}$' },
        rowDecisions: {
          type: 'array',
          items: {
            type: 'object',
            required: ['rowNumber', 'transactionType'],
            properties: {
              rowNumber: { type: 'integer', minimum: 2 },
              transactionType: {
                type: 'string',
                enum: ['INCOME', 'EXPENSE', 'TRANSFER', 'CREDIT_CARD_PAYMENT'],
              },
              counterpartyAccountId: { type: 'string', format: 'uuid' },
              skip: { type: 'boolean' },
              matchExistingTransactionId: { type: 'string', format: 'uuid' },
              allowDuplicateTransfer: { type: 'boolean' },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Accepted row counts written atomically' })
  @ApiResponse({
    status: 400,
    description: 'Missing/contradictory review decisions or invalid policy',
  })
  @ApiResponse({ status: 404, description: 'Target or counterparty account not found' })
  @ApiResponse({
    status: 409,
    description: 'Stale previewDigest or Idempotency-Key payload conflict',
  })
  async commitCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CsvImportCommitRequestSchema)) dto: CsvImportCommitRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<CsvImportCommitResultDto> {
    return this.csvImportService.commitCsv(user.id, dto.accountId, dto.csvContent, idempotencyKey, {
      previewDigest: dto.previewDigest,
      rowDecisions: dto.rowDecisions,
    });
  }
}
