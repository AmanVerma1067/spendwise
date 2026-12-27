'use client';

import React, { useRef, useState } from 'react';
import {
  type AccountDto,
  type CsvImportCommitResultDto,
  type CsvImportPreviewDto,
  type CsvImportRowDecisionDto,
  TransactionType,
} from '@spendwise/shared';
import { ApiClientError, apiFetch } from '@/lib/api-client';

type EditableDecision = {
  transactionType: CsvImportRowDecisionDto['transactionType'];
  counterpartyAccountId: string;
  skip: boolean;
};

export function CsvImportPanel({ accounts }: { accounts: AccountDto[] }): React.ReactElement {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [csvContent, setCsvContent] = useState('');
  const [preview, setPreview] = useState<CsvImportPreviewDto | null>(null);
  const [decisions, setDecisions] = useState<Record<number, EditableDecision>>({});
  const [result, setResult] = useState<CsvImportCommitResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const previewSeqRef = useRef(0);
  const fileSeqRef = useRef(0);
  const commitKeyRef = useRef<string | null>(null);

  const selectedAccountId = accountId || accounts[0]?.id || '';
  const counterpartyOptions = accounts.filter((acc) => acc.id !== selectedAccountId);

  function invalidatePreview(): void {
    previewSeqRef.current += 1;
    commitKeyRef.current = null;
    setPreview(null);
    setDecisions({});
    setResult(null);
    setError(null);
    // Immediately clear busy so switching accounts during an in-flight preview never locks the button.
    setBusy(false);
  }

  function handleAccountChange(nextAccountId: string): void {
    setAccountId(nextAccountId);
    invalidatePreview();
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    if (!file) return;
    const seq = ++fileSeqRef.current;
    invalidatePreview();
    const text = await file.text();
    if (seq !== fileSeqRef.current) {
      return;
    }
    setCsvContent(text);
  }

  async function handlePreview(): Promise<void> {
    setError(null);
    setResult(null);
    if (!selectedAccountId || !csvContent.trim()) {
      setError('Select an account and upload or paste CSV content first.');
      return;
    }
    const seq = ++previewSeqRef.current;
    const targetAccountId = selectedAccountId;
    setBusy(true);
    try {
      const data = await apiFetch<CsvImportPreviewDto>('/documents/csv/preview', {
        method: 'POST',
        body: JSON.stringify({ accountId: targetAccountId, csvContent }),
      });
      if (seq !== previewSeqRef.current) {
        return;
      }
      setPreview(data);
      const initial: Record<number, EditableDecision> = {};
      for (const row of data.validRows) {
        initial[row.rowNumber] = {
          transactionType:
            row.transactionType === TransactionType.INCOME
              ? TransactionType.INCOME
              : TransactionType.EXPENSE,
          counterpartyAccountId: '',
          skip: false,
        };
      }
      setDecisions(initial);
    } catch (err) {
      if (seq === previewSeqRef.current) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to preview CSV');
      }
    } finally {
      if (seq === previewSeqRef.current) {
        setBusy(false);
      }
    }
  }

  async function handleCommit(): Promise<void> {
    if (!preview || preview.accountId !== selectedAccountId) {
      setError('Please preview the CSV for the currently selected account before importing.');
      return;
    }
    setError(null);

    const rowDecisions: CsvImportRowDecisionDto[] = [];
    for (const row of preview.validRows) {
      if (row.isDuplicate) continue;
      const d = decisions[row.rowNumber];
      if (!d) continue;
      const needsCounterparty =
        !d.skip &&
        (d.transactionType === TransactionType.TRANSFER ||
          d.transactionType === TransactionType.CREDIT_CARD_PAYMENT);
      if (needsCounterparty && !d.counterpartyAccountId) {
        setError(`Row ${row.rowNumber} requires a counterparty account before importing.`);
        return;
      }
      rowDecisions.push({
        rowNumber: row.rowNumber,
        transactionType: d.transactionType,
        ...(needsCounterparty ? { counterpartyAccountId: d.counterpartyAccountId } : {}),
        ...(d.skip ? { skip: true } : {}),
      });
    }

    setBusy(true);
    if (!commitKeyRef.current) {
      commitKeyRef.current = crypto.randomUUID();
    }
    try {
      const data = await apiFetch<CsvImportCommitResultDto>('/documents/csv/commit', {
        method: 'POST',
        idempotencyKey: commitKeyRef.current,
        body: JSON.stringify({
          accountId: preview.accountId,
          csvContent,
          ...(preview.previewDigest ? { previewDigest: preview.previewDigest } : {}),
          rowDecisions,
        }),
      });
      invalidatePreview();
      setResult(data);
      window.dispatchEvent(new Event('spendwise-ledger-changed'));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to commit CSV');
    } finally {
      setBusy(false);
    }
  }

  const pendingCount = preview
    ? preview.validRows.filter((r) => !r.isDuplicate && !decisions[r.rowNumber]?.skip).length
    : 0;

  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-3 overflow-hidden">
      <div>
        <h2 className="text-base font-semibold">Statement CSV Import (v1)</h2>
        <p className="text-xs text-[var(--text-muted)] break-words">
          Upload a bank CSV (
          <code className="break-all text-[11px]">
            txn_date, description, reference_no, debit_amount, credit_amount, ...
          </code>
          ) to preview valid rows, review transfers/card settlements, and confirm before saving.
        </p>
      </div>

      {error && <p className="text-xs text-rose-600">{error}</p>}
      {result && (
        <p className="text-xs text-teal-700 dark:text-teal-400">
          Imported {result.importedCount} row(s), skipped {result.skippedDuplicateCount}{' '}
          duplicate(s), rejected/skipped {result.rejectedCount} row(s).
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <select
          aria-label="Target account for CSV import"
          value={selectedAccountId}
          onChange={(e) => handleAccountChange(e.target.value)}
          className="min-h-[44px] min-w-0 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
        >
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.name} ({acc.currency})
            </option>
          ))}
        </select>

        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => void handleFileChange(e)}
          className="min-h-[44px] min-w-0 rounded-xl border border-[var(--surface-border)] px-3 py-2 text-xs"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || accounts.length === 0}
          onClick={() => void handlePreview()}
          className="min-h-[40px] rounded-xl border border-[var(--surface-border)] px-4 py-2 text-xs font-semibold cursor-pointer"
        >
          Preview CSV
        </button>

        {preview && preview.accountId === selectedAccountId && pendingCount > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCommit()}
            className="min-h-[40px] rounded-xl bg-teal-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            Confirm Import ({pendingCount} new)
          </button>
        )}
      </div>

      {preview && preview.accountId === selectedAccountId && (
        <div className="text-xs space-y-2 border-t border-[var(--surface-border)] pt-3">
          <p>
            Total: {preview.totalRows} · Valid: {preview.validRows.length} · Duplicates:{' '}
            {preview.duplicateCount} · Rejected: {preview.rejectedRows.length}
          </p>

          {preview.validRows.filter((r) => !r.isDuplicate).length > 0 && (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {preview.validRows
                .filter((r) => !r.isDuplicate)
                .map((row) => {
                  const d = decisions[row.rowNumber];
                  const txType = d?.transactionType ?? TransactionType.EXPENSE;
                  const needsCounterparty =
                    !d?.skip &&
                    (txType === TransactionType.TRANSFER ||
                      txType === TransactionType.CREDIT_CARD_PAYMENT);
                  return (
                    <div
                      key={row.rowNumber}
                      className="rounded-xl border border-[var(--surface-border)] p-2 space-y-1"
                    >
                      <div className="flex flex-wrap justify-between gap-1">
                        <span className="font-medium break-words">
                          Row {row.rowNumber}: {row.description}
                        </span>
                        <span className="font-mono">
                          {row.direction ?? ''} {row.currency} {row.amount}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Classification for row ${row.rowNumber}`}
                          value={txType}
                          onChange={(e) => {
                            commitKeyRef.current = null;
                            setDecisions((prev) => ({
                              ...prev,
                              [row.rowNumber]: {
                                transactionType: e.target
                                  .value as CsvImportRowDecisionDto['transactionType'],
                                counterpartyAccountId:
                                  prev[row.rowNumber]?.counterpartyAccountId ?? '',
                                skip: prev[row.rowNumber]?.skip ?? false,
                              },
                            }));
                          }}
                          className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2 py-1 text-xs"
                        >
                          {row.direction !== 'CREDIT' && (
                            <option value={TransactionType.EXPENSE}>Expense</option>
                          )}
                          {row.direction !== 'DEBIT' && (
                            <option value={TransactionType.INCOME}>Income</option>
                          )}
                          <option value={TransactionType.TRANSFER}>Transfer</option>
                          <option value={TransactionType.CREDIT_CARD_PAYMENT}>
                            Credit Card Payment
                          </option>
                        </select>

                        {needsCounterparty && (
                          <select
                            aria-label={`Counterparty account for row ${row.rowNumber}`}
                            value={d?.counterpartyAccountId ?? ''}
                            onChange={(e) =>
                              setDecisions((prev) => ({
                                ...prev,
                                [row.rowNumber]: {
                                  transactionType: txType,
                                  counterpartyAccountId: e.target.value,
                                  skip: false,
                                },
                              }))
                            }
                            className="rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-2 py-1 text-xs"
                          >
                            <option value="">Select target account</option>
                            {counterpartyOptions.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.name} ({acc.currency})
                              </option>
                            ))}
                          </select>
                        )}

                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={d?.skip ?? false}
                            onChange={(e) =>
                              setDecisions((prev) => ({
                                ...prev,
                                [row.rowNumber]: {
                                  transactionType: txType,
                                  counterpartyAccountId:
                                    prev[row.rowNumber]?.counterpartyAccountId ?? '',
                                  skip: e.target.checked,
                                },
                              }))
                            }
                          />
                          <span>Skip</span>
                        </label>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {preview.rejectedRows.map((rej) => (
            <p key={rej.rowNumber} className="text-rose-600 break-words">
              Row {rej.rowNumber}: [{rej.errorCode}] {rej.errorMessage}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
