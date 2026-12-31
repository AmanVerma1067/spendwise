import { BadRequestException } from '@nestjs/common';
import type { StatementFields } from '@spendwise/shared';
import { parseMoneyToMinor, formatMinorToMoney } from '../../common/utils/money.util';
import { CsvImportService } from '../documents/csv-import.service';
import { parseRfc4180Csv, type ParsedCsvRecord } from '../documents/csv-parser.util';
import { spreadsheetRecords } from './xlsx';

const aliases = new Map([
  ['value_date', 'txn_date'],
  ['withdrawal', 'debit_amount'],
  ['deposit', 'credit_amount'],
  ['narration', 'description'],
]);
const names = [
  'txn_date',
  'description',
  'reference_no',
  'debit_amount',
  'credit_amount',
  'currency',
  'running_balance',
] as const;
export async function readStatement(bytes: Buffer, xlsx: boolean) {
  let records: ParsedCsvRecord[];
  if (xlsx) records = await spreadsheetRecords(bytes);
  else {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw new BadRequestException('Invalid CSV');
    const firstLine = text.split(/[\r\n]/, 1)[0] ?? '';
    const separator = firstLine.replace(/"(?:""|[^"])*"/g, '').match(/[,;]/)?.[0];
    records = parseRfc4180Csv(text, separator);
  }
  const header =
    records[0]?.fields.map((h) => aliases.get(h.toLowerCase()) ?? h.toLowerCase()) ?? [];
  if (
    records.length < 2 ||
    !header.includes('txn_date') ||
    !header.includes('description') ||
    !header.some((h) => ['debit_amount', 'credit_amount'].includes(h)) ||
    names.some((key) => header.indexOf(key) !== header.lastIndexOf(key))
  )
    throw new BadRequestException('Missing or ambiguous statement headers or no data');
  return records.slice(1).map(({ rowNumber, fields: rawRow }) => {
    const fields = Object.fromEntries(
      names.map((key) => [key, rawRow[header.indexOf(key)] ?? '']),
    ) as StatementFields;
    return { rowNumber, rawRow, fields, wrongWidth: rawRow.length !== header.length };
  });
}

export function validateRow(
  accountId: string,
  currency: string,
  fields: StatementFields,
  occurrence: number,
  wrongWidth = false,
) {
  const reject = (errorCode: string, errorMessage: string) => ({
    ok: false as const,
    errorCode,
    errorMessage,
  });
  if (wrongWidth) return reject('INVALID_COLUMN_COUNT', 'Row length differs from header');
  const parsed = CsvImportService.parseRecords(
    accountId,
    [
      { rowNumber: 1, fields: [...names], rawText: '' },
      { rowNumber: 2, fields: names.map((n) => fields[n].trim()), rawText: '' },
    ],
    new Set(),
    currency,
    occurrence,
  );
  const row = parsed.validRows[0];
  if (!row) return reject(parsed.rejectedRows[0]!.errorCode, parsed.rejectedRows[0]!.errorMessage);
  const balance = fields.running_balance.trim();
  if (balance && !/^-?\d{1,16}(\.\d{1,2})?$/.test(balance))
    return reject('INVALID_BALANCE', 'Expected a signed decimal balance');
  return {
    ok: true as const,
    value: {
      occurredAt: new Date(row.occurredAt),
      amount: row.amount,
      currency: row.currency,
      direction: row.direction!,
      description: row.description,
      referenceNo: row.referenceNo,
      externalRefHash: row.externalRefHash,
      runningBalance: balance ? formatMinorToMoney(parseMoneyToMinor(balance)) : null,
      legacyHash: CsvImportService.computeLegacyRefFreeHash(accountId, row),
    },
  };
}
