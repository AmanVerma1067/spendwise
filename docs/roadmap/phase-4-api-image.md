# Phase 4 · Stage 2 API image

## Local verification record

Branch `devops/s2-api-image` starts from local `main` at `c3dfe08`. Cached `origin/main` was at `7d57884`. The three CI jobs cover Node, Python and Compose configuration. Remote branch protection and provider permissions still need verification before external setup.

| Check    | Local result                                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build    | Docker 29.4.3, Compose 5.1.3, clean build with pnpm 10.0.0 and Node 24.24.0. PID 1 ran as UID 1000.                                                                                                         |
| Tests    | 59 API tests passed with zero skips. API TypeScript, Drizzle check, repository formatting and Compose validation passed.                                                                                    |
| Database | Disposable PostgreSQL 18.7 with pg_trgm 1.6, pgcrypto 1.4 and vector 1.0.0. Two migration runs each left ten journal entries.                                                                               |
| Outage   | Live stayed at 200. Ready returned 200, 503 and 200. Legacy health returned 200 throughout and reported degraded during the outage. Zero API restarts.                                                      |
| HTTP     | Assigned port 8686 took precedence over APP_PORT 4000. Swagger UI and JSON returned 404. Headers and allowed origin passed. Each auth route returned 429 on request 21 despite varying forwarded addresses. |

The smoke test used an internal network, a fresh volume, generated credentials and reserved `.invalid` origins. The test project and volume were removed. The local image remains tagged `spendwise-api:s2local`. Storage, hosted proxy behavior and live services remain unverified.

## From source to process

Run from the repository root. In the Flatpak terminal, prefix Docker commands with `flatpak-spawn --host` to reach the host daemon.

```sh
docker compose --env-file .env.example config -q
docker build --no-cache -f infrastructure/docker/api.Dockerfile -t spendwise-api:s2local .
docker run --rm --network none --entrypoint id spendwise-api:s2local
pnpm --filter @spendwise/shared build
pnpm --filter @spendwise/api test
```

The final dot selects the build context. Docker applies [the root exclusions](../../.dockerignore) before sending files to the builder. The [Dockerfile](../../infrastructure/docker/api.Dockerfile) installs twice from the frozen lockfile so the compiler gets development tools and the runner gets production dependencies. A lockfile mismatch stops the build.

pnpm uses symbolic links. The API's shared package link points to `/app/packages/shared`, and dependency links point into `/app/node_modules/.pnpm`. Copying all three locations preserves these paths. TypeScript compiles the shared package first. Nest emits `dist/src/main.js` because the API compilation also includes the root-level Drizzle config. The working directory makes both the entry point and `./drizzle` resolve correctly.

The image runs Node directly as the built-in `node` user. PID 1 receives the container stop signal and Nest shutdown hooks close the pool. The image includes migration files. Run migrations separately with an explicitly selected direct database URL. The [Drizzle CLI config](../../apps/api/drizzle.config.ts) uses the process URL first and falls back to the root environment file locally. The runtime image omits the development CLI. The smoke test used the production Drizzle migrator in a one-off container.

## Network and failure handling

[Bootstrap](../../apps/api/src/main.ts) binds all container interfaces. `PORT` wins over `APP_PORT`, then 4000. `EXPOSE` documents a port. Publishing a host port requires a separate mapping. Inside the API, loopback reaches the API itself and the Compose service name `postgres` resolves to the database.

The [production guard](../../apps/api/src/common/config/production-config.guard.ts) validates injected values before listening. Use the [per-service inventory](phase-3-closeout.md#per-service-environment). Leave the ingestion job secret empty for synchronous parsing. The default proxy policy ignores forwarded addresses. An untrusted client could rotate those headers to evade the IP limit if every proxy were trusted.

Docker polls live. A traffic router can use ready to remove the instance while PostgreSQL recovers. The [pool](../../apps/api/src/database/database.service.ts) bounds connection and probe waits separately. A broken idle connection emits an error. The listener keeps the process alive while pg discards that connection. The next query can establish a fresh connection. A successful `SELECT 1` establishes connectivity only.

## Learning checkpoint

1. Predict which import fails if the runner loses `/app/packages/shared`. Verify the link with `docker run --rm --network none --entrypoint readlink spendwise-api:s2local node_modules/@spendwise/shared`.
2. Explain why a database outage should change readiness while liveness stays green. What happens if every replica restarts during the outage?
3. Interview question. How would you enforce a single login limit across three replicas behind a proxy? Discuss trusted client identity, atomic counters, expiry and failure behavior.

Next, coordinate the web and AI images, private bucket tests and CI scans with the DevOps collaborator. Agree on shared Compose and environment changes before editing those files.
