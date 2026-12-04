# Database Staging Setup Guide

**Purpose:** Prepare an isolated, owner-approved Premium Collections staging environment without contacting or changing the currently configured Supabase project.

## Current state

- The locally configured Supabase target has not been classified as production, staging, or development. Do not use it for staging tests.
- No separate staging project/reference or staging credential set has been identified.
- Files under `supabase/migrations/` are local candidates, not proof of what is deployed.
- The phase-2 follow-up and dependent push-delivery SQL are kept under `supabase/review/`; do not apply the remaining migration directory until the dependency is resolved.
- No database connection, migration, remote schema inspection, data copy, or deployment is part of this guide.

## Owner prerequisites

Obtain all of the following before configuration:

1. A separate Supabase project created or explicitly approved by the project owner for **non-production staging**.
2. The exact approved project reference and HTTPS Supabase project URL, verified by the owner from the organization/project console.
3. Staging-only service-role key and (if used by the migration operator) staging database password, delivered using an approved secret manager.
4. An explicitly approved migration list/order and decision on the review-only migration and unused `live_share_events` object.
5. Approval for a separate staging backend and frontend origin, and for disposable test data and device subscriptions.

Do not use production credentials, production data, or the unknown configured project. Do not paste credentials into chat, issue trackers, source code, this document, frontend variables, logs, or shell history.

## Environment isolation

Create a separate backend service or isolated deployment environment and separate frontend origin. Keep all values in that service's secret/configuration store, not in this repository.

| Variable / setting | Staging requirement |
|---|---|
| `NODE_ENV` | Use the production-hardened runtime mode for a hosted staging deployment; identify staging through separate service, origin, project reference, and secret scope. The current backend applies several hardening checks specifically in production mode. |
| `SUPABASE_URL` | Owner-approved staging HTTPS project URL only. |
| `SUPABASE_SERVICE_ROLE_KEY` | Staging-only secret. Server runtime only; never `VITE_*`. |
| `SUPABASE_EXPECTED_PROJECT_REF` | Must exactly match the staging URL's project reference. The backend's fail-closed guard requires expected-reference alignment for remote development and complete staging configuration. |
| Owner/Developer credentials and `DEV_SESSION_SECRET` | Unique staging-only values; do not copy production credentials or signing secrets. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_STORAGE_ENCRYPTION_KEY` | Separate staging values and test-only subscriptions. Do not use production keys or notify real subscribed devices. |
| `APP_PUBLIC_ORIGIN` | Exact staging frontend HTTPS origin for allowed-origin/push behavior. |
| `YOUTUBE_API_KEY` | Optional server-only key; use only if provider verification is required for staging. |
| Frontend API base/CORS configuration | Point only to the staging backend and allow only the staging frontend origin. Do not use a production API origin. |

Hosted staging must not fall back to local JSON and still be called a staging integration test. Confirm which stores report Supabase persistence before testing; if any relevant store selects a local adapter, stop and correct the environment.

## Safe setup sequence

### 1. Confirm target identity

- Record the owner-approved staging project reference in the deployment change record.
- Verify the URL hostname reference equals `SUPABASE_EXPECTED_PROJECT_REF`.
- Verify that the running service's secret scope contains only staging credentials.
- Ensure no inherited production environment variables or linked CLI project can override the intended target.
- Confirm a deliberate mismatch or missing required staging value aborts startup; do not weaken the guard to get the service running.

### 2. Review migration plan

- Read [Supabase setup and migration guidance](./supabase/README.md) and inspect the ordered migration directory.
- Obtain explicit review/owner disposition for the phase-2 follow-up and dependent push-delivery SQL under `supabase/review/` before creating an approved migration sequence.
- Decide whether `20261202150000_live_share_events.sql` is part of the desired schema despite having no current application caller.
- Compare all selected migration files and function signatures with the approved plan. Review `SECURITY DEFINER` search paths, object qualification, RLS/grants, indexes, triggers, and data-retention behavior.
- Do not use `--include-all`, rewrite migration history, apply only the latest migration, or infer applied status from timestamps.

### 3. Apply only to the approved empty/isolated stage

An authorized operator may apply the owner-approved sequence to the confirmed staging project using the project's approved migration workflow. This guide does not authorize applying migrations. Do not copy production records, import real customer identities, or invoke the cleanup RPC during initial setup.

After application, use an approved read-only verification to compare migration ledger, tables/columns/constraints/indexes, RLS/policies/grants, functions and signatures, and triggers with the reviewed plan. Keep the report free of credentials and customer data.

### 4. Run disposable integration tests

Use clearly synthetic records and staging-only browser/device accounts:

- Customer identities with unique device cookies; test duplicate TikTok display names.
- A non-production YouTube broadcast/video only if required; otherwise test verified/unverified guards with controlled provider mocks.
- Disposable app-session, comments, reactions, claims, announcements, settings and moderation records.
- Push subscriptions only on test devices and with staging VAPID values.
- A small set of Owner and Developer test accounts scoped to staging.

Verify API write → database read → second client read for each persistence feature. Also verify server-side role authorization, validation/error behavior, RLS/grants and deletion/retention rules. Clearly distinguish local fake tests, staging database tests, and provider/device tests in results.

### 5. Cleanup and teardown

- Use the approved staging retention/cleanup preview and explicit confirmation only after test owners approve cleanup.
- Verify that cleanup affects only identified synthetic staging records.
- Revoke staging credentials and remove test subscriptions when the test project is retired.
- Do not run any cleanup or credential rotation against the unknown project.

## Required sign-off record

Before calling staging complete, record:

- Owner, date, and explicit non-production classification.
- Staging project reference and backend/frontend origins (not secrets).
- Migration approval, ordered file list, operator, result, and migration-ledger comparison.
- Backend persistence mode and expected-reference check.
- Test run identifiers/results, feature coverage, test-device list, and cleanup result.
- Any blocked RPC, schema discrepancy, provider/device limitation, or unresolved security review.

## Publication boundary

Staging success is not publication approval. Do not deploy/publish, switch production credentials, run production migrations, send notifications to real customers, or use paid services without a separate explicit approval.
