# Render Production Health Check Report

## Summary

The Render health-check endpoint existed, and the backend already listened on
Render's `PORT` and `0.0.0.0`. The timeout originated in the readiness check:
it ran the full Supabase database inspection, including many table and RPC
checks, synchronously during each request without an overall deadline. The
Supabase REST client's timeout also ended after response headers arrived, so a
stalled response body could leave a request waiting indefinitely.

The health endpoints now respond within bounded time. Detailed database
diagnostics remain available separately for the developer dashboard.

## Changes made

- Added database-independent liveness endpoints:
  - `GET /api/health`
  - `GET /api/health/live` (preserved for compatibility)
- Changed `GET /api/health/ready` to perform a read-only probe of the core
  `live_room_state` table instead of running the full database inspection.
- Bounded the readiness probe's Supabase request to 2 seconds and the overall
  readiness route to 3 seconds. On unavailable or unconfigured database
  dependencies, readiness returns HTTP 503 with a safe diagnostic response.
- Extended Supabase request timeouts to include response-body reads and
  preserved the existing `AbortError` behavior.
- Added regression coverage for endpoint statuses, stalled dependencies, core
  table readiness, and response-body timeouts.

## Files changed

- [`backend/src/server.js`](../backend/src/server.js)
- [`backend/src/databaseControlCentre.js`](../backend/src/databaseControlCentre.js)
- [`backend/src/supabaseRestClient.js`](../backend/src/supabaseRestClient.js)
- [`backend/test/production-runtime.test.js`](../backend/test/production-runtime.test.js)
- [`backend/test/database-control-centre.test.js`](../backend/test/database-control-centre.test.js)
- [`backend/test/supabase-rest-client.test.js`](../backend/test/supabase-rest-client.test.js)

## Verification

| Check | Result |
| --- | --- |
| Backend test suite | Passed: 158 tests |
| Lint | Passed |
| TypeScript and production build | Passed |
| SQL verification parser | Passed |
| `git diff --check` | Passed |
| Health endpoint integration tests | Passed with a mocked database dependency |

The production build reports a non-blocking large JavaScript chunk warning.
Health endpoint tests did not connect to the production Supabase project.

## Render configuration

- Health Check Path: `/api/health/ready`
- Build Command: `npm ci && npm run build` (no change required)
- Start Command: `npm run backend` (no change required)
- Environment variables: no configuration change was made. Confirm that the
  existing production Supabase variables and other required secrets are set
  correctly in Render; secret values are intentionally not included here.

The local `render.yaml` already uses the health path and commands above. No
Render deployment or remote database changes were made.

## Remaining uncertainty

The local source confirms the unbounded full-diagnostic path and the response
body timeout gap. Without Render and Supabase logs, it is not possible to
identify which specific remote request stalled or establish whether the live
project has a missing table, RPC, or configuration value. Some diagnostic SQL
is kept under `supabase/review/`; no migration was applied as part of this fix.

The local tests verify the health behavior with a mocked database. They do not
establish that the production Supabase project is reachable or that the Render
deployment is healthy.

## Local commit

- Commit: `0d89b04fb2fe93d54fd7367faf657ee518027378`
- Subject: `Fix Render production health checks`
- Push: not performed; the local branch is one commit ahead of `origin/main`.
- Staged-file review: contained only the health-check implementation and its
  regression tests. No `.env` or private-key files, or recognizable
  key/token-pattern matches, were found in the staged files.

Files included in the commit:

- `backend/src/server.js`
- `backend/src/databaseControlCentre.js`
- `backend/src/supabaseRestClient.js`
- `backend/test/production-runtime.test.js`
- `backend/test/database-control-centre.test.js`
- `backend/test/supabase-rest-client.test.js`

This report was not included in that commit.
