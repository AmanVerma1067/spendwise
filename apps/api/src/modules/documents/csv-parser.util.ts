import { BadRequestException } from '@nestjs/common';

export interface ParsedCsvRecord {
  /** 1-based physical starting line number (header is 1). */
  rowNumber: number;
  fields: string[];
  rawText: string;
}

export const CSV_MAX_DATA_ROWS = 5000;
export const CSV_MAX_COLUMNS = 32;
export const CSV_MAX_FIELD_LENGTH = 2048;

/**
 * Bounded RFC 4180 compliant CSV parser.
 * Supports UTF-8 BOM stripping, quoted fields with commas, escaped quotes (""),
 * embedded newlines inside quotes, and CRLF/LF line endings.
 */
export function parseRfc4180Csv(input: string, delimiter = ','): ParsedCsvRecord[] {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const records: ParsedCsvRecord[] = [];

  let fields: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let justClosedQuote = false;
  let rawStart = 0;
  let lineNumber = 1;
  let recordStartLine = 1;

  const pushRecord = (endIdx: number): void => {
    fields.push(currentField);
    const rawText = text.slice(rawStart, endIdx).replace(/\r$/, '');
    const isBlankRow = fields.length === 1 && fields[0]!.trim().length === 0;
    if (!isBlankRow) {
      if (fields.length > CSV_MAX_COLUMNS) {
        throw new BadRequestException(
          `CSV row ${recordStartLine} exceeds maximum column count (${CSV_MAX_COLUMNS})`,
        );
      }
      if (records.length >= CSV_MAX_DATA_ROWS + 1) {
        throw new BadRequestException(`CSV exceeds maximum row limit (${CSV_MAX_DATA_ROWS})`);
      }
      records.push({
        rowNumber: recordStartLine,
        fields: fields.map((f) => f.trim()),
        rawText,
      });
    }
    fields = [];
    currentField = '';
    justClosedQuote = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        if (ch === '\n') {
          lineNumber += 1;
        }
        currentField += ch;
      }
      if (currentField.length > CSV_MAX_FIELD_LENGTH) {
        throw new BadRequestException(
          `CSV field on line ${recordStartLine} exceeds maximum length (${CSV_MAX_FIELD_LENGTH})`,
        );
      }
      continue;
    }

    if (ch === '"') {
      if (currentField.length === 0 && !justClosedQuote) {
        inQuotes = true;
        continue;
      }
      throw new BadRequestException(`Malformed quote on CSV line ${lineNumber}`);
    }

    if (ch === delimiter) {
      fields.push(currentField);
      if (fields.length > CSV_MAX_COLUMNS) {
        throw new BadRequestException(
          `CSV row ${recordStartLine} exceeds maximum column count (${CSV_MAX_COLUMNS})`,
        );
      }
      currentField = '';
      justClosedQuote = false;
      continue;
    }

    if (ch === '\r') {
      if (text[i + 1] === '\n') {
        pushRecord(i);
        i += 1;
      } else {
        pushRecord(i);
      }
      lineNumber += 1;
      rawStart = i + 1;
      recordStartLine = lineNumber;
      continue;
    }

    if (ch === '\n') {
      pushRecord(i);
      lineNumber += 1;
      rawStart = i + 1;
      recordStartLine = lineNumber;
      continue;
    }

    if (justClosedQuote && ch !== ' ' && ch !== '\t') {
      throw new BadRequestException(
        `Unexpected character after closing quote on CSV line ${lineNumber}`,
      );
    }
    if (!justClosedQuote) {
      currentField += ch;
      if (currentField.length > CSV_MAX_FIELD_LENGTH) {
        throw new BadRequestException(
          `CSV field on line ${recordStartLine} exceeds maximum length (${CSV_MAX_FIELD_LENGTH})`,
        );
      }
    }
  }

  if (inQuotes) {
    throw new BadRequestException(`Unclosed quoted field starting on CSV line ${recordStartLine}`);
  }

  if (currentField.length > 0 || fields.length > 0 || rawStart < text.length) {
    pushRecord(text.length);
  }

  return records;
}

/**
 * Validates strict YYYY-MM-DD calendar date (rejects impossible dates like 2026-02-30).
 */
export function isValidCalendarDate(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

/**
 * Maximum value fitting PostgreSQL NUMERIC(18, 2) in minor units.
 * Re-exported from money.util so non-CSV modules depend on money.util directly.
 */
export { MAX_NUMERIC_18_2_MINOR } from '../../common/utils/money.util';
