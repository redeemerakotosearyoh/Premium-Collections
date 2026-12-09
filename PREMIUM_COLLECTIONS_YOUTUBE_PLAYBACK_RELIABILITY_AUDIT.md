# Premium Collections — YouTube Playback, Low-Latency and Readiness Reliability Audit

**Audit date:** 2026-12-06  
**Repository branch observed:** `main`  
**Audit scope:** local source, tests, documentation and `render.yaml`; no production service or stream was accessed.

## 1. Executive summary

**The URL-to-player workflow is implemented, but actual playback is not automatic or proven by this audit.** The Owner enters a viewer-facing YouTube URL; the frontend and backend extract and validate its video ID; the backend saves one shared Owner/Developer connection and asks the YouTube Data API about the video's current broadcast and embedding status. The existing player then loads that exact ID in YouTube's official IFrame player. The Owner must still press YouTube's native Play control: this embed does not set `autoplay=1` or call `playVideo()`.

**Backend start and new-customer admission are substantially fail-closed.** `POST /api/live-room/session/start` rechecks the Data API status and requires a recent authenticated dashboard report that the matching preview is playing. Customer heartbeat admission additionally requires the active app session, matching connection/video, provider status and current readiness. This is stronger than frontend-only button disabling.

**This is not a production playback guarantee.** Readiness is an in-memory lease in one Node process, is not bound to a session ID or connection generation, and is not independent proof of playback. The dashboard can fabricate a report while authenticated. A report and a start request can also race. Customer-device playback is not checked until after admission. The current Render blueprint declares one Free instance, but Render documents that Free web services can spin down and restart; a restart drops the readiness map. Multiple instances are not supported by the current Free plan, but would also have inconsistent readiness if the service were scaled elsewhere.

**Confirmed customer UX defects:** an unexpected YouTube IFrame error can be rendered with its numeric player error code, and the customer presence hook can render an HTTP status when an error response is not JSON. There is no in-room retry control that remounts/reloads the customer's player. Native YouTube controls remain enabled, but app overlays occupy parts of the embedded-player area; current provider-policy compliance and control accessibility have not been independently certified.

No real YouTube LIVE broadcast, customer device, production Render instance, or production Supabase state was tested. The 62 relevant local backend tests passed during this audit; they use synthetic IDs, local stores and stubbed provider responses.

## 2. Scope, evidence and worktree

Inspected `CLAUDE.md`, the previous `PREMIUM_COLLECTIONS_YOUTUBE_READINESS_IMPLEMENTATION_REPORT.md`, current source and tests, `docs/youtube-live-performance.md`, `render.yaml`, and official YouTube/Render documentation. The current `main` worktree already contains uncommitted readiness implementation changes and prior untracked reports. Those files were preserved; this audit created only this report.

Evidence labels used below:

- **Confirmed defect:** code directly demonstrates a behavior that conflicts with the requested experience.
- **Confirmed risk:** code/config establishes a possible failure mode, not reproduced in production.
- **Not reproduced:** no live/browser test was available to confirm runtime behavior.
- **Requires real YouTube testing:** provider playback behavior cannot be established by local stubs.
- **Requires production verification:** local config is not proof of deployed settings or data.

## 3. Actual URL-to-player execution flow

1. **Entry:** `src/features/live/LiveConnectionPage.tsx` — `LiveConnectionPage.handleSubmit` parses the form using `parseYouTubeLiveUrl`, calls `updateConnection`, compares the returned ID to the parsed ID, then calls `onConnected`.
2. **URL parsing:** `src/features/live/youtubeLiveUrl.ts` — `parseYouTubeLiveUrl` supports HTTPS `youtube.com/watch?v=…`, `youtu.be/…`, `/live/…`, and `/embed/…` forms, including additional query parameters. It rejects empty/malformed links, non-YouTube hosts, credentials, ports, HTTP, Shorts and Studio links. `backend/src/youtubeLiveUrl.js` performs the corresponding server-side extraction. `youtube-live-url.test.js` covers common supported and rejected forms.
3. **Shared connection:** `src/features/live/SharedYouTubeConnection.tsx` — `SharedYouTubeConnectionProvider.updateConnection` sends the URL plus an expected-connection snapshot. The Owner and Developer use the same API/context. `backend/src/server.js` — authenticated `PUT /api/live/youtube` validates the URL and snapshot, serializes connection mutations, and calls the YouTube verifier. `backend/src/liveRoomStore.js` stores development state locally; `backend/src/supabaseLiveRoomStore.js` reads/writes shared production connection/session state through server-side Supabase calls. Production startup requires Supabase configuration. Existing tests cover shared Owner/Developer reads and Supabase recovery.
4. **Provider verification:** `backend/src/youtubeLiveVerifier.js` calls YouTube Data API `videos.list` with `snippet,liveStreamingDetails,status`, a five-second timeout, and the server-only API key. It distinguishes live, upcoming, ended, not-live and unavailable results, and rejects `status.embeddable === false`. Missing API configuration, network/provider errors and quota errors fail closed. Saving a syntactically valid URL can still persist an `unverified` or `unavailable` connection; it is not treated as playable.
5. **Player creation:** `src/features/live/LiveBroadcastFrame.tsx` renders `YouTubeLivePlayer`; `src/features/live/youtubeLiveUrl.ts` builds `https://www.youtube-nocookie.com/embed/{videoId}`. The customer receives `currentLiveSession.videoId` from `src/App.tsx`; backend admission requires it to match the shared saved connection. Owner and Developer previews use the same connection ID.
6. **Player/readiness report:** `src/features/live/YouTubeLivePlayer.tsx` initializes the IFrame API, checks `getVideoData().video_id` against the requested ID, and reports `ready`, `playing`, buffering, pause, ended or errors. Owner and Developer preview handlers call `reportYouTubePlayerReadiness` in `src/features/live/youtubePlayerReadiness.ts`, which posts to authenticated `POST /api/live/youtube/player-readiness`.
7. **Session start:** `backend/src/server.js` — `POST /api/live-room/session/start` independently rechecks YouTube's live status and requires `getYouTubePlaybackStatus(videoId) === "playing"` before it persists the app session. Client fields such as `operatorConfirmed`, `playerReady` or `playerStatus` are not accepted as a bypass.
8. **Customer entry:** `src/App.tsx` — `handleCustomerContinue` registers the TikTok name, refreshes shared state and leaves the customer on the session home while no valid session exists. Its auto-join effect only selects a live session that passes `canCustomerEnterLiveSession`. The customer player gets the session's video ID. `backend/src/server.js` — `POST /api/live-room/viewer/heartbeat` independently checks active session ID, pause state, active presence and `getCustomerFacingLiveSession` before creating new viewer presence.

The Owner and Developer therefore share an authoritative saved video connection, and refresh re-reads it from the server. That does **not** make a saved video ID equivalent to a playable stream.

### Connection-state nuance

`LiveConnectionPage.handleSubmit` checks that the returned video ID matches, but does not require the returned verification to be `live` before it navigates onward. This is not a start/admission bypass: the Owner/Developer start control and backend start route still require live verification and player readiness. It does mean “link accepted/connected” can mean “saved for further diagnosis,” not “playable now.”

## 4. Player configuration and playback findings

`buildYouTubeEmbedUrl` in `src/features/live/youtubeLiveUrl.ts` configures:

- YouTube's privacy-enhanced embed host.
- `enablejsapi=1` and the app `origin`.
- `playsinline=1`.
- `controls=1` and `rel=0`.

The iframe allows autoplay capability but the URL has no `autoplay=1`, and the audited player does not invoke `playVideo()`. `YouTubeLivePlayer` instead reports `ready` and tells the operator to start playback in the native player. This respects user/browser playback controls, but means entering a link does **not** itself start playback. Whether playback starts after a user tap on the target Android/iPhone browsers requires a real test.

The IFrame's expected ID is checked before it can report ready; `playing` events also check the loaded ID. Start requires `playing`, not merely `ready`. `YouTubeLivePlayer`'s effect depends on `videoId` and `maintainReadinessLease`, while callbacks are held in refs, so ordinary playback/status rerenders do not intentionally recreate the player. Changing the video ID remounts the relevant keyed player surfaces.

The player reports `PLAYING`; it does not inspect `getVideoData().isLive`, validate the viewer's live edge, or measure end-to-end delay. The Data API's live result is refreshed on connect/recheck and again at app-session start, not continuously for every customer heartbeat. A current `playing` event is evidence that the IFrame is playing that ID, not proof it is at the current live edge or that every customer's device can play it.

### Embedded overlay finding

**Confirmed risk — provider-policy review required.** In `src/styles/index.css`, `.customer-live-info` and `.studio-comments-panel` are positioned over the full player stage at `z-index: 10`; comment, announcement and status content is also rendered over the iframe. Some child controls accept pointer events. This can obscure portions of the YouTube player and compete with native controls, especially in the portrait layout. I did not establish that the current arrangement violates a specific YouTube policy clause, and did not visually test the actual player. Review the current YouTube embedded-player policies and verify that native controls remain accessible before production; do not infer compliance from `controls=1`.

## 5. Low-latency findings

There is **no player parameter in the current embed URL that selects broadcast latency**, and the IFrame controls cannot force normal, low or ultra-low latency. YouTube documents latency as a Live Control Room broadcast setting:

| YouTube mode | Documented intent and trade-off |
|---|---|
| Normal | Highest quality/lowest buffering; intended for non-interactive broadcasts; all resolutions/features. |
| Low | Limited interaction; YouTube says most viewers experience less than 10 seconds; does not support 4K. |
| Ultra-low | Highly interactive; YouTube says most viewers experience less than 5 seconds; increased buffering risk and no 4K. |

These are YouTube's general descriptions, not guarantees for this application, Ghanaian networks, a particular phone or a specific stream.

YouTube's current latency guidance says **mobile and webcam streams are always set up for interactivity and do not have a selectable latency setting**. The project workflow of broadcasting from the YouTube mobile app therefore cannot choose Ultra-low in Studio. An encoder stream may expose a broadcast-side choice in Live Control Room, but changing the broadcaster workflow is outside this audit and requires separate approval. No paid streaming provider or alternative service is recommended here.

The app does not set autoplay to reduce delay, seek, or force a live edge. Native controls are enabled. The local `docs/youtube-live-performance.md` correctly notes that startup time is not end-to-end latency and that the IFrame API does not provide a dependable live-edge measure for this implementation.

Sources checked on 2026-12-06:

- [YouTube Help — Understand live streaming latency](https://support.google.com/youtube/answer/7444635?hl=en)
- [YouTube — IFrame Player parameters](https://developers.google.com/youtube/player_parameters)
- [YouTube IFrame Player API reference](https://developers.google.com/youtube/iframe_api_reference)
- [YouTube API Services Developer Policies](https://developers.google.com/youtube/terms/developer-policies)
- [Render — Free services and limitations](https://render.com/docs/free)

## 6. Readiness reliability and Render risks

### Current readiness design

`backend/src/server.js` creates `youtubePlaybackReadiness` and its expiry timers inside `createApp`. Reports are keyed by `playerInstanceId`, contain video ID/status/sequence/update time, and expire after 45 seconds. Owner/Developer preview code renews status every 15 seconds while its player is active. Sequence checks reject out-of-order reports; the route requires dashboard authentication and a video ID matching the current saved connection.

This design is fail-closed after expiry/restart, but has these confirmed risks:

1. **Process-local state:** readiness is not in Supabase or another shared store. Restarting/redeploying the backend drops all leases. An already-live session remains stored, but a newly started process reports readiness as unknown; new presence/interactions remain gated until a dashboard preview reports again. Existing viewers can remain present by design.
2. **No multi-instance consistency:** a report received by one process is invisible to another process handling Start or customer admission. `render.yaml` currently specifies `plan: free` and `numInstances: 1`; Render documents that Free web services cannot scale beyond one instance. This reduces the current blueprint's multi-instance exposure but does not address restarts, and a future hosting/scaling change would make the in-memory design unsafe for consistent readiness.
3. **Free-service lifecycle:** Render documents Free web services spin down after 15 minutes without inbound traffic, take about a minute to spin back up, may restart at any time, and are not intended for production use. The blueprint is evidence of intended configuration only; the live Render service and its actual plan/settings were not inspected.
4. **No session or connection-generation binding:** the readiness report contains `videoId`, player UUID and sequence, but no current app `sessionId` or connection revision. A fresh report for the same video can be reused across app-session boundaries while its lease is valid. Replacing the video ID clears readiness; resubmitting the same ID does not.
5. **No player attestation:** an authenticated Owner/Developer can call the readiness endpoint directly and submit `playing`. Authentication and exact ID matching prevent customer submissions, but do not prove that the claimed browser has a genuine playing IFrame.
6. **Start/report race:** start checks the current readiness synchronously, then awaits session-store reads/writes. The readiness-report route is not serialized through the same live-state mutation queue. A concurrent pause/error report can arrive after the check but before the session write. That can leave the app session marked live even though its returned customer-facing readiness is false; the later customer gate still blocks new admission. This interleaving is evident in the handlers but was not reproduced in a concurrency test.
7. **Bounded stale window:** if a player stops and its status report cannot reach the server, the previous `playing` report can remain usable for up to 45 seconds. The 15-second heartbeat makes this a lease, not continuous server observation. The suitability of 45 seconds has not been measured against real playback/recovery conditions.
8. **Provider verification age:** the backend rechecks the YouTube Data API at Start, but customer-facing session readiness only checks that the persisted connection says `live` and has a parseable `verifiedAt`; it does not enforce an age limit or periodically re-query YouTube. Dashboard player ended/error events or lease expiry help, but neither proves the broadcast is still live at its live edge.

### Recommended shared design

Use a server-authoritative, durable readiness lease shared by all backend processes, preferably through a dedicated Supabase table or an approved RPC-backed record. Do not use an audit log as the mutable readiness store. Keep browser writes behind the authenticated backend; do not grant clients direct table writes.

Each lease should be atomically associated with the current `videoId`, a server-issued connection generation, an Owner/Developer identity, player instance, monotonic sequence, server timestamp/expiry, and—once started—the exact app session ID. At session start, perform provider verification and the readiness comparison inside one transactional operation that also writes the session state. Reject expired, mismatched-generation, wrong-session and out-of-order reports. Define cleanup/TTL behavior and test it across restarts and multiple instances. A stored browser report remains an authenticated assertion, not cryptographic proof; preserve that limitation in status wording.

Do not add a migration or change Supabase during this audit. Existing project history reports the shared pause-state migration is unapplied; the exact production schema was not rechecked here. Review and approve any schema work separately.

## 7. Customer admission and playback

### What the implementation enforces

- **Waiting:** after TikTok-name entry, `CustomerSessionHome` remains visible while no eligible session exists. `CustomerWelcomeScreen` lets customers enter their name while the live video is being prepared.
- **Global admission predicate:** `canCustomerEnterLiveSession` in `src/features/live/sharedLiveSessionContext.ts` requires a live, unpaused session; the same session/connection video ID; live provider status with a parseable verification timestamp; `playbackReady`; and `playbackStatus === "playing"`.
- **Backend admission:** `POST /api/live-room/viewer/heartbeat` rejects a new presence when the app session/video/provider/readiness check fails. It also rejects a new viewer when paused and rejects stale session IDs. Customers cannot authorize themselves with an arbitrary video ID.
- **Failure/recovery:** if the shared preview reports failure, the server stops confirming readiness. New viewer presence is rejected with a friendly `YOUTUBE_STREAM_NOT_READY` response. Existing presence is allowed to remain, but customer interactions are disabled until readiness returns.
- **Pause/end/refresh:** pause blocks new presence while existing viewers stay in the room; resume allows admission once readiness is valid; ending the session invalidates the session ID and customer route. Refresh reloads the shared server state and auto-joins only when the predicate passes.

### Per-customer limitation

**Confirmed risk, not a bypass of backend global admission.** The backend verifies the Owner/Developer preview, not each customer's player before the customer enters the live-room UI. `CustomerLiveRoom` then waits for its own `LiveVideoPlaceholder` playback status before enabling comments/reactions/likes. A particular customer's iframe may fail even when the Owner preview plays. In that case the customer can already be in the room, sees a local error/waiting status and cannot engage; it is not server-side pre-admission verification for that device. The backend cannot guarantee playback for every viewer from the Owner's preview.

No tests or real-device evidence establish portrait playback, iPhone/Android autoplay behavior, embedding restrictions by region/account, or sustained 4–6-hour playback.

## 8. Error handling

### Confirmed customer-facing defects

1. **YouTube player codes can be displayed to customers.** `src/features/live/YouTubeLivePlayer.tsx` maps known codes to text but falls back to `YouTube player error (${data}).`. `CustomerLiveRoom` passes local `playback.message` into the visible status panel. This exposes an internal-looking numeric player diagnostic instead of a friendly recovery message.
2. **Presence fallback can expose HTTP status.** `src/features/customer/hooks/useLiveRoomPresence.ts` — `readPresenceError` returns `Viewer presence could not be updated (HTTP ${response.status}).` when JSON parsing fails or has no `error`; `CustomerLiveRoom` renders that string in its visible “Viewer count could not be updated” banner. This can happen when a proxy/hosting response is HTML or otherwise invalid JSON.
3. **No explicit in-room player retry.** On an IFrame/player/API error, `YouTubeLivePlayer` reports the error and does not automatically retry or expose a button to remount the customer player. The generic player message suggests reloading, but no in-room control performs that action. The “Check again” action on `CustomerSessionHome` refreshes shared backend status; it does not reset a failed IFrame.

### Mitigations already present

The Express error middleware logs an error name/path internally and returns a generic 500 message rather than a stack trace. Customer heartbeat/server errors commonly have curated messages, and the YouTube verifier converts provider/network failures into status/reason values. No API key, service-role key, stack trace or raw database object is rendered by the inspected customer playback path.

### Recommended customer recovery

Use a small allow-list mapping of error codes/statuses to customer copy; never render arbitrary server `error` strings or an HTTP status in customer UI. Keep diagnostic reasons in server logs/admin views. For a customer IFrame failure, provide an accessible **Reconnect video** action that recreates the player with the same validated video ID and a bounded retry/backoff, then keeps interaction disabled until that customer's player reports `PLAYING`. Give explicit copy for connecting, buffering/reconnecting, unavailable, ended and retry-failed states. Do not label playback ready during retries or infer success from a successful HTTP response.

## 9. Existing tests and coverage gaps

### Tests executed during this audit

`node --test backend/test/youtube-live-url.test.js backend/test/youtube-live-verifier.test.js backend/test/customer-experience.test.js backend/test/shared-live-operations.test.js` — **62 passed, 0 failed**.

The previous implementation report records a full backend run of 161/161, lint and build passes; those broader checks were historical evidence and were not rerun for this read-only audit. There are no matching frontend `src/**/*.test.*` files. The audit tests use mocks/local state, not YouTube's service or a browser.

### Scenario matrix

| Scenario | Existing evidence | Audit status |
|---|---|---|
| Valid watch URL, `youtu.be`, `/live/`, tracking query parameters | `youtube-live-url.test.js` frontend and backend parser tests | Covered; local test run passed |
| Empty/invalid/non-YouTube/HTTP/Shorts/Studio URL | URL parser tests | Covered for representative invalid forms; no actual form/browser test |
| Video ID reaching the intended embed URL | `buildYouTubeEmbedUrl` unit test; IFrame `getVideoData().video_id` check | Partially covered; no real embed |
| Video not live, missing/unavailable, not embeddable | `youtube-live-verifier.test.js`; `customer-experience.test.js` start tests | Covered with mocked API responses |
| API key absent, quota/provider/network error | verifier tests | Covered with stubs; production key/quota not verified |
| Player never reaches `playing` / only `ready` | `customer-experience.test.js` start gate | Server behavior covered; no real player timeout test |
| Player reports error/wrong video | readiness route tests and `YouTubeLivePlayer` code | Synthetic server report covered; actual IFrame error path not tested |
| Old video while URL changes / stale connect race | `customer-experience.test.js` connection replacement and stale-submission tests | Partial; no browser race with mounted old IFrame |
| Stale/out-of-order report and 45-second expiry | readiness route integration tests | Covered in one process; no restart/multi-instance test |
| Direct unauthorized start/readiness requests | `customer-experience.test.js` | Covered; authenticated admin can still forge readiness |
| Matching customer entry / missing readiness / recovery | helper and heartbeat tests in `shared-live-operations.test.js` and `customer-experience.test.js` | Backend behavior covered; no UI end-to-end |
| Customer starts waiting before Owner; auto-admission on valid start | `App.tsx` code path; local identity/presence route test | Not end-to-end tested |
| Customer paused/end/refresh behavior | backend/session code and related local tests | Partially covered; no browser refresh/route test |
| Customer's own IFrame fails and can retry | customer component/player code | Missing: no retry control or component test |
| Backend restart and multi-instance readiness | process-local Map in `server.js`; Render blueprint/docs | Missing |
| Start/readiness concurrent race | separate start mutation queue and readiness handler | Missing concurrency test; risk identified by inspection |
| Long-running session stability/latency | no soak/real-stream tests | Missing; requires real broadcast |
| Mobile Safari/Chrome, portrait controls, embedding policies | no browser/device tests | Requires real device and YouTube testing |

## 10. Prioritized repair plan

1. **P0 — make readiness durable/shared and atomic.** Persist a short-lived server-validated lease with connection generation and session binding; have start compare and write atomically. Add restart, multi-instance, expiry, stale generation and start-vs-error race tests.
2. **P0 — sanitize customer errors.** Replace raw provider numeric codes, arbitrary `payload.error` strings and HTTP fallback text with allow-listed customer messages. Keep technical detail only in server/admin diagnostics.
3. **P1 — add customer player recovery.** Add a bounded, explicit per-viewer reload/reconnect path. Keep local interactions disabled until local playback returns; surface ended/unavailable separately.
4. **P1 — clarify saved versus verified versus playable.** On the Owner connection flow, report whether the link was merely saved, Data API verified, embed initialized, correct ID loaded and currently playing. Do not imply that URL syntax acceptance means video availability.
5. **P1 — revalidate active-broadcast status prudently.** Define a quota-aware, bounded policy for a long session, and invalidate on IFrame ended/error events. Do not poll the YouTube Data API at the 15-second player heartbeat interval.
6. **P1 — provider-policy and controls review.** Review the full-stage overlay and interactive comment layer against current YouTube embedded-player requirements; test that the official controls remain visible and usable in the portrait player.
7. **P2 — browser and production validation.** Test supported links, private/unavailable/non-embeddable streams, same-video replacement, autoplay/user-gesture behavior, player failures, pause/resume/end, refresh, Android/iPhone, and long-session stability with an authorized YouTube LIVE stream.
8. **P2 — verify hosting plan and operations.** Confirm actual Render plan, sleep/restart behavior, environment-key presence without exposing values, health status and Supabase target through approved production procedures. The checked-in blueprint alone does not establish deployed configuration.

## 11. What is and is not verified

**Verified by source and local tests:** URL parser behavior for representative formats; server-side validation; same shared connection used by Owner/Developer; Data API result handling with fake responses; expected video-ID checks in code; server Start gate; new customer heartbeat gate; current readiness sequence/expiry logic; and current Render blueprint values.

**Not verified:** a live YouTube video actually playing in this deployment; automatic playback (the code does not request it); a real Data API key or quota; current production Supabase objects; actual deployed Render plan/settings; reliable readiness after a restart; consistency across multiple backend instances; customer playback on Android/iPhone; overlays' policy compliance; actual latency, buffering, 720p/480p quality, or long-session stability.

## 12. Sources and restrictions observed

- Local performance guidance: `docs/youtube-live-performance.md`
- Local readiness implementation evidence: `PREMIUM_COLLECTIONS_YOUTUBE_READINESS_IMPLEMENTATION_REPORT.md`
- Provider latency and player docs: links in Section 5.
- Render Free limitations: [Render Free services](https://render.com/docs/free).

No project source or tests were edited. No database reads/writes, migrations, secrets inspection, Render dashboard access, deployment, commit/push, or live-stream start occurred. Only the requested Markdown audit report was created.
