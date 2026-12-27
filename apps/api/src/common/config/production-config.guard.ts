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

export function validateProductionConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  const errors: string[] = [];

  if (!env.DATABASE_URL?.trim() || PLACEHOLDER_PATTERNS.some((p) => p.test(env.DATABASE_URL!))) {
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
  if (!env.S3_ENDPOINT?.trim() || PLACEHOLDER_PATTERNS.some((p) => p.test(env.S3_ENDPOINT!))) {
    errors.push('S3_ENDPOINT must be explicitly configured for production storage');
  }
  if (!env.S3_BUCKET?.trim() || PLACEHOLDER_PATTERNS.some((p) => p.test(env.S3_BUCKET!))) {
    errors.push('S3_BUCKET must be explicitly configured for production storage');
  }
  if (isWeakOrPlaceholder(env.S3_ACCESS_KEY, 8)) {
    errors.push('S3_ACCESS_KEY must be set to a non-placeholder production credential');
  }
  if (isWeakOrPlaceholder(env.S3_SECRET_KEY, 16)) {
    errors.push('S3_SECRET_KEY must be set to a strong non-placeholder production credential');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid production configuration:\n- ${errors.join('\n- ')}`);
  }
}
