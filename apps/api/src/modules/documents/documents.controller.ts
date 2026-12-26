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
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreatePresignedUploadDto,
  CreatePresignedUploadSchema,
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
  @ApiOperation({ summary: 'Commit non-duplicate valid CSV rows atomically to ledger' })
  async commitCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(CsvImportRequestSchema)) dto: CsvImportRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<CsvImportCommitResultDto> {
    return this.csvImportService.commitCsv(user.id, dto.accountId, dto.csvContent, idempotencyKey, {
      previewDigest: dto.previewDigest,
      rowDecisions: dto.rowDecisions,
    });
  }
}
