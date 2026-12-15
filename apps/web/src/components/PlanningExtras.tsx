'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CreateInsurancePolicySchema,
  CreateSalaryRecordSchema,
  type EpfAccountDto,
  type HygieneOverviewDto,
  IndiaTaxEstimateRequestSchema,
  type IndiaTaxEstimateResponseDto,
  InsurancePolicyType,
  type SalaryRecordDto,
  type TaxChecklistDto,
  TaxRegime,
} from '@spendwise/shared';
import { ApiClientError, apiFetch } from '@/lib/api-client';

export function SalaryTab(): React.ReactElement {
  const [salaries, setSalaries] = useState<SalaryRecordDto[]>([]);
  const [payMonth, setPayMonth] = useState('');
  const [grossPay, setGrossPay] = useState('');
  const [netCredited, setNetCredited] = useState('');
  const [conditionalBonus, setConditionalBonus] = useState('0.00');
  const [tdsDeducted, setTdsDeducted] = useState('0.00');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSalaries(await apiFetch<SalaryRecordDto[]>('/planning/salaries'));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load salaries');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    const parsed = CreateSalaryRecordSchema.safeParse({
      payMonth,
      grossPay,
      netCredited,
      conditionalBonus: conditionalBonus || '0.00',
      tdsDeducted: tdsDeducted || '0.00',
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid salary fields');
      return;
    }
    try {
      await apiFetch<SalaryRecordDto>('/planning/salaries', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setGrossPay('');
      setNetCredited('');
      setConditionalBonus('0.00');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save salary');
    }
  }

  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-4">
      <div>
        <h2 className="text-base font-semibold">Salary & Conditional Bonus Tracker</h2>
        <p className="text-xs text-[var(--text-muted)]">
          Conditional retention/performance bonuses are tracked separately from guaranteed monthly
          take-home.
        </p>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <input
          type="date"
          required
          aria-label="Pay month"
          value={payMonth}
          onChange={(e) => setPayMonth(e.target.value)}
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
        />
        <input
          required
          value={grossPay}
          onChange={(e) => setGrossPay(e.target.value)}
          placeholder="Gross pay"
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
        />
        <input
          required
          value={netCredited}
          onChange={(e) => setNetCredited(e.target.value)}
          placeholder="Net credited"
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
        />
        <input
          value={conditionalBonus}
          onChange={(e) => setConditionalBonus(e.target.value)}
          placeholder="Conditional bonus"
          className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
        />
        <button
          type="submit"
          className="min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold px-4 py-2 cursor-pointer"
        >
          Log Salary
        </button>
      </form>

      {salaries.length > 0 && (
        <ul className="divide-y divide-[var(--surface-border)] text-sm">
          {salaries.map((s) => (
            <li key={s.id} className="py-2.5 flex flex-wrap justify-between gap-2">
              <div>
                <p className="font-medium">{s.payMonth}</p>
                <p className="text-xs text-[var(--text-muted)]">
                  Guaranteed Take-Home: {s.guaranteedMonthlyTakeHome} · Conditional Bonus:{' '}
                  {s.conditionalBonus}
                </p>
              </div>
              <span className="font-mono font-semibold">Net {s.netCredited}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function IndiaTaxTab(): React.ReactElement {
  const [grossAnnualIncome, setGrossAnnualIncome] = useState('1200000.00');
  const [oldRegimeDeductions, setOldRegimeDeductions] = useState('150000.00');
  const [estimate, setEstimate] = useState<IndiaTaxEstimateResponseDto | null>(null);
  const [checklist, setChecklist] = useState<TaxChecklistDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<TaxChecklistDto>('/planning/tax/checklist')
      .then(setChecklist)
      .catch(() => undefined);
  }, []);

  async function handleEstimate(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    const parsed = IndiaTaxEstimateRequestSchema.safeParse({
      grossAnnualIncome,
      oldRegimeDeductions,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid income values');
      return;
    }
    try {
      setEstimate(
        await apiFetch<IndiaTaxEstimateResponseDto>('/planning/tax/estimate', {
          method: 'POST',
          body: JSON.stringify(parsed.data),
        }),
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to estimate tax');
    }
  }

  async function toggleChecklist(
    key: 'form16Verified' | 'form26asReconciled' | 'aisVerified',
  ): Promise<void> {
    if (!checklist) return;
    const next = { ...checklist, [key]: !checklist[key] };
    setChecklist(next);
    await apiFetch<TaxChecklistDto>('/planning/tax/checklist', {
      method: 'PUT',
      body: JSON.stringify({
        taxYear: next.taxYear,
        preferredRegime: next.preferredRegime as TaxRegime,
        form16Verified: next.form16Verified,
        form26asReconciled: next.form26asReconciled,
        aisVerified: next.aisVerified,
      }),
    });
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-3">
        <h2 className="text-base font-semibold">India Tax Year 2026–27 Estimator</h2>
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Estimate only — verify with official Income Tax Portal filings or a qualified CA.
        </p>
        {error && <p className="text-xs text-rose-600">{error}</p>}
        <form onSubmit={handleEstimate} className="space-y-3">
          <input
            value={grossAnnualIncome}
            onChange={(e) => setGrossAnnualIncome(e.target.value)}
            placeholder="Annual gross income"
            className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
          />
          <input
            value={oldRegimeDeductions}
            onChange={(e) => setOldRegimeDeductions(e.target.value)}
            placeholder="Old regime deductions (80C/80D/HRA)"
            className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
          />
          <button
            type="submit"
            className="min-h-[44px] rounded-xl bg-teal-700 text-white text-sm font-semibold px-4 py-2 cursor-pointer"
          >
            Compare New vs. Old
          </button>
        </form>

        {estimate && (
          <dl className="border-t border-[var(--surface-border)] pt-3 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">New Regime (Est.)</dt>
              <dd className="font-mono font-semibold">INR {estimate.newRegimeTax}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--text-muted)]">Old Regime (Est.)</dt>
              <dd className="font-mono font-semibold">INR {estimate.oldRegimeTax}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-medium">Better Fit</dt>
              <dd className="font-semibold text-teal-700 dark:text-teal-400">
                {estimate.recommendedRegime} (saves INR {estimate.estimatedSavings})
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-3">
        <h2 className="text-base font-semibold">Form 16 / 26AS / AIS Reconciliation</h2>
        {checklist ? (
          <div className="space-y-2.5 text-sm">
            {[
              { key: 'form16Verified' as const, label: 'Form 16 verified against salary TDS' },
              { key: 'form26asReconciled' as const, label: 'Form 26AS tax credits reconciled' },
              { key: 'aisVerified' as const, label: 'AIS (Annual Information Statement) verified' },
            ].map((item) => (
              <label key={item.key} className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checklist[item.key]}
                  onChange={() => void toggleChecklist(item.key)}
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">Loading checklist...</p>
        )}
      </section>
    </div>
  );
}

export function HygieneTab(): React.ReactElement {
  const [hygiene, setHygiene] = useState<HygieneOverviewDto | null>(null);
  const [insurerName, setInsurerName] = useState('');
  const [policyType, setPolicyType] = useState<InsurancePolicyType>(
    InsurancePolicyType.HEALTH_PERSONAL,
  );
  const [sumInsured, setSumInsured] = useState('500000.00');
  const [roomRentCap, setRoomRentCap] = useState('No room-rent cap');
  const [uanMasked, setUanMasked] = useState('');
  const [epfBalance, setEpfBalance] = useState('0.00');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<HygieneOverviewDto>('/planning/hygiene');
      setHygiene(data);
      if (data.epf) {
        setUanMasked(data.epf.uanNumberMasked ?? '');
        setEpfBalance(data.epf.currentBalance);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load hygiene');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAddPolicy(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    const parsed = CreateInsurancePolicySchema.safeParse({
      policyType,
      insurerName,
      sumInsured,
      roomRentCap,
      nomineeAdded: true,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid policy fields');
      return;
    }
    await apiFetch('/planning/insurance', {
      method: 'POST',
      body: JSON.stringify(parsed.data),
    });
    setInsurerName('');
    await load();
  }

  async function handleSaveEpf(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    await apiFetch<EpfAccountDto>('/planning/epf', {
      method: 'PUT',
      body: JSON.stringify({
        uanNumberMasked: uanMasked || undefined,
        currentBalance: epfBalance,
        nomineeAdded: true,
      }),
    });
    await load();
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-3">
          <h2 className="text-base font-semibold">Health & Term Life Insurance</h2>
          <form onSubmit={handleAddPolicy} className="space-y-2.5">
            <select
              aria-label="Policy type"
              value={policyType}
              onChange={(e) => setPolicyType(e.target.value as InsurancePolicyType)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
            >
              <option value={InsurancePolicyType.HEALTH_PERSONAL}>Personal Health</option>
              <option value={InsurancePolicyType.HEALTH_EMPLOYER}>Employer Group Health</option>
              <option value={InsurancePolicyType.TERM_LIFE}>Term Life Cover</option>
            </select>
            <input
              required
              value={insurerName}
              onChange={(e) => setInsurerName(e.target.value)}
              placeholder="Insurer name"
              className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={sumInsured}
                onChange={(e) => setSumInsured(e.target.value)}
                placeholder="Sum insured"
                className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
              />
              <input
                value={roomRentCap}
                onChange={(e) => setRoomRentCap(e.target.value)}
                placeholder="Room rent cap"
                className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-teal-700 text-white text-sm font-semibold px-4 py-2 cursor-pointer"
            >
              Add Policy
            </button>
          </form>
        </section>

        <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 space-y-3">
          <h2 className="text-base font-semibold">EPF Lifelong UAN & Nominee Checklist</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Transfer EPF on job change — never withdraw. Missing nominees:{' '}
            <strong>{hygiene?.nomineeMissingCount ?? 0}</strong>
          </p>
          <form onSubmit={handleSaveEpf} className="grid grid-cols-2 gap-2">
            <input
              value={uanMasked}
              onChange={(e) => setUanMasked(e.target.value)}
              placeholder="Masked UAN (e.g. XXXX-1234)"
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
            />
            <input
              value={epfBalance}
              onChange={(e) => setEpfBalance(e.target.value)}
              placeholder="EPF balance"
              className="min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
            />
            <button
              type="submit"
              className="col-span-2 min-h-[44px] rounded-xl border border-[var(--surface-border)] text-sm font-semibold px-4 py-2 cursor-pointer"
            >
              Save EPF UAN
            </button>
          </form>

          {hygiene && hygiene.nomineeItems.length > 0 && (
            <ul className="divide-y divide-[var(--surface-border)] text-xs pt-2">
              {hygiene.nomineeItems.map((item) => (
                <li key={item.id} className="py-1.5 flex justify-between">
                  <span>{item.label}</span>
                  <span className={item.nomineeAdded ? 'text-teal-600' : 'text-amber-600'}>
                    {item.nomineeAdded ? 'Nominee Added' : 'Missing Nominee'}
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
