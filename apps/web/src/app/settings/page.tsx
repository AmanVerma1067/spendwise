import React from 'react';

export default function SettingsPage(): React.ReactElement {
  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
      <h1 className="text-xl font-bold tracking-tight">Strategy Mode & Account Settings</h1>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        Configure your Life-Stage Mode, currency, Survival Baseline, and nominee checklists in
        Phase 1–2.
      </p>
    </section>
  );
}
