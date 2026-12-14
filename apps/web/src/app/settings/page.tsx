'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  type CurrencyCode,
  LifeStageMode,
  type StrategyOverviewDto,
  StrategyProfileSchema,
  SUPPORTED_CURRENCY_CODES,
} from '@spendwise/shared';
import { ApiClientError, apiFetch, getStoredUser } from '@/lib/api-client';

const MODE_LABELS: Record<LifeStageMode, string> = {
  [LifeStageMode.TIGHT_MARGIN_INTERN]: 'Tight-Margin / Intern (100% Liquidity First)',
  [LifeStageMode.STABILIZING_EARLY_CAREER]: 'Stabilizing Early Career (Shield + Credit Hygiene)',
  [LifeStageMode.FULL_TIME_WEALTH_BUILDING]: 'Full-Time Wealth Building (Automated Bucket Scaling)',
};

export default function SettingsPage(): React.ReactElement {
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [lifeStageMode, setLifeStageMode] = useState<LifeStageMode>(
    LifeStageMode.STABILIZING_EARLY_CAREER,
  );
  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [monthlySurvivalBaseline, setMonthlySurvivalBaseline] = useState('20000.00');
  const [emergencyTargetMonths, setEmergencyTargetMonths] = useState('6');
  const [emiCeilingPct, setEmiCeilingPct] = useState('30');
  const [creditUtilizationAlertPct, setCreditUtilizationAlertPct] = useState('30');
  const [autoSweepMinThreshold, setAutoSweepMinThreshold] = useState('');
  const [peLowBand, setPeLowBand] = useState('19');
  const [peHighBand, setPeHighBand] = useState('25');

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const user = getStoredUser();
    if (!user) {
      setSignedIn(false);
      setLoading(false);
      return;
    }
    setSignedIn(true);
    setCurrency((user.defaultCurrency as CurrencyCode) || 'INR');

    void apiFetch<StrategyOverviewDto>('/strategy/overview')
      .then((overview) => {
        if (overview.profileConfigured) {
          setLifeStageMode(overview.lifeStageMode as LifeStageMode);
          setCurrency((overview.currency as CurrencyCode) || 'INR');
          setMonthlySurvivalBaseline(overview.monthlySurvivalBaseline);
          setEmergencyTargetMonths(String(overview.emergencyTargetMonths));
          setEmiCeilingPct(String(overview.emiCeilingPct));
          setCreditUtilizationAlertPct(String(overview.creditUtilizationAlertPct));
          setAutoSweepMinThreshold(overview.bucketProgress.autoSweep.minThreshold ?? '');
          if (overview.valuationGauge.lowBand !== null) {
            setPeLowBand(String(overview.valuationGauge.lowBand));
          }
          if (overview.valuationGauge.highBand !== null) {
            setPeHighBand(String(overview.valuationGauge.highBand));
          }
        }
      })
      .catch((err) => {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load strategy profile');
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setStatusMessage(null);

    const parsed = StrategyProfileSchema.safeParse({
      lifeStageMode,
      currency,
      monthlySurvivalBaseline,
      emergencyTargetMonths: Number(emergencyTargetMonths),
      emiCeilingPct: Number(emiCeilingPct),
      creditUtilizationAlertPct: Number(creditUtilizationAlertPct),
      autoSweepMinThreshold: autoSweepMinThreshold || undefined,
      peLowBand: peLowBand ? Number(peLowBand) : undefined,
      peHighBand: peHighBand ? Number(peHighBand) : undefined,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check strategy fields');
      return;
    }

    setSaving(true);
    try {
      await apiFetch<StrategyOverviewDto>('/strategy/profile', {
        method: 'PUT',
        body: JSON.stringify(parsed.data),
      });
      setStatusMessage('Strategy profile saved and synced.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save strategy profile');
    } finally {
      setSaving(false);
    }
  }

  if (!loading && !signedIn) {
    return (
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
        <h1 className="text-xl font-bold tracking-tight">Strategy Mode & Account Settings</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Sign in to configure your Life-Stage Mode, survival baseline, and 3-Bucket targets.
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
    <div className="max-w-2xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Strategy Mode & Guardrails</h1>
        <p className="text-sm text-[var(--text-muted)]">
          All targets are personalized to your baseline—zero hardcoded salaries or rents.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {statusMessage && (
        <div className="rounded-xl border border-teal-300 bg-teal-50 px-4 py-3 text-sm text-teal-800 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-300">
          {statusMessage}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 md:p-6 space-y-4"
      >
        <div>
          <label htmlFor="strat-mode" className="block text-sm font-medium mb-1.5">
            Active Life-Stage Mode
          </label>
          <select
            id="strat-mode"
            value={lifeStageMode}
            onChange={(e) => setLifeStageMode(e.target.value as LifeStageMode)}
            className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
          >
            {Object.values(LifeStageMode).map((mode) => (
              <option key={mode} value={mode}>
                {MODE_LABELS[mode]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="strat-baseline" className="block text-sm font-medium mb-1.5">
              Monthly Survival Baseline
            </label>
            <input
              id="strat-baseline"
              required
              value={monthlySurvivalBaseline}
              onChange={(e) => setMonthlySurvivalBaseline(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="strat-currency" className="block text-sm font-medium mb-1.5">
              Strategy Currency
            </label>
            <select
              id="strat-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
            >
              {SUPPORTED_CURRENCY_CODES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="strat-months" className="block text-xs font-medium mb-1">
              Bucket 1 Target (Months)
            </label>
            <input
              id="strat-months"
              type="number"
              min={1}
              max={24}
              value={emergencyTargetMonths}
              onChange={(e) => setEmergencyTargetMonths(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="strat-emi" className="block text-xs font-medium mb-1">
              EMI Ceiling (%)
            </label>
            <input
              id="strat-emi"
              type="number"
              min={5}
              max={60}
              value={emiCeilingPct}
              onChange={(e) => setEmiCeilingPct(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="strat-util" className="block text-xs font-medium mb-1">
              Card Utilization Alert (%)
            </label>
            <input
              id="strat-util"
              type="number"
              min={5}
              max={90}
              value={creditUtilizationAlertPct}
              onChange={(e) => setCreditUtilizationAlertPct(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
          </div>
        </div>

        <div>
          <label htmlFor="strat-sweep" className="block text-xs font-medium mb-1">
            Auto-Sweep FD Min Threshold (Optional)
          </label>
          <input
            id="strat-sweep"
            value={autoSweepMinThreshold}
            onChange={(e) => setAutoSweepMinThreshold(e.target.value)}
            placeholder="e.g. 25000.00"
            className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="strat-pe-low" className="block text-xs font-medium mb-1">
              Index P/E Low Band
            </label>
            <input
              id="strat-pe-low"
              type="number"
              step="0.1"
              value={peLowBand}
              onChange={(e) => setPeLowBand(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="strat-pe-high" className="block text-xs font-medium mb-1">
              Index P/E High Band
            </label>
            <input
              id="strat-pe-high"
              type="number"
              step="0.1"
              value={peHighBand}
              onChange={(e) => setPeHighBand(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold text-sm px-5 py-2.5 cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save Strategy Profile'}
        </button>
      </form>
    </div>
  );
}
