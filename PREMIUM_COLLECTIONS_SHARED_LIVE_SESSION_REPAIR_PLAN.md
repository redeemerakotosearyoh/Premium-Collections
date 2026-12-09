# Premium Collections — Shared Live-Session Repair Plan

**Status:** Planning only; no source, database, or configuration changes were made.  
**Remote state:** Not rechecked. The earlier HTTP 400 / PostgreSQL `42703` report remains a prior finding, not a current observation.

## 1. Confirmed local source findings

- **Shared read dependency — CONFIRMED:** `SupabaseLiveRoomStore.stateColumns` selects `session_paused`. Both `getLiveSession()` and `getYouTubeConnection()` use `#readState()`, so a missing selected column breaks both session and YouTube reads. The `state.session_paused === true` conversion is reached only after the REST query succeeds. See [`supabaseLiveRoomStore.js`](./backend/src/supabaseLiveRoomStore.js#L3), [`getLiveSession()`](./backend/src/supabaseLiveRoomStore.js#L34), and [`#readState()`](./backend/src/supabaseLiveRoomStore.js#L224).
- **Affected routes — CONFIRMED:** session status and its event stream read the session [server.js](./backend/src/server.js#L580); the YouTube status route reads session state before the connection [server.js](./backend/src/server.js#L514); starting reads the connection before verification [server.js](./backend/src/server.js#L635); pause/resume reads the current session before calling its RPC [server.js](./backend/src/server.js#L831); and the operations snapshot reads session state [server.js](./backend/src/server.js#L1193). These operations fail at the common read if the reported missing-column condition is present.
- **Error behavior — CONFIRMED:** `SupabaseRestClient` throws an error containing the HTTP status but not the PostgREST error body [supabaseRestClient.js](./backend/src/supabaseRestClient.js#L98). The server error handler returns that status/message [server.js](./backend/src/server.js#L2601). The frontend session and YouTube providers record failed reads [SharedLiveSession.tsx](./src/features/live/SharedLiveSession.tsx#L29) [SharedYouTubeConnection.tsx](./src/features/live/SharedYouTubeConnection.tsx#L29).
- **Shared dashboard state — CONFIRMED:** the root mounts one `SharedYouTubeConnectionProvider` and one `SharedLiveSessionProvider` around the app [main.tsx](./src/main.tsx#L22). Business Owner and Developer surfaces consume those shared providers; preserve this arrangement.
- **Customer entry — CONFIRMED:** eligibility checks live status, IDs/video match, and YouTube verification, but does not check `isPaused` [sharedLiveSessionContext.ts](./src/features/live/sharedLiveSessionContext.ts#L19). The app's auto-entry path also requires successful, non-loading session and connection reads [App.tsx](./src/App.tsx#L355) [App.tsx](./src/App.tsx#L359) [App.tsx](./src/App.tsx#L388). A read error therefore prevents automatic entry.
- **Customer comments — CONFIRMED:** the customer UI enables engagement when the app-session status is `live`, without checking pause state [CustomerLiveRoom.tsx](./src/features/customer/CustomerLiveRoom.tsx#L52). Backend live-write handlers should enforce the intended paused behavior too; frontend gating alone is insufficient.
- **Pause and YouTube playback — CONFIRMED:** `isPaused` is passed to the embedded player from the customer placeholder and dashboard surfaces [LiveVideoPlaceholder.tsx](./src/features/customer/components/LiveVideoPlaceholder.tsx#L61) [LiveStudioWorkspace.tsx](./src/features/business/dashboard/LiveStudioWorkspace.tsx#L453) [DeveloperLiveMonitor.tsx](./src/features/developer/DeveloperLiveMonitor.tsx#L857) [DeveloperDashboard.tsx](./src/features/developer/DeveloperDashboard.tsx#L1309). Its effect calls `pauseVideo()` / `playVideo()` [YouTubeLivePlayer.tsx](./src/features/live/YouTubeLivePlayer.tsx#L172). This pauses/resumes each embedded player's playback; it does not pause the broadcaster's YouTube transmission.
- **End-session separation — CONFIRMED locally:** the end route calls `set_live_room_session` [server.js](./backend/src/server.js#L876). The local base migration updates Premium Collections session state to `offline` [20261130012200_shared_live_operations.sql](./supabase/migrations/20261130012200_shared_live_operations.sql#L293); it does not call YouTube to stop the broadcast. Remote RPC availability is **NOT VERIFIED**.
- **Mutation response nuance — CONFIRMED:** the base `set_live_room_session` JSON omits `isPaused`; frontend parsing defaults a missing value to false. The pause RPC response includes it. The reset trigger should set false on session start/end if the pause migration is installed. Prefer an explicit boolean in mutation responses rather than relying on a client default.

## 2. Database objects and dependencies

The local migration sequence indicates:

1. [`20261130012200_shared_live_operations.sql`](./supabase/migrations/20261130012200_shared_live_operations.sql#L1) creates the shared `live_room_state` structure, related live-session storage, audit storage, and the `set_live_room_session` RPC used for start/end.
2. [`20261204010000_shared_live_pause_control.sql`](./supabase/migrations/20261204010000_shared_live_pause_control.sql#L1) adds `session_paused` as `boolean not null default false`; defines `reset_live_room_pause_state()` and the `live_room_state_reset_pause` trigger; and defines `set_live_room_session_paused(boolean, text, text)`.
3. The pause RPC writes pause state and an audit record, returns `isPaused`, and the migration revokes public-facing execution then grants execution to the backend's `service_role` [migration](./supabase/migrations/20261204010000_shared_live_pause_control.sql#L24) [migration](./supabase/migrations/20261204010000_shared_live_pause_control.sql#L98).

The store's shared projection also selects these columns from `live_room_state`: `youtube_video_id`, `youtube_status`, `youtube_verified_at`, `youtube_updated_at`, `youtube_updated_by`, `youtube_updated_by_identity`, `session_id`, `session_video_id`, `session_status`, `session_paused`, `session_started_at`, `session_ended_at`, `session_updated_at`, `session_updated_by`, and `session_updated_by_identity` [supabaseLiveRoomStore.js](./backend/src/supabaseLiveRoomStore.js#L3). The base migration supplies the shared session fields; [`20261130024000_youtube_live_verification.sql`](./supabase/migrations/20261130024000_youtube_live_verification.sql#L1) adds YouTube status/verification fields; [`20261201090000_youtube_data_api_verification.sql`](./supabase/migrations/20261201090000_youtube_data_api_verification.sql#L8) creates the verification RPC; and [`20261202090000_youtube_upcoming_broadcasts.sql`](./supabase/migrations/20261202090000_youtube_upcoming_broadcasts.sql#L1) expands supported connection states and replaces verification behavior. The store also calls YouTube connection RPCs including `set_live_room_youtube`, `set_live_room_youtube_verification`, `set_live_room_youtube_status`, and `clear_live_room_youtube` [supabaseLiveRoomStore.js](./backend/src/supabaseLiveRoomStore.js#L60) [supabaseLiveRoomStore.js](./backend/src/supabaseLiveRoomStore.js#L106) [supabaseLiveRoomStore.js](./backend/src/supabaseLiveRoomStore.js#L122) [supabaseLiveRoomStore.js](./backend/src/supabaseLiveRoomStore.js#L139). These are dependencies of the shared YouTube connection lifecycle, not objects created by the pause migration.

The pause migration depends on the base table and its session/update columns, the audit table, and the expected backend role. Its `ADD COLUMN IF NOT EXISTS`, trigger replacement, and function replacement help with repeatability, but do **not** prove that an existing column has the correct type/default or that a partially applied migration is consistent. Remote migration history and object definitions are **NOT VERIFIED**.

## 3. Proposed database repair

1. Before applying anything, confirm the exact project/environment and inspect read-only metadata plus migration history. Verify the column's existence, type, nullability/default, the trigger/function definitions, RPC signature/return type, and effective execution permissions. Do not inspect application rows.
2. **Distinguish missing column from stale API metadata:** if the database catalog has no `session_paused`, the expected schema migration is missing or the database has drifted. If the catalog has the correct column but the REST API still reports it unavailable, check the API schema exposure/cache and use the provider-supported schema-cache refresh procedure; do not add a duplicate column.
3. Compare the recorded migration history with the local base and pause migrations. If the pause migration is unapplied and prerequisites match, apply the existing migration once to isolated staging through the approved deployment process. If history says applied but objects differ, prepare a reviewed reconciliation migration rather than blindly replaying it.
4. On staging, verify the `set_live_room_session_paused` signature and JSON response, reset-trigger behavior on new session/offline transition, and that only the intended backend role can execute the RPC. Confirm pause/resume changes app state and audit records without changing the YouTube connection or broadcast.
5. Promote only after staging checks pass and after separate approval. No remote verification or repair is performed as part of this plan.

## 4. Proposed application-code repair

1. **Entry gate:** update [`canCustomerEnterLiveSession()`](./src/features/live/sharedLiveSessionContext.ts#L19) to require `!session.isPaused`. Keep YouTube verification and matching video checks separate from the app-session pause check. Recommended behavior: prevent new entry/auto-join while paused, but keep customers who had already joined in the room with a paused notice; represent this separately from new-entry eligibility so pausing does not masquerade as ending the broadcast.
2. **Server enforcement:** in the customer comment handler [`POST /api/live-room/messages`](./backend/src/server.js#L1580), reject writes when `session.isPaused` is true, as well as when the session is offline. Return a stable conflict response; do not rely on hiding the comment UI. Gate likes/reactions too if the product intends pause to suspend all customer engagement.
3. **Customer UI:** update [`CustomerLiveRoom`](./src/features/customer/CustomerLiveRoom.tsx#L52) to disable comments while paused and preserve the current paused notice for customers already in the room. Keep customers not yet joined on the waiting/home experience while paused; resume should restore auto-entry and engagement from authoritative state. Keep identity and moderation behavior unchanged.
4. **Shared dashboard state:** retain the single root providers in [`main.tsx`](./src/main.tsx#L22). Keep controls non-optimistic: apply state from successful backend mutation responses, and refresh after conflicts so both dashboards converge on the authoritative state. Return an explicit `isPaused` boolean for start/end as well as pause/resume; do not silently treat an unavailable state read as `false`.
5. **Safe errors:** map database failures to stable, customer-safe responses in [`server.js`](./backend/src/server.js#L2601); log sanitized diagnostic details for operators without returning raw PostgREST/PostgreSQL messages. Preserve clear retry/error states in [`SharedLiveSession.tsx`](./src/features/live/SharedLiveSession.tsx#L29) and the dashboard action handlers.

## 5. YouTube behavior recommendation

Change the coupling in [`LiveVideoPlaceholder.tsx`](./src/features/customer/components/LiveVideoPlaceholder.tsx#L61), [`LiveStudioWorkspace.tsx`](./src/features/business/dashboard/LiveStudioWorkspace.tsx#L453), [`DeveloperLiveMonitor.tsx`](./src/features/developer/DeveloperLiveMonitor.tsx#L857), [`DeveloperDashboard.tsx`](./src/features/developer/DeveloperDashboard.tsx#L1309), and [`YouTubeLivePlayer.tsx`](./src/features/live/YouTubeLivePlayer.tsx#L172): **do not call YouTube iframe `pauseVideo()` or `playVideo()` because the Premium Collections session was paused or resumed.** These customer and dashboard surfaces pass the shared pause flag into embedded players. Keep the official embed and its native behavior; show the app-level paused state and disable app interactions. This avoids making an application-session control alter embedded playback. It does not stop or pause the broadcaster today, but it does pause viewer/dashboard playback and can make “session pause” appear to control the YouTube broadcast.

Keep three states independent: YouTube connection/verification, YouTube broadcast activity, and Premium Collections app-session status. Ending the app session should only end Premium Collections state; do not clear or stop the YouTube broadcast as a side effect.

## 6. Test matrix

| Test | Expected result |
|---|---|
| Read shared session state | Returns one authoritative session including explicit `isPaused`; no missing-column error. |
| Read YouTube connection | Returns the same connected video/status independently of app pause state. |
| Start session | Requires the existing YouTube verification/confirmation rules; app session becomes live and unpaused; broadcast remains a separate state. |
| Pause session | Backend returns `isPaused: true`; both dashboards update; new customers wait, already-joined customers see the paused state, and comment writes are rejected; embedded playback and the broadcaster continue under the recommended change. |
| Resume session | Backend returns `isPaused: false`; dashboards converge; waiting customers auto-enter when eligible, existing customers can comment again. |
| End session | App session becomes offline, customer entry/comments are unavailable, and the YouTube connection/broadcast is not stopped. |
| Auto-entry eligibility | Customer auto-enters only for a live, unpaused app session with matching video and acceptable verification. |
| Direct comment request while paused | Server rejects it even if sent without the UI; no comment is created. |
| Owner/developer synchronization | A mutation in either dashboard is reflected by the shared session update in both; controls match the returned backend state. |
| YouTube transmission during app pause/end | Verify in an isolated staging broadcast that the broadcaster's YouTube stream remains active through app pause and app end. |
| Database error presentation | Customer sees a stable safe message; operator logs retain only appropriate sanitized diagnostics. |

Run unit/route tests with mocks first, then staging integration checks. Do not test by writing to the unverified live database.

## 7. Risks and rollback

- A wrong target or partially applied migration can cause outages or leave the pause RPC/trigger inconsistent. Verify target, migration ledger, and object definitions before applying.
- Do not remove the column as rollback while application code depends on it. Prefer leaving the additive schema in place and rolling back only application behavior if needed.
- If an API cache refresh is the issue, an unnecessary schema migration could create drift. Confirm catalog state first.
- Paused-session entry/comment gating is a behavior change; test both existing viewers and new arrivals. Keeping existing viewers in the room while preventing new entry requires separate predicates for viewing an already-joined session and joining it.
- Removing the embedded-player pause coupling changes viewer playback during app pause. Confirm this matches the product decision; broadcaster control remains untouched either way.
- Do not expose SQL error text to customers. Preserve enough sanitized logs to diagnose failures without making an unavailable state look like a successful offline response.

## 8. Recommended implementation order

1. Obtain read-only confirmation of the target schema and migration state; classify the cause as missing database object, stale API metadata, or another mismatch.
2. Repair the database only if evidence requires it; apply the existing pause migration to staging once, or refresh API metadata if the column is already present.
3. Verify reads and pause RPC/trigger behavior on staging before application rollout.
4. Implement server-side paused-session write rejection, customer entry/engagement gating, safe error mapping, and explicit mutation state responses.
5. Decouple app pause from iframe playback and verify that YouTube broadcast state remains independent.
6. Run the test matrix on staging, then seek separate approval for production changes. No implementation is authorized or performed by this plan.

