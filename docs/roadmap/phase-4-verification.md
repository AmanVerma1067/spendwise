# SpendWise local verification · 2 January 2027

**Result.** All 143 automated checks passed on the working copy after configuring local storage CORS. The deployment branch still needs the API changes. Keep the rehearsal synthetic until the release blockers below are resolved. [Deployment instructions](phase-4-deployment.md)

## Git snapshot before this documentation update

| Check             | Result                                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current branch    | devops/s2-api-image at c3dfe08, same commit as local main                                                                                                                      |
| Live remote       | GitHub main at 17ed1de, merge of PR #9. The cached origin/main still showed 7d57884.                                                                                           |
| History           | One local-only merge commit and three GitHub-only merge commits. Both tracked trees equal cf8e3df413a00fe2af9c5caa74038c8fc66d9433.                                            |
| Working directory | 11 modified files, four untracked and nothing staged. Untracked items included .dockerignore, the production guard test, the API image guide and generated apps/web/AGENTS.md. |
| Private files     | Git ignored the root .env. Only data/raw/.gitkeep appeared in the tracked raw directory.                                                                                       |

The Phase 3 files are on both main branches. The working tree adds the Phase 4 changes. These results describe that working copy. A checkout of the remote main commit alone lacks the new image and probe behavior.

## Checks and limits

| Scope     | Evidence                                                                                                                                                                                                                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build     | Isolated source copy, Node 24.22.3, pnpm 10.0.0, frozen install with lifecycle scripts disabled. Shared, API, workers and Next.js production builds passed. Both default Next.js and webpack builds completed. Browser checks used webpack.                                                         |
| Workspace | 78 passed, comprising 16 shared, 59 API, one web and two worker tests. Typecheck and formatting passed. ESLint reported 11 web warnings and zero errors.                                                                                                                                            |
| Database  | 26 API integration tests passed. Disposable PostgreSQL 18.7 with vector 1.0.0, pg_trgm 1.6 and pgcrypto 1.4. Drizzle check and two migration runs succeeded with ten journal entries.                                                                                                               |
| AI        | 31 passed on Python 3.14.10 with real Tesseract 5.5, PDF extraction and a restricted vector login. Ruff and pip check passed. PyJWT emitted 70 deprecation warnings. Review compatibility before upgrading to PyJWT 3.                                                                              |
| Browser   | Eight passed with zero skips. Mobile 375×812 and desktop 1280×800 covered smoke, merchants, statement review and assistant confirmation. The test copy used installed Chromium headless build 1200 because Playwright requested unavailable build 1259. The repository configuration was preserved. |
| API image | Docker 29.4.3 rebuilt with cached layers. The production process ran as UID 1000 on assigned port 8686. Live stayed 200. Ready returned 200 → 503 → 200. Legacy health stayed 200. Zero restarts. The guide's separate outage rehearsal also passed.                                                |
| Storage   | Compose configuration validated. Pulls for minio/minio:latest and minio/mc:latest were denied. A separate temporary RustFS container served the browser tests. Anonymous GET and expired signed GET returned 403. A second tenant requesting a download link received 404.                          |

NestJS, FastAPI, Chromium, PostgreSQL and the S3-compatible store ran locally. Assistant browser drafts and provider responses included fixtures. No live model, managed storage, hosted ingress, CI execution, account billing controls or live database was tested. The worker suite did not exercise a real Redis queue.

## Release blockers

1. **Upload integrity.** An API-issued PUT link accepted two different five-byte bodies. Both returned 200. A fresh authorized GET returned the replacement bytes. A document appeared in the list before upload. Add pending and finalized states, server-side content verification, overwrite prevention and abandoned-upload cleanup. Test concurrent finalization, link reuse, mismatched bytes and access to pending objects through ingestion and search. [Current document service](../../apps/api/src/modules/documents/documents.service.ts)
2. **Public access.** Restrict registration on the server. Verify an uninvited registration fails. Disable the assistant entry point for a ledger-only pilot to avoid the default browser localhost request. [Auth controller](../../apps/api/src/modules/auth/auth.controller.ts) · [Assistant](../../apps/web/src/components/Assistant.tsx)
3. **Reproducible storage.** Both statement browser tests failed before configuring bucket CORS. After allowing the exact web origin, GET, PUT, HEAD and the content-type header, both passed. Review and test any replacement for MinIO before changing the shared Compose stack.
4. **Hosting.** Production startup requires HTTPS storage credentials. Verify an enforceable free storage option or implement an explicit storage-disabled mode. Keep real records off the hosted pilot until hosting suitability, password migration, privacy, restore and rollback have been reviewed.

## Reproduce the local storage check

This optional Bash exercise uses the tested RustFS image digest on Linux x86-64. It uses a fresh disposable container and a loopback port. Use a separate test checkout, synthetic records and an isolated, migrated database. Use the same shell for cleanup. The Docker CLI and curl with AWS signing support must be available.

```bash
vault_lab="sw-vault-$(date +%s)-$$"
export S3_ENDPOINT=http://127.0.0.1:45724
export S3_REGION=us-east-1 S3_BUCKET=test-vault S3_FORCE_PATH_STYLE=true
export S3_ACCESS_KEY=swtestaudit
export S3_SECRET_KEY="$(openssl rand -hex 24)"
export CORS_ORIGINS=http://127.0.0.1:45723
docker run --rm -d --name "$vault_lab" -p 127.0.0.1:45724:9000 \
  -e RUSTFS_ACCESS_KEY="$S3_ACCESS_KEY" -e RUSTFS_SECRET_KEY="$S3_SECRET_KEY" \
  -e RUSTFS_CONSOLE_ENABLE=false \
  rustfs/rustfs@sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620 /data
vault_sign=(--aws-sigv4 aws:amz:us-east-1:s3 --user "$S3_ACCESS_KEY:$S3_SECRET_KEY")
curl --retry 10 --retry-all-errors --retry-delay 1 -fsS "${vault_sign[@]}" \
  -X PUT "$S3_ENDPOINT/$S3_BUCKET"
cors_file=$(mktemp)
cat > "$cors_file" <<XML
<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <CORSRule>
    <AllowedOrigin>$CORS_ORIGINS</AllowedOrigin>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>Content-Type</AllowedHeader>
  </CORSRule>
</CORSConfiguration>
XML
curl -fsS "${vault_sign[@]}" -H 'Content-Type: application/xml' \
  -H "Content-MD5: $(openssl dgst -md5 -binary "$cors_file" | openssl base64)" \
  -T "$cors_file" "$S3_ENDPOINT/$S3_BUCKET?cors"
curl -i -X OPTIONS -H "Origin: $CORS_ORIGINS" \
  -H 'Access-Control-Request-Method: PUT' \
  -H 'Access-Control-Request-Headers: content-type' "$S3_ENDPOINT/$S3_BUCKET/probe"
```

Expect the exact origin in the OPTIONS response. Run the host API with those storage values and a disposable DATABASE_URL on port 45721. Build the web app with NEXT_PUBLIC_API_URL set to http://127.0.0.1:45721/api/v1 and serve it on 127.0.0.1 port 45723. Use separate environments for the web and AI. From the root run the statement test against those two test processes.

```bash
PLAYWRIGHT_BASE_URL=http://127.0.0.1:45723 \
STATEMENT_TEST_API=http://127.0.0.1:45721/api/v1 \
STATEMENT_E2E=isolated pnpm --filter @spendwise/web test:e2e tests/statement.spec.ts
```

Stop the test processes. Clean up only the storage container and file from this exercise.

```bash
docker stop "${vault_lab:?}"
rm -- "${cors_file:?}"
unset vault_lab vault_sign cors_file S3_ACCESS_KEY S3_SECRET_KEY S3_ENDPOINT S3_BUCKET S3_REGION S3_FORCE_PATH_STYLE CORS_ORIGINS
```
