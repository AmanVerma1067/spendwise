import React from 'react';

export default function TransactionsPage(): React.ReactElement {
  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
      <h1 className="text-xl font-bold tracking-tight">Ledger & Transactions</h1>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        Phase 1 Milestone 3 will connect cursor-paginated transactions, internal transfer links,
        and credit-card liability settlements here.
      </p>
    </section>
  );
}
