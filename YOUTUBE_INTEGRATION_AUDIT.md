# Premium Collections — YouTube Integration Audit

## Scope

This report inspects local YouTube URL, provider-verification, shared-state, and embed code. No YouTube Data API call or production stream was tested during this audit. No connection was changed, and the API key value was not disclosed. The configured remote Supabase state mismatch is tracked in [SUPABASE_DATABASE_AUDIT.md](./SUPABASE_DATABASE_AUDIT.md).

## Architecture and flow

1. The Owner or Developer enters a viewer-facing YouTube URL through the shared connection UI.
2. `SharedYouTubeConnection.tsx` sends `PUT /api/live/youtube` with the URL and an expected-connection snapshot.
3. Express validates the session, URL, and concurrency snapshot; it invokes the server-side YouTube verifier and persists shared connection status through `SupabaseLiveRoomStore`.
4. `POST /api/live/youtube/verify` rechecks a saved connection. `PATCH` can mark it ended and `DELETE` clears it only when the Premium Collections app session is not live.
5. Both dashboard roles read the same connection/session. Customers read that shared state and the app can automatically transition them when the Premium Collections session and verified connection are active.
6. `YouTubeLivePlayer` embeds the official YouTube player; it does not fetch/store video bytes. Session end is not a command to end the YouTube broadcast.

The YouTube connection and app-session state share `live_room_state`. The current configured remote PostgREST schema is missing `session_paused`, which is included in the shared-state query. This breaks connection/session reads before a provider result can necessarily be displayed.

## URL validation

Frontend `src/features/live/youtubeLiveUrl.ts` and backend `backend/src/youtubeLiveUrl.js` independently validate accepted formats:

- HTTPS `youtube.com/watch?v=VIDEO_ID`.
- HTTPS `/live/VIDEO_ID` and `/embed/VIDEO_ID` forms on supported YouTube hosts.
- HTTPS `youtu.be/VIDEO_ID`.
- An 11-character `[A-Za-z0-9_-]` video ID.

Studio/Live Control Room URLs, Shorts paths, non-HTTPS URLs, credentials in URLs, non-default ports, invalid IDs, untrusted lookalike domains, and extra `youtu.be` path components are rejected. This front/back validation has automated URL tests.

## YouTube Data API verification

`backend/src/youtubeLiveVerifier.js` calls the official `youtube/v3/videos` endpoint with `snippet,liveStreamingDetails,status`, the candidate ID, and the server-configured API key. The request has a 5-second timeout. The code maps responses to:

- `live` when the broadcast is active.
- `upcoming` for scheduled streams.
- `ended` when `actualEndTime` exists.
- `not_live` when the broadcast content state is `none`.
- `unavailable` for missing/unembeddable videos, invalid responses, network/provider errors, quota exhaustion, API disabled, or invalid key.

The key is server-only by source design. Provider error reasons are converted to categories; the API key is not intended for frontend code. Tests mock provider responses and cover active, upcoming/ended/unavailable and API error categories. They do not prove the configured Google project, key restrictions, current quota, or live behavior.

Starting an app session requires YouTube verification to report live, except for a narrow operator-confirmation fallback when verification is unavailable for specified reasons and the embedded player is confirmed playing. Explicit upcoming, ended, not-live, or unembeddable states do not qualify. This is an application control, not a way to control YouTube's broadcast lifecycle.

## Embedded playback and controls

`YouTubeLivePlayer.tsx` uses an iframe from `youtube-nocookie.com` and the YouTube IFrame API. The URL sets `enablejsapi=1`, the app origin, `playsinline=1`, `controls=1`, and `rel=0`; the iframe allows fullscreen and picture-in-picture. The code reports player ready, playing, paused, buffering, ended, and error states. It has a 15-second player-ready timeout and provider-error copy.

The player controls are not hidden by the embed parameters. Application overlays/panels are separate UI layers; this audit found no evidence that the YouTube controls were disabled. Text overlays and the player still need policy/device review in a real stream, especially for portrait playback and touch behavior.

No video-latency guarantee is made or inferred. YouTube DVR and latency are broadcast-time/provider settings. The current mobile-app broadcast workflow cannot guarantee rewind prevention or selectable latency; no live performance/latency test was performed.

## Synchronization and failure boundaries

Owner and Developer use the same backend routes and authoritative connection/session store. Customers consume that same state. This is not YouTube chat: app comments/reactions use Premium Collections APIs.

The configured remote project currently lacks `live_room_state.session_paused` in its exposed schema. Since the store reads connection and session state through a projection containing that field, failures can occur before URL verification, status synchronization, or customer transition. Those errors are application/Supabase failures, not evidence that YouTube rejected a video.

Observed boundaries:

- Backend log captured repeated 400s on existing `/api/live/youtube` and `/api/live-room/session` routes.
- The direct read-only PostgREST probe confirmed the missing pause column.
- No YouTube API error was recorded in the evidence supplied to this audit.
- No real public, private, scheduled, or ended broadcast was tested.
- No Render deployment or environment settings were inspected.

## Findings

### YT-001 — Provider behavior and current broadcast status unverified

- **Feature:** YouTube connect, verify, embed, and cross-role sync.
- **Severity:** Medium, evidence gap.
- **Observed:** URL validation and status code exist and are unit-tested with fakes; no live provider call, public broadcast, embedding-permission check, or phone compatibility run was performed.
- **Expected:** The saved URL resolves to the intended viewer-facing video; YouTube reports the expected state; the official embed is permitted; all roles converge on the same shared state.
- **Root cause:** No provider failure is established. This is an unverified external integration, not a diagnosed YouTube error.
- **Dependencies:** Approved staging backend/database and test broadcast; correct server-only API key and Google Cloud API/quota setup.
- **Recommended repair:** Validate on approved staging with a controlled public/unlisted test broadcast and a test-only API key before classifying any real provider error.
- **Verification:** Test accepted URL variants, live/upcoming/ended/unavailable, disabled embedding, API disabled/quota/network failures, customer embed playback, and Owner/Developer/Customer state convergence.

### YT-002 — Shared-state schema failure blocks YouTube reads

- **Feature:** Connection retrieval and shared session gating.
- **Severity:** High; detailed in AUD-DB-001.
- **Observed:** `session_paused` is missing in the configured remote API, and it is part of the shared state projection used by YouTube/session reads.
- **Expected:** Connection retrieval succeeds independently of pause-state migration, or the database schema is fully compatible.
- **Root cause:** Confirmed schema/API mismatch in the configured remote target. It is not a confirmed YouTube provider error.
- **Dependencies:** Owner-confirmed staging and approved schema reconciliation.
- **Recommended repair:** Follow the staging-only sequence in the database report; do not change provider keys or claim a YouTube fix based on this evidence.
- **Verification:** Confirm the Supabase state read succeeds first; then separately verify the YouTube API and iframe.

## Required provider test limits

Portrait-video behavior, Android and iPhone browser compatibility, autoplay restrictions, embedding permissions, live status transitions, quota consumption, and actual latency remain unverified. No paid streaming provider was introduced. The audit does not recommend claiming a specific latency or disabling YouTube rewind from embed controls.
