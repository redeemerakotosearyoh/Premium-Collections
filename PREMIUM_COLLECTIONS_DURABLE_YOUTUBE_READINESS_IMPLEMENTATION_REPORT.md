# Premium Collections Durable YouTube Readiness Implementation Report

## 1. Original architecture

The previous authority was a process-local `Map` with 45-second expiry timers. It failed across backend restarts and instances and was not session-generation-bound in the database.

## 2. New architecture

The local file store now persists readiness in the existing live-room JSON record. Supabase integration uses a new `youtube_playback_readiness` table and server-only RPC operations. Readiness is checked by video ID, connection generation, server expiry, playback status and active session.

## 3. Files modified

- `backend/src/liveRoomStore.js`
- `backend/src/supabaseLiveRoomStore.js`
- `backend/src/server.js`
- `src/features/live/sharedYouTubeConnectionContext.ts`
- `src/features/live/SharedYouTubeConnection.tsx`
- `src/features/live/youtubePlayerReadiness.ts`
- Owner and Developer readiness call sites
- `backend/test/durable-youtube-readiness.test.js`

## 4. Database design

The migration adds connection generation to `public.live_room_state` and creates `public.youtube_playback_readiness` with:

- room key
- canonical video ID
- connection generation
- optional application session ID
- authenticated reporter identity
- player instance UUID
- monotonic per-instance sequence
- playback status
- server-reported timestamp
- authoritative expiry timestamp

## 5. Migration

Filename: `supabase/migrations/20261206090000_durable_youtube_readiness.sql`

The migration is idempotent where PostgreSQL supports additive DDL and replaces relevant live-room RPCs.

## 6. RPC operations

- `report_live_room_youtube_readiness`
- `get_live_room_youtube_readiness`
- `invalidate_live_room_youtube_readiness`
- Replaced `set_live_room_youtube`
- Replaced `set_live_room_session`

The start RPC locks live-room state, verifies provider and connection generation, locks a current unexpired playing readiness row, and starts or returns the current session in one transaction.

## 7. Backend integration

The process-local readiness Map and timers are removed. Backend start and customer session reads call the store readiness authority. Local JSON persists readiness for development; production uses the Supabase RPC/table.

Database or store failure now fails closed rather than falling back to process memory.

## 8. Restart and multi-instance verification

- Local persistence is verified across a recreated store instance.
- Supabase store RPC request paths are tested.
- Real PostgreSQL restart/concurrency behavior remains `PARTIALLY VERIFIED` until the migration is applied and integration-tested.

## 9. Session and admission safety

Session start, end and video replacement invalidate or bind readiness. Customer admission still independently requires the live session, no pause, matching connection/provider state and current playing readiness.

## 10. Tests

Validation completed:

- New local restart/generation tests: passed
- Existing YouTube and shared-session tests: passed
- Full backend suite: 163 passed, 0 failed
- Lint: passed
- Build: passed
- `git diff --check`: passed

## 11. Remaining blockers

- Migration not applied remotely.
- Real PostgreSQL concurrency and restart testing requires the migration.
- Supabase RPC behavior can only be fully verified after approved remote migration.

## 12. Remote migration steps

Apply only after separate approval:

```text
npx supabase db push
```

Verify the new table, RPC signatures, grants and `live_room_state.youtube_connection_generation` in the approved remote project.

## 13. Restriction confirmation

No remote database write or migration was performed. No Render deployment, Git commit or push occurred. No credentials were exposed or changed.

## Requirement classifications

- IMPLEMENTED: local durable readiness, generation/versioning, video invalidation, session binding, server expiry, store integration.
- TESTED: local restart persistence, generation mismatch, session-start readiness.
- PARTIALLY VERIFIED: Supabase RPC requests and migration structure.
- BLOCKED: real PostgreSQL/RPC concurrency, remote restart and multi-instance behavior until migration approval and deployment.
