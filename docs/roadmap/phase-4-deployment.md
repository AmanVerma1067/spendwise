# SpendWise deployment guide · $0 monthly target

Use this guide for a personal pilot with synthetic accounts. The first release consists of the Next.js web app, NestJS API and PostgreSQL. Statement parsing runs synchronously. Keep workers, AI, Gemini, paid domains, AWS and scheduled jobs off for this rehearsal.

**Current decision — ready for a local rehearsal.** The API container changes still need to reach the deployment branch. Registration is open. The production guard requires storage even for ledger-only use. A hosted pilot depends on a compatible private bucket with enforceable billing limits or an implemented storage-disabled mode. See the [test evidence and release blockers](phase-4-verification.md).

## 1. Decide where to stop

| Goal                                     | Proceed when                                                                                                                                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Local rehearsal with zero provider spend | Docker, Node 24 and pnpm 10 are available. Follow sections 2–3.                                                                                                                                                                                        |
| Hosted synthetic pilot                   | The reviewed revision is on GitHub, access is restricted, provider limits are acceptable and every required service passes the budget check. Follow sections 4–8.                                                                                      |
| Real financial records                   | Choose hosting suitable for production. Resolve vault integrity, registration, session and privacy issues. Demonstrate recovery, rollback and alerts first. See [Stages 4–7](phase-4-cloud-devops.md#stage-4--continuous-delivery-cd-and-daily-bills). |

### Budget check before creating any resource

Public plan details checked on 2 January 2027. Recheck the linked pages and your own billing screens at signup. Choose free plans, provider subdomains and a single region where possible. Stop at a card request, an expiring paid trial or usage that can incur extra charges without a hard stop. Budget alerts alone do not enforce a spending ceiling.

| Service                                                                                      | What to select and check                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Vercel Hobby](https://vercel.com/docs/plans/hobby)                                          | Use for eligible personal or non-commercial work. Check the [terms, including content use](https://vercel.com/legal/terms). Hobby includes 100 GB fast transfer and 10 GB fast origin transfer. Excess use can pause access.                                                                                                              |
| [Render Free](https://render.com/docs/free)                                                  | One free web service. Render advises against production workloads on Free. The workspace shares 750 instance hours per month. Expect sleep after 15 idle minutes and a cold start. Check outbound bandwidth and build usage. Without a payment method, excess usage can suspend services or builds.                                       |
| [Neon Free](https://neon.com/pricing)                                                        | Choose one free project. Check the dashboard for 100 CU-hours monthly, 1 GB database storage and 5 GB egress per project. Compute units measure database capacity over time. Allow idle suspension.                                                                                                                                       |
| [Cloudflare R2 Standard](https://developers.cloudflare.com/r2/pricing/)                      | Includes 10 GB-month, 1 million Class A operations and 10 million Class B operations per month. [Setup requires subscription checkout](https://developers.cloudflare.com/r2/get-started/). Overage rates apply. A reliable $0 hard stop was not verified. Skip checkout under the strict budget unless you can establish that protection. |
| [GitHub Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions) | Check account billing and usage for private repositories, artifact storage and packages. Use standard Linux runners. Keep paid usage blocked. Review minutes or credits after your first build.                                                                                                                                           |

**If storage fails the budget check, stay local.** The API currently rejects missing production S3 settings. A future ledger-only mode needs an explicit setting, disabled vault and statement routes, hidden upload controls and tests proving those routes cannot issue signed URLs. Never put fake storage credentials in the hosted app. A local bucket on your laptop cannot serve as a hosted dependency.

## 2. Verify the exact release candidate

Run from the repository root. Compare against the live branch before relying on a cached ahead/behind count.

```sh
git status --short --branch --untracked-files=all
git diff --stat
git diff --cached --stat
git log -1 --oneline main
git ls-remote origin refs/heads/main
git fetch --no-tags origin main
git rev-list --left-right --count main...origin/main
git diff --stat main origin/main
git rev-parse main^{tree} origin/main^{tree}
git ls-files .env data/raw
```

The two counts show commits unique to local and remote history. Equal tree hashes mean identical tracked snapshots. The working directory can still differ. Expect only `data/raw/.gitkeep` in the last command. Review untracked files individually. Leave generated `apps/web/AGENTS.md` alone. Keep the reviewed Phase 4 changes in a small PR. Preserve both histories and avoid force-pushing. Check the deployed commit contains the root .dockerignore, corrected Dockerfile, production guard and both new probes.

In GitHub, check **Settings → Rules** or **Branches**. Require the three job names in [CI](../../.github/workflows/ci.yml) and one independent review where available. Check [branch protection availability](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) and [deployment reviewer availability](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments). For a private repository on Free, keep deployments manual if the desired gates are unavailable. Record the review and tested commit yourself. An independent review still needs another person.

## 3. Rehearse locally from a clean checkout

Use a native Bash terminal, Node 24, pnpm 10.0.0 and Docker Compose v2 or later. In the VS Code Flatpak environment, `flatpak-spawn --host docker version` checks the host daemon. The commands below assume a native terminal. Use a fresh checkout without local environment files. A local Drizzle invocation can otherwise load the root .env when DATABASE_URL is absent.

```sh
node --version
pnpm --version
docker version
docker compose --env-file .env.example config -q
pnpm install --frozen-lockfile
pnpm --filter @spendwise/shared build
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
docker build -f infrastructure/docker/api.Dockerfile -t spendwise-api:pilot .
docker run --rm --network none --entrypoint id spendwise-api:pilot
```

Check for a nonzero UID. Compose validation checks syntax only. The default MinIO images failed to pull during verification. The rehearsal below isolates PostgreSQL and the API from existing development services. It uses a temporary database, no published database port and no external storage. Use one Bash session for the next three blocks.

```bash
set -euo pipefail
lab="sw-pilot-$(date +%s)-$$"
db_pass=$(openssl rand -hex 32)
docker network create "$lab"
docker run -d --name "$lab-db" --network "$lab" --network-alias postgres \
  -e POSTGRES_DB=spendwise_test_pilot -e POSTGRES_PASSWORD="$db_pass" \
  pgvector/pgvector:pg18
for attempt in {1..45}; do
  if docker exec "$lab-db" pg_isready -h 127.0.0.1 -U postgres -d spendwise_test_pilot; then break; fi
  sleep 1
done
docker exec -i "$lab-db" psql -X -v ON_ERROR_STOP=1 -U postgres -d spendwise_test_pilot \
  < infrastructure/docker/postgres/init.sql
lab_url="postgresql://postgres:$db_pass@postgres:5432/spendwise_test_pilot"
docker run --rm --network "$lab" -e DATABASE_URL="$lab_url" spendwise-api:pilot node -e '
const { Pool } = require("pg")
const { drizzle } = require("drizzle-orm/node-postgres")
const { migrate } = require("drizzle-orm/node-postgres/migrator")
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
migrate(drizzle(pool), { migrationsFolder: "./drizzle" }).finally(() => pool.end())'
docker exec "$lab-db" psql -U postgres -d spendwise_test_pilot \
  -c 'SELECT count(*) FROM drizzle.__drizzle_migrations'
```

Expect ten entries for migrations 0000–0009. Compare against the [journal](../../apps/api/drizzle/meta/_journal.json) if newer migrations have landed. The runner contains the Drizzle library and SQL files. The development CLI runs from the source checkout.

```bash
docker run -d --name "$lab-api" --network "$lab" -p 127.0.0.1:44001:4000 \
  -e DATABASE_URL="$lab_url" -e CORS_ORIGINS=https://web.invalid \
  -e JWT_SECRET="$(openssl rand -hex 32)" -e JWT_REFRESH_SECRET="$(openssl rand -hex 32)" \
  -e CRON_SECRET="$(openssl rand -hex 32)" -e S3_ENDPOINT=https://storage.invalid \
  -e S3_BUCKET=pilot -e S3_ACCESS_KEY="$(openssl rand -hex 16)" \
  -e S3_SECRET_KEY="$(openssl rand -hex 32)" spendwise-api:pilot
probe=http://127.0.0.1:44001/api/v1/health
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS "$probe/ready"
docker stop "$lab-db"
curl -sS -o /dev/null -w 'live %{http_code}\n' "$probe/live"
curl -sS -o /dev/null -w 'ready %{http_code}\n' "$probe/ready"
docker start "$lab-db"
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS "$probe/ready"
docker inspect --format '{{.RestartCount}} restarts' "$lab-api"
```

Expect live 200, ready 503, then successful readiness and zero restarts. The reserved .invalid origins isolate this local probe exercise. Browser and vault tests require reachable origins. If a command fails, keep the same terminal so you can inspect the named containers. After the drill, remove only the disposable resources created above.

```bash
docker rm -fv "${lab:?}-api" "${lab:?}-db"
docker network rm "${lab:?}"
unset lab lab_url db_pass probe
```

For the wider suite, follow the [integration and browser instructions](phase-3-closeout.md#bring-up-and-checks). The test harness requires a loopback or local socket database URL and a dedicated test database. The isolated network above is specifically for the API outage drill.

## 4. Prepare the web origin and database

Proceed only after the budget and code gates in sections 1–2 pass. Use the provider dashboards yourself. Importing a Git repository can trigger a build immediately. Keep auto-deployment disabled where available until the intended revision is ready.

1. **Vercel → Add New → Project.** Import the reviewed repository. Choose Next.js, root directory `apps/web`, Node 24, and allow [files outside the root directory](https://vercel.com/docs/builds/configure-a-build). Use the default Next.js output directory. Set install to `pnpm --dir ../.. install --frozen-lockfile`. Set build to `pnpm --dir ../.. --filter @spendwise/shared build && pnpm run build`. Record the stable production origin, for example `https://YOUR-WEB.vercel.app`. Treat any initial build as a shell until step 7. Keep previews isolated from the live database. [Vercel monorepos](https://vercel.com/docs/monorepos)
2. **Neon → New project.** Choose Free and PostgreSQL 18 if available. Select a region close to the API. Create a fresh synthetic database. In **Connect**, copy a direct connection string for migrations and a pooled string for runtime. Preserve the provider's TLS parameters. Use a separate runtime role with the application permissions it needs. Keep the migration owner out of the API. [Neon connection types](https://neon.com/docs/connect/connection-pooling)
3. In the Neon SQL editor confirm the selected branch and database. Run the read-only check below. For a fresh target expect both table checks to return null. If you see existing data, stop and use the separate backup and restore procedure before any migration.

```sql
SELECT current_database(), current_user, version(),
       to_regclass('public.users'), to_regclass('drizzle.__drizzle_migrations');
SELECT name, default_version FROM pg_available_extensions
WHERE name IN ('vector', 'pg_trgm', 'pgcrypto');
```

4. Confirm that all three extensions are available. On the approved fresh target execute [init.sql](../../infrastructure/docker/postgres/init.sql) as the migration owner. From the reviewed checkout run the block below. Paste the **direct** URL into the hidden prompt. It stays inside a subshell. Keep shell tracing off.

```bash
(
  set -eu
  set +x
  read -rsp 'Direct URL for the approved fresh pilot database: ' DATABASE_URL
  printf '\n'
  export DATABASE_URL
  pnpm --filter @spendwise/api exec drizzle-kit check
  pnpm db:migrate
)
```

5. Verify the journal and extensions in the same SQL editor. Compare count and order with the checkout. A successful readiness response only proves the API can run a simple query.

```sql
SELECT id, created_at FROM drizzle.__drizzle_migrations ORDER BY id;
SELECT extname, extversion FROM pg_extension
WHERE extname IN ('vector', 'pg_trgm', 'pgcrypto');
```

## 5. Configure private storage if it passes the budget gate

Create one private Standard bucket. Keep public access disabled. Limit object credentials to that bucket. Use the S3 API endpoint origin without a path or trailing slash. The current signer discards endpoint path prefixes. Verify compatibility before considering a different provider.

In the bucket's CORS settings replace the example origin with your exact stable web origin. The API and bucket each enforce their own browser policy. [R2 bucket CORS](https://developers.cloudflare.com/r2/buckets/cors/)

```json
[
  {
    "AllowedOrigins": ["https://YOUR-WEB.vercel.app"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 300
  }
]
```

Use synthetic files only. Verify browser OPTIONS and PUT, owner download, denial for a second account, rejection after expiry and anonymous denial. Test reuse of the PUT URL after finalization. The current implementation fails that last integrity requirement. See the [vault findings](phase-4-verification.md#release-blockers).

## 6. Configure the API on Render

Choose **New → Web Service → Git repository**. Select the reviewed branch, Docker runtime and Free instance. Leave Root Directory empty, use Dockerfile path `./infrastructure/docker/api.Dockerfile` and build context `.`. Leave the start command empty to use the image command. Set health check to `/api/v1/health/live`. Use manual deployments while rehearsing. [Docker configuration](https://render.com/docs/docker) · [Health checks](https://render.com/docs/health-checks)

Set values in the service's private environment panel. Generate each of the three secrets independently with a password manager or `openssl rand -hex 32` in a private terminal. Avoid printing secrets in CI or sharing screenshots.

| Variable                                    | Value                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| NODE_ENV                                    | production                                                                                                                |
| PORT                                        | Use the assigned port. The API reads PORT before APP_PORT.                                                                |
| DATABASE_URL                                | Pooled runtime connection string with TLS                                                                                 |
| CORS_ORIGINS                                | Exact HTTPS web origin, no path or trailing slash                                                                         |
| JWT_SECRET, JWT_REFRESH_SECRET, CRON_SECRET | Three separate random values                                                                                              |
| JWT_EXPIRES_IN, JWT_REFRESH_EXPIRES_IN      | 15m and 7d respectively                                                                                                   |
| S3_ENDPOINT                                 | R2 S3 HTTPS origin from the dashboard, with no path                                                                       |
| S3_REGION, S3_FORCE_PATH_STYLE              | auto and true respectively                                                                                                |
| S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY     | Private bucket name and bucket-scoped credentials                                                                         |
| INGESTION_JOB_SECRET                        | Leave empty to keep parsing synchronous                                                                                   |
| TRUST_PROXY_IPS                             | Omit until you have verified the proxy addresses and forwarding behavior. Only explicit comma-separated IPs are accepted. |

Record the API origin without a path. Let the first request wake the service. Verify health, readiness and disabled Swagger before wiring the UI. Replace the example address.

```sh
api_origin=https://YOUR-API.onrender.com
curl -i "$api_origin/api/v1/health/live"
curl -i "$api_origin/api/v1/health/ready"
curl -i "$api_origin/api/docs"
```

Expect 200, 200 and 404. Investigate a sustained 503 before continuing. Check that different clients get appropriate auth limits. A shared proxy IP can put multiple users in one bucket.

## 7. Connect Vercel and run acceptance checks

Set **Project → Settings → Environment Variables → Production**. Add `NEXT_PUBLIC_API_URL=https://YOUR-API.onrender.com/api/v1`. Rebuild the reviewed revision. Public variables ship to browsers. Keep database, object, JWT and cron credentials exclusively on their assigned services. The assistant currently falls back to localhost when its URL is absent. Hide or disable the assistant entry point before sharing a ledger-only build.

1. Check the stable web URL and `/health`. In browser Network, confirm requests use the HTTPS API and include `/api/v1` once. Confirm no localhost calls.
2. With synthetic users A and B, verify allowed sign-in, refresh, logout, rejected registration outside the allowlist and cross-user account denial.
3. At 375×812, create checking and savings accounts. Transfer between them. Verify income and expense totals stay fixed. Record one credit-card purchase and one settlement. Confirm exactly one expense.
4. Import [the sample CSV](../../data/samples/sample_bank_statement.csv). Repair or dismiss quarantined rows. Review every movement, explicitly confirm once, retry and verify no duplicate posting.
5. Repeat the vault checks from section 5. Wait beyond the issued expiry before testing a fresh request to the old URL. Keep signed links out of screenshots and logs.
6. Record the Git SHA, build IDs, migration count, observed status codes and failed checks. Check provider usage after the first run, after one week and monthly.

## 8. Diagnose failures and recover

| Symptom                               | Check first                                                                 | Recovery                                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| API exits during boot                 | Missing guard keys, placeholder secrets, invalid HTTPS origins              | Fix named settings privately, then redeploy the same revision.                                                                      |
| API works locally but fails on Render | Build context, deployed SHA, listener and health path                       | Confirm root context and `dist/src/main.js` under the API directory.                                                                |
| Live 200, ready 503                   | Database wake-up, TLS, pooled URL and role                                  | Retry once after wake-up. Inspect the selected database before changing settings.                                                   |
| Web calls localhost                   | Public API value at build time                                              | Correct the Production value and rebuild.                                                                                           |
| Login works, upload fails             | Browser OPTIONS status, exact bucket origin, signed method, host and expiry | Correct bucket CORS and obtain a new URL. Keep the bucket private.                                                                  |
| Repeated 429 for multiple users       | Shared proxy IP and auth traffic                                            | Verify ingress identity and trust only known addresses.                                                                             |
| Failed release                        | Last working API and web revisions, database compatibility                  | Pause delivery. Restore the last compatible revisions, verify readiness and a signed-in request. Avoid destructive schema rollback. |

Before accepting actual financial data, demonstrate an encrypted backup, separate object recovery and fresh restore with matching deterministic account summaries. Rehearse rollback with both application versions. The [remaining Phase 4 checklist](phase-4-cloud-devops.md#stage-5--backups-and-recovery) covers retention, alerts, security, session review and optional infrastructure work.
