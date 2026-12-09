# Premium Collections — Master Prompt 3 Staging Safety Report

**Date:** 2026-12-04  
**Scope:** Read-only inspection of Supabase configuration, local environment isolation, deployment references, and migration sources. No Supabase database request or write was made.

## 1. Current Supabase project classification

**Classification: Unknown / unclassified. Treat as production-sensitive until the owner confirms otherwise.**

The local `backend/.env` identifies project reference `drqjlayhoxpmvkworyyu`. Its configured expected reference and local Supabase CLI project reference match that URL. This confirms which project the local configuration targets, but does not establish whether the project is production, development, or staging. `NODE_ENV=development` is not evidence of database classification.

No separate staging project or credential set is configured or identified in the repository. Whether one exists in the owner's Supabase account cannot be determined from local files.

## 2. Configuration and security findings

- The local backend environment has Supabase URL, expected reference, and service-role key configured. Secret values were not printed or included here.
- When both the URL and service-role key are set, backend store selection uses Supabase—even with `NODE_ENV=development`. Avoid local backend operations that could access this unclassified target until its owner classifies it.
- The current reference guard checks that the URL matches `SUPABASE_EXPECTED_PROJECT_REF`; it does not prove that the matched project is approved for the environment.
- Root `.env.example` contains frontend development proxy settings only. `backend/.env.example` has blank Supabase fields and advises approval before configuration.
- `.gitignore` excludes environment files. `backend/.env` is ignored and not tracked. No Supabase service-role references were found in frontend source.
- The local `render.yaml` defines one Free web service, `premium-collections`, on `main` with automatic deployment on commits. It has no staging service; externally supplied values are marked `sync: false`. The Render account's actual environment was not inspected.

## 3. Proposed environment separation

| Environment | Proposed configuration |
|---|---|
| Local development | Keep Supabase URL, expected reference, and service-role key unset by default; use local JSON persistence. |
| Staging | Use a separate Supabase project and isolated staging backend/service, with staging-only secrets, origins, dashboard credentials, and synthetic test data. |
| Production | Keep production credentials only in the production service's secret settings. Never copy them into local or staging environments. |

Before implementation, add environment-specific startup checks backed by owner-approved project-reference allowlists. Local development should default to local persistence and fail safely on an unapproved remote target. A URL/reference equality check alone is not sufficient isolation.

## 4. Staging project setup

No project was created or accessed. The owner should check the Supabase organization/dashboard, then identify an existing isolated project or create a separate one through the [Supabase Dashboard](https://supabase.com/dashboard). Do not use the unclassified project as staging.

Supabase's current [pricing page](https://supabase.com/pricing) lists a Free plan that may suit disposable, low-volume staging if its limits fit. It lists a 500 MB database limit, a maximum of two active projects, and pausing after a week of inactivity. Free projects also lack downloadable backups. Review current limits before relying on this plan; it is not a production availability or load-test guarantee.

If creating staging, use a unique project, synthetic data only, and a strong database password. Obtain the project URL/reference and server-side key in the dashboard and store them in an approved secret manager or isolated staging service settings. Do not paste secrets into chat. Do not alter production Render settings.

## 5. Migration findings

- `20261130010209_customer_identities.sql` precedes the core live-operations migration.
- `20261130012200_shared_live_operations.sql` creates `live_room_state`, its session fields, and `audit_logs`.
- `20261204010000_shared_live_pause_control.sql` adds `live_room_state.session_paused`, the reset trigger, and `set_live_room_session_paused(boolean, text, text)`.
- The backend reads `session_paused`, calls that RPC with matching argument names, and includes the RPC in its readiness contract. The local migration definition appears consistent with that backend contract.
- `20261204020000_live_overlay_size_positions_and_timed_mutes.sql` relies on `live_session_overlays` from `20261130023000_live_announcements_and_session_overlays.sql` and `live_customer_moderation` from `20261201000000_live_session_text_and_viewer_moderation.sql`.
- There are 17 SQL files in `supabase/migrations/` and seven in `supabase/review/`. The repository's Supabase README says the migration directory is not certified as a complete clean-install sequence and keeps phase-2 and dependent push SQL under review. The readiness contract also expects objects supplied by that review-only work.
- Local migration files and CLI link metadata do not show what has been applied remotely. No remote migration ledger or schema was inspected; actual presence of `session_paused` and the pause RPC remains unknown.

Before any future migration, the owner and reviewer must approve the exact migration list and order, resolve review-only dependencies, and compare the selected files against the **staging** schema and migration ledger.

## 6. Required owner actions

1. Confirm the classification of project `drqjlayhoxpmvkworyyu`; until then, do not use it as staging.
2. Identify or create a separate staging project and record its owner-approved project reference.
3. Keep staging credentials in a staging-only secret scope; do not share secrets in chat or frontend variables.
4. Approve a separate staging backend/service and environment-isolation implementation.
5. Resolve the review-only migration dependencies and approve an exact migration plan before any staging database work.

## 7. Changes and operations

No files were modified for this audit. Pre-existing worktree changes and reports were left untouched. Only read-only Git inspection was performed; no files were staged, committed, or pushed.

No remote Supabase database/API request, SQL execution, migration, database write, Render configuration change, or deployment occurred. Public Supabase documentation was consulted for current Free-plan limits.

**Staging isolation has not been established. Further implementation or database access requires explicit owner approval.**
