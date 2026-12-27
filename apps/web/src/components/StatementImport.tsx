'use client';
import React, { useEffect, useState } from 'react';
import type {
  AccountDto,
  BatchSummary,
  IngestionDecision,
  IngestionResult,
  PresignedUploadResponseDto,
  QuarantineRow,
  Reconciliation,
  ResolveQuarantineDto,
  StatementFields,
} from '@spendwise/shared';
import { ApiClientError, apiFetch } from '@/lib/api-client';

const input =
  'w-full min-w-0 min-h-11 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm';
const button =
  'rounded-xl min-h-11 px-4 py-2 font-semibold text-sm bg-teal-700 text-white disabled:opacity-50 cursor-pointer';
const secondary =
  'rounded-xl min-h-11 px-3 border border-[var(--surface-border)] text-sm cursor-pointer disabled:opacity-50';
const base = '/ingestion/batches';
const human = (text: string) => text.replaceAll('_', ' ').toLowerCase();
type Choice = Partial<IngestionDecision>;

function Repair({
  row,
  resolve,
}: {
  row: QuarantineRow;
  resolve: (dto: ResolveQuarantineDto) => void;
}) {
  const [fields, setFields] = useState(row.fields);
  const [reason, setReason] = useState('');
  return (
    <div className="space-y-3 rounded-xl border border-amber-500/50 p-3">
      <p className="font-semibold">
        Row {row.rowNumber} · {row.errorCode}
      </p>
      <p>{row.errorMessage}</p>
      <details>
        <summary>Original fields</summary>
        <p className="break-all">{JSON.stringify(row.rawRow)}</p>
      </details>
      <div className="grid gap-2 sm:grid-cols-2">
        {(Object.keys(fields) as (keyof StatementFields)[]).map((key) => (
          <label key={key} className="capitalize">
            {human(key)}
            <input
              className={input}
              value={fields[key]}
              onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <button className={button} onClick={() => resolve({ action: 'FIX', fields })}>
        Fix &amp; Stage
      </button>
      <label className="block">
        Reason for dismissal
        <input
          className={input}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <button
        disabled={!reason.trim()}
        className={secondary}
        onClick={() => resolve({ action: 'DISMISS', reason })}
      >
        Dismiss row {row.rowNumber}
      </button>
    </div>
  );
}

export function StatementImport({ accounts }: { accounts: AccountDto[] }) {
  const [accountId, setAccount] = useState(accounts[0]!.id);
  const [file, setFile] = useState<File>();
  const [fileKey, setFileKey] = useState(0);
  const [opening, setOpening] = useState(''),
    [closing, setClosing] = useState('');
  const [history, setHistory] = useState<BatchSummary[]>([]);
  const [data, setData] = useState<Reconciliation>();
  const [review, setReview] = useState<Reconciliation>();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [key, setKey] = useState('');
  const batch = data?.batch;
  // Stop the poll when the user switches batches or starts another action.
  useEffect(() => {
    if (!batch || batch.status !== 'RAW_UPLOADED' || busy) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void apiFetch<Reconciliation>(base + '/' + batch.id + '/reconcile', {
        signal: controller.signal,
      })
        .then((next) => {
          if (!controller.signal.aborted) setData(next);
        })
        .catch(() => {
          if (!controller.signal.aborted) setError('Could not refresh. Resume parsing to retry.');
        });
    }, 2000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [batch, busy]);
  const target = accounts.find((a) => a.id === accountId);
  const pending = data?.rows.filter((r) => !r.isDuplicate) ?? [];
  const ready = pending.every((r) => {
    const d = choices[r.id];
    return (
      d?.transactionType &&
      (!['TRANSFER', 'CREDIT_CARD_PAYMENT'].includes(d.transactionType) ||
        d.counterpartyAccountId) &&
      (!r.candidates.length || d.matchTransactionId || d.confirmSeparate)
    );
  });
  function reset(next?: Reconciliation) {
    setData(next);
    setReview(undefined);
    setAck(false);
    setChoices({});
    setError('');
    setMessage('');
    if (next) {
      setAccount(next.batch.accountId);
      setOpening(next.batch.openingBalance ?? '');
      setClosing(next.batch.closingBalance ?? '');
    }
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  }
  async function load(id: string) {
    reset(await apiFetch<Reconciliation>(base + '/' + id + '/reconcile'));
  }
  async function upload() {
    if (!file || !target) return;
    if (file.size > 2097152 || !file.size || !/^.+\.(csv|xlsx)$/i.test(file.name))
      throw new Error('Choose a CSV or XLSX file up to 2 MiB.');
    if ([opening, closing].some((v) => v && !/^-?\d{1,16}\.\d{2}$/.test(v)))
      throw new Error('Enter balances with two decimal places or leave blank.');
    const mimeType = /\.csv$/i.test(file.name)
      ? 'text/csv'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const signed = await apiFetch<PresignedUploadResponseDto>('/documents/presigned-upload', {
      method: 'POST',
      body: JSON.stringify({
        category: 'STATEMENT',
        filename: file.name,
        mimeType,
        sizeBytes: file.size,
      }),
    });
    const put = await fetch(signed.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      body: file,
    });
    if (!put.ok) throw new Error('Private upload failed');
    try {
      const created = await apiFetch<BatchSummary>(base, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: JSON.stringify({
          accountId,
          documentId: signed.document.id,
          openingBalance: opening || undefined,
          closingBalance: closing || undefined,
        }),
      });
      await load(created.id);
    } catch (e) {
      if (!(e instanceof ApiClientError && e.batchId)) throw e;
      await load(e.batchId);
      setMessage('This file was already uploaded. Opened the existing batch.');
    }
  }
  async function resolve(rowId: string, body: ResolveQuarantineDto) {
    reset(
      await apiFetch<Reconciliation>('/ingestion/quarantine/' + rowId, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    );
  }
  const payload = {
    snapshot: data?.snapshot,
    decisions: pending.map((row) => ({ ...choices[row.id], rowId: row.id })),
  };
  async function preview() {
    setReview(
      await apiFetch<Reconciliation>(base + '/' + batch!.id + '/review', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    );
    setKey(crypto.randomUUID());
    setAck(false);
  }
  async function confirm() {
    const result = await apiFetch<IngestionResult>(base + '/' + batch!.id + '/commit', {
      method: 'POST',
      idempotencyKey: key,
      body: JSON.stringify({ ...payload, confirm: true, acknowledgeDiscrepancy: ack }),
    });
    await load(result.batchId);
    setMessage(
      'Posted ' + result.inserted + ' new movements · ' + result.matched + ' already covered.',
    );
    window.dispatchEvent(new Event('spendwise-ledger-changed'));
  }
  const active = review ?? data;
  return (
    <section className="min-w-0 space-y-3 rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4 text-sm [overflow-wrap:anywhere]">
      <h2 className="text-lg font-semibold">Import a statement</h2>
      <p className="text-[var(--text-muted)]">
        Private CSV or XLSX · 2 MiB max. Review each movement before posting.
      </p>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <label className="block">
          Statement account
          <select
            className={input}
            value={accountId}
            onChange={(e) => {
              reset();
              setAccount(e.target.value);
              setOpening('');
              setClosing('');
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.currency}
              </option>
            ))}
          </select>
        </label>
        <input
          aria-label="Statement file"
          className={input}
          type="file"
          key={fileKey}
          accept=".csv,.xlsx"
          onChange={(e) => {
            reset();
            setFile(e.target.files?.[0]);
            setOpening('');
            setClosing('');
          }}
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            Opening balance (optional)
            <input
              className={input}
              placeholder="0.00"
              value={opening}
              onChange={(e) => {
                reset();
                setOpening(e.target.value);
              }}
            />
          </label>
          <label>
            Closing balance (optional)
            <input
              className={input}
              placeholder="0.00"
              value={closing}
              onChange={(e) => {
                reset();
                setClosing(e.target.value);
              }}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={!target || !file} onClick={() => void run(upload)}>
            Upload &amp; stage
          </button>
          <button
            className={secondary}
            onClick={() =>
              void run(async () => {
                const items = await apiFetch<BatchSummary[]>(base);
                setHistory(items);
                if (!items.length) setMessage('No recent batches.');
              })
            }
          >
            Recent imports
          </button>
        </div>
        {history.length > 0 && (
          <select
            aria-label="Recent imports"
            className={input}
            value=""
            onChange={(e) => {
              const id = e.target.value;
              if (id) {
                setFile(undefined);
                setFileKey((k) => k + 1);
                void run(() => load(id));
              }
            }}
          >
            <option value="">Open an import…</option>
            {history.map((b) => (
              <option key={b.id} value={b.id}>
                {accounts.find((a) => a.id === b.accountId)?.name} ·{' '}
                {new Date(b.createdAt).toLocaleString()} · {human(b.status)}
              </option>
            ))}
          </select>
        )}
        {data && batch && active && (
          <>
            <div className="space-y-1 rounded-xl border border-[var(--surface-border)] p-3">
              <p className="font-semibold capitalize">
                {human(batch.status)} · {batch.currency}
              </p>
              <p>
                {batch.stagedRows} staged · {batch.quarantinedRows} open · {batch.curatedRows}{' '}
                curated
              </p>
              {batch.failure && <p>{batch.failure}</p>}
              {batch.status === 'RAW_UPLOADED' && (
                <p>Waiting for the parser. This view refreshes automatically.</p>
              )}
              {batch.quarantinedRows > 0 && (
                <p>Totals are provisional. Fix or dismiss open rows before review.</p>
              )}
              <button
                className={secondary}
                onClick={() =>
                  void run(async () => {
                    if (batch.status === 'RAW_UPLOADED')
                      await apiFetch(base + '/' + batch.id + '/parse', { method: 'POST' });
                    await load(batch.id);
                  })
                }
              >
                {batch.status === 'RAW_UPLOADED' ? 'Resume parsing' : 'Refresh review'}
              </button>
              <dl className="grid grid-cols-2 gap-2 pt-2">
                {[
                  [
                    active.openingInferred ? 'Opening (inferred)' : 'Opening',
                    active.openingBalance,
                  ],
                  ['Closing', active.closingBalance],
                  ['Full movement', active.statementMovement],
                  [
                    review ? 'To post after matching' : 'Remaining before review',
                    active.remainingToPost,
                  ],
                  ['Discrepancy', active.discrepancy],
                  ['Verification', human(active.verification)],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-[var(--text-muted)]">{label}</dt>
                    <dd className="font-mono">{value ?? 'Unknown'}</dd>
                  </div>
                ))}
              </dl>
            </div>
            {data.quarantine.map((q) =>
              q.resolution === 'OPEN' ? (
                <Repair
                  key={q.id + q.errorCode}
                  row={q}
                  resolve={(dto) => void run(() => resolve(q.id, dto))}
                />
              ) : (
                <p key={q.id}>
                  Row {q.rowNumber} · {human(q.resolution)} {q.reason}
                </p>
              ),
            )}
            <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {data.rows.map((row) => {
                const choice = choices[row.id] ?? {};
                const change = (next: Choice) => {
                  setChoices({ ...choices, [row.id]: next });
                  setReview(undefined);
                  setAck(false);
                };
                const linked =
                  choice.transactionType === 'TRANSFER' ||
                  choice.transactionType === 'CREDIT_CARD_PAYMENT';
                return (
                  <div
                    key={row.id}
                    className="space-y-2 rounded-xl border border-[var(--surface-border)] p-3"
                  >
                    <p>
                      {row.rowNumber} · {row.occurredAt.slice(0, 10)} · {row.description}
                    </p>
                    <p className="font-mono">
                      {row.direction} {row.amount} · {row.referenceNo || 'No reference'}
                    </p>
                    {row.isDuplicate || row.transactionId ? (
                      <p>
                        {row.isDuplicate ? 'Already covered' : 'Posted'} · {row.transactionType}
                      </p>
                    ) : (
                      <>
                        <select
                          aria-label={'Review row ' + row.rowNumber}
                          className={input}
                          value={choice.transactionType ?? ''}
                          onChange={(e) =>
                            change({ transactionType: e.target.value as Choice['transactionType'] })
                          }
                        >
                          <option value="">Choose classification…</option>
                          {row.direction === 'CREDIT' ? (
                            <option value="INCOME">Income</option>
                          ) : (
                            <option value="EXPENSE">Expense</option>
                          )}
                          <option value="TRANSFER">Internal transfer</option>
                          <option value="CREDIT_CARD_PAYMENT">Card payment</option>
                        </select>
                        {linked && (
                          <select
                            className={input}
                            aria-label={'Other account for row ' + row.rowNumber}
                            value={choice.counterpartyAccountId ?? ''}
                            onChange={(e) =>
                              change({
                                transactionType: choice.transactionType,
                                counterpartyAccountId: e.target.value,
                              })
                            }
                          >
                            <option value="">Choose other account…</option>
                            {accounts
                              .filter((a) => a.id !== accountId && a.currency === batch.currency)
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                          </select>
                        )}
                        {!!row.candidates.length && (
                          <label className="block">
                            Possible existing movement
                            <select
                              className={input}
                              aria-label={'Match row ' + row.rowNumber}
                              value={
                                choice.matchTransactionId ?? (choice.confirmSeparate ? 'new' : '')
                              }
                              onChange={(e) =>
                                change({
                                  ...choice,
                                  matchTransactionId:
                                    e.target.value === 'new'
                                      ? undefined
                                      : e.target.value || undefined,
                                  confirmSeparate: e.target.value === 'new' ? true : undefined,
                                })
                              }
                            >
                              <option value="">Review possible match…</option>
                              {row.candidates.map((c) => (
                                <option
                                  key={c.transactionId}
                                  value={c.transactionId}
                                  disabled={
                                    choice.transactionType !== c.transactionType ||
                                    (choice.counterpartyAccountId ?? null) !== c.otherAccountId
                                  }
                                >
                                  {c.date} · {human(c.transactionType)} ·{' '}
                                  {accounts.find((a) => a.id === c.otherAccountId)?.name} ·{' '}
                                  {c.description} · {c.transactionId.slice(0, 8)}
                                </option>
                              ))}
                              <option value="new">Confirm a separate movement</option>
                            </select>
                          </label>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {batch.status === 'STAGING_PARSED' &&
              (review ? (
                <div className="space-y-3">
                  <p>
                    Change to {target?.name} after matching ·{' '}
                    <strong>
                      {batch.currency} {review.remainingToPost}
                    </strong>
                  </p>
                  {review.verification !== 'BALANCED' && (
                    <label className="block">
                      <input
                        type="checkbox"
                        checked={ack}
                        onChange={(e) => {
                          setAck(e.target.checked);
                          setKey(crypto.randomUUID());
                        }}
                      />{' '}
                      I reviewed the missing or conflicting balances.
                    </label>
                  )}
                  <button
                    className={button}
                    disabled={review.verification !== 'BALANCED' && !ack}
                    onClick={() => void run(confirm)}
                  >
                    Confirm statement import
                  </button>
                </div>
              ) : (
                <button
                  className={button}
                  disabled={!ready || !target}
                  onClick={() => void run(preview)}
                >
                  Review posting totals
                </button>
              ))}
          </>
        )}
      </fieldset>
      <p role="status">{busy ? 'Processing…' : message}</p>
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
