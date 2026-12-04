# Shared YouTube Connection HTTP 400 Investigation

## Status

The HTTP 400 root cause is confirmed against the configured Supabase project.
The production database is missing `public.live_room_state.session_paused`.
The repository already contains the versioned migration that adds it, but it
has not taken effect in the database queried during this investigation.

The migration has **not** been applied. The shared connection is not yet
verified end-to-end in production; applying the migration requires explicit
approval.

## Exact failing request

The frontend's shared connection provider calls:

```text
GET /api/live/youtube
```

The Express handler first reads the shared live-session state and then the
shared YouTube connection. Both reads use the same Supabase table query:

```text
GET /rest/v1/live_room_state
  ?room_key=eq.daavi
  &select=youtube_video_id,youtube_status,youtube_verified_at,
          youtube_updated_at,youtube_updated_by,
          youtube_updated_by_identity,session_id,session_video_id,
          session_status,session_paused,session_started_at,
          session_ended_at,session_updated_at,session_updated_by,
          session_updated_by_identity
  &limit=1
```

The database returned HTTP 400 with this safe PostgREST error body:

```json
{
  "code": "42703",
  "message": "column live_room_state.session_paused does not exist"
}
```

The backend passes through the Supabase 400 status. The browser reports the
generic shared-connection status error; it is not the source of the failure.

## Production database verification

Read-only requests using the configured Supabase URL and server credential
confirmed:

| Query | Result |
| --- | --- |
| The exact application `live_room_state` selection, including `session_paused` | HTTP 400, PostgreSQL code `42703` |
| YouTube fields only, excluding `session_paused` | HTTP 200; one row returned |
| Session fields only, excluding `session_paused` | HTTP 200; one row returned |

The existing row has a saved YouTube video ID and its stored YouTube status is
`unverified`. The ID and all credentials are intentionally omitted. A saved
URL is not proof that YouTube currently considers the broadcast live; the
existing server-side verifier remains responsible for that distinction.

## Schema and migration

The application selects `session_paused` in the shared state query. The
repository migration
[`20261204010000_shared_live_pause_control.sql`](../supabase/migrations/20261204010000_shared_live_pause_control.sql)
adds that column to `public.live_room_state` with
`ADD COLUMN IF NOT EXISTS`, plus a reset trigger and the authorized
`set_live_room_session_paused` RPC.

This migration is repeatable and non-destructive as written. It is the
required production schema change; a duplicate migration is not needed. It
does not disable RLS or grant direct table access to browser roles. No remote
migration was run.

The repair should be completed by applying this existing migration through the
approved Supabase migration workflow, then repeating the exact read above and
verifying it returns HTTP 200. The application should not silently omit the
missing field or pretend the schema is healthy; that would leave pause-state
operations out of sync.

## Shared architecture and role consistency

- The owner, developer, and viewer clients use the same backend-managed
  connection; the database stores a single `live_room_state` row for
  `room_key = 'daavi'`.
- Updates use server-only Supabase credentials and the existing restricted
  RPCs. The service-role key is not sent to the browser.
- Backend SSE publishes connection updates; the shared frontend provider
  listens for updates and falls back to polling while reconnecting.
- Existing backend integration tests verify owner, developer, and customer
  reads return the same saved connection, and that stale concurrent updates
  cannot replace an accepted stream.

These application tests use mocked/local stores. The actual production
dashboard and browser role flows were not exercised because the schema error
prevents the shared-state route from completing.

## URL handling and verification

The existing parser accepts HTTPS watch, `/live/`, `/embed/`, and `youtu.be`
links with valid 11-character video IDs. URL syntax does not mark a stream as
live. The backend verifier distinguishes live, upcoming, ended, not-live, and
unavailable results using the configured YouTube Data API where available.
This investigation did not query YouTube or alter the saved connection.

## Tests and changes

Targeted local tests passed: **25/25** across the shared live-room store,
owner/developer/customer API behavior, and YouTube URL handling. These tests
confirm repository behavior but do not replace the production database check.

No application source, Render configuration, production environment setting,
or remote database object was changed. The only file added for this
investigation is this report.

## Remaining requirements

1. Approve applying the existing
   `20261204010000_shared_live_pause_control.sql` migration to production.
2. After application, verify the full 15-column production read returns 200.
3. Then recheck the deployed owner connect/reload/verify flow, developer read,
   viewer read/embed, and SSE update propagation against the same saved row.

The local `backend/.env` is missing `SUPABASE_EXPECTED_PROJECT_REF`. The
backend's startup guard requires this owner-approved project reference when
using Supabase in development or production. Ensure the corresponding
environment variable is configured for any local production-mode verification
and in Render; do not guess its value. This missing local setting is separate
from the confirmed database-column error.
