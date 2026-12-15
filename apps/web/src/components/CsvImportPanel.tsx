'use client';

import React, { useState } from 'react';
import {
  type AccountDto,
  type CsvImportCommitResultDto,
  type CsvImportPreviewDto,
} from '@spendwise/shared';
import { ApiClientError, apiFetch } from '@/lib/api-client';

export function CsvImportPanel({ accounts }: { accounts: AccountDto[] }): React.ReactElement {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [csvContent, setCsvContent] = useState('');
  const [preview, setPreview] = useState<CsvImportPreviewDto | null>(null);
  const [result, setResult] = useState<CsvImportCommitResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedAccountId = accountId || accounts[0]?.id || '';

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvContent(await file.text());
    setPreview(null);
    setResult(null);
  }

  async function handlePreview(): Promise<void> {
    setError(null);
    setResult(null);
    if (!selectedAccountId || !csvContent.trim()) {
      setError('Select an account and upload or paste CSV content first.');
      return;
    }
    setBusy(true);
    try {
      const data = await apiFetch<CsvImportPreviewDto>('/documents/csv/preview', {
        method: 'POST',
        body: JSON.stringify({ accountId: selectedAccountId, csvContent }),
      });
      setPreview(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to preview CSV');
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit(): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      const data = await apiFetch<CsvImportCommitResultDto>('/documents/csv/commit', {
        method: 'POST',
        body: JSON.stringify({ accountId: selectedAccountId, csvContent }),
      });
      setResult(data);
      setPreview(null);
      window.dispatchEvent(new Event('spendwise-ledger-changed'));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to commit CSV');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-3">
      <div>
        <h2 className="text-base font-semibold">Statement CSV Import (v1)</h2>
        <p className="text-xs text-[var(--text-muted)]">
          Upload a bank CSV (`txn_date,description,reference_no,debit_amount,credit_amount,...`) to
          preview valid rows, duplicates, and malformed rows before saving.
        </p>
      </div>

      {error && <p className="text-xs text-rose-600">{error}</p>}
      {result && (
        <p className="text-xs text-teal-700 dark:text-teal-400">
          Imported {result.importedCount} row(s), skipped {result.skippedDuplicateCount}{' '}
          duplicate(s), rejected {result.rejectedCount} malformed row(s).
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <select
          aria-label="Target account for CSV import"
          value={selectedAccountId}
          onChange={(e) => setAccountId(e.target.value)}
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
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
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] px-3 py-2 text-xs"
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

        {preview && preview.validRows.some((r) => !r.isDuplicate) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCommit()}
            className="min-h-[40px] rounded-xl bg-teal-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            Confirm Import ({preview.validRows.filter((r) => !r.isDuplicate).length} new)
          </button>
        )}
      </div>

      {preview && (
        <div className="text-xs space-y-1 border-t border-[var(--surface-border)] pt-3">
          <p>
            Total: {preview.totalRows} · Valid: {preview.validRows.length} · Duplicates:{' '}
            {preview.duplicateCount} · Rejected: {preview.rejectedRows.length}
          </p>
          {preview.rejectedRows.map((rej) => (
            <p key={rej.rowNumber} className="text-rose-600">
              Row {rej.rowNumber}: [{rej.errorCode}] {rej.errorMessage}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
