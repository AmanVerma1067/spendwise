## Summary

<!-- Describe what this PR changes and link the milestone/issue (e.g., Phase 1 — Milestone 2). -->

## Track & Scope

- [ ] Track A (Backend / Database / ETL / Workers / DevOps)
- [ ] Track B (Frontend / PWA / UI / Shared Contracts)
- [ ] Docs / Architecture only

## Engineering & Accounting Checklist

- [ ] **Deterministic Accounting Invariants Intact:**
  - [ ] Internal transfers do NOT count as income or expense.
  - [ ] Credit card purchases increase expense + card liability; bill payments settle liability without creating a second expense.
  - [ ] FD-backed collateral is separated from liquid emergency cash.
  - [ ] No AI/LLM performs financial arithmetic or mutates ledger state autonomously.
- [ ] **Generic Multi-User Design:** Zero hardcoded personal salaries, rents, cities, or account numbers.
- [ ] **Documentation Updated:** Updated `docs/` (schema, API conventions, roadmap checklist, or functional spec) if contracts or DB schema changed.
- [ ] **Security & Privacy:** Verified strict `user_id` ownership checks; no `.env`, secrets, or `data/raw/*` files committed.
- [ ] **Verification:**
  - [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` pass locally.
  - [ ] Tested mobile viewport (`375x812`) if UI changes are included.
