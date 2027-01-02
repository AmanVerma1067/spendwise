# Launch the SpendWise ledger pilot

Use a fresh project with synthetic records. One Render Free service serves the website and API from the same URL. Neon stores the ledger. There is no separate web host, storage subscription, AI provider or Redis service to set up.

**Budget rule** · Choose Free on both platforms. Stop if asked for payment details, a paid trial or an upgrade. If a billing account already has a payment method, check that spending beyond included usage is blocked. Render can suspend free services and takes time to wake after inactivity. This setup is for a personal demo. [Neon pricing](https://neon.com/pricing) · [Render Free limits](https://render.com/docs/free)

## 1. Neon

1. Sign in to [Neon](https://console.neon.tech/). Create a new Free PostgreSQL 18 project dedicated to this pilot. Choose a region near your Render region.
2. Choose the default branch in the sidebar's project and branch menu. Under **Postgres database**, select **Databases → Add database**. Name it exactly `spendwise_pilot`, select the project's default owner and click **Create**. Leave it empty. [Neon database instructions](https://neon.com/docs/manage/databases)
3. Select **Connect**, choose `spendwise_pilot` and turn **Connection pooling off**. Copy the direct PostgreSQL connection string privately. Check that the path ends with `/spendwise_pilot` before the question mark. Keep the TLS parameters. Paste the URL only into Render's secret field below. [Neon connection types](https://neon.com/docs/connect/connection-pooling)

## 2. Render

1. Open [Render](https://dashboard.render.com/), choose **New → Blueprint**, connect GitHub and grant access to the SpendWise repository.
2. Select the branch containing [render.yaml](../../render.yaml). Use `devops/ledger-pilot` while the PR is open or `main` after merge. Use `render.yaml` at the repository root.
3. Paste the direct URL into **DATABASE_URL**. Check the preview shows one **Free** web service. Applying the Blueprint starts deployment and authorizes the first boot to initialize that empty database. Choose **Deploy Blueprint** only after confirming the database name and $0 plan. [Render Blueprints](https://render.com/docs/infrastructure-as-code)
4. Wait for **Live**. In the service's **Environment** panel reveal the generated **REGISTRATION_INVITE**. Copy it privately. Open the service's HTTPS URL, choose **Create account** and enter the invitation code with a synthetic account. Subsequent sign-ins use email and password. The code is reusable until you rotate it and redeploy.

## What the pilot handles

The [pilot image](../../infrastructure/docker/pilot.Dockerfile) builds the shared library, exports the Next.js pages and compiles NestJS. The API serves the pages and handles same-origin requests under `/api/v1`. Registration checks the invite on the server. The web app hides document uploads, CSV imports and the assistant. The API omits the document and ingestion routes. The full local configuration still supports these features.

The Blueprint generates distinct signing, refresh, cron and invitation secrets. With `PILOT_INIT_EMPTY=true`, the [initializer](../../apps/api/src/database/pilot.ts) uses a direct database session and a lock to serialize first starts. It applies the Drizzle journal to a fresh dedicated database. Later starts verify the migration hashes and timestamps. Existing databases with unexpected history require separate review. This demo uses an owner connection, so keep it in a dedicated project. Production requires separate runtime privileges, tested recovery and the [security checklist](phase-4-cloud-devops.md#stage-7--security-and-cleanup).

## If setup stops

| Symptom                          | Action                                                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Render cannot find the Blueprint | Check GitHub access, selected branch and root file name.                                                             |
| Direct connection required       | In Neon select the correct database, turn off pooling, recopy the full URL and update only DATABASE_URL.             |
| Unexpected database or journal   | Stop. Check the selected project and database. Preserve existing data. Use a new isolated project for a fresh trial. |
| First visit takes time           | Let the free service wake. Check `/api/v1/health/live` and then `/api/v1/health/ready` for HTTP 200.                 |
| Registration returns 403         | Copy the current REGISTRATION_INVITE value from the service's environment. Check for spaces.                         |

For troubleshooting, share the failing step and a redacted error. Keep connection strings, passwords and invitations private.
