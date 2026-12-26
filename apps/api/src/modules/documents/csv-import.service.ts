import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CsvImportCommitResultDto,
  type CsvImportPreviewDto,
  type CsvImportPreviewRowDto,
  type CsvImportRejectedRowDto,
  type CsvImportRowDecisionDto,
  SUPPORTED_CURRENCY_CODES,
  TransactionType,
} from '@spendwise/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { isCreditCardAccount } from '../../common/utils/account-policy.util';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import {
  acquireIdempotencyLock,
  canonicalJsonStringify,
  normalizeUuid,
} from '../../common/utils/uuid.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, idempotencyKeys, transactions } from '../../database/schema';
import { sha256Hex } from '../auth/crypto.util';
import { isValidCalendarDate, MAX_NUMERIC_18_2_MINOR, parseRfc4180Csv } from './csv-parser.util';

const SUPPORTED_CURRENCY_SET = new Set<string>(SUPPORTED_CURRENCY_CODES);

@Injectable()
export class CsvImportService {
  constructor(private readonly databaseService: DatabaseService) {}

  static computePreviewDigest(userId: string, accountId: string, csvContent: string): string {
    return sha256Hex(`${normalizeUuid(userId)}|${normalizeUuid(accountId)}|${csvContent}`);
  }

  async previewCsv(
    userId: string,
    accountId: string,
    csvContent: string,
  ): Promise<CsvImportPreviewDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);
    const acc = await this.assertOwnedAccount(canonicalUserId, canonicalAccountId);

    const parsed = CsvImportService.parseCsvRows(
      canonicalAccountId,
      csvContent,
      new Set(),
      acc.currency.trim().toUpperCase(),
    );
    const previewDigest = CsvImportService.computePreviewDigest(
      canonicalUserId,
      canonicalAccountId,
      csvContent,
    );

    if (parsed.validRows.length === 0) {
      return { ...parsed, previewDigest };
    }

    const hashes = parsed.validRows.map((r) => r.externalRefHash);
    const existing = await this.databaseService.db
      .select({ externalRefHash: transactions.externalRefHash })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, canonicalUserId),
          eq(transactions.accountId, canonicalAccountId),
          inArray(transactions.externalRefHash, hashes),
        ),
      );

    const existingSet = new Set(
      existing.map((e) => e.externalRefHash).filter((v): v is string => Boolean(v)),
    );
    const seenInFile = new Set<string>();

    const updatedValid = parsed.validRows.map((row) => {
      const isDuplicate =
        existingSet.has(row.externalRefHash) || seenInFile.has(row.externalRefHash);
      seenInFile.add(row.externalRefHash);
      return {
        ...row,
        isDuplicate,
      };
    });

    return {
      accountId: canonicalAccountId,
      previewDigest,
      totalRows: parsed.totalRows,
      validRows: updatedValid,
      rejectedRows: parsed.rejectedRows,
      duplicateCount: updatedValid.filter((r) => r.isDuplicate).length,
    };
  }

  async commitCsv(
    userId: string,
    accountId: string,
    csvContent: string,
    idempotencyKey?: string,
    options?: {
      previewDigest?: string;
      rowDecisions?: CsvImportRowDecisionDto[];
    },
  ): Promise<CsvImportCommitResultDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);
    const expectedDigest = CsvImportService.computePreviewDigest(
      canonicalUserId,
      canonicalAccountId,
      csvContent,
    );

    if (options?.previewDigest && options.previewDigest.trim().toLowerCase() !== expectedDigest) {
      throw new ConflictException(
        'CSV preview digest does not match the submitted account and file; please re-preview before committing',
      );
    }

    const normalizedDecisions = (options?.rowDecisions ?? [])
      .map((d) => ({
        ...d,
        counterpartyAccountId: d.counterpartyAccountId
          ? normalizeUuid(d.counterpartyAccountId)
          : undefined,
      }))
      .sort((a, b) => a.rowNumber - b.rowNumber);

    const decisionMap = new Map<number, CsvImportRowDecisionDto>();
    for (const d of normalizedDecisions) {
      decisionMap.set(d.rowNumber, d);
    }

    const normalizedKey = idempotencyKey?.trim() || undefined;
    const requestHash = normalizedKey
      ? sha256Hex(
          canonicalJsonStringify({
            method: 'POST',
            path: '/api/v1/documents/csv/commit',
            body: {
              accountId: canonicalAccountId,
              csvContent,
              previewDigest: expectedDigest,
              rowDecisions: normalizedDecisions,
            },
          }),
        )
      : undefined;

    const preview = await this.previewCsv(canonicalUserId, canonicalAccountId, csvContent);

    let skippedByReview = 0;
    const toImport: Array<
      CsvImportPreviewRowDto & {
        resolvedType: TransactionType;
        resolvedCounterpartyId: string | null;
      }
    > = [];

    for (const row of preview.validRows) {
      if (row.isDuplicate) continue;
      const decision = decisionMap.get(row.rowNumber);
      if (decision?.skip) {
        skippedByReview += 1;
        continue;
      }
      const resolvedType = (decision?.transactionType ?? row.transactionType) as TransactionType;
      const resolvedCounterpartyId = decision?.counterpartyAccountId ?? null;

      if (
        (resolvedType === TransactionType.TRANSFER ||
          resolvedType === TransactionType.CREDIT_CARD_PAYMENT) &&
        !resolvedCounterpartyId
      ) {
        throw new BadRequestException(
          `Row ${row.rowNumber}: ${resolvedType} requires an owned counterpartyAccountId`,
        );
      }
      if (resolvedCounterpartyId && resolvedCounterpartyId === canonicalAccountId) {
        throw new BadRequestException(
          `Row ${row.rowNumber}: counterpartyAccountId must differ from target account`,
        );
      }

      toImport.push({
        ...row,
        resolvedType,
        resolvedCounterpartyId,
      });
    }

    const affectedAccountIds = Array.from(
      new Set([
        canonicalAccountId,
        ...toImport.map((r) => r.resolvedCounterpartyId).filter((id): id is string => Boolean(id)),
      ]),
    ).sort();

    return this.databaseService.db.transaction(async (tx) => {
      if (normalizedKey && requestHash) {
        await acquireIdempotencyLock(tx, canonicalUserId, normalizedKey);
        const [existingKey] = await tx
          .select()
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.userId, canonicalUserId),
              eq(idempotencyKeys.idempotencyKey, normalizedKey),
            ),
          )
          .limit(1);

        if (existingKey) {
          if (existingKey.expiresAt.getTime() <= Date.now()) {
            await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.id, existingKey.id));
          } else {
            if (
              existingKey.requestHash !== requestHash ||
              existingKey.requestMethod !== 'POST' ||
              existingKey.requestPath !== '/api/v1/documents/csv/commit'
            ) {
              throw new ConflictException('Idempotency-Key reused with different request payload');
            }
            return existingKey.responseBody as CsvImportCommitResultDto;
          }
        }
      }

      // Lock all affected accounts in deterministic ascending canonical UUID order.
      const lockedAccounts = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, canonicalUserId), inArray(accounts.id, affectedAccountIds)))
        .orderBy(asc(accounts.id))
        .for('update');

      if (lockedAccounts.length !== affectedAccountIds.length) {
        throw new NotFoundException('Account not found');
      }

      const lockedById = new Map(lockedAccounts.map((a) => [normalizeUuid(a.id), a]));
      const primaryAcc = lockedById.get(canonicalAccountId)!;

      for (const acc of lockedAccounts) {
        if (acc.isArchived) {
          throw new BadRequestException(`Account "${acc.name}" is archived`);
        }
      }

      for (const row of toImport) {
        if (row.currency.toUpperCase() !== primaryAcc.currency.trim().toUpperCase()) {
          throw new BadRequestException(
            `Row ${row.rowNumber}: currency ${row.currency} does not match account currency ${primaryAcc.currency.trim()}`,
          );
        }
        if (row.resolvedCounterpartyId) {
          const cp = lockedById.get(row.resolvedCounterpartyId)!;
          if (cp.currency.trim().toUpperCase() !== primaryAcc.currency.trim().toUpperCase()) {
            throw new BadRequestException(
              `Row ${row.rowNumber}: cross-currency linked movement between ${primaryAcc.currency.trim()} and ${cp.currency.trim()} is not supported`,
            );
          }
          if (row.resolvedType === TransactionType.CREDIT_CARD_PAYMENT) {
            if (isCreditCardAccount(primaryAcc)) {
              throw new BadRequestException(
                `Row ${row.rowNumber}: CREDIT_CARD_PAYMENT source cannot be a credit card`,
              );
            }
            if (!isCreditCardAccount(cp)) {
              throw new BadRequestException(
                `Row ${row.rowNumber}: CREDIT_CARD_PAYMENT counterparty must be a credit card`,
              );
            }
          }
        }
      }

      let result: CsvImportCommitResultDto;
      if (toImport.length === 0) {
        result = {
          importedCount: 0,
          skippedDuplicateCount: preview.duplicateCount,
          rejectedCount: preview.rejectedRows.length + skippedByReview,
        };
      } else {
        // Target the partial unique index transactions_external_ref_uidx explicitly so
        // unrelated constraint errors still fail loudly and roll back the entire batch.
        const acceptedRows = await tx
          .insert(transactions)
          .values(
            toImport.map((row) => ({
              userId: canonicalUserId,
              accountId: canonicalAccountId,
              counterpartyAccountId: row.resolvedCounterpartyId,
              transactionType: row.resolvedType,
              amount: row.amount,
              currency: row.currency,
              occurredAt: new Date(row.occurredAt),
              merchantRaw: row.description,
              notes: row.referenceNo ? `CSV Ref: ${row.referenceNo}` : 'CSV Import v1',
              externalRefHash: row.externalRefHash,
            })),
          )
          .onConflictDoNothing({
            target: [transactions.userId, transactions.accountId, transactions.externalRefHash],
            where: sql`${transactions.externalRefHash} IS NOT NULL`,
          })
          .returning({
            accountId: transactions.accountId,
            counterpartyAccountId: transactions.counterpartyAccountId,
            amount: transactions.amount,
            transactionType: transactions.transactionType,
          });

        // Derive balance deltas strictly from rows PostgreSQL actually inserted.
        const deltasByAccount = new Map<string, bigint>();
        const addDelta = (accId: string, delta: bigint): void => {
          deltasByAccount.set(accId, (deltasByAccount.get(accId) ?? 0n) + delta);
        };

        for (const row of acceptedRows) {
          const amtMinor = parseMoneyToMinor(row.amount);
          const srcId = normalizeUuid(row.accountId);
          if (row.transactionType === TransactionType.INCOME) {
            addDelta(srcId, amtMinor);
          } else if (row.transactionType === TransactionType.EXPENSE) {
            addDelta(srcId, -amtMinor);
          } else if (
            row.transactionType === TransactionType.TRANSFER ||
            row.transactionType === TransactionType.CREDIT_CARD_PAYMENT
          ) {
            addDelta(srcId, -amtMinor);
            if (row.counterpartyAccountId) {
              addDelta(normalizeUuid(row.counterpartyAccountId), amtMinor);
            }
          }
        }

        const now = new Date();
        for (const acc of lockedAccounts) {
          const accId = normalizeUuid(acc.id);
          const delta = deltasByAccount.get(accId) ?? 0n;
          if (delta !== 0n) {
            const nextBalanceMinor = parseMoneyToMinor(acc.currentBalance) + delta;
            await tx
              .update(accounts)
              .set({ currentBalance: formatMinorToMoney(nextBalanceMinor), updatedAt: now })
              .where(and(eq(accounts.id, acc.id), eq(accounts.userId, canonicalUserId)));
          }
        }

        const conflictSkippedCount = toImport.length - acceptedRows.length;
        result = {
          importedCount: acceptedRows.length,
          skippedDuplicateCount: preview.duplicateCount + conflictSkippedCount,
          rejectedCount: preview.rejectedRows.length + skippedByReview,
        };
      }

      if (normalizedKey && requestHash) {
        await tx.insert(idempotencyKeys).values({
          userId: canonicalUserId,
          idempotencyKey: normalizedKey,
          requestMethod: 'POST',
          requestPath: '/api/v1/documents/csv/commit',
          requestHash,
          responseStatus: 201,
          responseBody: result,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        });
      }

      return result;
    });
  }

  /**
   * Pure deterministic RFC 4180 CSV parser supporting bank statements like
   * data/samples/sample_bank_statement.csv.
   */
  static parseCsvRows(
    accountId: string,
    csvContent: string,
    existingHashes: Set<string>,
    expectedCurrency?: string,
  ): CsvImportPreviewDto {
    const canonicalAccountId = normalizeUuid(accountId);
    const records = parseRfc4180Csv(csvContent);

    if (records.length < 2) {
      throw new BadRequestException('CSV must contain a header row and at least one data row');
    }

    const header = records[0]!.fields.map((h) => h.trim().toLowerCase());
    const idxDate = header.indexOf('txn_date');
    const idxDesc = header.indexOf('description');
    const idxRef = header.indexOf('reference_no');
    const idxDebit = header.indexOf('debit_amount');
    const idxCredit = header.indexOf('credit_amount');
    const idxCurrency = header.indexOf('currency');

    if (idxDate === -1 || idxDesc === -1 || (idxDebit === -1 && idxCredit === -1)) {
      throw new BadRequestException(
        'CSV header must include txn_date, description, and debit_amount/credit_amount',
      );
    }

    const validRows: CsvImportPreviewRowDto[] = [];
    const rejectedRows: CsvImportRejectedRowDto[] = [];
    const defaultCurrency = expectedCurrency?.trim().toUpperCase() || 'INR';

    for (let i = 1; i < records.length; i++) {
      const rec = records[i]!;
      const cols = rec.fields;
      const rowNumber = rec.rowNumber;

      if (cols.length !== header.length) {
        rejectedRows.push({
          rowNumber,
          rawRow: rec.rawText,
          errorCode: 'INVALID_COLUMN_COUNT',
          errorMessage: `Expected ${header.length} columns, got ${cols.length}`,
        });
        continue;
      }

      const rawDate = cols[idxDate] ?? '';
      if (!isValidCalendarDate(rawDate)) {
        rejectedRows.push({
          rowNumber,
          rawRow: rec.rawText,
          errorCode: 'INVALID_DATE',
          errorMessage: `Invalid txn_date "${rawDate}" (expected valid YYYY-MM-DD calendar date)`,
        });
        continue;
      }

      const debitRaw = idxDebit !== -1 ? (cols[idxDebit] ?? '') : '';
      const creditRaw = idxCredit !== -1 ? (cols[idxCredit] ?? '') : '';
      const hasDebit = debitRaw.length > 0;
      const hasCredit = creditRaw.length > 0;

      if (hasDebit === hasCredit) {
        rejectedRows.push({
          rowNumber,
          rawRow: rec.rawText,
          errorCode: 'INVALID_AMOUNT',
          errorMessage: 'Exactly one of debit_amount or credit_amount must be populated',
        });
        continue;
      }

      const rawAmount = hasCredit ? creditRaw : debitRaw;
      if (!/^\d+(\.\d{1,2})?$/.test(rawAmount)) {
        rejectedRows.push({
          rowNumber,
          rawRow: rec.rawText,
          errorCode: 'INVALID_AMOUNT',
          errorMessage: `Invalid monetary amount "${rawAmount}"`,
        });
        continue;
      }

      const amountMinor = parseMoneyToMinor(rawAmount);
      if (amountMinor <= 0n || amountMinor > MAX_NUMERIC_18_2_MINOR) {
        rejectedRows.push({
          rowNumber,
          rawRow: rec.rawText,
          errorCode: 'INVALID_AMOUNT',
          errorMessage: `Amount "${rawAmount}" is out of supported range`,
        });
        continue;
      }

      const rawCurrency = idxCurrency !== -1 ? (cols[idxCurrency] ?? '').trim().toUpperCase() : '';
      const currency = rawCurrency || defaultCurrency;
      if (!SUPPORTED_CURRENCY_SET.has(currency)) {
        rejectedRows.push({
          rowNumber,
          rawRow: rec.rawText,
          errorCode: 'INVALID_CURRENCY',
          errorMessage: `Unsupported currency "${rawCurrency}"`,
        });
        continue;
      }
      if (expectedCurrency && currency !== expectedCurrency.trim().toUpperCase()) {
        rejectedRows.push({
          rowNumber,
          rawRow: rec.rawText,
          errorCode: 'CURRENCY_MISMATCH',
          errorMessage: `Currency "${currency}" does not match account currency "${expectedCurrency.trim().toUpperCase()}"`,
        });
        continue;
      }

      const direction: 'DEBIT' | 'CREDIT' = hasCredit ? 'CREDIT' : 'DEBIT';
      const transactionType = hasCredit ? TransactionType.INCOME : TransactionType.EXPENSE;
      const description = cols[idxDesc] || 'Bank entry';
      const referenceNo = idxRef !== -1 ? (cols[idxRef] ?? '') : '';
      const amount = formatMinorToMoney(amountMinor);

      // Source row identity is independent of user-reviewed classification overrides.
      const externalRefHash = sha256Hex(
        `${canonicalAccountId}|${rawDate}|${referenceNo}|${amount}|${transactionType}|${description}`,
      );

      validRows.push({
        rowNumber,
        occurredAt: `${rawDate}T00:00:00.000Z`,
        description,
        referenceNo,
        transactionType,
        direction,
        amount,
        currency,
        externalRefHash,
        isDuplicate: existingHashes.has(externalRefHash),
        needsReview: referenceNo.length === 0,
      });
    }

    return {
      accountId: canonicalAccountId,
      totalRows: records.length - 1,
      validRows,
      rejectedRows,
      duplicateCount: validRows.filter((r) => r.isDuplicate).length,
    };
  }

  private async assertOwnedAccount(
    userId: string,
    accountId: string,
  ): Promise<typeof accounts.$inferSelect> {
    const [acc] = await this.databaseService.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);

    if (!acc) {
      throw new NotFoundException('Account not found');
    }

    return acc;
  }
}
