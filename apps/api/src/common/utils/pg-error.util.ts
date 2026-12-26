import { HttpStatus } from '@nestjs/common';

export function extractPgErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export interface MappedPgHttpError {
  status: HttpStatus;
  code: string;
  message: string;
}

export function mapPgErrorToHttp(err: unknown): MappedPgHttpError | null {
  const pgCode = extractPgErrorCode(err);
  if (!pgCode) {
    return null;
  }

  switch (pgCode) {
    case '23505':
      return {
        status: HttpStatus.CONFLICT,
        code: 'CONFLICT',
        message: 'A record with the same unique key already exists',
      };
    case '22003':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'NUMERIC_OUT_OF_RANGE',
        message: 'Numeric value exceeds supported precision or range',
      };
    case '22007':
    case '22008':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'INVALID_DATE',
        message: 'Invalid date or timestamp value',
      };
    case '22P02':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'INVALID_INPUT',
        message: 'Malformed input identifier or value',
      };
    case '23503':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'INVALID_REFERENCE',
        message: 'Referenced record does not exist or cannot be modified',
      };
    case '23514':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'CONSTRAINT_VIOLATION',
        message: 'Submitted values violate an accounting constraint',
      };
    default:
      return null;
  }
}
