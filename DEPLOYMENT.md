# Development and Deployment Guide

This guide covers the existing React/Vite frontend and Express backend deployed together as one Render Node web service. It does not authorize GitHub publication, a Render account connection, a Supabase connection, or a deployment.

## Requirements

- Node.js `24.22.1`, as pinned in [`.node-version`](./.node-version)
- npm
- Git
- A private GitHub repository and Render account only when the owner approves external setup

The root [`package-lock.json`](./package-lock.json) is authoritative. Install dependencies with `npm ci`; do not use `npm install` to update the lockfile unless dependency changes are intended and reviewed.

## Local development

From the repository root, copy [`backend/.env.example`](./backend/.env.example) to `backend/.env`:

```powershell
npm ci
Copy-Item backend\.env.example backend\.env
```

In `backend\.env`, set `DEV_AUTH_USERNAME`. Keep `SUPABASE_URL`, `SUPABASE_EXPECTED_PROJECT_REF`, and `SUPABASE_SERVICE_ROLE_KEY` empty for local-only development. When both Supabase URL and service-role key are set, the backend connects to that remote project; `NODE_ENV=development` does not make remote writes safe. A configured remote target must have an owner-approved project reference matching the URL.

Run the interactive setup to create local Owner and Developer credentials and generated local secrets:

```powershell
npm run setup:secrets
```

Never copy production credentials into `backend\.env`. This file is Git-ignored. For the frontend proxy, optionally copy [`.env.example`](./.env.example) to `.env.local`. The default Vite proxy targets `http://127.0.0.1:3001`; `DEV_BACKEND_URL` can override that development target. Leave `VITE_API_BASE_URL` empty for the normal same-origin/proxied setup. Vite variables prefixed with `VITE_` are included in the client build and must never contain credentials.

Start the backend and frontend in separate terminals:

```powershell
npm run backend
npm run dev
```

Or start both with `npm run dev:all`. Starting either backend command loads `backend/.env`; inspect the configured Supabase target first. Without Supabase credentials, development uses local JSON persistence under ignored `backend/data/`.

## Validation commands

Run these from the repository root:

```powershell
npm run test:backend
npm run lint
npm run build
npm run parse:sql
git diff --check
git diff --cached --check
```

The backend tests use test/fake persistence. `npm run build` writes generated output under ignored `dist/`. `npm run parse:sql` passes the configured local verification SQL to `sql-formatter`; it does not execute SQL, validate against a live PostgreSQL server, or prove a migration has been applied. Do not treat local checks as evidence of live Supabase behavior, Render deployment success, mobile compatibility, live-stream reliability, or capacity.

## Environment variables and secret boundaries

### Backend

The backend loads `backend/.env` locally. In Render, configure backend values through the service's Environment settings; the blueprint marks externally supplied values with `sync: false`.

Hosted startup requires:

- `NODE_ENV=production` (set in the Render blueprint).
- `DEV_AUTH_USERNAME` and bcrypt `DEV_AUTH_PASSWORD_HASH` for the Owner.
- `DEV_ADMIN_USERNAME` and bcrypt `DEV_ADMIN_PASSWORD_HASH` for the Developer.
- `DEV_SESSION_SECRET` with at least 32 characters.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
- `SUPABASE_EXPECTED_PROJECT_REF`, matching the Supabase URL's 20-character project reference. The backend checks this before creating database stores.

Additional backend variables:

- `PORT` is supplied by Render. `HOST` is optional; the server defaults to `0.0.0.0`.
- `APP_PUBLIC_ORIGIN` should be the deployed HTTPS origin, especially when push is enabled.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, and `PUSH_STORAGE_ENCRYPTION_KEY` are needed for push delivery. Keep private/encryption keys backend-only. `PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS` is only for an approved in-progress key rotation.
- `YOUTUBE_API_KEY` is optional and server-only.
- `CORS_ALLOWED_ORIGINS` is only needed if the frontend is hosted on a different origin; the current combined Render service is same-origin.
- `APP_VERSION` is optional display metadata.
- `LIVE_OPERATIONS_FILE`, `LIVE_ROOM_CONFIG_FILE`, and `PUSH_SUBSCRIPTIONS_FILE` are local persistence path overrides; do not use them to imply durable production storage.
- `SUPABASE_PUBLISHABLE_KEY` is used by the local setup helper, not as a frontend service-role credential.

### Frontend

- `VITE_API_BASE_URL` is an optional build-time API origin for a separately hosted frontend. Leave it unset for the current combined Render service.
- `DEV_BACKEND_URL` configures only the Vite development proxy. It is not a production API setting.
- Never place service-role keys, database passwords, dashboard credentials, session secrets, private VAPID keys, or encryption keys in root environment files or any `VITE_*` variable.

### Live invitation links and installation

The Owner, Developer, and customer share controls use the stable `https://premium-collections.onrender.com/live` invitation route. That route resolves the current Premium Collections session and only offers entry when the backend confirms the associated YouTube stream is ready; it does not encode a video ID or short-lived session token. The production Render service serves the SPA shell for deep links, and the service worker uses network-first navigation with the cached shell as an offline fallback. Both preserve `/live` as the browser route.

The web app manifest prefers same-origin link handling where the installed browser supports it. This is PWA link capture, not verified Android App Links; this repository has no native Android package or Android asset-links association. On iOS, external links are not configured as Universal Links and may open in Safari rather than the installed web app. The PWA starts at `/live`, and the invitation install screen keeps a **Continue to Live** link to the original route when automatic app launch is unavailable. The configured `APP_PUBLIC_ORIGIN` must match the confirmed production HTTPS origin used by shared links.

## GitHub review, commit, and push workflow

The intended deployment branch is `main`. Before changing or publishing anything:

1. Inspect `git status --short --branch`, `git diff --stat`, `git diff`, and `git diff --cached`.
2. Review every changed and untracked path. Do not stage entire directories or use `git add -A` for a large pre-existing worktree.
3. Confirm no secrets, local databases, customer records, generated output, or unapproved migrations are in the proposed set.
4. Stage only owner-approved paths explicitly, then inspect `git diff --cached --name-status`, `git diff --cached`, and `git diff --cached --check`.
5. Commit only the approved staged diff.
6. After the owner has approved the GitHub remote, push only the selected branch:

   ```powershell
   git push origin main
   ```

7. Confirm the local worktree and remote branch:

   ```powershell
   git status --short --branch
   git ls-remote --heads origin refs/heads/main
   ```

Never use `git push --mirror` or force-push for this repository; local agent/codex refs are not publication branches. Do not stage, commit, push, create a repository, or alter a remote without owner approval.

## Render automatic deployment

The root `render.yaml` defines exactly one Render web service named `premium-collections`. It uses the repository root, builds with `npm ci && npm run build`, starts with `npm run backend`, and checks `/api/health/ready`. It selects `main` and sets `autoDeployTrigger: commit`, so commits to `main` will trigger deployments after the private repository is connected and the Blueprint is synced. This local file does not connect Render or deploy anything by itself. The Blueprint omits a repository URL because the repository and remote are not set up yet; Render uses the repository containing the Blueprint.

Before the first Blueprint sync, inspect the target Render workspace and the Blueprint diff. This file defines one web service and no database or other managed resources. Render applies Blueprint configuration to an existing service with the same name, so without access to the Render account it is not possible to confirm whether `premium-collections` is new or an existing target. Do not sync until you verify the service identity and confirm the preview will not create a duplicate or update an unintended resource.

The first sync can create the service and start its initial build/deploy. Do not sync until the owner explicitly authorizes that deployment; after setup, commits to `main` will deploy automatically as configured.

After the owner connects the intended private GitHub repository and reviews the Blueprint preview:

1. Connect the intended private GitHub repository to Render and select the `main` branch.
2. Verify the preview contains only the intended `premium-collections` web service and check whether it will create or update an existing service. Stop if the target is ambiguous.
3. Confirm automatic deployment from `main` is intended; the Blueprint enables it with `autoDeployTrigger: commit`.
4. Enter the required environment values through Render's dashboard; do not put secret values in `render.yaml` or Git.
5. Confirm the configured Supabase URL and expected project reference are the owner-approved target. No database migration runs as part of the build or server start.
6. Inspect the Render build and runtime logs for the exact commit and startup errors.

Render's free tier has provider limits and is not unlimited or guaranteed to stay continuously available. The app currently uses one service instance; live event delivery and rate limits include process-local behavior, so this configuration does not establish horizontal-scaling readiness.

### Deployment verification

- `/api/health/live` reports process liveness only.
- `/api/health/ready` reports readiness only when the required database contract is operational; a 503 means the app is not ready.
- Confirm the deployed commit in Render, inspect build/runtime logs, and perform owner-approved customer and dashboard smoke tests using approved test data.
- Health checks and a successful build do not prove all application features or database migrations are correct.

### Failed deployment and rollback

1. Stop further pushes to `main` while investigating.
2. Inspect the failed deploy's build and runtime logs in Render; compare the deployed commit and configured environment variable names (never copy values into reports).
3. Use Render's supported rollback action to return to the last known-good application deploy, or revert the faulty application commit through a reviewed follow-up commit and let the normal deploy process run.
4. Recheck `/api/health/live`, `/api/health/ready`, and the approved smoke tests.
5. Treat database changes separately. Render build/start does not apply migrations, and rolling back application code does not roll back a database schema or restore data. Do not attempt a migration rollback or cleanup without a separately approved database plan and recovery procedure.

## Database and migration safety

Local migration files are proposals, not evidence that a migration has been applied remotely. See [Supabase setup and migration guidance](./supabase/README.md). The phase-2 follow-up and its dependent push-delivery migrations are kept under `supabase/review/`, outside the Supabase CLI migration path, until their dependency and approval status are resolved. Before any remote database operation:

1. Confirm with the owner that the exact project is isolated staging; never infer that from `NODE_ENV`, a local file, or a configured URL.
2. Review the migration diff, dependencies, RLS/grants, and compatibility with the deployed application.
3. Keep review-only SQL under `supabase/review/`; do not move it into `supabase/migrations/` without explicit approval. Do not remove `live_share_events` solely because a current runtime caller was not found.
4. Obtain explicit owner approval for the exact migration set and operation.
5. Use the approved staging procedure, take/confirm a recovery point, apply through the approved process, and verify migration history and schema behavior.
6. Plan production separately. Do not use a deploy hook or automatic build to apply migrations.

`npm run db:lint:secure` and `npm run setup:supabase` can interact with the locally linked/selected Supabase project. Use neither until the target is classified and the owner approves the operation. `npm run parse:sql` is local syntax parsing only.

## Future AI coding agents

- Read `CLAUDE.md`, this guide, the relevant README, and current Git status before editing.
- Preserve the existing React/TypeScript/Vite, Express, Supabase, and official YouTube embed architecture.
- Preserve the three experiences and exactly two dashboards; do not add helper accounts, TikTok authentication, YouTube chat as the app comment system, or unapproved payment/streaming services.
- Do not casually remove live-room controls, session history, moderation, audit behavior, or PWA/update protections.
- Never discard or rewrite existing owner work, stage/unstage it, or change migrations without task-specific approval.
- Validate backend tests, lint, production build, SQL parsing, and Git diff checks when applicable. State clearly which checks were not run.
- Do not connect accounts, inspect or modify remote Supabase, publish, or deploy unless separately approved.
