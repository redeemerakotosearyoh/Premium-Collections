# Premium Collections — YouTube Stream and Customer Entry Audit

**Audit date:** 2026-12-06  
**Scope:** Read-only source, documentation, test, and local-test review. No source, configuration, database, or Git history changes were made. No production YouTube stream or production database was tested.

## A. Executive summary

The application has a shared YouTube connection, server-side YouTube Data API checks, an official YouTube IFrame Player API embed, and frontend/backend checks intended to gate customer entry. A customer can submit their TikTok name and wait before the owner starts.

The flow is **partially implemented, not production-verified, and not safe to treat as a guarantee of correct customer playback**:

- The normal `START LIVE` endpoint requires a dashboard token, a saved connection, a fresh Data API result of `live`, and a backend-cached player status of `playing`.
- The player status is accepted from a dashboard HTTP request. The server does not independently observe the player, confirm its reported video ID, expire old readiness, or bind readiness to a session. An authenticated dashboard caller can assert `playing` without a real player.
- A customer normally waits until the server reports a live, unpaused session with `youtube-confirmed` playback state. New viewer heartbeats and customer interactions are also checked by the backend. Those checks rely on the same potentially stale, client-fed process-local readiness state.
- The customer entry helper does not compare the session video ID with the current connection video ID; the customer UI embeds the current connection ID rather than the session’s captured ID.
- YouTube API verification confirms metadata about the submitted ID, not that it is the business’s intended broadcast or that it plays on each customer’s device.
- Documentation and tests describe a manual operator-confirmation fallback that is not implemented in the current request path. The current targeted test run has failures (details below).

**Answers to the key questions**

1. **Genuinely shared between Owner and Developer?** Yes in the application architecture: both use the same React provider and authenticated API backed by the same server-side store.
2. **Is START LIVE backend-protected?** Partially. The route has server-side authentication and YouTube metadata checks, but player readiness is a client assertion that can be spoofed by an authenticated Owner/Developer and can be stale.
3. **Can customers enter without a valid stream?** The normal new-entry path is blocked when the server’s current computed verification is not `youtube-confirmed`. It is not a robust guarantee: verification/readiness can be stale, the UI has a video-ID mismatch gap, and customer playback is not confirmed per device.
4. **Is the correct video guaranteed?** No. Any accessible, embeddable live video ID supplied by an authorized dashboard can pass; no expected channel/business identity is checked, the player’s actual loaded ID is not compared, and the customer component uses the current connection ID rather than the session ID.
5. **Is manual confirmation mistaken for playback verification?** The README and tests expect an operator-confirmed fallback, but the inspected runtime start route does not implement it. If later added, operator confirmation must remain distinct from actual playback verification.
6. **Most important confirmed defects:** client-submitted/stale readiness is trusted by the backend; Owner and Developer readiness reporting is inconsistent; frontend session/connection video IDs are not matched; customer playback is not revalidated; tests and documentation disagree with runtime code.
7. **Recommended next step:** reconcile the intended manual-confirmation behavior with the current start/readiness implementation and tests, then close the server-side freshness and video-ID binding gaps before any production-readiness claim.

## B. Current architecture

### Shared connection and entry points

- `src/main.tsx` wraps the application in one `SharedYouTubeConnectionProvider` and one `SharedLiveSessionProvider`.
- The Owner enters a viewer-facing URL in `src/features/live/LiveConnectionPage.tsx` or the live toolbar control `LiveYouTubeConnectControl` in `src/features/live/LiveRoomToolbarActions.tsx`.
- The Developer uses `DeveloperLiveMonitor` / `LiveControlsWorkspace` in `src/features/developer/DeveloperLiveMonitor.tsx` and `DeveloperDashboard` in `src/features/developer/DeveloperDashboard.tsx`. Both call `useSharedYouTubeConnection`; the Developer UI explicitly describes the connection as shared with the Owner and customer room.
- `SharedYouTubeConnectionProvider` reads `GET /api/live/youtube`, submits `PUT /api/live/youtube`, calls `POST /api/live/youtube/verify`, and listens to `/api/live/youtube/events`. It reloads server state after refresh; it does not rely on browser local storage for the shared video.
- `backend/src/server.js` routes both dashboards to the same `getLiveRoomStore()`. With Supabase configured, `SupabaseLiveRoomStore` reads `live_room_state` and uses server-side RPCs; otherwise the local `LiveRoomStore` persists a JSON file. Production persistence and service configuration were not verified in this audit.

### URL parsing, persistence, and provider verification

- Frontend parsing is in `src/features/live/youtubeLiveUrl.ts` (`parseYouTubeLiveUrl`); backend validation is in `backend/src/youtubeLiveUrl.js` (`extractYouTubeVideoId`). Both restrict accepted links to supported HTTPS YouTube viewer hosts/paths and an 11-character video ID. Studio/Control Room URLs, untrusted hosts, invalid IDs, and Shorts are not accepted by the current parsers.
- `PUT /api/live/youtube` in `backend/src/server.js` requires dashboard claims and validates the URL again. It checks an expected connection snapshot to prevent a stale concurrent update, blocks changing to a different video while the app session is live, and saves the submitted ID and verification result.
- Saving a syntactically valid but deleted, private, inaccessible, non-embeddable, upcoming, or non-live video can still succeed as a **saved connection** with a non-live/unavailable status. It is not accepted for a normal session start.
- `backend/src/youtubeLiveVerifier.js` calls YouTube Data API `videos.list` using the server-only `YOUTUBE_API_KEY`; it checks for an accessible item, rejects `status.embeddable === false`, and checks `snippet.liveBroadcastContent` and `liveStreamingDetails.actualEndTime`. A missing `embeddable` field is not itself rejected. Missing API configuration, provider failures, and inaccessible videos are represented as unavailable/unverified outcomes.
- The verifier does not establish that the video belongs to the business, is the intended broadcast, or is playable on each customer’s device. A different but currently live, embeddable video can pass if an authorized dashboard submits it.

### Player and START LIVE

- `src/features/live/YouTubeLivePlayer.tsx` loads the official IFrame API through `youtubeIframeApi.ts`, embeds the supplied ID through `buildYouTubeEmbedUrl`, reports player-ready/state/error events locally, and times out if the API/player does not respond.
- It does not compare `event.target.getVideoData().video_id` with the requested ID. Player `onReady` means the player initialized; `PLAYING` is a client-side player state, not independent proof of the intended video or universal customer playback.
- The Owner’s `LiveStudioWorkspace` reports playback status through `reportYouTubePlayerReadiness` in `src/features/live/youtubePlayerReadiness.ts` to `POST /api/live/youtube/player-readiness`.
- The Developer preview handlers in `DeveloperLiveMonitor.tsx` and `DeveloperDashboard.tsx` update local UI state and handle ended playback, but do not call `reportYouTubePlayerReadiness`. Therefore a Developer can see a playing preview and an enabled control while the backend has no corresponding readiness state (unless the Owner previously reported it).
- `POST /api/live-room/session/start` in `backend/src/server.js` requires dashboard claims, reloads the shared connection, calls the YouTube verifier again, requires metadata status `live`, then requires `youtubePlaybackReadiness.get(videoId)?.status === "playing"` before calling `setLiveSession(true, ...)`. It does not start or control the YouTube broadcast.
- `POST /api/live/youtube/player-readiness` requires dashboard claims and a syntactically valid ID matching the current connection, but accepts the submitted status from that dashboard request. It does not prove a player was initialized, verify the loaded video ID, or require the status to come from a current session.
- Readiness is an in-memory `Map` keyed only by video ID. Although entries store `updatedAt`, the start and customer-facing checks do not check its age. It is not cleared on app-session end and is not shared across backend processes. A restart loses it; a prior `playing` status can be reused for a later session with the same video; multiple instances can disagree.

### Customer flow and backend admission

1. `CustomerWelcomeScreen` and `CustomerEntryForm` collect only the TikTok name. `App.handleCustomerContinue` saves it locally and registers/recognizes the customer via `/api/customer/identity`.
2. Before a valid app session starts, the customer sees `CustomerSessionHome` (“SEARCHING FOR LIVE”), not the customer live player.
3. `App` auto-joins a customer to a new session when `canCustomerEnterLiveSession` accepts it. Refresh initializes shared state from the backend and re-evaluates this condition.
4. The frontend helper in `src/features/live/sharedLiveSessionContext.ts` requires `status === "live"`, not paused, `playbackReady`, `playbackStatus === "playing"`, and `entryVerification === "youtube-confirmed"`. However, it does not compare `session.videoId` with the `connection.videoId` argument. `canCustomerRemainInLiveSession` also ignores the connection.
5. `App` passes `connectedVideoId` to `CustomerLiveRoom`, which renders `LiveVideoPlaceholder` and `LiveBroadcastFrame`. It does not pass the session’s captured `videoId`.
6. There is no dedicated backend “join room” endpoint. `POST /api/live-room/viewer/heartbeat` is the presence/admission-related endpoint: it requires recognized customer identity, valid current session and UUIDs, checks pause and, for new presence, recomputes `entryVerification`; it rejects invalid entry with 409. Customer message/reaction/like endpoints also call `rejectUnavailableCustomerInteraction`, which checks the same computed verification for customers.
7. Customer player errors are rendered locally by `YouTubeLivePlayer`/`LiveVideoPlaceholder`, but are not sent back to the server. A customer’s playback failure does not revoke the app session or prevent already-admitted customers from remaining in it.
8. Ending the app session makes the session offline and the customer UI returns to the waiting/home state; it does not end YouTube. Existing viewers can remain present through pause; new viewers are denied while paused and may enter after resume.

### Verification states (not interchangeable)

| State | Current evidence and limit |
| --- | --- |
| **A. URL saved** | `PUT /api/live/youtube` persists the selected video through the shared store. It may save unavailable/unverified status. |
| **B. Video ID extracted** | Frontend and backend parsers validate supported URL forms and ID shape. This proves syntax, not video existence. |
| **C. YouTube metadata verified** | Backend Data API result can establish that the submitted ID is currently reported live and is not explicitly marked non-embeddable. It does not identify the business’s intended stream or guarantee player playback. |
| **D. Player initialized** | Browser IFrame API `onReady` is reported to local UI. The backend does not receive a separate trustworthy player-initialized attestation. |
| **E. Correct video loaded** | The embed URL is constructed using the selected ID, but the player’s reported `video_id` is not compared with it. |
| **F. Stream confirmed playable** | Owner browser can report `playing`; backend trusts that status. Developer does not report readiness. Customer-device playback is not tested or required. |
| **G. Owner-authorized app session started** | Backend requires a dashboard token and metadata `live`, then uses the readiness map before storing the app session. This is separate from starting the YouTube broadcast. |

### Manual confirmation and documentation

`backend/README.md` says that when verification is unavailable an Owner or Developer can explicitly confirm the active broadcast after preview playback. The current runtime does not implement that fallback:

- The start route does not read or validate `operatorConfirmed`, `playerReady`, or `playerStatus` request fields.
- It rejects missing/unavailable Data API verification before any operator fallback.
- `LivePowerControl` does not declare/use the `canOperatorConfirmStart` prop passed by Developer components and invokes its handler with only the action.
- Developer handlers pass a confirmation argument to `startSession`, but `SharedLiveSessionProvider.startSession` accepts only a token and sends an empty JSON body.
- The preview-confirmation lookup exists in `SharedLiveOperationsStore`, but the start route does not call it.

Consequently, operator confirmation is neither implemented nor equivalent to actual playback verification. Documentation and current code disagree.

## C. Verification matrix

| Requirement | Status | Supporting evidence and test evidence |
| --- | --- | --- |
| One shared connection for Owner and Developer | **CONFIRMED WORKING** (architecture and local test) | Shared providers in `src/main.tsx`; both roles use `useSharedYouTubeConnection`; common routes/store in `backend/src/server.js`. `backend/test/customer-experience.test.js`: “owner, developer, and customer reads expose the same saved YouTube connection” passes. |
| Shared connection survives browser refresh | **IMPLEMENTED BUT NOT VERIFIED** | Provider reloads `GET /api/live/youtube`; backend store uses Supabase row or JSON persistence. No deployed refresh test or production persistence inspection was performed. |
| URL syntax and server-side validation | **CONFIRMED WORKING** for covered URL forms | `parseYouTubeLiveUrl` / `extractYouTubeVideoId`; `youtube-live-url.test.js` URL and hostile-host tests pass; customer experience test “YouTube URL submissions are validated server-side before persistence” passes. |
| Deleted/private/unavailable/non-embeddable video cannot be saved at all | **NOT IMPLEMENTED** as a save-time rule | The connection may be saved with unavailable status; `backend/test/customer-experience.test.js` explicitly verifies unavailable/non-embeddable IDs are saved with unavailable verification. Normal start is intended to reject them. |
| YouTube metadata/live/embed check | **IMPLEMENTED BUT NOT VERIFIED** against live YouTube | `createYouTubeLiveVerifier`; unit tests cover active, upcoming, ended, inaccessible, embedding-disabled, quota/provider/network outcomes using stubs. No production API call was made. |
| START LIVE blocks no connection and non-live/unavailable video | **PARTIALLY IMPLEMENTED** | Server `/api/live-room/session/start` checks connection and fresh Data API `live`; `customer-experience.test.js` covers missing connection and non-live rejection. The endpoint’s effective behavior is not green across all test cases. |
| START LIVE proves player is initialized and correct video is playing | **PARTIALLY IMPLEMENTED** | Frontend reports playing from Owner preview; server accepts a dashboard-supplied state. No player ID comparison or trusted server observation. No tests cover the readiness endpoint, player failure, or wrong loaded ID. |
| Direct unauthenticated START LIVE request is rejected | **CONFIRMED WORKING** in route code/test | `getDashboardClaims` in `/api/live-room/session/start`; `customer-experience.test.js` sends an unauthenticated request and expects 401. |
| Direct authenticated request cannot forge readiness | **NOT IMPLEMENTED** | `/api/live/youtube/player-readiness` trusts the authenticated request’s `videoId` and `status` after format/current-connection checks. No test covers a forged `playing` status followed by direct start. |
| Developer can start from Developer-only preview | **PARTIALLY IMPLEMENTED** | Developer preview tracks player state locally but does not report readiness to the backend. Server start depends on the shared in-memory readiness map. No role-specific test covers this. |
| Customer can wait before Owner starts | **IMPLEMENTED BUT NOT VERIFIED** end-to-end | `CustomerEntryForm` → `App.handleCustomerContinue` → `CustomerSessionHome`; the source flow registers identity without requiring a live session. No browser journey test was run. |
| New customer entry requires active verified session | **PARTIALLY IMPLEMENTED** | App helper and backend heartbeat/interactions check status and `youtube-confirmed`; however readiness/verification can be stale, helper does not compare video IDs, and no direct-heartbeat rejection test covers invalid entry. |
| Correct session video reaches customer | **PARTIALLY IMPLEMENTED** | Start stores the current connection video ID; Customer UI embeds `connectedVideoId` rather than `session.videoId`. No backend/player ID binding protects against a mismatch. |
| Customer player error blocks or closes access | **NOT IMPLEMENTED** | Customer player status is local-only; it is not reported to backend and does not eject/disable an already-admitted customer. |
| Refresh/reconnect retains correct admission checks | **PARTIALLY IMPLEMENTED** | Shared providers reload status and App re-evaluates; heartbeat checks current session ID. No browser-refresh/reconnect acceptance/rejection tests cover the full flow. |
| End session closes customer session; pause/resume | **PARTIALLY IMPLEMENTED** | Local tests cover end, pause/resume, and active viewer heartbeats in `customer-experience.test.js`; tests use local stores, not remote Supabase. The prior read-only [targeted database report](./PREMIUM_COLLECTIONS_TARGETED_DATABASE_VERIFICATION.md) confirmed the remote `session_paused` column and `set_live_room_session_paused` RPC were missing at the time checked, so remote pause/resume remains blocked pending separate approved repair and verification. |
| Current test baseline | **FAILED** | Ran `node --test backend/test/customer-experience.test.js backend/test/shared-live-operations.test.js backend/test/youtube-live-url.test.js backend/test/youtube-live-verifier.test.js`: 62 tests, 54 passed, 8 failed. Failures include tests expecting a manual-confirmation fallback absent from runtime, start fixtures that do not report `player-readiness`, and the customer-entry helper test. Several later 409 failures may cascade from earlier setup failures; they are not counted as separate confirmed production defects here. No production service was contacted. |
| Real livestream playback/device compatibility | **NOT TESTED** | No authorized production stream, Android/iPhone browser, or actual customer device was used. |

## D. Confirmed defects and unresolved risks

### Confirmed defects

1. **Player readiness is forgeable and stale.** `backend/src/server.js` accepts `status: "playing"` from an authenticated dashboard request and uses a process-local map keyed only by video ID. `updatedAt` is not checked; state is not bound to a session, is not cleared on app-session end, and is not shared across instances. A prior or fabricated `playing` report can satisfy the backend readiness condition.
2. **Owner and Developer readiness paths differ.** Only `LiveStudioWorkspace` calls `reportYouTubePlayerReadiness`; Developer preview components do not. Developer’s local `playerReady`/`playing` values can enable its UI while the backend rejects start due to absent readiness state.
3. **Session and connection video IDs are not checked together by the frontend admission helpers.** `canCustomerEnterLiveSession` and `canCustomerRemainInLiveSession` accept a connection argument but do not use it to compare IDs. `App` embeds `connectedVideoId`, not `session.videoId`. This can display a different current connection than the video captured for the session if state becomes mismatched/stale.
4. **Customer playback is not monitored server-side.** Customer player `onError`/state events only update local display state. Once a session starts, customer-specific playback failure does not invalidate server readiness or close the customer app session.
5. **Operator-confirmation implementation is missing despite documentation and test expectations.** The README’s fallback claim does not match the start endpoint/provider/context signatures. Targeted tests relying on it fail.
6. **Test suite does not currently establish a passing gate.** Targeted run failed 8/62. The exact failures and root-cause separation require test/source reconciliation before relying on these tests.
7. **Customer-facing presence error contains backend detail.** The heartbeat 503 in `backend/src/server.js` tells the customer to check “backend database readiness and approved viewer-presence schema”; `useLiveRoomPresence` displays the returned error text in the customer room. Replace with a friendly public message in a future approved change while retaining server diagnostics.

### Risks not verified as production failures

- **A “wrong but valid” active stream can pass metadata verification.** The server checks the submitted video ID’s live/embeddable metadata, not an expected channel ID or owner-approved broadcast identity. This is a code limitation, not evidence that the current configured link is wrong.
- **Connection verification is not continuously refreshed.** Start rechecks the Data API, but `getCustomerFacingLiveSession` and customer heartbeat use stored `connection.status`/`verifiedAt` plus cached readiness. If a stream becomes private, unavailable, or ends after start and no dashboard event/recheck updates state, the server can continue treating the state as confirmed. No timestamp expiry is enforced.
- **The standard API prevents replacing a stream while the app session is live**, and the start route captures the current connection ID. That reduces normal-path mismatch, but does not fix client cache/event races or out-of-band state changes.
- **Verification errors:** YouTube `items: []` is treated as unavailable, and 403 quota reasons are mapped. HTTP 404/429 responses without a recognized provider reason are generalized as provider errors. Starts remain blocked, but error specificity/test coverage is limited.
- The local `backend/README.md` also says Shorts URLs are accepted and that a preview is required before connecting; these do not match the current URL parser and `LiveConnectionPage` submission flow.

## E. Missing tests

The requested scenarios are not all covered by current tests. Add focused local tests before production use:

1. No connection → both Owner and Developer start requests return a server rejection.
2. Invalid URL and syntactically valid but missing/private/non-embeddable video → start rejected; saved-connection behavior asserted separately.
3. API reports live but player readiness is absent, `error`, `buffering`, or `ended` → start rejected.
4. `/api/live/youtube/player-readiness` forged `playing`, wrong video ID, stale timestamp, stale session ID, and unauthenticated request → rejected/ignored.
5. Correct video ID is verified from the IFrame player’s reported `getVideoData()` before readiness is accepted.
6. Owner and Developer each report readiness through their own dashboard path and can start only when the server has current matching evidence.
7. Correct live video can start; invalid and stale metadata cannot.
8. Direct customer heartbeat with no active session, mismatched session ID, unverified connection, wrong video ID, or stale readiness → rejected; recognized waiting customer remains out of the player.
9. Customer interactions do not bypass admission/readiness and are rejected when the stream becomes unavailable after start.
10. Waiting customer is admitted on a verified start; end returns them to waiting; pause blocks new admission, existing presence behaves as specified, and resume restores access.
11. Refresh/reconnect re-fetches session and connection, cannot join an old session, and cannot display a new connection ID for an old session.
12. Duplicate start and concurrent connect/start operations preserve one matching session/video.
13. Friendly customer error for viewer-presence 429/503 while diagnostics remain server-side.
14. Supabase-backed pause/resume contract tests against an approved non-production database after separate migration approval; local-store tests are not evidence of remote schema readiness.

Existing evidence is partial: URL parser and YouTube verifier unit tests pass; `customer-experience.test.js` covers several API flows and pause/resume using local stores; `local-customer-presence.test.js` covers local presence/counting but seeds a session directly and does not test YouTube admission; `shared-live-operations.test.js` contains an entry-helper expectation that currently fails. There are no tests for the player-readiness endpoint or actual IFrame event/video-ID matching.

## F. Recommended repair sequence

1. Reconcile runtime code, TypeScript signatures, `backend/README.md`, and tests on whether manual operator confirmation is allowed. Keep “operator confirmed the active broadcast” distinct from “YouTube player independently confirmed playback”; do not silently treat either as the other.
2. Bind readiness to the current connection, session attempt, actual player-reported video ID, and a short freshness window. Ensure the backend refuses client-supplied readiness that cannot be tied to a real current player state; make Owner and Developer behavior consistent.
3. Make the session’s captured `videoId` authoritative for customer display and compare it with the current shared connection before admission/retention. Fail closed on mismatch without showing a different stream.
4. Define how provider status is refreshed during a live session and what happens when the backend or customer player reports unavailable/ended. Avoid continuing to label stale state verified indefinitely.
5. Return friendly customer-facing presence errors while logging sanitized technical detail server-side.
6. Add/update focused local tests for the scenarios above, then run the frontend typecheck/build and relevant backend suite. Treat test failures as blockers rather than updating expectations to make the suite green without checking behavior.
7. Separately obtain approval for remote database repair. The prior targeted verification found the pause column/RPC absent; do not apply migrations as part of this audit. Re-run only the approved read-only verification after any separately authorized repair.
8. Conduct controlled production playback tests only after code/tests and remote schema are ready, with an authorized YouTube livestream and representative customer devices.

## G. Production testing requirements

Before calling this workflow production-ready, use an explicitly authorized real YouTube Live broadcast and verify:

- The Owner and Developer connect/update the same intended viewer-facing URL; refresh and a second dashboard show the same persisted video ID.
- The configured server-only YouTube Data API key returns the intended video as live and embeddable; test upcoming, ended, private/unavailable, disabled-embedding, quota, 403, 404, and 429/error cases without exposing the key.
- The Owner and Developer player APIs initialize, report the exact requested video ID, and transition through ready/playing/buffering/paused/ended/error as expected. Test browser autoplay/playback restrictions and user-initiated play.
- A failed, wrong-ID, stale, or disconnected preview cannot start an app session through either the UI or direct authenticated API calls; a valid current preview can.
- A customer who submits only a TikTok name remains on the waiting screen until the valid app session starts; then their browser loads the exact session video ID. Test a new customer, a page refresh, reconnect, old session ID, pause/resume, and session end.
- Customer-side embed errors, restricted playback, and network loss produce a clear message and do not leave comments/reactions enabled under an invalid session.
- Run on supported Android and iPhone browsers and test portrait video, embedding permissions, playback restrictions, session duration, and expected concurrent viewers. Do not promise latency or universal playback based on a single dashboard preview.
- Confirm production Supabase schema readiness and pause/resume RPC only after separate authorization. No production broadcast or database operation was performed during this audit.

