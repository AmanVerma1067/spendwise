import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../src/database/database.service';
import { CsvImportService } from '../src/modules/documents/csv-import.service';
import { DocumentsService } from '../src/modules/documents/documents.service';
import { createS3PresignedUrl, sanitizeFilename } from '../src/modules/documents/s3-presign.util';

test('createS3PresignedUrl generates SigV4 URL clamped to <= 300s expiry', () => {
  const url = createS3PresignedUrl(
    'GET',
    'users/u1/documents/d1/payslip.pdf',
    {
      endpoint: 'http://localhost:9000',
      region: 'auto',
      bucket: 'spendwise-documents',
      accessKey: 'test-access',
      secretKey: 'test-secret',
      forcePathStyle: true,
    },
    900,
  );

  const parsed = new URL(url);
  assert.equal(parsed.pathname, '/spendwise-documents/users/u1/documents/d1/payslip.pdf');
  assert.equal(parsed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(parsed.searchParams.get('X-Amz-Expires'), '300');
  assert.ok(parsed.searchParams.get('X-Amz-Signature'));
  assert.equal(sanitizeFilename('../../my file (1).pdf'), '.._.._my_file_1_.pdf');
});

test('DocumentsService.getPresignedDownload rejects non-owned documentId with NotFoundException', async () => {
  const dbMock = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    },
  } as unknown as DatabaseService;

  const configMock = {
    get: () => undefined,
  } as unknown as ConfigService;

  const service = new DocumentsService(dbMock, configMock);
  await assert.rejects(
    () => service.getPresignedDownload('user-b', '11111111-1111-4111-8111-111111111111'),
    NotFoundException,
  );
});

test('CsvImportService parses data/samples/sample_bank_statement.csv and detects duplicates', () => {
  const csvPath = resolve(__dirname, '../../../../data/samples/sample_bank_statement.csv');
  const csvContent = readFileSync(csvPath, 'utf8');

  const firstPass = CsvImportService.parseCsvRows(
    '11111111-1111-4111-8111-111111111111',
    csvContent,
    new Set(),
  );

  assert.equal(firstPass.totalRows, 7);
  assert.equal(firstPass.validRows.length, 6);
  assert.equal(firstPass.rejectedRows.length, 1);
  assert.equal(firstPass.rejectedRows[0]?.errorCode, 'INVALID_DATE');
  assert.equal(firstPass.duplicateCount, 0);

  const existingHashes = new Set([firstPass.validRows[0]!.externalRefHash]);
  const secondPass = CsvImportService.parseCsvRows(
    '11111111-1111-4111-8111-111111111111',
    csvContent,
    existingHashes,
  );
  assert.equal(secondPass.duplicateCount, 1);
  assert.equal(secondPass.validRows[0]?.isDuplicate, true);
});
