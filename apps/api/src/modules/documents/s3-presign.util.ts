import { createHash, createHmac } from 'node:crypto';

export interface PresignConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

export function sanitizeFilename(filename: string): string {
  return filename
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 120);
}

/**
 * Generates an AWS Signature Version 4 presigned URL compatible with
 * MinIO, Cloudflare R2, Supabase S3, and AWS S3 (max 300s expiry).
 */
export function createS3PresignedUrl(
  method: 'GET' | 'PUT' | 'HEAD',
  objectKey: string,
  config: PresignConfig,
  expiresInSeconds = 300,
): string {
  const clampedExpiry = Math.min(300, Math.max(30, expiresInSeconds));
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const parsedEndpoint = new URL(config.endpoint);
  const host = parsedEndpoint.host;
  const normalizedKey = objectKey.replace(/^\/+/, '');
  const canonicalUri = config.forcePathStyle
    ? `/${config.bucket}/${normalizedKey}`
    : `/${normalizedKey}`;

  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const queryParams = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${config.accessKey}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(clampedExpiry),
    'X-Amz-SignedHeaders': 'host',
  });

  const sortedQuery = Array.from(queryParams.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalRequest = [
    method,
    canonicalUri,
    sortedQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, config.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const basePath = config.forcePathStyle
    ? `${parsedEndpoint.origin}/${config.bucket}/${normalizedKey}`
    : `${parsedEndpoint.origin}/${normalizedKey}`;

  return `${basePath}?${sortedQuery}&X-Amz-Signature=${signature}`;
}
