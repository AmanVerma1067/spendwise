import React from 'react';

export default function BucketsPage(): React.ReactElement {
  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
      <h1 className="text-xl font-bold tracking-tight">3-Bucket Wealth Architecture</h1>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        Phase 2 Milestone 1 will render Bucket 1 (Emergency Shield), Bucket 2 (Near-Term Goals),
        and Bucket 3 (Long-Term Wealth SIPs & Step-Up planning) here.
      </p>
    </section>
  );
}
