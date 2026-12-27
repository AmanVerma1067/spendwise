import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  CreatePresignedUploadDto,
  DocumentDto,
  PresignedDownloadResponseDto,
  PresignedUploadResponseDto,
} from '@spendwise/shared';
import { and, desc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service';
import { documents } from '../../database/schema';
import { createS3PresignedUrl, type PresignConfig, sanitizeFilename } from './s3-presign.util';

@Injectable()
export class DocumentsService {
  private readonly presignConfig: PresignConfig;
  private readonly expirySeconds = 300;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly configService: ConfigService,
  ) {
    this.presignConfig = {
      endpoint: this.configService.get<string>('S3_ENDPOINT') ?? 'http://localhost:9000',
      region: this.configService.get<string>('S3_REGION') ?? 'auto',
      bucket: this.configService.get<string>('S3_BUCKET') ?? 'spendwise-documents',
      accessKey: this.configService.get<string>('S3_ACCESS_KEY') ?? 'spendwise_minio',
      secretKey: this.configService.get<string>('S3_SECRET_KEY') ?? 'change_me_minio_secret',
      forcePathStyle:
        (this.configService.get<string>('S3_FORCE_PATH_STYLE') ?? 'true').toLowerCase() === 'true',
    };
  }

  async createPresignedUpload(
    userId: string,
    dto: CreatePresignedUploadDto,
  ): Promise<PresignedUploadResponseDto> {
    const docId = randomUUID();
    const safeName = sanitizeFilename(dto.filename);
    const s3Key = `users/${userId}/documents/${docId}/${safeName}`;

    const [created] = await this.databaseService.db
      .insert(documents)
      .values({
        id: docId,
        userId,
        category: dto.category,
        s3Key,
        originalFilename: dto.filename,
        mimeType: dto.mimeType,
        sizeBytes: dto.sizeBytes,
        sha256: dto.sha256 ?? null,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create document metadata');
    }

    const uploadUrl = createS3PresignedUrl('PUT', s3Key, this.presignConfig, this.expirySeconds);

    return {
      document: this.toDto(created),
      uploadUrl,
      expiresInSeconds: this.expirySeconds,
    };
  }

  async listDocuments(userId: string): Promise<DocumentDto[]> {
    const rows = await this.databaseService.db
      .select()
      .from(documents)
      .where(eq(documents.userId, userId))
      .orderBy(desc(documents.createdAt));

    return rows.map((row) => this.toDto(row));
  }

  async getPresignedDownload(
    userId: string,
    documentId: string,
  ): Promise<PresignedDownloadResponseDto> {
    const [doc] = await this.databaseService.db
      .select()
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
      .limit(1);

    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    await this.verifyStoredObject(doc.s3Key, doc.sizeBytes);

    const downloadUrl = createS3PresignedUrl(
      'GET',
      doc.s3Key,
      this.presignConfig,
      this.expirySeconds,
    );

    return {
      document: this.toDto(doc),
      downloadUrl,
      expiresInSeconds: this.expirySeconds,
    };
  }

  private async verifyStoredObject(s3Key: string, expectedSizeBytes: number): Promise<void> {
    const headUrl = createS3PresignedUrl('HEAD', s3Key, this.presignConfig, 60);
    let res: Response;
    try {
      res = await fetch(headUrl, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    } catch {
      throw new ServiceUnavailableException('Document storage is currently unavailable');
    }
    if (res.status === 404) {
      throw new NotFoundException('Uploaded document object was not found in storage');
    }
    if (!res.ok) {
      throw new ServiceUnavailableException('Unable to verify stored document metadata');
    }
    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const actualSize = Number(contentLengthHeader);
      if (Number.isFinite(actualSize) && actualSize !== expectedSizeBytes) {
        throw new BadRequestException(
          `Stored document size mismatch: expected ${expectedSizeBytes} bytes, found ${actualSize} bytes`,
        );
      }
    }
  }

  private toDto(row: typeof documents.$inferSelect): DocumentDto {
    return {
      id: row.id,
      userId: row.userId,
      category: row.category,
      originalFilename: row.originalFilename,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      s3Key: row.s3Key,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
