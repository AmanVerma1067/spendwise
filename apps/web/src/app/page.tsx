'use client';

import { Assistant } from '@/components/Assistant';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  type AccountSummaryDto,
  type MonthlySummaryDto,
  type SafeToSpendDto,
  type UpcomingObligationsDto,
} from '@spendwise/shared';
import { ApiClientError, apiFetch, getStoredUser, isPilot } from '@/lib/api-client';

const FIVE_QUESTIONS = [
  {
    title: '1. Liquid vs. Locked vs. Invested',
    value: 'Accounts & Wall View',
    detail: 'Separates liquid cash from FD-backed card collateral and long-term funds.',
  },
  {
    title: '2. Monthly Earned vs. Spent',
    value: 'Deterministic Ledger',
    detail: 'Excludes internal transfers and credit-card bill settlements from totals.',
  },
  {
    title: '3. Where Money Is Going',
    value: 'Categories & MDM',
    detail: 'Canonical merchant grouping and survival-baseline vs. discretionary split.',
  },
  {
    title: '4. Upcoming Obligations',
    value: 'Bills & <30% Card Guard',
    detail: 'Tracks total due vs. minimum due and recurring EMIs/subscriptions.',
  },
  {
    title: '5. 3-Bucket Wealth Progress',
    value: 'Shield -> Goals -> Index',
    detail: 'Configurable targets aligned to your active Life-Stage Mode.',
  },
] as const;

export default function HomePage(): React.ReactElement {
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [safeToSpend, setSafeToSpend] = useState<SafeToSpendDto | null>(null);
  const [monthly, setMonthly] = useState<MonthlySummaryDto | null>(null);
  const [accountSummary, setAccountSummary] = useState<AccountSummaryDto | null>(null);
  const [upcoming, setUpcoming] = useState<UpcomingObligationsDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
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
      const [sts, ms, accSum, upc] = await Promise.all([
        apiFetch<SafeToSpendDto>('/analytics/safe-to-spend'),
        apiFetch<MonthlySummaryDto>('/analytics/monthly-summary'),
        apiFetch<AccountSummaryDto>('/accounts/summary'),
        apiFetch<UpcomingObligationsDto>('/recurring/upcoming'),
      ]);
      setSafeToSpend(sts);
      setMonthly(ms);
      setAccountSummary(accSum);
      setUpcoming(upc);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    const refresh = (): void => {
      void loadDashboard();
    };
    window.addEventListener('spendwise-ledger-changed', refresh);
    window.addEventListener('spendwise-auth-changed', refresh);
    return () => {
      window.removeEventListener('spendwise-ledger-changed', refresh);
      window.removeEventListener('spendwise-auth-changed', refresh);
    };
  }, [loadDashboard]);

  if (!loading && !signedIn) {
    return (
      <div className="space-y-6">
        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 md:p-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Personal Finance OS
          </p>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight mt-1">
            SpendWise — Cross-Device Synced Ledger
          </h1>
          <p className="mt-2 text-sm text-[var(--text-muted)] max-w-2xl">
            Track your liquid cash, credit-card settlements, monthly cashflow, and 3-Bucket progress
            from any mobile or desktop browser.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href="/register"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-teal-700 hover:bg-teal-800 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Create account
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--surface-border)] px-4 py-2.5 text-sm font-semibold"
            >
              Sign in
            </Link>
          </div>
        </section>

        <section
          aria-label="Core financial questions"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {FIVE_QUESTIONS.map((item) => (
            <article
              key={item.title}
              className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5"
            >
              <p className="text-xs font-medium text-[var(--text-muted)]">{item.title}</p>
              <p className="mt-1.5 text-lg font-semibold tracking-tight">{item.value}</p>
              <p className="mt-2 text-sm text-[var(--text-muted)]">{item.detail}</p>
            </article>
          ))}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {!isPilot && signedIn && <Assistant />}
      {/* Daily Safe-to-Spend Hero */}
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
              Daily Safe-to-Spend
            </p>
            <h1 className="mt-1 text-3xl font-bold font-mono tracking-tight">
              {loading
                ? 'Loading...'
                : `${safeToSpend?.currency ?? 'INR'} ${safeToSpend?.dailySafeToSpend ?? '0.00'}`}
            </h1>
            {safeToSpend && (
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Based on {safeToSpend.currency} {safeToSpend.liquidCheckingBalance} in Income/Bills
                across {safeToSpend.remainingDaysInMonth} remaining days this month
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/accounts"
              className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--surface-border)] px-3 py-2 text-xs font-semibold"
            >
              Accounts
            </Link>
            <Link
              href="/transactions"
              className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--surface-border)] px-3 py-2 text-xs font-semibold"
            >
              View Ledger
            </Link>
          </div>
        </div>

        {accountSummary && (
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[var(--surface-border)]">
            <div>
              <p className="text-[11px] text-[var(--text-muted)]">Liquid Cash</p>
              <p className="text-sm font-semibold font-mono">
                {accountSummary.currency} {accountSummary.liquidCash}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-muted)]">Emergency Shield</p>
              <p className="text-sm font-semibold font-mono">
                {accountSummary.currency} {accountSummary.emergencyShieldCash}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-muted)]">Locked Collateral</p>
              <p className="text-sm font-semibold font-mono">
                {accountSummary.currency} {accountSummary.lockedCollateral}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-muted)]">Credit Liability</p>
              <p className="text-sm font-semibold font-mono text-amber-600 dark:text-amber-400">
                {accountSummary.currency} {accountSummary.creditLiability}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Monthly Cashflow & Category Breakdown */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">
              Monthly Cashflow {monthly ? `(${monthly.month})` : ''}
            </h2>
            {monthly && (
              <span className="rounded-full bg-teal-700/10 px-2.5 py-0.5 text-xs font-medium text-teal-700 dark:text-teal-400">
                Savings {monthly.savingsRatePct}%
              </span>
            )}
          </div>

          {monthly ? (
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-[var(--text-muted)]">Income</dt>
                <dd className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                  +{monthly.currency} {monthly.totalIncome}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[var(--text-muted)]">Spend (Excl. Transfers & Card Bills)</dt>
                <dd className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                  -{monthly.currency} {monthly.totalExpense}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--surface-border)] pt-3">
                <dt className="font-medium">Net Savings</dt>
                <dd className="font-mono font-bold">
                  {monthly.currency} {monthly.netSavings}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-3 text-sm text-[var(--text-muted)]">Loading cashflow...</p>
          )}
        </section>

        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
          <h2 className="text-base font-semibold">Where Money Is Going</h2>
          {monthly && monthly.categories.length > 0 ? (
            <ul className="mt-4 space-y-3">
              {monthly.categories.slice(0, 6).map((cat) => (
                <li key={cat.categoryId ?? cat.categoryName} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="truncate font-medium">{cat.categoryName}</span>
                    <span className="font-mono text-xs">
                      {monthly.currency} {cat.spent}
                      {cat.utilizationPct !== null ? ` (${cat.utilizationPct}%)` : ''}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        cat.utilizationPct !== null && cat.utilizationPct > 100
                          ? 'bg-rose-600'
                          : 'bg-teal-600'
                      }`}
                      style={{
                        width: `${Math.min(100, cat.utilizationPct ?? 40)}%`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-[var(--text-muted)]">
              No expenses recorded this month yet.
            </p>
          )}
        </section>
      </div>

      {upcoming && (
        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Upcoming Obligations (Next 30 Days)</h2>
            <Link
              href="/planning"
              className="text-xs font-semibold text-teal-700 dark:text-teal-400"
            >
              Manage schedules
            </Link>
          </div>
          {upcoming.items.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              No upcoming recurring bills or EMIs in the next 30 days.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--surface-border)] text-sm">
              {upcoming.items.slice(0, 5).map((item) => (
                <li key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{item.title}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      Due {new Date(item.nextDueAt).toLocaleDateString()}
                    </p>
                  </div>
                  <span className="font-mono font-semibold">
                    {item.currency} {item.amount}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
