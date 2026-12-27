'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  type AccountDto,
  type CategoryDto,
  CategoryKind,
  CreateTransactionSchema,
  type CurrencyCode,
  type TransactionDto,
  TransactionType,
} from '@spendwise/shared';
import { X } from 'lucide-react';
import { ApiClientError, apiFetch, getStoredUser } from '@/lib/api-client';

interface QuickAddModalProps {
  open: boolean;
  onClose: () => void;
}

const ENTRY_TYPES = [
  { value: TransactionType.EXPENSE, label: 'Expense' },
  { value: TransactionType.INCOME, label: 'Income' },
  { value: TransactionType.TRANSFER, label: 'Transfer' },
  { value: TransactionType.CREDIT_CARD_PAYMENT, label: 'Pay Card' },
] as const;

export function QuickAddModal({ open, onClose }: QuickAddModalProps): React.ReactElement | null {
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [signedIn, setSignedIn] = useState(false);

  const [transactionType, setTransactionType] = useState<TransactionType>(TransactionType.EXPENSE);
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [counterpartyAccountId, setCounterpartyAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [merchantRaw, setMerchantRaw] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const pendingSubmissionRef = useRef<{
    signature: string;
    key: string;
    occurredAt: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    const user = getStoredUser();
    if (!user) {
      setSignedIn(false);
      return;
    }
    setSignedIn(true);
    setError(null);

    void Promise.all([apiFetch<AccountDto[]>('/accounts'), apiFetch<CategoryDto[]>('/categories')])
      .then(([accs, cats]) => {
        setAccounts(accs);
        setCategories(cats);
        if (accs.length > 0 && !accountId) {
          setAccountId(accs[0]!.id);
        }
      })
      .catch((err) => {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load accounts');
      });
  }, [open, accountId]);

  if (!open) {
    return null;
  }

  const requiresCounterparty =
    transactionType === TransactionType.TRANSFER ||
    transactionType === TransactionType.CREDIT_CARD_PAYMENT;

  const filteredCategories = categories.filter((c) =>
    transactionType === TransactionType.INCOME
      ? c.kind === CategoryKind.INCOME
      : c.kind === CategoryKind.EXPENSE,
  );

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);

    const selectedAccount = accounts.find((a) => a.id === accountId);
    const currency = ((selectedAccount?.currency ?? 'INR') as CurrencyCode) || 'INR';

    const signature = JSON.stringify({
      accountId,
      counterpartyAccountId: requiresCounterparty ? counterpartyAccountId || undefined : undefined,
      transactionType,
      amount,
      currency,
      categoryId: !requiresCounterparty && categoryId ? categoryId : undefined,
      merchantRaw: merchantRaw || undefined,
      notes: notes || undefined,
    });
    if (!pendingSubmissionRef.current || pendingSubmissionRef.current.signature !== signature) {
      pendingSubmissionRef.current = {
        signature,
        key:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        occurredAt: new Date().toISOString(),
      };
    }

    const parsed = CreateTransactionSchema.safeParse({
      accountId,
      counterpartyAccountId: requiresCounterparty ? counterpartyAccountId || undefined : undefined,
      transactionType,
      amount,
      currency,
      occurredAt: pendingSubmissionRef.current.occurredAt,
      categoryId: !requiresCounterparty && categoryId ? categoryId : undefined,
      merchantRaw: merchantRaw || undefined,
      notes: notes || undefined,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the entry fields');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch<TransactionDto>('/transactions', {
        method: 'POST',
        idempotencyKey: pendingSubmissionRef.current.key,
        body: JSON.stringify(parsed.data),
      });

      pendingSubmissionRef.current = null;
      window.dispatchEvent(new Event('spendwise-ledger-changed'));
      setAmount('');
      setMerchantRaw('');
      setNotes('');
      setCounterpartyAccountId('');
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save transaction');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-title"
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50 p-0 md:p-4"
    >
      <div className="w-full md:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl md:rounded-2xl bg-[var(--surface-card)] border border-[var(--surface-border)] p-5 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <h2 id="quick-add-title" className="text-base font-semibold">
            Quick Add Entry
          </h2>
          <button
            type="button"
            aria-label="Close quick add dialog"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!signedIn ? (
          <div className="space-y-3">
            <p className="text-sm text-[var(--text-muted)]">
              Sign in to record expenses, income, transfers, or credit-card bill settlements.
            </p>
            <Link
              href="/login"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Sign in
            </Link>
          </div>
        ) : accounts.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-[var(--text-muted)]">
              Add at least one account first before recording a transaction.
            </p>
            <Link
              href="/accounts"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Go to Accounts
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-4 gap-1.5">
              {ENTRY_TYPES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setTransactionType(item.value)}
                  className={`min-h-[40px] rounded-xl px-2 py-1.5 text-xs font-semibold border transition-colors cursor-pointer ${
                    transactionType === item.value
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'border-[var(--surface-border)] text-[var(--text-muted)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="qa-amount" className="block text-xs font-medium mb-1">
                Amount
              </label>
              <input
                id="qa-amount"
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-base font-mono font-semibold"
              />
            </div>

            <div>
              <label htmlFor="qa-account" className="block text-xs font-medium mb-1">
                {requiresCounterparty ? 'From Account' : 'Account'}
              </label>
              <select
                id="qa-account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.currency} {acc.currentBalance})
                  </option>
                ))}
              </select>
            </div>

            {requiresCounterparty ? (
              <div>
                <label htmlFor="qa-counterparty" className="block text-xs font-medium mb-1">
                  {transactionType === TransactionType.CREDIT_CARD_PAYMENT
                    ? 'Credit Card to Settle'
                    : 'To Account'}
                </label>
                <select
                  id="qa-counterparty"
                  required
                  value={counterpartyAccountId}
                  onChange={(e) => setCounterpartyAccountId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
                >
                  <option value="">Select destination account</option>
                  {accounts
                    .filter((a) => a.id !== accountId)
                    .map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.currency} {acc.currentBalance})
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="qa-category" className="block text-xs font-medium mb-1">
                  Category
                </label>
                <select
                  id="qa-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
                >
                  <option value="">Uncategorized</option>
                  {filteredCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="qa-merchant" className="block text-xs font-medium mb-1">
                Merchant / Note (Optional)
              </label>
              <input
                id="qa-merchant"
                value={merchantRaw}
                onChange={(e) => setMerchantRaw(e.target.value)}
                placeholder="e.g. Blue Tokai, Rent, Card Autopay"
                className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold text-sm px-4 py-2.5 cursor-pointer"
            >
              {submitting ? 'Saving...' : 'Save Entry'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
