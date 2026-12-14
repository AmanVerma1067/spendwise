'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  type BucketDto,
  BucketType,
  CreateBucketSchema,
  type SipProjectionDto,
  SipProjectionRequestSchema,
  type StrategyOverviewDto,
} from '@spendwise/shared';
import { ApiClientError, apiFetch, getStoredUser } from '@/lib/api-client';

export default function BucketsPage(): React.ReactElement {
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<StrategyOverviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  // New goal form
  const [goalType, setGoalType] = useState<BucketType>(BucketType.NEAR_TERM_GOALS);
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalDate, setGoalDate] = useState('');
  const [savingGoal, setSavingGoal] = useState(false);

  // Step-Up SIP & Rule of 72 calculator
  const [monthlySip, setMonthlySip] = useState('5000.00');
  const [annualStepUpPct, setAnnualStepUpPct] = useState('10');
  const [annualReturnPct, setAnnualReturnPct] = useState('12');
  const [years, setYears] = useState('10');
  const [projection, setProjection] = useState<SipProjectionDto | null>(null);

  const loadOverview = useCallback(async () => {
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
      const data = await apiFetch<StrategyOverviewDto>('/strategy/overview');
      setOverview(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load 3-Bucket overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleAddGoal(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const parsed = CreateBucketSchema.safeParse({
      bucketType: goalType,
      name: goalName,
      targetAmount: goalTarget,
      targetDate: goalDate || undefined,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid goal fields');
      return;
    }

    setSavingGoal(true);
    try {
      await apiFetch<BucketDto>('/strategy/buckets', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setGoalName('');
      setGoalTarget('');
      setGoalDate('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to add bucket goal');
    } finally {
      setSavingGoal(false);
    }
  }

  async function handleCalculateSip(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const parsed = SipProjectionRequestSchema.safeParse({
      monthlySip,
      annualStepUpPct: Number(annualStepUpPct),
      annualReturnPct: Number(annualReturnPct),
      years: Number(years),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid SIP parameters');
      return;
    }
    try {
      const res = await apiFetch<SipProjectionDto>('/strategy/calculators/sip', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setProjection(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to compute SIP');
    }
  }

  if (!loading && !signedIn) {
    return (
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
        <h1 className="text-xl font-bold tracking-tight">3-Bucket Wealth Architecture</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Sign in to track your Emergency Shield, Near-Term Goals, and Long-Term Index SIPs.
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

  const bp = overview?.bucketProgress;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">3-Bucket Wealth Architecture</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Mode: <span className="font-mono">{overview?.lifeStageMode ?? '...'}</span>
          </p>
        </div>
        <Link
          href="/settings"
          className="inline-flex min-h-[44px] items-center rounded-xl border border-[var(--surface-border)] px-4 py-2 text-sm font-semibold"
        >
          Configure Strategy
        </Link>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {bp?.autoSweep.warning && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
          {bp.autoSweep.warning}
        </div>
      )}

      {overview?.lifestyleInflationAlert.triggered && overview.lifestyleInflationAlert.message && (
        <div className="rounded-xl border border-teal-300 bg-teal-50 px-4 py-3 text-sm text-teal-900 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-300">
          {overview.lifestyleInflationAlert.message}
        </div>
      )}

      {bp && (
        <div className="grid gap-4 md:grid-cols-3">
          <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Bucket 1 · Emergency Shield</h2>
              <span className="rounded-full bg-teal-700/10 px-2 py-0.5 text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                {bp.bucket1Status}
              </span>
            </div>
            <p className="mt-2 text-xl font-bold font-mono">
              {overview.currency} {bp.bucket1Current}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Target: {overview.currency} {bp.bucket1Target} ({bp.bucket1CoveragePct}%)
            </p>
            <div className="mt-3 h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-teal-600 rounded-full"
                style={{ width: `${Math.min(100, bp.bucket1CoveragePct)}%` }}
              />
            </div>
            <p className="mt-2 text-xs font-mono text-[var(--text-muted)]">
              {bp.recommendedAction}
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
            <h2 className="text-sm font-semibold">Bucket 2 · Near-Term Goals</h2>
            <p className="mt-2 text-xl font-bold font-mono">
              {overview.currency} {bp.bucket2Total}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              FDs & Short-Term Debt Funds (6m – 3y horizon)
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
            <h2 className="text-sm font-semibold">Bucket 3 · Long-Term Wealth</h2>
            <p className="mt-2 text-xl font-bold font-mono">
              {overview.currency} {bp.bucket3Total}
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Direct Index Funds & EPF (5–10+ year horizon)
            </p>
          </section>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {/* Step-Up SIP & Rule of 72 Calculator */}
        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
          <h2 className="text-base font-semibold">Step-Up SIP & Rule of 72 Calculator</h2>
          <form onSubmit={handleCalculateSip} className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sip-monthly" className="block text-xs font-medium mb-1">
                  Monthly SIP
                </label>
                <input
                  id="sip-monthly"
                  value={monthlySip}
                  onChange={(e) => setMonthlySip(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="sip-stepup" className="block text-xs font-medium mb-1">
                  Annual Step-Up (%)
                </label>
                <input
                  id="sip-stepup"
                  type="number"
                  value={annualStepUpPct}
                  onChange={(e) => setAnnualStepUpPct(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="sip-return" className="block text-xs font-medium mb-1">
                  Expected Return (%)
                </label>
                <input
                  id="sip-return"
                  type="number"
                  value={annualReturnPct}
                  onChange={(e) => setAnnualReturnPct(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="sip-years" className="block text-xs font-medium mb-1">
                  Horizon (Years)
                </label>
                <input
                  id="sip-years"
                  type="number"
                  value={years}
                  onChange={(e) => setYears(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold px-4 py-2 cursor-pointer"
            >
              Calculate Projection
            </button>
          </form>

          {projection && (
            <dl className="mt-4 space-y-1.5 border-t border-[var(--surface-border)] pt-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Total Invested</dt>
                <dd className="font-mono font-semibold">{projection.totalInvested}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Projected Corpus</dt>
                <dd className="font-mono font-bold text-teal-700 dark:text-teal-400">
                  {projection.projectedValue}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Rule of 72 Doubling</dt>
                <dd className="font-mono">{projection.ruleOf72Years} years</dd>
              </div>
            </dl>
          )}
        </section>

        {/* Bucket 2 / 3 Goal Creator */}
        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5">
          <h2 className="text-base font-semibold">Bucket Goals</h2>
          <form onSubmit={handleAddGoal} className="mt-4 space-y-3">
            <select
              aria-label="Bucket type"
              value={goalType}
              onChange={(e) => setGoalType(e.target.value as BucketType)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
            >
              <option value={BucketType.NEAR_TERM_GOALS}>Bucket 2 — Near-Term Goal</option>
              <option value={BucketType.LONG_TERM_WEALTH}>Bucket 3 — Long-Term Goal</option>
            </select>
            <input
              required
              value={goalName}
              onChange={(e) => setGoalName(e.target.value)}
              placeholder="Goal name (e.g. Laptop Upgrade, Index Corpus)"
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                required
                value={goalTarget}
                onChange={(e) => setGoalTarget(e.target.value)}
                placeholder="Target amount"
                className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
              />
              <input
                type="date"
                value={goalDate}
                onChange={(e) => setGoalDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={savingGoal}
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] px-4 py-2 text-sm font-semibold cursor-pointer"
            >
              {savingGoal ? 'Adding...' : 'Add Goal'}
            </button>
          </form>

          {bp && bp.buckets.length > 0 && (
            <ul className="mt-4 divide-y divide-[var(--surface-border)] text-sm">
              {bp.buckets.map((b) => (
                <li key={b.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">{b.name}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {b.bucketType}
                      {b.targetDate ? ` · ${b.targetDate}` : ''}
                    </p>
                  </div>
                  <span className="font-mono font-semibold">
                    {overview?.currency} {b.targetAmount}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
