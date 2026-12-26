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
  TransactionType,
} from '@spendwise/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { formatMinorToMoney, parseMoneyToMinor } from '../../common/utils/money.util';
import {
  acquireIdempotencyLock,
  canonicalJsonStringify,
  normalizeUuid,
} from '../../common/utils/uuid.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, idempotencyKeys, transactions } from '../../database/schema';
import { sha256Hex } from '../auth/crypto.util';

@Injectable()
export class CsvImportService {
  constructor(private readonly databaseService: DatabaseService) {}

  async previewCsv(
    userId: string,
    accountId: string,
    csvContent: string,
  ): Promise<CsvImportPreviewDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);
    await this.assertOwnedAccount(canonicalUserId, canonicalAccountId);

    const parsed = CsvImportService.parseCsvRows(canonicalAccountId, csvContent, new Set());
    if (parsed.validRows.length === 0) {
      return parsed;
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
  ): Promise<CsvImportCommitResultDto> {
    const canonicalUserId = normalizeUuid(userId);
    const canonicalAccountId = normalizeUuid(accountId);
    const normalizedKey = idempotencyKey?.trim() || undefined;
    const requestHash = normalizedKey
      ? sha256Hex(
          canonicalJsonStringify({
            method: 'POST',
            path: '/api/v1/documents/csv/commit',
            body: { accountId: canonicalAccountId, csvContent },
          }),
        )
      : undefined;

    const preview = await this.previewCsv(canonicalUserId, canonicalAccountId, csvContent);
    const toImport = preview.validRows.filter((row) => !row.isDuplicate);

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

      const [acc] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)))
        .for('update')
        .limit(1);

      if (!acc) {
        throw new NotFoundException('Account not found');
      }

      if (acc.isArchived) {
        throw new BadRequestException(`Account "${acc.name}" is archived`);
      }

      let result: CsvImportCommitResultDto;
      if (toImport.length === 0) {
        result = {
          importedCount: 0,
          skippedDuplicateCount: preview.duplicateCount,
          rejectedCount: preview.rejectedRows.length,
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
              transactionType: row.transactionType as TransactionType,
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
            amount: transactions.amount,
            transactionType: transactions.transactionType,
          });

        // Derive balance deltas strictly from rows PostgreSQL actually inserted.
        let balanceDeltaMinor = 0n;
        for (const row of acceptedRows) {
          const amtMinor = parseMoneyToMinor(row.amount);
          balanceDeltaMinor +=
            row.transactionType === TransactionType.INCOME ? amtMinor : -amtMinor;
        }

        if (acceptedRows.length > 0 && balanceDeltaMinor !== 0n) {
          const nextBalanceMinor = parseMoneyToMinor(acc.currentBalance) + balanceDeltaMinor;
          await tx
            .update(accounts)
            .set({ currentBalance: formatMinorToMoney(nextBalanceMinor), updatedAt: new Date() })
            .where(and(eq(accounts.id, canonicalAccountId), eq(accounts.userId, canonicalUserId)));
        }

        const conflictSkippedCount = toImport.length - acceptedRows.length;
        result = {
          importedCount: acceptedRows.length,
          skippedDuplicateCount: preview.duplicateCount + conflictSkippedCount,
          rejectedCount: preview.rejectedRows.length,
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
   * Pure deterministic CSV parser supporting bank statements like
   * data/samples/sample_bank_statement.csv.
   */
  static parseCsvRows(
    accountId: string,
    csvContent: string,
    existingHashes: Set<string>,
  ): CsvImportPreviewDto {
    const canonicalAccountId = normalizeUuid(accountId);
    const lines = csvContent
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length < 2) {
      throw new BadRequestException('CSV must contain a header row and at least one data row');
    }

    const header = lines[0]!.split(',').map((h) => h.trim().toLowerCase());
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

    for (let i = 1; i < lines.length; i++) {
      const rawLine = lines[i]!;
      const cols = rawLine.split(',').map((c) => c.trim());
      const rowNumber = i + 1;

      const rawDate = cols[idxDate] ?? '';
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(rawDate) ||
        Number.isNaN(Date.parse(`${rawDate}T00:00:00Z`))
      ) {
        rejectedRows.push({
          rowNumber,
          rawRow: rawLine,
          errorCode: 'INVALID_DATE',
          errorMessage: `Invalid txn_date "${rawDate}" (expected YYYY-MM-DD)`,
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
          rawRow: rawLine,
          errorCode: 'INVALID_AMOUNT',
          errorMessage: 'Exactly one of debit_amount or credit_amount must be populated',
        });
        continue;
      }

      const rawAmount = hasCredit ? creditRaw : debitRaw;
      if (!/^\d+(\.\d{1,2})?$/.test(rawAmount) || Number(rawAmount) <= 0) {
        rejectedRows.push({
          rowNumber,
          rawRow: rawLine,
          errorCode: 'INVALID_AMOUNT',
          errorMessage: `Invalid monetary amount "${rawAmount}"`,
        });
        continue;
      }

      const transactionType = hasCredit ? TransactionType.INCOME : TransactionType.EXPENSE;
      const description = cols[idxDesc] ?? 'Bank entry';
      const referenceNo = idxRef !== -1 ? (cols[idxRef] ?? '') : '';
      const currency = (idxCurrency !== -1 && cols[idxCurrency] ? cols[idxCurrency]! : 'INR')
        .toUpperCase()
        .slice(0, 3);

      const amount = formatMinorToMoney(parseMoneyToMinor(rawAmount));
      const externalRefHash = sha256Hex(
        `${canonicalAccountId}|${rawDate}|${referenceNo}|${amount}|${transactionType}|${description}`,
      );

      validRows.push({
        rowNumber,
        occurredAt: `${rawDate}T00:00:00.000Z`,
        description,
        referenceNo,
        transactionType,
        amount,
        currency,
        externalRefHash,
        isDuplicate: existingHashes.has(externalRefHash),
      });
    }

    return {
      accountId: canonicalAccountId,
      totalRows: lines.length - 1,
      validRows,
      rejectedRows,
      duplicateCount: validRows.filter((r) => r.isDuplicate).length,
    };
  }

  private async assertOwnedAccount(userId: string, accountId: string): Promise<void> {
    const [acc] = await this.databaseService.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);

    if (!acc) {
      throw new NotFoundException('Account not found');
    }
  }
}
