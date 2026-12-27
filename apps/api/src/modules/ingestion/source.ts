import { createHash } from 'node:crypto';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { DocumentsService } from '../documents/documents.service';

export async function readSource(vault: DocumentsService, userId: string, documentId: string) {
  const { document: doc, downloadUrl } = await vault.getPresignedDownload(userId, documentId);
  const xlsx = doc.mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (
    doc.category !== 'STATEMENT' ||
    doc.sizeBytes > 2097152 ||
    doc.sizeBytes < 1 ||
    !(xlsx
      ? /\.xlsx$/i.test(doc.originalFilename)
      : doc.mimeType === 'text/csv' && /\.csv$/i.test(doc.originalFilename))
  )
    throw new BadRequestException('Choose a CSV or XLSX statement up to 2 MiB');
  try {
    const response = await fetch(downloadUrl, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > doc.sizeBytes) {
        await reader.cancel();
        break;
      }
      chunks.push(Buffer.from(value));
    }
    if (size !== doc.sizeBytes) throw new BadRequestException('Statement size changed');
    const bytes = Buffer.concat(chunks);
    return { bytes, xlsx, fileSha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new ServiceUnavailableException('Unable to read the private statement');
  }
}
