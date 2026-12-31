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
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { isCreditCardAccount } from '../../common/utils/account-policy.util';
import { claimIdempotency, storeIdempotencyResponse } from '../../common/utils/idempotency.util';
import {
  formatMinorToMoney,
  MAX_NUMERIC_18_2_MINOR,
  parseMoneyToMinor,
} from '../../common/utils/money.util';
import { normalizeUuid } from '../../common/utils/uuid.util';
import { DatabaseService } from '../../database/database.service';
import { accounts, transactions } from '../../database/schema';
import { sha256Hex } from '../auth/crypto.util';
import { LedgerService } from '../ledger/ledger.service';
import { isValidCalendarDate, parseRfc4180Csv } from './csv-parser.util';

const SUPPORTED_CURRENCY_SET = new Set<string>(SUPPORTED_CURRENCY_CODES);

function isLinkedTransactionType(type: TransactionType): boolean {
  return type === TransactionType.TRANSFER || type === TransactionType.CREDIT_CARD_PAYMENT;
}

function assertCompatibleDirectionAndType(
  rowNumber: number,
  direction: 'DEBIT' | 'CREDIT',
  transactionType: TransactionType,
): void {
  if (direction === 'DEBIT' && transactionType === TransactionType.INCOME) {
    throw new BadRequestException(
      `Row ${rowNumber}: a DEBIT bank entry cannot be classified as INCOME`,
    );
  }
  if (direction === 'CREDIT' && transactionType === TransactionType.EXPENSE) {
    throw new BadRequestException(
      `Row ${rowNumber}: a CREDIT bank entry cannot be classified as EXPENSE`,
    );
  }
}

function buildCanonicalMovementKey(params: {
  transactionType: string;
  payerAccountId: string;
  receiverAccountId: string;
  amount: string;
  currency: string;
  utcDate: string;
}): string {
  return [
    params.transactionType,
    normalizeUuid(params.payerAccountId),
    normalizeUuid(params.receiverAccountId),
    formatMinorToMoney(parseMoneyToMinor(params.amount)),
    params.currency.trim().toUpperCase(),
    params.utcDate,
  ].join('|');
}

function buildBaseRowFingerprint(params: {
  canonicalAccountId: string;
  utcDate: string;
  referenceNo: string;
  amount: string;
  defaultType: TransactionType;
  description: string;
}): string {
  return `${params.canonicalAccountId}|${params.utcDate}|${params.referenceNo}|${params.amount}|${params.defaultType}|${params.description}`;
}

/**
 * Checks whether an existing committed linked transaction originated from `canonicalAccountId`'s
 * own statement (via exact SHA-256 hash preimage match) rather than the opposite account's statement.
 */
export function wasImportedFromSameStatementAccount(
  existing: {
    externalRefHash: string | null;
    accountId: string;
    amount: string;
    occurredAt: Date;
    merchantRaw: string | null;
    notes: string | null;
  },
  canonicalAccountId: string,
): boolean {
  if (!existing.externalRefHash) {
    return false;
  }
  const utcDate = existing.occurredAt.toISOString().slice(0, 10);
  const defaultType =
    normalizeUuid(existing.accountId) === canonicalAccountId
      ? TransactionType.EXPENSE
      : TransactionType.INCOME;
  const amount = formatMinorToMoney(parseMoneyToMinor(existing.amount));
  const description = existing.merchantRaw ?? 'Bank entry';
  const refPrefix = 'CSV Ref: ';
  const ref = existing.notes?.startsWith(refPrefix) ? existing.notes.slice(refPrefix.length) : '';
  const base = buildBaseRowFingerprint({
    canonicalAccountId,
    utcDate,
    referenceNo: ref,
    amount,
    defaultType,
    description,
  });
  return sha256Hex(base) === existing.externalRefHash;
}

@Injectable()
export class CsvImportService {
  constructor(private readonly databaseService: DatabaseService) {}

  static computePreviewDigest(userId: string, accountId: string, csvContent: string): string {
    return sha256Hex(`${normalizeUuid(userId)}|${normalizeUuid(accountId)}|${csvContent}`);
  }

  /**
   * Computes legacy un-suffixed hash for reference-free rows imported before occurrence
   * suffixes (`#0`, `#1`) were introduced, preventing historical replays from double-charging.
   */
  static computeLegacyRefFreeHash(
    accountId: string,
    row: Pick<
      CsvImportPreviewRowDto,
      'occurredAt' | 'referenceNo' | 'amount' | 'direction' | 'description' | 'transactionType'
    >,
  ): string | null {
    if (row.referenceNo.length > 0) {
      return null;
    }
    const defaultType =
      row.direction === 'CREDIT' || row.transactionType === TransactionType.INCOME
        ? TransactionType.INCOME
        : TransactionType.EXPENSE;
    return sha256Hex(
      buildBaseRowFingerprint({
        canonicalAccountId: normalizeUuid(accountId),
        utcDate: row.occurredAt.slice(0, 10),
        referenceNo: '',
        amount: formatMinorToMoney(parseMoneyToMinor(row.amount)),
        defaultType,
        description: row.description,
      }),
    );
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

    const hashesToCheck = new Set<string>();
    const firstOccurrenceLegacyHashByRow = new Map<number, string>();
    const seenLegacyBases = new Set<string>();

    for (const row of parsed.validRows) {
      hashesToCheck.add(row.externalRefHash);
      const legacyHash = CsvImportService.computeLegacyRefFreeHash(canonicalAccountId, row);
      if (legacyHash && !seenLegacyBases.has(legacyHash)) {
        // Only the FIRST occurrence (#0) of a reference-free row may match a legacy un-suffixed hash.
        seenLegacyBases.add(legacyHash);
        firstOccurrenceLegacyHashByRow.set(row.rowNumber, legacyHash);
        hashesToCheck.add(legacyHash);
      }
    }

    const existingRows = await this.databaseService.db
      .select({ externalRefHash: transactions.externalRefHash })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, canonicalUserId),
          or(
            eq(transactions.accountId, canonicalAccountId),
            eq(transactions.counterpartyAccountId, canonicalAccountId),
          ),
          inArray(transactions.externalRefHash, Array.from(hashesToCheck)),
        ),
      );

    const existingSet = new Set(
      existingRows.map((e) => e.externalRefHash).filter((v): v is string => Boolean(v)),
    );
    const seenInFile = new Set<string>();

    // Also surface potential opposite-statement match candidates for review (never auto-skip in preview).
    const existingLinked = await this.databaseService.db
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        counterpartyAccountId: transactions.counterpartyAccountId,
        amount: transactions.amount,
        currency: transactions.currency,
        occurredAt: transactions.occurredAt,
        merchantRaw: transactions.merchantRaw,
        notes: transactions.notes,
        externalRefHash: transactions.externalRefHash,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, canonicalUserId),
          inArray(transactions.transactionType, [
            TransactionType.TRANSFER,
            TransactionType.CREDIT_CARD_PAYMENT,
          ]),
          or(
            eq(transactions.accountId, canonicalAccountId),
            eq(transactions.counterpartyAccountId, canonicalAccountId),
          ),
        ),
      );

    const updatedValid = parsed.validRows.map((row) => {
      const legacyHash = firstOccurrenceLegacyHashByRow.get(row.rowNumber);
      const matchesExisting =
        existingSet.has(row.externalRefHash) ||
        (legacyHash !== undefined && existingSet.has(legacyHash));
      const isDuplicate = matchesExisting || seenInFile.has(row.externalRefHash);
      seenInFile.add(row.externalRefHash);

      const candidateIds = existingLinked
        .filter((tx) => {
          if (wasImportedFromSameStatementAccount(tx, canonicalAccountId)) {
            return false;
          }
          const isIncomingOnSelected =
            row.direction === 'CREDIT' &&
            tx.counterpartyAccountId !== null &&
            normalizeUuid(tx.counterpartyAccountId) === canonicalAccountId;
          const isOutgoingOnSelected =
            row.direction === 'DEBIT' && normalizeUuid(tx.accountId) === canonicalAccountId;
          if (!isIncomingOnSelected && !isOutgoingOnSelected) {
            return false;
          }
          return (
            formatMinorToMoney(parseMoneyToMinor(tx.amount)) === row.amount &&
            tx.currency.trim().toUpperCase() === row.currency &&
            tx.occurredAt.toISOString().slice(0, 10) === row.occurredAt.slice(0, 10)
          );
        })
        .map((tx) => tx.id);

      return {
        ...row,
        isDuplicate,
        ...(candidateIds.length > 0 && !isDuplicate
          ? { suggestedMatchTransactionIds: candidateIds }
          : {}),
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

    if (!options?.previewDigest) {
      throw new BadRequestException(
        'previewDigest is required to commit a CSV import; please preview the file first',
      );
    }
    if (options.previewDigest.trim().toLowerCase() !== expectedDigest) {
      throw new ConflictException(
        'CSV preview digest does not match the submitted account and file; please re-preview before committing',
      );
    }

    const preview = await this.previewCsv(canonicalUserId, canonicalAccountId, csvContent);
    const validByRowNumber = new Map(preview.validRows.map((r) => [r.rowNumber, r]));

    // Validate rowDecisions strictly: no duplicate row numbers, no unknown rows, no contradictions.
    const decisionMap = new Map<number, CsvImportRowDecisionDto>();
    const normalizedDecisions: CsvImportRowDecisionDto[] = [];
    for (const rawDecision of options.rowDecisions ?? []) {
      if (decisionMap.has(rawDecision.rowNumber)) {
        throw new BadRequestException(
          `Duplicate decision submitted for row ${rawDecision.rowNumber}`,
        );
      }
      if (!validByRowNumber.has(rawDecision.rowNumber)) {
        throw new BadRequestException(
          `Decision references unknown or rejected row ${rawDecision.rowNumber}`,
        );
      }
      const normalized: CsvImportRowDecisionDto = {
        ...rawDecision,
        counterpartyAccountId: rawDecision.counterpartyAccountId
          ? normalizeUuid(rawDecision.counterpartyAccountId)
          : undefined,
        matchExistingTransactionId: rawDecision.matchExistingTransactionId
          ? normalizeUuid(rawDecision.matchExistingTransactionId)
          : undefined,
      };
      if (normalized.matchExistingTransactionId && normalized.allowDuplicateTransfer) {
        throw new BadRequestException(
          `Row ${normalized.rowNumber}: cannot set both matchExistingTransactionId and allowDuplicateTransfer`,
        );
      }
      if (!normalized.skip) {
        const linked = isLinkedTransactionType(normalized.transactionType as TransactionType);
        if (linked && !normalized.counterpartyAccountId) {
          throw new BadRequestException(
            `Row ${normalized.rowNumber}: ${normalized.transactionType} requires an owned counterpartyAccountId`,
          );
        }
        if (!linked && normalized.counterpartyAccountId) {
          throw new BadRequestException(
            `Row ${normalized.rowNumber}: ${normalized.transactionType} cannot specify a counterpartyAccountId`,
          );
        }
        if (
          !linked &&
          (normalized.matchExistingTransactionId || normalized.allowDuplicateTransfer)
        ) {
          throw new BadRequestException(
            `Row ${normalized.rowNumber}: match/duplicate flags apply only to TRANSFER or CREDIT_CARD_PAYMENT rows`,
          );
        }
      }
      decisionMap.set(normalized.rowNumber, normalized);
      normalizedDecisions.push(normalized);
    }
    normalizedDecisions.sort((a, b) => a.rowNumber - b.rowNumber);

    let skippedByReview = 0;
    const toImport: Array<
      CsvImportPreviewRowDto & {
        resolvedType: TransactionType;
        payerAccountId: string;
        receiverAccountId: string | null;
        matchExistingTransactionId?: string;
        allowDuplicateTransfer: boolean;
      }
    > = [];

    for (const row of preview.validRows) {
      if (row.isDuplicate) continue;
      const decision = decisionMap.get(row.rowNumber);
      if (decision?.skip) {
        skippedByReview += 1;
        continue;
      }
      if (row.needsReview && !decision) {
        throw new BadRequestException(
          `Row ${row.rowNumber} requires explicit review classification before committing`,
        );
      }

      const direction: 'DEBIT' | 'CREDIT' =
        row.direction ?? (row.transactionType === TransactionType.INCOME ? 'CREDIT' : 'DEBIT');
      const resolvedType = (decision?.transactionType ?? row.transactionType) as TransactionType;
      assertCompatibleDirectionAndType(row.rowNumber, direction, resolvedType);

      let payerAccountId = canonicalAccountId;
      let receiverAccountId: string | null = null;

      if (isLinkedTransactionType(resolvedType)) {
        const counterpartyId = decision?.counterpartyAccountId;
        if (!counterpartyId) {
          throw new BadRequestException(
            `Row ${row.rowNumber}: ${resolvedType} requires an owned counterpartyAccountId`,
          );
        }
        if (counterpartyId === canonicalAccountId) {
          throw new BadRequestException(
            `Row ${row.rowNumber}: counterpartyAccountId must differ from target account`,
          );
        }
        if (direction === 'DEBIT') {
          payerAccountId = canonicalAccountId;
          receiverAccountId = counterpartyId;
        } else {
          payerAccountId = counterpartyId;
          receiverAccountId = canonicalAccountId;
        }
      }

      toImport.push({
        ...row,
        resolvedType,
        payerAccountId,
        receiverAccountId,
        matchExistingTransactionId: decision?.matchExistingTransactionId,
        allowDuplicateTransfer: decision?.allowDuplicateTransfer ?? false,
      });
    }

    const affectedAccountIds = Array.from(
      new Set([
        canonicalAccountId,
        ...toImport.flatMap((r) =>
          r.receiverAccountId ? [r.payerAccountId, r.receiverAccountId] : [r.payerAccountId],
        ),
      ]),
    ).sort();

    return this.databaseService.db.transaction(async (tx) => {
      const claim = await claimIdempotency<CsvImportCommitResultDto>(tx, {
        userId: canonicalUserId,
        idempotencyKey,
        method: 'POST',
        path: '/api/v1/documents/csv/commit',
        body: {
          accountId: canonicalAccountId,
          csvContent,
          previewDigest: expectedDigest,
          rowDecisions: normalizedDecisions,
        },
      });
      if (claim?.replayed) {
        return claim.replayed;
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
        const payer = lockedById.get(row.payerAccountId)!;
        if (row.currency.toUpperCase() !== primaryAcc.currency.trim().toUpperCase()) {
          throw new BadRequestException(
            `Row ${row.rowNumber}: currency ${row.currency} does not match account currency ${primaryAcc.currency.trim()}`,
          );
        }
        if (payer.currency.trim().toUpperCase() !== row.currency.toUpperCase()) {
          throw new BadRequestException(
            `Row ${row.rowNumber}: cross-currency linked movement between ${payer.currency.trim()} and ${row.currency} is not supported`,
          );
        }
        if (row.receiverAccountId) {
          const receiver = lockedById.get(row.receiverAccountId)!;
          if (receiver.currency.trim().toUpperCase() !== payer.currency.trim().toUpperCase()) {
            throw new BadRequestException(
              `Row ${row.rowNumber}: cross-currency linked movement between ${payer.currency.trim()} and ${receiver.currency.trim()} is not supported`,
            );
          }
          if (row.resolvedType === TransactionType.CREDIT_CARD_PAYMENT) {
            if (isCreditCardAccount(payer)) {
              throw new BadRequestException(
                `Row ${row.rowNumber}: CREDIT_CARD_PAYMENT source cannot be a credit card`,
              );
            }
            if (!isCreditCardAccount(receiver)) {
              throw new BadRequestException(
                `Row ${row.rowNumber}: CREDIT_CARD_PAYMENT counterparty must be a credit card`,
              );
            }
          }
        }
      }

      // Re-check legacy reference-free hashes UNDER the account row lock to close concurrent races.
      // Only the FIRST occurrence (`#0`) of a reference-free row may match a single legacy un-suffixed hash.
      let legacyDupSkipped = 0;
      const legacyCheckRows = toImport
        .map((r) => {
          const legacyHash = CsvImportService.computeLegacyRefFreeHash(canonicalAccountId, r);
          if (!legacyHash) return null;
          const base = buildBaseRowFingerprint({
            canonicalAccountId,
            utcDate: r.occurredAt.slice(0, 10),
            referenceNo: '',
            amount: formatMinorToMoney(parseMoneyToMinor(r.amount)),
            defaultType:
              r.direction === 'CREDIT' || r.transactionType === TransactionType.INCOME
                ? TransactionType.INCOME
                : TransactionType.EXPENSE,
            description: r.description,
          });
          const isFirstOccurrence = sha256Hex(`${base}#0`) === r.externalRefHash;
          return isFirstOccurrence ? { row: r, legacyHash } : null;
        })
        .filter((x): x is { row: (typeof toImport)[number]; legacyHash: string } => x !== null);

      const lockedLegacySet = new Set<string>();
      const firstOccurrenceLegacyByRow = new Map<number, string>();
      if (legacyCheckRows.length > 0) {
        for (const entry of legacyCheckRows) {
          firstOccurrenceLegacyByRow.set(entry.row.rowNumber, entry.legacyHash);
        }
        const legacyExisting = await tx
          .select({ externalRefHash: transactions.externalRefHash })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, canonicalUserId),
              or(
                eq(transactions.accountId, canonicalAccountId),
                eq(transactions.counterpartyAccountId, canonicalAccountId),
              ),
              inArray(
                transactions.externalRefHash,
                legacyCheckRows.map((x) => x.legacyHash),
              ),
            ),
          );
        for (const e of legacyExisting) {
          if (e.externalRefHash) lockedLegacySet.add(e.externalRefHash);
        }
      }

      const afterLegacy: typeof toImport = [];
      for (const row of toImport) {
        const legacyHash = firstOccurrenceLegacyByRow.get(row.rowNumber);
        if (legacyHash && lockedLegacySet.has(legacyHash)) {
          legacyDupSkipped += 1;
          continue;
        }
        afterLegacy.push(row);
      }

      // Explicit paired-statement reconciliation:
      // - Same-statement rows with distinct reference numbers ALWAYS post as separate movements.
      // - Opposite-statement candidates are matched ONLY via explicit matchExistingTransactionId;
      //   if unconfirmed and ambiguous, raise 409 Conflict listing candidate IDs instead of guessing.
      let pairedMatchedSkipped = 0;
      const rowsToInsert: typeof afterLegacy = [];
      const linkedCandidates = afterLegacy.filter((r) => r.receiverAccountId !== null);

      const existingLinkedById = new Map<
        string,
        {
          id: string;
          transactionType: string;
          accountId: string;
          counterpartyAccountId: string | null;
          amount: string;
          currency: string;
          occurredAt: Date;
          merchantRaw: string | null;
          notes: string | null;
          externalRefHash: string | null;
          canonicalKey: string;
        }
      >();
      const existingLinkedByKey = new Map<string, string[]>();

      if (linkedCandidates.length > 0) {
        const existingLinked = await tx
          .select({
            id: transactions.id,
            transactionType: transactions.transactionType,
            accountId: transactions.accountId,
            counterpartyAccountId: transactions.counterpartyAccountId,
            amount: transactions.amount,
            currency: transactions.currency,
            occurredAt: transactions.occurredAt,
            merchantRaw: transactions.merchantRaw,
            notes: transactions.notes,
            externalRefHash: transactions.externalRefHash,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, canonicalUserId),
              inArray(transactions.transactionType, [
                TransactionType.TRANSFER,
                TransactionType.CREDIT_CARD_PAYMENT,
              ]),
              inArray(transactions.accountId, affectedAccountIds),
              inArray(transactions.counterpartyAccountId, affectedAccountIds),
            ),
          );

        for (const existing of existingLinked) {
          if (!existing.counterpartyAccountId) continue;
          const key = buildCanonicalMovementKey({
            transactionType: existing.transactionType,
            payerAccountId: existing.accountId,
            receiverAccountId: existing.counterpartyAccountId,
            amount: existing.amount,
            currency: existing.currency,
            utcDate: existing.occurredAt.toISOString().slice(0, 10),
          });
          const canonicalId = normalizeUuid(existing.id);
          existingLinkedById.set(canonicalId, { ...existing, canonicalKey: key });
          // Only treat opposite-statement (or manually entered) rows as paired-statement candidates.
          if (!wasImportedFromSameStatementAccount(existing, canonicalAccountId)) {
            const bucket = existingLinkedByKey.get(key) ?? [];
            bucket.push(canonicalId);
            existingLinkedByKey.set(key, bucket);
          }
        }
      }

      const matchedIdsInBatch = new Set<string>();
      for (const row of afterLegacy) {
        if (row.receiverAccountId) {
          const key = buildCanonicalMovementKey({
            transactionType: row.resolvedType,
            payerAccountId: row.payerAccountId,
            receiverAccountId: row.receiverAccountId,
            amount: row.amount,
            currency: row.currency,
            utcDate: row.occurredAt.slice(0, 10),
          });

          if (row.matchExistingTransactionId) {
            const candidate = existingLinkedById.get(row.matchExistingTransactionId);
            if (!candidate || candidate.canonicalKey !== key) {
              throw new BadRequestException(
                `Row ${row.rowNumber}: matchExistingTransactionId does not match an owned ${row.resolvedType} with identical accounts, amount, currency, and date`,
              );
            }
            if (matchedIdsInBatch.has(row.matchExistingTransactionId)) {
              throw new ConflictException(
                `Row ${row.rowNumber}: existing transaction ${row.matchExistingTransactionId} was already matched by another row in this import`,
              );
            }
            matchedIdsInBatch.add(row.matchExistingTransactionId);
            pairedMatchedSkipped += 1;
            continue;
          }

          if (!row.allowDuplicateTransfer) {
            const oppositeCandidates = (existingLinkedByKey.get(key) ?? []).filter(
              (id) => !matchedIdsInBatch.has(id),
            );
            if (oppositeCandidates.length > 0) {
              throw new ConflictException(
                `Row ${row.rowNumber}: potential paired-statement match found (${oppositeCandidates.join(', ')}). Re-submit with matchExistingTransactionId to link without double-posting, or allowDuplicateTransfer: true to record as a separate movement.`,
              );
            }
          }
        }
        rowsToInsert.push(row);
      }

      let result: CsvImportCommitResultDto;
      if (rowsToInsert.length === 0) {
        result = {
          importedCount: 0,
          skippedDuplicateCount: preview.duplicateCount + legacyDupSkipped + pairedMatchedSkipped,
          rejectedCount: preview.rejectedRows.length + skippedByReview,
        };
      } else {
        // Target the partial unique index transactions_external_ref_uidx explicitly so
        // unrelated constraint errors still fail loudly and roll back the entire batch.
        const acceptedRows = await tx
          .insert(transactions)
          .values(
            rowsToInsert.map((row) => ({
              userId: canonicalUserId,
              accountId: row.payerAccountId,
              counterpartyAccountId: row.receiverAccountId,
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
            currency: transactions.currency,
            occurredAt: transactions.occurredAt,
            transactionType: transactions.transactionType,
          });

        // Reuse LedgerService.computeBalanceDeltas strictly on rows PostgreSQL actually inserted.
        const deltasByAccount = new Map<string, bigint>();
        for (const row of acceptedRows) {
          const rowDeltas = LedgerService.computeBalanceDeltas({
            accountId: row.accountId,
            counterpartyAccountId: row.counterpartyAccountId ?? undefined,
            transactionType: row.transactionType as TransactionType,
            amount: row.amount,
            currency: row.currency.trim() as (typeof SUPPORTED_CURRENCY_CODES)[number],
            occurredAt: row.occurredAt.toISOString(),
          });
          for (const [accId, delta] of rowDeltas.entries()) {
            deltasByAccount.set(accId, (deltasByAccount.get(accId) ?? 0n) + delta);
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

        const conflictSkippedCount = rowsToInsert.length - acceptedRows.length;
        result = {
          importedCount: acceptedRows.length,
          skippedDuplicateCount:
            preview.duplicateCount + legacyDupSkipped + pairedMatchedSkipped + conflictSkippedCount,
          rejectedCount: preview.rejectedRows.length + skippedByReview,
        };
      }

      await storeIdempotencyResponse(tx, canonicalUserId, claim, 201, result);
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
    return CsvImportService.parseRecords(
      accountId,
      parseRfc4180Csv(csvContent),
      existingHashes,
      expectedCurrency,
    );
  }

  static parseRecords(
    accountId: string,
    records: ReturnType<typeof parseRfc4180Csv>,
    existingHashes: Set<string>,
    expectedCurrency?: string,
    firstOccurrence = 0,
  ): CsvImportPreviewDto {
    const canonicalAccountId = normalizeUuid(accountId);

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
    const refFreeOccurrence = new Map<string, number>();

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

      // Reference-free rows receive a deterministic per-file occurrence index so two legitimate
      // identical purchases are both shown for review while replaying the same file still deduplicates.
      const baseFingerprint = buildBaseRowFingerprint({
        canonicalAccountId,
        utcDate: rawDate,
        referenceNo,
        amount,
        defaultType: transactionType,
        description,
      });
      let hashInput = baseFingerprint;
      if (referenceNo.length === 0) {
        const occ = refFreeOccurrence.get(baseFingerprint) ?? firstOccurrence;
        refFreeOccurrence.set(baseFingerprint, occ + 1);
        hashInput = `${baseFingerprint}#${occ}`;
      }
      const externalRefHash = sha256Hex(hashInput);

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
        // Require explicit human review of every valid row before committing to the ledger.
        needsReview: true,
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
