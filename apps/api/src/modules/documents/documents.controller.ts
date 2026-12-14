import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreatePresignedUploadDto,
  CreatePresignedUploadSchema,
  type DocumentDto,
  type PresignedDownloadResponseDto,
  type PresignedUploadResponseDto,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { DocumentsService } from './documents.service';

@ApiTags('documents')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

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
}
