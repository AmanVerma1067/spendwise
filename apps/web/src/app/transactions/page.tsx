'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  type AccountDto,
  type CategoryDto,
  type CursorPage,
  type TransactionDto,
  TransactionType,
} from '@spendwise/shared';
import { StatementImport } from '@/components/StatementImport';
import { CsvImportPanel } from '@/components/CsvImportPanel';
import { ApiClientError, apiFetch, getStoredUser, isPilot } from '@/lib/api-client';

function getTypeBadge(type: string): { label: string; className: string } {
  switch (type) {
    case TransactionType.INCOME:
      return {
        label: 'Income',
        className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
      };
    case TransactionType.TRANSFER:
      return {
        label: 'Transfer · Excluded',
        className: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
      };
    case TransactionType.CREDIT_CARD_PAYMENT:
      return {
        label: 'Card Settlement · Excluded',
        className: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-400',
      };
    case TransactionType.EXPENSE:
    default:
      return {
        label: 'Expense',
        className: 'bg-rose-500/10 text-rose-700 dark:text-rose-400',
      };
  }
}

export default function TransactionsPage(): React.ReactElement {
  const [items, setItems] = useState<TransactionDto[]>([]);
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const [accountFilter, setAccountFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountNames = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc.name])),
    [accounts],
  );
  const categoryNames = useMemo(
    () => new Map(categories.map((cat) => [cat.id, cat.name])),
    [categories],
  );

  const fetchPage = useCallback(
    async (cursor?: string) => {
      const params = new URLSearchParams({ limit: '25' });
      if (accountFilter) params.set('accountId', accountFilter);
      if (typeFilter) params.set('transactionType', typeFilter);
      if (cursor) params.set('cursor', cursor);

      const page = await apiFetch<CursorPage<TransactionDto>>(`/transactions?${params.toString()}`);
      return page;
    },
    [accountFilter, typeFilter],
  );

  const loadInitial = useCallback(async () => {
    const user = getStoredUser();
    if (!user) {
      setSignedIn(false);
      setLoading(false);
      return;
    }
    setSignedIn(true);
    setLoading(true);
    setError(null);
    try {
      const [page, accs, cats] = await Promise.all([
        fetchPage(),
        apiFetch<AccountDto[]>('/accounts'),
        apiFetch<CategoryDto[]>('/categories'),
      ]);
      setItems(page.items);
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
      setAccounts(accs);
      setCategories(cats);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load transactions');
    } finally {
      setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    void loadInitial();
    const onChange = (): void => {
      void loadInitial();
    };
    window.addEventListener('spendwise-ledger-changed', onChange);
    return () => window.removeEventListener('spendwise-ledger-changed', onChange);
  }, [loadInitial]);

  async function handleLoadMore(): Promise<void> {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchPage(nextCursor);
      setItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load more');
    } finally {
      setLoadingMore(false);
    }
  }

  if (!loading && !signedIn) {
    return (
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
        <h1 className="text-xl font-bold tracking-tight">Ledger & Transactions</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Sign in to view your cross-device synchronized transaction timeline.
        </p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
        >
          Sign in
        </Link>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Ledger & Transactions</h1>
        <Link
          href="/merchants"
          className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--accent)]"
        >
          Manage merchants →
        </Link>
        <p className="text-sm text-[var(--text-muted)]">
          Internal transfers and credit-card settlements are clearly tagged and never inflate
          monthly spend.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <select
          aria-label="Filter by account"
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
        >
          <option value="">All accounts</option>
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by transaction type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
        >
          <option value="">All entry types</option>
          <option value={TransactionType.EXPENSE}>Expense</option>
          <option value={TransactionType.INCOME}>Income</option>
          <option value={TransactionType.TRANSFER}>Internal Transfer</option>
          <option value={TransactionType.CREDIT_CARD_PAYMENT}>Credit Card Settlement</option>
        </select>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4 md:p-5">
        {loading ? (
          <p className="text-sm text-[var(--text-muted)]">Loading ledger...</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">
            No transactions recorded yet. Tap the + button to log your first entry.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--surface-border)]">
            {items.map((tx) => {
              const badge = getTypeBadge(tx.transactionType);
              const primaryName = accountNames.get(tx.accountId) ?? 'Account';
              const counterpartyName = tx.counterpartyAccountId
                ? (accountNames.get(tx.counterpartyAccountId) ?? 'Destination')
                : null;
              const categoryName = tx.categoryId ? categoryNames.get(tx.categoryId) : null;

              return (
                <li
                  key={tx.id}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium truncate">
                        {tx.merchantRaw ||
                          categoryName ||
                          (counterpartyName
                            ? `${primaryName} -> ${counterpartyName}`
                            : primaryName)}
                      </p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                      {counterpartyName ? `${primaryName} → ${counterpartyName}` : primaryName}
                      {categoryName ? ` · ${categoryName}` : ''}
                      {' · '}
                      {new Date(tx.occurredAt).toLocaleDateString()}
                    </p>
                  </div>

                  <p className="text-sm font-semibold font-mono">
                    {tx.transactionType === TransactionType.INCOME ? '+' : ''}
                    {tx.currency} {tx.amount}
                  </p>
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] px-5 py-2 text-sm font-medium cursor-pointer"
            >
              {loadingMore ? 'Loading...' : 'Load more'}
            </button>
          </div>
        )}
      </section>

      {!isPilot && accounts.length > 0 && (
        <>
          <StatementImport accounts={accounts} />
          <details>
            <summary className="cursor-pointer text-sm">Legacy CSV preview</summary>
            <CsvImportPanel accounts={accounts} />
          </details>
        </>
      )}
    </div>
  );
}
