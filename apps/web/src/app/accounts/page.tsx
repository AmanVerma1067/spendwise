'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  type AccountDto,
  type AccountSummaryDto,
  AccountType,
  AccountWallTag,
  CreateAccountSchema,
  type CurrencyCode,
  SUPPORTED_CURRENCY_CODES,
} from '@spendwise/shared';
import { Plus, ShieldCheck, ShieldAlert, X } from 'lucide-react';
import { ApiClientError, apiFetch, getStoredUser } from '@/lib/api-client';

const WALL_SECTIONS: Array<{ tag: AccountWallTag; title: string; subtitle: string }> = [
  {
    tag: AccountWallTag.INCOME_BILLS,
    title: 'Wall 1: Income & Bills',
    subtitle: 'Checking accounts & daily spend wallets',
  },
  {
    tag: AccountWallTag.EMERGENCY_SHIELD,
    title: 'Wall 2: Emergency Shield',
    subtitle: 'Liquid savings reserved for Bucket 1',
  },
  {
    tag: AccountWallTag.INVESTMENTS,
    title: 'Wall 3: Investments',
    subtitle: 'FDs, debt funds, index funds & EPF',
  },
  {
    tag: AccountWallTag.CREDIT_LIABILITY,
    title: 'Credit Cards (Liabilities)',
    subtitle: 'Unsecured and FD-backed secured cards',
  },
  {
    tag: AccountWallTag.COLLATERAL_LOCKED,
    title: 'Locked Collateral FDs',
    subtitle: 'Excluded from liquid emergency cash',
  },
];

export default function AccountsPage(): React.ReactElement {
  const [accounts, setAccounts] = useState<AccountDto[]>([]);
  const [summary, setSummary] = useState<AccountSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [institutionName, setInstitutionName] = useState('');
  const [accountType, setAccountType] = useState<AccountType>(AccountType.BANK_CHECKING);
  const [wallTag, setWallTag] = useState<AccountWallTag>(AccountWallTag.INCOME_BILLS);
  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [openingBalance, setOpeningBalance] = useState('0.00');
  const [creditLimit, setCreditLimit] = useState('');
  const [collateralFdAccountId, setCollateralFdAccountId] = useState('');
  const [nomineeAdded, setNomineeAdded] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    const user = getStoredUser();
    if (!user) {
      setSignedIn(false);
      setLoading(false);
      return;
    }
    setSignedIn(true);
    setCurrency((user.defaultCurrency as CurrencyCode) || 'INR');
    setLoading(true);
    setError(null);
    try {
      const [list, sum] = await Promise.all([
        apiFetch<AccountDto[]>('/accounts'),
        apiFetch<AccountSummaryDto>('/accounts/summary'),
      ]);
      setAccounts(list);
      setSummary(sum);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load accounts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const collateralOptions = useMemo(
    () =>
      accounts.filter(
        (acc) =>
          acc.accountType === AccountType.COLLATERAL_FD ||
          acc.accountType === AccountType.FIXED_DEPOSIT,
      ),
    [accounts],
  );

  async function handleCreate(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFormError(null);

    const parsed = CreateAccountSchema.safeParse({
      name,
      institutionName: institutionName || undefined,
      accountType,
      wallTag,
      currency,
      openingBalance,
      creditLimit: creditLimit || undefined,
      collateralFdAccountId: collateralFdAccountId || undefined,
      nomineeAdded,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Invalid account fields');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch<AccountDto>('/accounts', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setModalOpen(false);
      setName('');
      setInstitutionName('');
      setOpeningBalance('0.00');
      setCreditLimit('');
      setCollateralFdAccountId('');
      setNomineeAdded(false);
      await loadData();
    } catch (err) {
      setFormError(err instanceof ApiClientError ? err.message : 'Failed to create account');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleNominee(acc: AccountDto): Promise<void> {
    try {
      await apiFetch<AccountDto>(`/accounts/${acc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ nomineeAdded: !acc.nomineeAdded }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update nominee status');
    }
  }

  if (!loading && !signedIn) {
    return (
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
        <h1 className="text-xl font-bold tracking-tight">Accounts & 3-Account Wall</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Sign in to manage your bank accounts, credit cards, and locked FD collateral.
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Accounts & 3-Account Wall</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Liquid cash is strictly separated from locked card collateral and credit liabilities.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 px-4 py-2.5 text-sm font-semibold text-white cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Account</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {summary && (
        <section
          aria-label="Account summary metrics"
          className="grid gap-3 grid-cols-2 lg:grid-cols-5"
        >
          <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
            <p className="text-xs text-[var(--text-muted)]">Liquid Cash</p>
            <p className="mt-1 text-lg font-bold font-mono">
              {summary.currency} {summary.liquidCash}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Shield: {summary.emergencyShieldCash}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
            <p className="text-xs text-[var(--text-muted)]">Locked Collateral</p>
            <p className="mt-1 text-lg font-bold font-mono">
              {summary.currency} {summary.lockedCollateral}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
            <p className="text-xs text-[var(--text-muted)]">Invested</p>
            <p className="mt-1 text-lg font-bold font-mono">
              {summary.currency} {summary.investedTotal}
            </p>
          </div>
          <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
            <p className="text-xs text-[var(--text-muted)]">Credit Liability</p>
            <p className="mt-1 text-lg font-bold font-mono text-amber-600 dark:text-amber-400">
              {summary.currency} {summary.creditLiability}
            </p>
          </div>
          <div className="col-span-2 lg:col-span-1 rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-4">
            <p className="text-xs text-[var(--text-muted)]">Net Worth</p>
            <p className="mt-1 text-lg font-bold font-mono text-teal-700 dark:text-teal-400">
              {summary.currency} {summary.netWorth}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Missing nominees: {summary.missingNomineeCount}
            </p>
          </div>
        </section>
      )}

      {loading ? (
        <p className="text-sm text-[var(--text-muted)]">Loading accounts...</p>
      ) : (
        <div className="space-y-4">
          {WALL_SECTIONS.map((section) => {
            const sectionAccounts = accounts.filter((acc) => acc.wallTag === section.tag);
            return (
              <section
                key={section.tag}
                className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5"
              >
                <div className="mb-3">
                  <h2 className="text-base font-semibold">{section.title}</h2>
                  <p className="text-xs text-[var(--text-muted)]">{section.subtitle}</p>
                </div>

                {sectionAccounts.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No accounts in this group yet.</p>
                ) : (
                  <ul className="divide-y divide-[var(--surface-border)]">
                    {sectionAccounts.map((acc) => (
                      <li
                        key={acc.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-medium">{acc.name}</p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {acc.accountType}
                            {acc.institutionName ? ` · ${acc.institutionName}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void toggleNominee(acc)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--surface-border)] px-2.5 py-1 text-xs cursor-pointer"
                            title="Toggle nominee added status"
                          >
                            {acc.nomineeAdded ? (
                              <>
                                <ShieldCheck className="h-3.5 w-3.5 text-teal-600" />
                                <span>Nominee OK</span>
                              </>
                            ) : (
                              <>
                                <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                                <span>No Nominee</span>
                              </>
                            )}
                          </button>

                          <span className="text-sm font-semibold font-mono">
                            {acc.currency} {acc.currentBalance}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-account-title"
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50 p-0 md:p-4"
        >
          <div className="w-full md:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-2xl md:rounded-2xl bg-[var(--surface-card)] border border-[var(--surface-border)] p-5 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 id="add-account-title" className="text-base font-semibold">
                Add Account
              </h2>
              <button
                type="button"
                aria-label="Close add account dialog"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-[var(--text-muted)] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="mb-3 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                {formError}
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label htmlFor="acc-name" className="block text-xs font-medium mb-1">
                  Account Name
                </label>
                <input
                  id="acc-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Salary Checking, Secured Card"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="acc-type" className="block text-xs font-medium mb-1">
                    Account Type
                  </label>
                  <select
                    id="acc-type"
                    value={accountType}
                    onChange={(e) => setAccountType(e.target.value as AccountType)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
                  >
                    {Object.values(AccountType).map((val) => (
                      <option key={val} value={val}>
                        {val}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="acc-wall" className="block text-xs font-medium mb-1">
                    3-Account Wall Tag
                  </label>
                  <select
                    id="acc-wall"
                    value={wallTag}
                    onChange={(e) => setWallTag(e.target.value as AccountWallTag)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
                  >
                    {Object.values(AccountWallTag).map((val) => (
                      <option key={val} value={val}>
                        {val}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="acc-balance" className="block text-xs font-medium mb-1">
                    Opening Balance
                  </label>
                  <input
                    id="acc-balance"
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                    placeholder="0.00"
                    className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="acc-currency" className="block text-xs font-medium mb-1">
                    Currency
                  </label>
                  <select
                    id="acc-currency"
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

              {(accountType === AccountType.CREDIT_CARD_UNSECURED ||
                accountType === AccountType.CREDIT_CARD_FD_BACKED) && (
                <div>
                  <label htmlFor="acc-limit" className="block text-xs font-medium mb-1">
                    Credit Limit
                  </label>
                  <input
                    id="acc-limit"
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(e.target.value)}
                    placeholder="25000.00"
                    className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-transparent px-3 py-2 text-sm font-mono"
                  />
                </div>
              )}

              {accountType === AccountType.CREDIT_CARD_FD_BACKED && (
                <div>
                  <label htmlFor="acc-fd" className="block text-xs font-medium mb-1">
                    Linked Collateral FD (Optional)
                  </label>
                  <select
                    id="acc-fd"
                    value={collateralFdAccountId}
                    onChange={(e) => setCollateralFdAccountId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-2 text-sm"
                  >
                    <option value="">None</option>
                    {collateralOptions.map((fd) => (
                      <option key={fd.id} value={fd.id}>
                        {fd.name} ({fd.currency} {fd.currentBalance})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <label className="flex items-center gap-2 text-sm pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={nomineeAdded}
                  onChange={(e) => setNomineeAdded(e.target.checked)}
                />
                <span>Nominee added for this account</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold text-sm px-4 py-2.5 cursor-pointer"
              >
                {submitting ? 'Saving...' : 'Save Account'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
