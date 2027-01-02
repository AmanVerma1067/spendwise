'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  type AccountDto,
  CreateRecurringRuleSchema,
  type CreditHealthDto,
  type CurrencyCode,
  RecurringCadence,
  type RecurringRuleDto,
  TransactionType,
} from '@spendwise/shared';
import { DocumentVaultPanel } from '@/components/DocumentVaultPanel';
import { HygieneTab, IndiaTaxTab, SalaryTab } from '@/components/PlanningExtras';
import { ApiClientError, apiFetch, getStoredUser, isPilot } from '@/lib/api-client';

type PlanningTab = 'credit' | 'salary' | 'tax' | 'hygiene' | 'vault';

export default function PlanningPage(): React.ReactElement {
  const [activeTab, setActiveTab] = useState<PlanningTab>('credit');
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creditHealth, setCreditHealth] = useState<CreditHealthDto | null>(null);
  const [rules, setRules] = useState<RecurringRuleDto[]>([]);
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Add recurring rule form
  const [title, setTitle] = useState('');
  const [accountId, setAccountId] = useState('');
  const [transactionType, setTransactionType] = useState<TransactionType>(TransactionType.EXPENSE);
  const [amount, setAmount] = useState('');
  const [cadence, setCadence] = useState<RecurringCadence>(RecurringCadence.MONTHLY);
  const [nextDueDate, setNextDueDate] = useState('');
  const [isEmi, setIsEmi] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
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
      const [ch, list, accs] = await Promise.all([
        apiFetch<CreditHealthDto>('/credit/health'),
        apiFetch<RecurringRuleDto[]>('/recurring'),
        apiFetch<AccountDto[]>('/accounts'),
      ]);
      setCreditHealth(ch);
      setRules(list);
      setAccounts(accs);
      if (accs.length > 0 && !accountId) {
        setAccountId(accs[0]!.id);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load planning data');
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateRule(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const acc = accounts.find((a) => a.id === accountId);
    const currency = ((acc?.currency ?? 'INR') as CurrencyCode) || 'INR';

    const parsed = CreateRecurringRuleSchema.safeParse({
      accountId,
      title,
      transactionType,
      amount,
      currency,
      cadence,
      nextDueAt: new Date(`${nextDueDate}T09:00:00.000Z`).toISOString(),
      isEmi,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid recurring rule fields');
      return;
    }

    setSaving(true);
    try {
      await apiFetch<RecurringRuleDto>('/recurring', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setTitle('');
      setAmount('');
      setNextDueDate('');
      setIsEmi(false);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save recurring rule');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRule(id: string): Promise<void> {
    try {
      await apiFetch(`/recurring/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to remove rule');
    }
  }

  if (!loading && !signedIn) {
    return (
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
        <h1 className="text-xl font-bold tracking-tight">Credit Hygiene & Financial Planning</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Sign in to monitor credit utilization, EMI ceilings, and upcoming recurring bills.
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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Credit Hygiene, Salary, Tax & Protection
        </h1>
        <p className="text-sm text-[var(--text-muted)]">
          Monitors &lt;30% card utilization, EMI affordability, India Tax 2026–27 estimates, and
          nominee hygiene.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'credit', label: 'Credit & EMIs' },
            { id: 'salary', label: 'Salary & Bonuses' },
            { id: 'tax', label: 'India Tax 2026-27' },
            { id: 'hygiene', label: 'Protection & Nominees' },
            { id: 'vault', label: 'Document Vault' },
          ] as const
        )
          .filter((tab) => !isPilot || tab.id !== 'vault')
          .map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-semibold border cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'border-[var(--surface-border)] text-[var(--text-muted)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
      </div>

      {activeTab === 'salary' && <SalaryTab />}
      {activeTab === 'tax' && <IndiaTaxTab />}
      {activeTab === 'hygiene' && <HygieneTab />}
      {!isPilot && activeTab === 'vault' && <DocumentVaultPanel />}

      {activeTab === 'credit' && error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* Credit & EMI Health */}
      {activeTab === 'credit' && creditHealth && (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">EMI Ceiling Guardrail</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  creditHealth.emiCeilingAlert
                    ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {creditHealth.emiRatioPct}% / {creditHealth.emiCeilingPct}% max
              </span>
            </div>
            <p className="mt-2 text-lg font-bold font-mono">
              {creditHealth.currency} {creditHealth.monthlyEmiTotal} / month
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Trailing 30d income: {creditHealth.currency} {creditHealth.monthlyGuaranteedIncome}
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
            <h2 className="text-base font-semibold">Credit Card Utilization</h2>
            {creditHealth.cards.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--text-muted)]">No credit cards added yet.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {creditHealth.cards.map((card) => (
                  <li
                    key={card.accountId}
                    className="rounded-xl border border-[var(--surface-border)] p-3 text-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{card.name}</span>
                      <span
                        className={`font-mono text-xs font-semibold ${
                          card.utilizationAlert
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-teal-700 dark:text-teal-400'
                        }`}
                      >
                        {card.utilizationPct !== null ? `${card.utilizationPct}% used` : 'No limit'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-mono text-[var(--text-muted)]">
                      Due: {card.currency} {card.currentLiability}
                      {card.creditLimit ? ` / Limit ${card.creditLimit}` : ''}
                    </p>
                    {card.minimumDueWarning && (
                      <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                        {card.minimumDueWarning}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* Recurring Bills & EMIs */}
      {activeTab === 'credit' && (
        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
          <h2 className="text-base font-semibold">Recurring Bills, Subscriptions & EMIs</h2>

          <form
            onSubmit={handleCreateRule}
            className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (e.g. Rent, Fiber, Loan EMI)"
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
            />
            <select
              aria-label="Account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Entry type"
              value={transactionType}
              onChange={(e) => setTransactionType(e.target.value as TransactionType)}
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
            >
              <option value={TransactionType.EXPENSE}>Expense / Bill</option>
              <option value={TransactionType.INCOME}>Recurring Income</option>
            </select>
            <input
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Amount (e.g. 1200.00)"
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
            <select
              aria-label="Cadence"
              value={cadence}
              onChange={(e) => setCadence(e.target.value as RecurringCadence)}
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
            >
              <option value={RecurringCadence.MONTHLY}>Monthly</option>
              <option value={RecurringCadence.QUARTERLY}>Quarterly</option>
              <option value={RecurringCadence.YEARLY}>Yearly</option>
            </select>
            <input
              required
              type="date"
              aria-label="Next due date"
              value={nextDueDate}
              onChange={(e) => setNextDueDate(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
            />

            <label className="flex items-center gap-2 text-sm cursor-pointer sm:col-span-2">
              <input type="checkbox" checked={isEmi} onChange={(e) => setIsEmi(e.target.checked)} />
              <span>Count as EMI toward EMI ceiling</span>
            </label>

            <button
              type="submit"
              disabled={saving || accounts.length === 0}
              className="min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 cursor-pointer"
            >
              {saving ? 'Adding...' : 'Add Schedule'}
            </button>
          </form>

          {rules.length > 0 && (
            <ul className="mt-5 divide-y divide-[var(--surface-border)] text-sm">
              {rules.map((r) => (
                <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {r.title}{' '}
                      {r.isEmi && (
                        <span className="ml-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                          EMI
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {r.cadence} · Next due: {new Date(r.nextDueAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-semibold">
                      {r.currency} {r.amount}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(r.id)}
                      className="text-xs text-rose-600 dark:text-rose-400 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
