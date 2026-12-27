/**
 * Deterministic integer minor-unit (paise/cents) helpers using BigInt.
 * Prevents IEEE-754 floating-point drift across ledger and balance math.
 */

/** Maximum value fitting PostgreSQL NUMERIC(18, 2) in minor units (16 integer + 2 fraction digits). */
export const MAX_NUMERIC_18_2_MINOR = 999999999999999999n;

export function parseMoneyToMinor(value: string): bigint {
  const trimmed = value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid decimal money string: "${value}"`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2] ?? '0');
  const fracRaw = (match[3] ?? '').padEnd(2, '0');
  const frac = BigInt(fracRaw);
  return sign * (whole * 100n + frac);
}

export function formatMinorToMoney(minor: bigint): string {
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${sign}${whole.toString()}.${frac}`;
}
