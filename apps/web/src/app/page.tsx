import React from 'react';
import { LifeStageMode } from '@spendwise/shared';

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
    value: 'Shield → Goals → Index',
    detail: 'Configurable targets aligned to your active Life-Stage Mode.',
  },
] as const;

export default function HomePage(): React.ReactElement {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
              Daily Safe-to-Spend Indicator
            </p>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight mt-1">
              Ready for Phase 1 Ledger Sync
            </h1>
          </div>
          <span className="rounded-xl border border-[var(--surface-border)] px-3 py-1.5 text-xs font-mono text-[var(--text-muted)]">
            Mode: {LifeStageMode.TIGHT_MARGIN_INTERN}
          </span>
        </div>
        <p className="mt-3 text-sm text-[var(--text-muted)] max-w-2xl">
          SpendWise boots cleanly across mobile browsers and desktop screens. Connect PostgreSQL
          and implement Phase 1 endpoints to hydrate live cross-device balances, budgets, and
          3-Bucket progress.
        </p>
      </section>

      <section aria-label="Core financial questions" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
