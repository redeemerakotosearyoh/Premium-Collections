# Premium Collections Durable YouTube Readiness Correction Report

## 1. Files changed

- `supabase/migrations/20261206090000_durable_youtube_readiness.sql`
- `backend/src/liveRoomStore.js`
- `backend/src/supabaseLiveRoomStore.js`
- `backend/src/server.js`
- `src/features/live/sharedYouTubeConnectionContext.ts`
- `src/features/live/sharedLiveSessionContext.ts`
- `backend/test/durable-youtube-readiness.test.js`
- `backend/test/customer-experience.test.js`
- `backend/test/shared-live-activity.test.js`
- `PREMIUM_COLLECTIONS_DURABLE_YOUTUBE_READINESS_CORRECTION_REPORT.md`

## 2. Root-cause corrections

### Final edge-case corrections

- The readiness RPC now checks the assigned player record before accepting a competing instance. A competing claim is rejected only while the assigned lease remains unexpired; expired or missing records permit serialized takeover.
- Monotonic sequence protection remains player-specific, and the locked `live_room_state` row serializes competing claims.
- Required RPC parameters now reject NULL where required, including `p_is_live`, actor fields, connection generation and playback status.
- The pause reset trigger remains limited to updates of `session_id` and `session_status`, so unrelated or pause/resume updates do not change `session_paused`.

### Session pause dependency

The durable migration could previously run without `live_room_state.session_paused`, while its replacement `set_live_room_session` function writes that column. The migration now adds `session_paused` with a safe default and defines the session-transition reset trigger.

Migration ordering remains chronological: the earlier pause migration remains the primary pause-state migration, while this later migration provides a defensive additive dependency and trigger if `session_paused` is missing.

### Connection generation

Every genuine YouTube connection update now increments `youtube_connection_generation`, including reconnecting the identical video ID. The local JSON store performs the same increment. Old player reports fail against the old generation.

Provider re-verification updates verification state but does not itself increment the connection generation.

### Database permissions

The readiness table is explicitly revoked from `PUBLIC`, `anon`, and `authenticated`. Direct table privileges are granted only to `service_role` with SELECT, INSERT, UPDATE and DELETE.

The readiness, invalidation, session and connection RPCs are revoked from public roles and granted to `service_role`. The trigger reset function is also revoked from public roles.

RLS remains enabled on `youtube_playback_readiness`.

### Provider freshness

Provider verification is valid for five minutes. Server session start, local readiness checks, Supabase readiness retrieval and frontend session predicates reject verification older than this interval.

This policy is independent of the 45-second player readiness lease and does not claim browser playback proof.

### Session matching

Before a session starts, readiness must be session-unbound. Once a session is live, readiness must match the exact session ID. The session-start RPC locks state and binds the accepted readiness row to the newly generated session while starting it.

Session end invalidates readiness. A stale prior-session record cannot authorize a new session.

### Production authority

Hosted production/staging environments require Supabase credentials. Database/store failures return errors without falling back to local JSON or process memory.

Development and test environments may use the local store.

## 3. Migration and RPC operations

Migration:

`supabase/migrations/20261206090000_durable_youtube_readiness.sql`

Key RPCs:

- `report_live_room_youtube_readiness`
- `get_live_room_youtube_readiness`
- `invalidate_live_room_youtube_readiness`
- replacement `set_live_room_youtube`
- replacement `set_live_room_session`

The migration removes the old four-argument `set_live_room_session` overload so privileged readiness rules cannot be bypassed through the legacy RPC.

## 4. Test results

- Durable targeted tests: passed
- Full `npm run test:backend`: 167 passed, 0 failed
- `npm run lint`: passed
- `npm run build`: passed
- SQL review script: passed
- `git diff --check`: passed

Mocked tests cover local persistence, generation changes, stale sequences, concurrent player instances, provider-expiry rules and migration dependency text.

No real PostgreSQL or disposable Supabase instance was started, so actual PostgreSQL concurrency and RPC execution remain unverified.

## 5. Requirement classifications

- IMPLEMENTED: pause-column dependency, generation semantics, provider freshness, exact session matching, table/function permissions, fail-closed hosted authority.
- TESTED: local persistence and mocked store/RPC behavior.
- PARTIALLY VERIFIED: migration structure and SQL review checks.
- BLOCKED: real PostgreSQL transaction/RPC behavior until the migration is applied to an approved disposable or production environment.

## 6. Remaining remote migration steps

Before remote deployment:

1. Apply the migration only through separately approved Supabase migration procedures.
2. Verify `live_room_state.session_paused`.
3. Verify `live_room_state.youtube_connection_generation`.
4. Verify table privileges and RLS.
5. Verify RPC signatures and service-role grants.
6. Run disposable PostgreSQL concurrency tests.

The migration was not applied.

## 7. Restrictions

No remote Supabase database or migration was changed.

No Render settings or deployment changed.

No Git commit or push occurred.

No secrets or credentials were printed or modified.
