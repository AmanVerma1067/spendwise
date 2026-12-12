import React from 'react';

export default function PlanningPage(): React.ReactElement {
  return (
    <section className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
      <h1 className="text-xl font-bold tracking-tight">Salary, Tax & Protection Hygiene</h1>
      <p className="mt-2 text-sm text-[var(--text-muted)]">
        Phase 2 Milestones 2–3 will host gross-to-net salary splits, Tax Year 2026–27 New vs. Old
        Regime estimation, EPF UAN tracking, and Health/Term Insurance hygiene checklists.
      </p>
    </section>
  );
}
