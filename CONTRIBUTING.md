# Contributing to SpendWise

Thank you for building **SpendWise**. To keep two collaborators shipping quickly without merge conflicts or broken accounting invariants, follow this workflow.

---

## 1. Prerequisites

- **Node.js:** `24` LTS (see [`.nvmrc`](.nvmrc); use `nvm use` or `fnm use`)
- **Package Manager:** `pnpm` (`>= 9`, pinned `10.0.0` via Corepack: `corepack enable`)
- **Python:** `3.11+` (for `services/ai`)
- **Docker & Docker Compose:** For PostgreSQL 18 (`pgvector`), Redis, and MinIO

---

## 2. Branching & Git Workflow

- `main` is protected. Never push directly to `main`.
- Create short-lived feature branches from an up-to-date `main`:
  - `feat/<scope>-<short-desc>` (e.g., `feat/api-ledger-transfers`, `feat/web-mobile-shell`)
  - `fix/<scope>-<short-desc>` (e.g., `fix/api-cc-settlement-rule`)
  - `docs/<scope>-<short-desc>`
  - `chore/<scope>-<short-desc>`
- Sync with `main` daily using rebase:
  ```bash
  git fetch origin
  git rebase origin/main
  ```
- **Commit Messages:** Follow [Conventional Commits](https://www.conventionalcommits.org/):
  - `feat(api): add idempotent ledger transfer endpoint`
  - `feat(web): implement mobile bottom navigation and quick-add fab`
  - `fix(api): exclude credit card bill payments from expense totals`
  - `docs(db): document row-level locking on account balance updates`
- **Pull Requests:**
  - Require **1 peer approval** before merging.
  - All GitHub Actions CI checks (lint, typecheck, tests, build, `docker compose config`) must pass.
  - Complete `.github/pull_request_template.md`.

---

## 3. Code Quality & Tooling

Before opening a PR, run locally:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

For `services/ai`:

```bash
cd services/ai
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pytest
```

---

## 4. Database Migration Rules (Preventing Timestamp Collisions)

SpendWise uses **Drizzle ORM** + `drizzle-kit` SQL migrations in `apps/api/drizzle/`.

1. **One schema owner per PR:** Avoid editing `apps/api/src/database/schema.ts` in parallel across two open branches. See [`docs/collaboration/team-workflow-and-split.md`](docs/collaboration/team-workflow-and-split.md) for Track A vs. Track B boundaries.
2. **Never modify merged migrations:** Once a migration SQL file is merged to `main`, treat it as immutable. Create a new migration to alter columns or constraints.
3. **If two PRs touch the schema:** The second PR to merge MUST rebase onto `main`, delete its unmerged migration file, and re-run `pnpm db:generate` so migration sequence numbers and journal snapshots remain strictly monotonic.
4. **Never commit `.env` or personal dumps:** Only synthetic seed data belongs in scripts or `data/samples/`.

---

## 5. Local Setup Troubleshooting

- **Port already in use (`5432`, `6379`, `9000`, `4000`, `3000`):** Override ports in your local `.env` (never commit `.env`).
- **`pgvector` extension missing:** Run `docker compose down -v && docker compose up -d` so `infrastructure/docker/postgres/init.sql` executes against a fresh cluster.
- **Shared package changes not visible in `api` or `web`:** Run `pnpm --filter @spendwise/shared build` (or run `pnpm dev` which watches workspaces).
- **MinIO bucket access denied:** Verify `minio-init` completed cleanly (`docker compose logs minio-init`) and `.env` S3 keys match `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD`.
