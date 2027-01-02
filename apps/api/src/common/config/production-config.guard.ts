import { isIP } from 'node:net';

/**
 * Fail-closed production environment validation (Audit 08).
 * Never logs or echoes secret values — only reports key names and policy violations.
 */

const PLACEHOLDER_PATTERNS = [/change_me/i, /dev_insecure/i, /replace_with/i, /example/i];

function isWeakOrPlaceholder(value: string | undefined, minLength = 32): boolean {
  if (!value || value.trim().length < minLength) {
    return true;
  }
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value));
}

export function apiPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT ?? env.APP_PORT ?? '4000';
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) {
    throw new Error('PORT or APP_PORT must be an integer between 1 and 65535');
  }
  return port;
}

export function trustedProxies(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!env.TRUST_PROXY_IPS?.trim()) return [];
  const addresses = env.TRUST_PROXY_IPS.split(',').map((ip) => ip.trim());
  if (addresses.some((ip) => !isIP(ip))) {
    throw new Error('TRUST_PROXY_IPS must contain only explicit IP addresses');
  }
  return addresses;
}

function isHttpsOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value && value.startsWith('https://');
}

export function validateProductionConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  const errors: string[] = [];

  const database = env.DATABASE_URL;
  if (
    !database ||
    !URL.canParse(database) ||
    !/^postgres(ql)?:\/\//.test(database) ||
    !new URL(database).hostname ||
    PLACEHOLDER_PATTERNS.some((p) => p.test(database))
  ) {
    errors.push('DATABASE_URL must be explicitly set to a non-placeholder production value');
  }
  if (isWeakOrPlaceholder(env.JWT_SECRET, 32)) {
    errors.push('JWT_SECRET must be set to a strong secret (>= 32 chars, non-placeholder)');
  }
  if (isWeakOrPlaceholder(env.JWT_REFRESH_SECRET, 32)) {
    errors.push('JWT_REFRESH_SECRET must be set to a strong secret (>= 32 chars, non-placeholder)');
  }
  if (env.JWT_SECRET && env.JWT_REFRESH_SECRET && env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
    errors.push('JWT_SECRET and JWT_REFRESH_SECRET must be distinct');
  }
  if (isWeakOrPlaceholder(env.CRON_SECRET, 24)) {
    errors.push('CRON_SECRET must be set to a strong secret (>= 24 chars, non-placeholder)');
  }
  if (env.SPENDWISE_PILOT === 'true') {
    if (isWeakOrPlaceholder(env.REGISTRATION_INVITE)) {
      errors.push('REGISTRATION_INVITE must contain at least 32 random characters');
    } else if (
      [env.JWT_SECRET, env.JWT_REFRESH_SECRET, env.CRON_SECRET].includes(env.REGISTRATION_INVITE)
    ) {
      errors.push('REGISTRATION_INVITE must be distinct from service secrets');
    }
  } else {
    validateStorageAndCors(env, errors);
  }
  if (errors.length > 0) {
    throw new Error(`Invalid production configuration:\n- ${errors.join('\n- ')}`);
  }
}

function validateStorageAndCors(env: NodeJS.ProcessEnv, errors: string[]): void {
  if (!env.CORS_ORIGINS?.split(',').every((origin) => isHttpsOrigin(origin.trim()))) {
    errors.push('CORS_ORIGINS must contain exact HTTPS origins');
  }
  if (
    !env.S3_ENDPOINT ||
    !isHttpsOrigin(env.S3_ENDPOINT) ||
    PLACEHOLDER_PATTERNS.some((p) => p.test(env.S3_ENDPOINT!))
  ) {
    errors.push('S3_ENDPOINT must be explicitly configured for production storage');
  }
  if (!env.S3_BUCKET?.trim() || PLACEHOLDER_PATTERNS.some((p) => p.test(env.S3_BUCKET!))) {
    errors.push('S3_BUCKET must be explicitly configured for production storage');
  }
  if (isWeakOrPlaceholder(env.S3_ACCESS_KEY, 8) || env.S3_ACCESS_KEY === 'spendwise_minio') {
    errors.push('S3_ACCESS_KEY must be set to a non-placeholder production credential');
  }
  if (isWeakOrPlaceholder(env.S3_SECRET_KEY, 16)) {
    errors.push('S3_SECRET_KEY must be set to a strong non-placeholder production credential');
  }

  if (env.INGESTION_JOB_SECRET && isWeakOrPlaceholder(env.INGESTION_JOB_SECRET)) {
    errors.push('INGESTION_JOB_SECRET must be empty or a strong non-placeholder secret');
  }
}
