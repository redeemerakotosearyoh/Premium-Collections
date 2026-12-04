# Premium Collections: Application Feature Inventory

**Inspection date:** 2026-12-03
**Branch observed:** `main`
**Scope:** Prompt 1 inspection and documentation only. This report describes local source and migration definitions; it does not certify remote Supabase state or a hosted deployment.

## 1. Executive summary

The repository contains a React 19, TypeScript, Vite frontend and an Express 5 backend. The backend uses a custom Supabase/PostgREST client with a server-only service credential, and has development-only local JSON persistence paths. Supabase is mandatory when `NODE_ENV` is neither `development` nor `test`. The application has customer/viewer, Business Owner, and Developer experiences, with one shared live-room state.

The main workflow is present in source: customer enters a display name; Owner/Developer saves a YouTube video and opens a separate Premium Collections session; customer reads the shared state and enters the room when the app session and verified YouTube connection match. The embedded video is YouTube's iframe player. Comments, free reactions, presence, session overlays, claims, moderation, settings, audit logging, push, and database operations have source implementations.

Implementation in source is not equivalent to verified operation. The local browser/database environment has previously shown Supabase HTTP 404 responses and a private YouTube video; no real public live broadcast or hosted deployment has been validated. Some controls are placeholders, some provider actions cannot be guaranteed, and several important persistence writes are only covered by mocked Supabase responses or local JSON tests.

At the time of this inventory, 126 `git status --short` entries were observed (76 tracked changes and 50 untracked; zero staged). Those existing changes were preserved. One untracked local migration, `20261203010000_live_reaction_rose_rpc.sql`, changes the free-reaction RPC to accept the rose emoji; it is not evidence that the remote database has that migration. No existing file was changed for the original inventory task.

## 2. Repository map

| Path | Responsibility |
|---|---|
| `src/App.tsx`, `src/main.tsx` | Role routing, customer bootstrap and identity, shared live providers, app entry. |
| `src/features/customer/` | Welcome/name entry, customer live room, comments, reactions, presence, share, push, viewer display. |
| `src/features/business/` | Owner authentication and dashboard workspaces, live studio, business content/settings. |
| `src/features/developer/` | Developer authentication/dashboard, live monitor, database control centre. |
| `src/features/live/` | Shared YouTube/session contexts, API/SSE/polling, player, live activity, overlays, moderation, common presentation. |
| `src/features/pwa/`, `public/sw.js`, `public/manifest.webmanifest` | Install prompts, service-worker registration/update safety, offline shell, push event handling. |
| `backend/src/server.js` | Express setup, routes, authentication/authorization, rate limits, SSE, readiness, static hosting. |
| `backend/src/*Store.js`, `backend/src/supabaseRestClient.js` | Supabase and local JSON persistence, validation/response mapping, server-only REST access. |
| `backend/src/databaseControlCentre.js` | Required table/RPC probes, read-only health diagnostics and explicitly gated cleanup controls. |
| `backend/src/pushNotifications.js`, `backend/src/*Push*Store.js` | Push subscription encryption, durable delivery/retry worker and provider integration. |
| `backend/test/` | 16 Node test files for route, store, authentication, YouTube, push, and application behavior. |
| `supabase/migrations/` | 17 local SQL files defining the local schema evolution. They are not verified as deployed. |
| `supabase/review/` | Four read-only/review SQL files; review SQL is not proof of remote catalog state. |
| `render.yaml`, `vite.config.ts`, `backend/.env.example` | Render Node service blueprint, local Vite proxy and configuration variable names. |

Primary scripts from `package.json`: `npm run dev`, `npm run backend`, `npm run dev:all`, `npm run build`, `npm run lint`, `npm run test:backend`, `npm run parse:sql`, and `npm run db:lint:secure`.

## 3. Role-by-role feature matrix

| Role | Present behavior and privilege boundary |
|---|---|
| Customer/Viewer | Enters an unverified TikTok display name; has device identity, watches the embedded YouTube video, reads shared comments/announcements, comments and reacts while the app session is live, contributes presence, can follow, view active audience/ranking, share a link, and subscribe to push. Server associates customer actions to a device credential when identity persistence is configured. Customer does not receive owner/developer toolbar controls. |
| Business Owner | Uses an environment-configured username and bcrypt password hash, signed bearer session, shared live/video controls, comments/reactions, claims, announcements/settings, pinned overlays, viewer moderation and session controls. Backend protected routes enforce dashboard authentication. Owner operations snapshots are intended not to expose Developer audit logs. |
| Developer/Admin | Separate environment-configured credentials and signed session. Shares live operation controls, can inspect system/database health and diagnostics, access audit information, configure retention, preview cleanup and execute cleanup only with fresh preview plus exact confirmation. Developer-only endpoints use server authorization. |

There are exactly two dashboard roles in code (Business Owner and Developer); no helper role was found. TikTok account login/verification is not implemented or required.

## 4. Feature register

Status definitions: **COMPLETE** means the traced local code path is implemented, not that remote/live operation was proven. **PARTIAL** means code exists but has known scope limits or requires external verification. **UI-ONLY** means visible placeholder rather than a working backend feature. **NOT VERIFIED** means a deployment/provider/environment claim cannot be established from source. **LEGACY** means schema remains but current application path does not use it.

| ID / feature | Role; UI and frontend state | API -> handler/store -> local DB mapping | Persistence, auth, tests, status |
|---|---|---|---|
| F01 Homepage/live discovery | Customer; `CustomerWelcomeScreen`, `CustomerSessionHome`, `App.tsx`, `SharedLiveSession`, `SharedYouTubeConnection`. Waiting state shows the offline character/status. With a remembered name, App auto-joins when the shared app session is live and the same connected video is verified live. | `GET /api/live-room/session`, `GET /api/live/youtube`, corresponding SSE endpoints; session and YouTube stores -> `live_room_state`, `live_session_history`. | Shared state; customer display identity is not verified TikTok identity. SSE plus polling fallback. Not tested with a real broadcast. **PARTIAL** |
| F02 Customer identity/name | Customer; `CustomerEntryForm`, `customerIdentityApi`, `customerEntryStorage`. Name is trimmed/length-checked; duplicate names are permitted; name remembered locally where storage works. | `GET/POST /api/customer/identity`; `CustomerIdentityStore` -> `customer_identities`. Device secret is random, HttpOnly cookie; only SHA-256 hash stored. Local name fallback exists. | Supabase path requires applied migration/configuration; local storage alone is not durable server identity. Tests cover duplicate names and device credentials. **PARTIAL** |
| F03 Business Owner authentication | Owner; `BusinessOwnerLoginPage`, `devAuth.ts`, `BusinessAccessLock`. | `POST /api/dev-auth/login`, `GET /api/dev-auth/session`, `POST /api/dashboard/logout`; server bcrypt/session verification and audit path. No profile/account table. | Environment hash and signing secret; logout revocation/audit persisted through audit mechanism. Tests cover authentication and failures; no live deployment verified. **PARTIAL** |
| F04 Developer authentication | Developer; `DeveloperLoginPage`, `devAdminAuth.ts`, developer route flow in `App.tsx`. | `POST /api/dev-admin/login`, `GET /api/dev-admin/session`; Developer-only routes use `requireDeveloper`. No `profiles`/`user_roles` mapping. | Environment hash and server signature; login/logout events to `audit_logs` through `record_dashboard_auth_event`. Tests exercise protected routes with stubs. **PARTIAL** |
| F05 Dashboards and role parity | Owner/Developer; `BusinessDashboard`, `DeveloperDashboard`, `LiveStudioWorkspace`, `DeveloperLiveMonitor`. Shared room controls use shared components, with role-specific admin tools. | Feature APIs listed below. No separate dashboard data model. | Server role checks are present for privileged endpoints; full cross-role end-to-end testing not done. **PARTIAL** |
| F06 YouTube link connect/replace | Owner/Developer; `LiveYouTubeConnectControl`, `SharedYouTubeConnection`, `youtubeLiveUrl.ts`. Supports approved YouTube URL forms and extracts an 11-char ID. | `PUT/PATCH/DELETE /api/live/youtube` (aliases `/api/live-room/youtube`), `POST /api/live/youtube/verify`; `SupabaseLiveRoomStore` -> `live_room_state` and audit RPCs. | Dashboard auth; server validates URL and optional Data API verification. Saving a link is distinct from opening the app session. Requires remote schema and optional `YOUTUBE_API_KEY`; real URL not verified here. **PARTIAL** |
| F07 Embedded playback | All roles; `LiveBroadcastFrame`, `YouTubeLivePlayer`, `LiveVideoPlaceholder`. Official privacy-enhanced YouTube iframe with playback states/errors. | Reads shared video ID via YouTube API; provider playback itself is YouTube, not an app media store. | No video bytes stored by app. Provider embedding/private-video/browser restrictions can prevent playback. No real public broadcast tested. **PARTIAL** |
| F08 Premium Collections session lifecycle | Owner/Developer controls; customer observes via shared session context. | `POST /api/live-room/session/start`, `POST /api/live-room/session/end`, `GET /api/live-room/session`, `/events`; `set_live_room_session` -> `live_room_state`, `live_session_history`, audit and push enqueue. | Signed dashboard auth for mutations; start requires a connected, verified-live YouTube video. Owner and Developer controls explain why an unverified or non-live connection cannot start the session. Ending app session does not stop YouTube. **PARTIAL** |
| F09 Shared room / responsive portrait layout | All roles; `LiveRoomInfoPanel`, `LiveVideoPlaceholder`, customer/owner/developer live components and CSS. | Data provided by shared operations/session endpoints. | CSS viewport rules and shared presentation exist; visual source review only, no device matrix certification. **PARTIAL** |
| F10 Viewer presence | Customer; `useLiveRoomPresence`, identity bootstrap. Heartbeat every 15 seconds; leave on teardown. | `POST /api/live-room/viewer/heartbeat`, `/leave`; `heartbeat_live_room_viewer`, `leave_live_room_viewer` -> `live_room_viewer_presence`. | Customer identity required; local and SQL logic expire presence after 45s. Multiple tabs deduplicate count by customer, while tracked clients are per-tab. Not tested across actual devices. **PARTIAL** |
| F11 Audience/count/ranking | All live room roles receive a public audience list/count; moderation view is dashboard-only. `LiveAudiencePanel`. | Operations snapshot; `get_live_room_viewer_count`, `get_live_room_viewers` -> presence, identities, reactions. | Count is distinct active app customers (45s window), not YouTube views or historical unique visitors. Ranking is by reaction count, then join time/name. SQL response limits list to 100. **PARTIAL** |
| F12 Join/leave/reaction notifications | All live room presentations; `SharedLiveActivityOverlay`, `sharedLiveActivity.ts`. Name-based toast and reaction animation. Join toast CSS now fades at ~2s; cursor deduplicates SSE/poll snapshots and baselines initial state. | Activity derived from operations snapshots; no independent notification record. | Transient UI only; no durable activity table. Duplicate suppression tested in Node tests, not multi-browser live delivery. **PARTIAL** |
| F13 Comments | Customer/Owner/Developer; `CustomerCommentsPanel`, `useSharedLiveOperations`. Send enabled for nonempty input when allowed; 280-character cap. | `POST /api/live-room/messages`, `GET /api/live-room/operations`, SSE and `GET /api/live-room/messages`; `create_live_message`, `page_live_messages` -> `live_messages`, optional `live_claims`, audit for dashboard messages. | Session and mute/block checks server-side; customer identity associated when configured. UI displays errors. Store and API tests are local/mocked; no actual Supabase write verified. **PARTIAL** |
| F14 Comment identity tag | All roles; comment renderer in `CustomerCommentsPanel`, `.live-comment-entry__name` CSS. TikTok name is now a separate styled line/tag above the message. | Uses `authorName` from message record/API; no additional identity lookup required for rendering. | Escaped React text, not HTML injection. Recent CSS change tested by build/lint, not live-room interaction. **COMPLETE** (source behavior) |
| F15 Comment history/scroll | All roles; `CustomerCommentsPanel`, `useSharedLiveOperations`. Newest display order, load older when scroll reaches top, attempts to preserve position and auto-follow when near bottom. | `GET /api/live-room/messages` -> `page_live_messages` / local keyset store -> `live_messages`. | Keyset cursor includes timestamp + UUID and tests cover microseconds/equal timestamps. Snapshot overfetch behavior has focused tests. Browser long-history experience not fully verified. **PARTIAL** |
| F16 Like count/button | All live room roles; `LiveRoomInfoPanel` heart control, count. | `POST /api/live-room/reactions` with `❤️`; `create_live_reaction` -> `live_reactions`; snapshot derives row count. | Each accepted tap creates a reaction row; no per-customer uniqueness constraint, so count is reaction events, not unique likers. Optimistic count rolls back/refetches on failure. Cross-role convergence depends on SSE/poll and DB. **PARTIAL** |
| F17 Tap-to-floating-heart | Customer and admin live stage; `CustomerLiveRoom.handleRoomTap`, owner studio handler, CSS heart layers. Click/tap on designated video stage creates multiple floating hearts near event coordinates; also sends one heart reaction. Excludes controls/inputs, rate-limits local handler to 90ms. | Event -> `sendReaction("❤️")` -> same reactions API/RPC/table as F16. Visual hearts are local ephemeral animation; other viewers see shared reaction activity, not the originating tap coordinates/animation. | Mouse/touch coordinates use React click event; no device-specific touch test. UI animation can occur before server rejection; errors surfaced. **PARTIAL** |
| F18 Other free emoji reactions | Customer/Owner/Developer code allow-list in `types.ts` and backend includes ❤️, 👏, 🔥, 😍, 🌹. Customer visible quick action in panel is Rose placeholder; dashboards can invoke other reaction actions; tapping video sends ❤️. | `POST /api/live-room/reactions` -> `create_live_reaction` -> `live_reactions`. Latest local migration `20261203010000_live_reaction_rose_rpc.sql` expands RPC allow-list; earlier table constraint expansion is in `20261202120000...`. | Rose remains a free reaction, not payment/gift. Whether local migration is deployed is unknown. Current DB gate/status is unverified. **PARTIAL** |
| F19 Announcements | Owner/Developer edit; customers/viewers read pinned/active announcements. | `POST/DELETE /api/live-room/announcements`, operations snapshot; `save_business_announcement` / `save_live_announcement` / `delete_live_announcement` -> `business_announcements`, audit. | Server dashboard authorization, value validation, active/pinned/overlay fields. No live Supabase writes tested. **PARTIAL** |
| F20 Session overlays/pinned text | Owner/Developer create/update/remove; all roles see active pinned text. `SessionOverlaysWorkspace`, `LiveVideoOverlay`. | `POST /api/live-room/overlays`, `POST /api/live-room/pinned-text`; `save_live_session_overlay`, `set_live_session_pinned_text`, deactivate trigger -> `live_session_overlays`. | Requires active session and dashboard auth; audit records and session scoping. Trigger disables overlays on session end. Local store tests exist; remote trigger not verified. **PARTIAL** |
| F21 Viewer moderation | Owner/Developer UI and backend; mute blocks comments/reactions, block ends local SSE clients and prevents room access for session. | `POST /api/live-room/customer-moderation`; `set_live_customer_moderation` -> `live_customer_moderation`, audit; viewer moderation read through snapshot. | Protected dashboard route; session/customer UUID scoped. Backend verification tests exist; cross-instance disconnection cannot be guaranteed by process-local client sets. **PARTIAL** |
| F22 Share | Customer/Owner/Developer share panel in `LiveShareButton`. Opens WhatsApp/Facebook Messenger/SMS/Telegram/email URI intents and supports clipboard copy. | No backend route or durable event currently used. `live_share_events` remains in a local migration only. | Native external app/contact selection varies by installed app/OS; links cannot guarantee the recipient picker. No tracking by current application path. **PARTIAL** |
| F23 Rules and Gifts | Rose placeholder appears in comments/action bar; gift action is dashboard-only in current component; no current Rules control found. | No payment/gift endpoint or paid-gift schema is active. | Rose/gift notices are UI-only; no purchasable gift/rose flow. Rules support is not implemented. **UI-ONLY** |
| F24 Garment/customer claims | Customer types `W`; Owner/Developer manage status, garment label, size, colour, notes in dashboard workspaces. | `POST /api/live-room/messages` creates `live_claims` for exact W; `PATCH /api/live-room/claims/:claimId` -> `update_live_claim`, status-history trigger/table. | Customer UUID/name and active session association; dashboard auth for updates; statuses constrained. No cart/catalog/checkout. Tests cover workflow logic with local/mocked stores. **PARTIAL** |
| F25 Business info/payment details | Owner/Developer editing; customer display in shop info and announcements. Mobile Money number/name, WhatsApp, delivery/shopping/payment instructions. | `PUT /api/live-room/settings`; settings RPC(s) -> `business_settings`; announcements may separately contain details. | Display-only information; no payment settlement/wallet. Dashboard auth; actual user-facing data correctness not verified. **PARTIAL** |
| F26 Push notifications | Customer permission/subscription UI; session-start fanout; Developer diagnostics. | `GET /api/push/public-key`, `POST/DELETE /api/push/subscriptions`, protected diagnostic routes; push tables and enqueue/claim/complete RPCs. | Encrypted subscription at rest in configured DB/local encrypted store; retry/lease/idempotency logic. Delivery depends on browser/provider/VAPID; no real device delivery verified. **PARTIAL** |
| F27 PWA install/update/offline | Customer public UI; `PwaInstallBanner`, install hook, service worker, manifest. Shell/static asset precache, network-first navigation with cached-shell fallback, update safety delays while room/edit active, push event handlers. | Service worker calls push subscription endpoint; no durable offline writes. | HTTPS required except localhost. Cached shell is not offline comment/session support. PWA behavior device/browser dependent and not tested on Android/iOS in this inventory. **PARTIAL** |
| F28 Realtime/recovery | Shared YouTube/session/operations providers use SSE plus polling fallback. Operations fallback 8s, session/YouTube 10s; reconnect/open paths refresh. | Three SSE event endpoints and data GET endpoints; process-local subscriber sets in `server.js`. | Not Supabase Realtime; multi-instance fan-out and process-local limits do not share state. Polling is eventual. **PARTIAL** |
| F29 Security/privacy | Backend auth middleware, validation, secure cookie for customer device identity, bcrypt/signed sessions, service-role isolation, rate limits, audit records, text rendering. | Protected route handlers and SQL security-definer/service-role contract. | Local migration source has RLS enabled and browser role grants revoked; remote grants/RLS not independently verified. Function search_path and active schema privileges require remote check. **PARTIAL** |
| F30 Developer health/database controls | Developer dashboard; health, table/RPC probes, diagnostics, retention and cleanup preview. | `GET /api/dev-admin/system/health`, `/api/dev-admin/database/control-centre`, `PUT /api/dev-admin/database/retention`, cleanup preview/confirm endpoints. | Developer-only; cleanup requires a fresh preview and exact confirmation, and backend checks unchanged counts. Cleanup was not run. Health probes selected schema/read RPCs only. **PARTIAL** |
| F31 Performance/mobile | CSS mobile layout, lazy/async image properties in places, YouTube iframe, API timeout limits and polling/SSE. | Build outputs one main JS chunk; provider supplies video. | Recent build warns main JS ~516 KB (above 500 KB advisory). No load/50-concurrent-viewer/device performance measurement in this inventory. **PARTIAL** |
| F32 Deployment/hosting | Render blueprint builds frontend and starts Express in one Node service; Cloudflare-compatible static assets/headers also exist. | Production `/api` served by backend when Render hosts built app; Cloudflare Pages requires `VITE_API_BASE_URL` to Render if split. | Render `autoDeployTrigger: off`, single instance, free plan limits, required secrets/env. No production deployment/configuration verified. **NOT VERIFIED** |
| F33 Share-event schema | No current front-end/backend read/write path found by repository search. | Local-only migration defines `live_share_events` FK to session/customer; no current runtime caller. | Deployment/data state unknown. Do not drop or clean up without a separate approved review. **LEGACY** |

### Like, tap and reaction semantics (explicit)

- The displayed like value is a count of accepted heart reaction rows in the current session, not a count of unique customers.
- A click/tap on the designated live video stage generates local floating emoji hearts and sends one persistent ❤️ reaction. Taps on buttons, links, input/form regions and selected overlays are excluded; the handler has a 90 ms throttle.
- Floating hearts are local animation at the tapping client's screen coordinates. Other clients receive shared reaction activity/name but do not receive the tapper's exact coordinates.
- Reaction rows are session-scoped and may be retained/removed by configured cleanup policy. Duplicate taps are not deduplicated by customer in the schema.
- Current types/backend source allow `❤️`, `👏`, `🔥`, `😍`, `🌹`. The comments panel presents Rose as "coming soon" rather than sending that reaction; the Rose count can still reflect persisted events from a different sender/path. The free rose is not a paid gift.
- The latest local rose RPC migration accepts 🌹; remote deployment is unknown. No production write or paid-gifting check was performed.

## 5. Local database inventory

All entries below are **LOCAL MIGRATION DEFINITION ONLY**. Column lists show the final local source after later migration additions; remote existence/types/constraints are unverified. There are 21 table definitions in the local migration set; the readiness contract probes 20 and does not include legacy `live_share_events`.

| Table | Final local columns | Keys, constraints, indexes and notes |
|---|---|---|
| `customer_identities` | `id uuid`, `tiktok_name text`, `registered_at timestamptz`, `last_seen_at timestamptz`, `device_token_hash text`, `metadata jsonb` | PK `id`; unique device hash; name 1-80 trimmed; hash lower-hex-64 and metadata object checks added/validated; index `last_seen_at DESC`; no unique TikTok name. |
| `live_room_state` | `room_key text`, `youtube_video_id text`, `youtube_status text`, `youtube_verified_at timestamptz`, `youtube_updated_at timestamptz`, `youtube_updated_by text`, `youtube_updated_by_identity text`, `session_id uuid`, `session_video_id text`, `session_status text`, `session_started_at timestamptz`, `session_ended_at timestamptz`, `session_updated_at timestamptz`, `session_updated_by text`, `session_updated_by_identity text`, `updated_at timestamptz` | PK/singleton `room_key='daavi'`; video IDs constrained to 11 allowed characters; status values constrained; session FK added to history with `ON DELETE RESTRICT`; singleton row inserted by migration. |
| `live_session_history` | `id uuid`, `video_id text`, `started_at timestamptz`, `ended_at timestamptz`, `started_by text`, `started_by_identity text`, `ended_by text`, `ended_by_identity text`, `created_at timestamptz` | PK `id`; video format and actor-role checks; index `started_at DESC`; append/history record; no ordinary delete API. |
| `live_messages` | `id uuid`, `session_id uuid`, `customer_id uuid`, `author_name text`, `actor_role text`, `message text`, `created_at timestamptz`, `removed_at timestamptz`, `removed_by text` | PK; session FK `ON DELETE RESTRICT`; customer FK `ON DELETE SET NULL`; role/name/message length checks; index `(session_id, created_at DESC)` supports retrieval/cursor pagination. |
| `live_reactions` | `id uuid`, `session_id uuid`, `customer_id uuid`, `author_name text`, `actor_role text`, `emoji text`, `created_at timestamptz` | PK; session FK `ON DELETE RESTRICT`; customer FK `ON DELETE SET NULL`; actor/name checks; emoji constraint final local allow-list includes ❤️, 👏, 🔥, 😍, 🌹; index `(session_id, created_at DESC)`; no per-viewer uniqueness. |
| `live_claims` | `id uuid`, `message_id uuid nullable`, `session_id uuid`, `customer_id uuid`, `tiktok_name text`, `status text`, `garment_label text`, `size text`, `colour text`, `notes text`, `created_at timestamptz`, `updated_at timestamptz`, `updated_by text`, `updated_by_identity text` | PK; unique nullable `message_id`; message FK `ON DELETE SET NULL`; session FK `ON DELETE RESTRICT`; customer FK `ON DELETE SET NULL`; status enum checks; field length checks; indexes session/created, created/id, status/updated. |
| `business_announcements` | `id uuid`, `kind text`, `title text`, `message text`, `is_active boolean`, `is_pinned boolean`, `created_at timestamptz`, `updated_at timestamptz`, `created_by text`, `updated_by text`, `overlay_enabled boolean`, `overlay_position text` | PK; kind/roles/length/position checks; index `(is_active,is_pinned DESC,updated_at DESC)`. |
| `business_settings` | `room_key text`, `mobile_money_number text`, `mobile_money_account_name text`, `whatsapp_number text`, `delivery_information text`, `shopping_instructions text`, `payment_instructions text`, `updated_at timestamptz`, `updated_by text` | PK singleton `room_key='daavi'`; payment-instructions max 500; role check; one row inserted by migration. |
| `audit_logs` | `id uuid`, `actor_role text`, `actor_identity text`, `action text`, `resource_type text`, `resource_id text`, `details jsonb`, `created_at timestamptz` | PK; role and text length checks; JSON object default; `created_at DESC` index. |
| `live_claim_status_history` | `id uuid`, `claim_id uuid`, `from_status text nullable`, `to_status text`, `actor_role text`, `actor_identity text`, `changed_at timestamptz` | PK; claim FK cascade; status/role checks; index `(claim_id,changed_at DESC,id DESC)`; trigger writes initial and changed statuses. |
| `live_data_retention_settings` | `singleton boolean`, `comments_after_session_days integer`, `reactions_after_session_days integer`, `resolved_claims_after_update_days integer`, `expired_push_after_days integer`, `push_notification_markers_after_session_days integer`, `updated_at timestamptz`, `updated_by_role text`, `updated_by_identity text` | Singleton PK/check true; day values 1-3650; default retention row inserted. |
| `push_subscriptions` | `id uuid`, `customer_id uuid`, `endpoint_sha256 text`, `encrypted_subscription text`, `created_at timestamptz`, `updated_at timestamptz`, `last_success_at timestamptz`, `expired_at timestamptz`, `last_failure_code text` | PK; unique endpoint hash, lower-hex-64 check; customer FK `ON DELETE SET NULL`; customer partial index and expired partial index. |
| `push_session_notifications` | `session_id uuid`, `claimed_at timestamptz` | Session PK/FK to history with `ON DELETE RESTRICT`; idempotency marker. |
| `database_cleanup_runs` | `id uuid`, `actor_role text`, `actor_identity text`, `status text`, `deleted_counts jsonb`, `error_code text`, `started_at timestamptz`, `finished_at timestamptz` | PK; role/status/JSON object checks; started-at descending index. |
| `live_session_overlays` | `id uuid`, `session_id uuid`, `title text`, `message text`, `position text`, `is_active boolean`, `is_pinned boolean`, `expires_at timestamptz`, `created_at timestamptz`, `updated_at timestamptz`, `created_by_role text`, `created_by_identity text`, `updated_by_role text`, `updated_by_identity text` | PK; session FK restrict; message/position/role/identity length checks; visibility composite index; active-expiry partial index; trigger deactivates on session end. |
| `push_notification_runs` | `session_id uuid`, `status text`, `total_deliveries integer`, `created_at timestamptz`, `updated_at timestamptz`, `completed_at timestamptz` | Session PK/FK to `push_session_notifications` cascade; status/count/completion consistency checks; status/updated index. |
| `push_notification_deliveries` | `id uuid`, `session_id uuid`, `subscription_id uuid nullable`, `endpoint_sha256 text`, `status text`, `attempt_count integer`, `max_attempts integer`, `last_attempt_at timestamptz`, `next_retry_at timestamptz`, `lease_token uuid`, `lease_expires_at timestamptz`, `delivered_at timestamptz`, `completed_at timestamptz`, `last_failure_code text`, `created_at timestamptz`, `updated_at timestamptz` | PK; run FK cascade, subscription FK set null; unique `(session_id,endpoint_sha256)`; status/attempt/lease/result checks; partial ready/processing indexes and session/status index. |
| `live_customer_moderation` | `session_id uuid`, `customer_id uuid`, `customer_name text`, `is_muted boolean`, `is_blocked boolean`, `updated_at timestamptz`, `updated_by_role text`, `updated_by_identity text` | Composite PK `(session_id,customer_id)`; both FKs restrict; name/role/identity checks; index `(session_id,updated_at DESC)`. |
| `live_room_viewer_presence` | `session_id uuid`, `customer_id uuid`, `client_id uuid`, `first_seen_at timestamptz`, `last_seen_at timestamptz` | Composite PK `(session_id,customer_id,client_id)`; session/customer FKs cascade; indexes session/last_seen and last_seen expiry. |
| `business_follows` | `customer_id uuid`, `business_key text`, `created_at timestamptz` | Composite PK `(customer_id,business_key)`; customer FK cascade; business key constrained to `daavi`. |
| `live_share_events` | `id uuid`, `session_id uuid`, `customer_id uuid nullable`, `created_at timestamptz` | PK; session FK cascade, customer FK set null; session/created index. Local schema only; no runtime caller found. |

### Local RLS, grants, indexes and triggers

- Migrations enable RLS on the listed application tables (including the legacy share table). No `CREATE POLICY` statement was found; this is a backend-only service-role design in local SQL, not proof of remote role grants.
- Core tables revoke direct browser-role (`anon`, `authenticated`; later files also `public`) access and grant only required `service_role` operations. Exact table grants differ by table and are recorded in the migration files. Some later RPC migrations explicitly revoke browser execution and grant `service_role`.
- Local indexes include customer last-seen; session history start; messages/reactions/claims by session/time; announcements visibility; claim status/history; push expiry/customer/ready/lease/session status; overlay visibility/expiry; moderation session/update; viewer presence/expiry; legacy share session/time. No conclusion about remote index existence.
- Triggers: `live_claim_status_history_write` invokes `capture_live_claim_status_history` after claim insert/status update; `live_session_overlays_deactivate_on_end` deactivates overlays on end; `live_session_push_notification_enqueue` enqueues delivery run after new session history insert.
- Local migration source is authoritative only for intended local definitions. Remote migration ledger, function catalog, owners, grants, forced-RLS, policies and trigger installation are **NOT VERIFIED**.

## 6. RPC inventory (local definitions)

The readiness code requires 35 RPC names (`backend/src/databaseControlCentre.js`). Signatures below are the final local migration signatures after later overrides. All entries are local source evidence only.

| RPC and signature | Purpose/tables; local security and test observations |
|---|---|
| `set_live_room_youtube(p_video_id text,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Set video metadata/audit; `live_room_state`,`audit_logs`; security definer; service-role route. |
| `set_live_room_youtube_verification(p_video_id text,p_status text,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Save provider verification state/audit; `live_room_state`,`audit_logs`; security definer. |
| `set_live_room_youtube_status(p_status text,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Save non-live/upcoming/unavailable status; state/audit; security definer. |
| `clear_live_room_youtube(p_actor_role text,p_actor_identity text) RETURNS jsonb` | Clear connection metadata; state/audit; security definer. |
| `set_live_room_session(p_is_live boolean,p_actor_role text,p_video_id text,p_actor_identity text) RETURNS jsonb` | Start/end shared app room; state/history/audit; security definer; validated actor/session. |
| `create_live_message(p_session_id uuid,p_customer_id uuid,p_author_name text,p_actor_role text,p_actor_identity text,p_message text) RETURNS jsonb` | Insert comment, create W claim for exact W, audit dashboard post; `live_messages`,`live_claims`,`audit_logs`; security definer. |
| `create_live_reaction(p_session_id uuid,p_customer_id uuid,p_author_name text,p_actor_role text,p_actor_identity text,p_emoji text) RETURNS jsonb` | Persist free reaction; `live_reactions`,`audit_logs`; current rose allow-list in separate local migration. |
| `remove_live_message(p_message_id uuid,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Soft remove and audit comment; `live_messages`,`audit_logs`; dashboard roles only. |
| `update_live_claim(p_claim_id uuid,p_status text,p_garment_label text,p_notes text,p_actor_role text,p_actor_identity text,p_size text DEFAULT NULL,p_colour text DEFAULT NULL) RETURNS jsonb` | Update claim and audit; `live_claims`,`audit_logs`; final eight-argument definition. |
| `save_live_announcement(p_announcement_id uuid,p_kind text,p_title text,p_message text,p_is_active boolean,p_is_pinned boolean,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Base announcement write; superseded by richer business announcement RPC for overlay fields. |
| `save_business_announcement(p_announcement_id uuid,p_kind text,p_title text,p_message text,p_is_active boolean,p_is_pinned boolean,p_overlay_enabled boolean,p_overlay_position text,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Announcement save with overlay fields/audit. |
| `delete_live_announcement(p_announcement_id uuid,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Delete announcement/audit. |
| `save_business_settings(p_mobile_money_number text,p_mobile_money_account_name text,p_whatsapp_number text,p_delivery_information text,p_shopping_instructions text,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Base business settings. |
| `save_business_settings_with_payment_instructions(p_mobile_money_number text,p_mobile_money_account_name text,p_whatsapp_number text,p_delivery_information text,p_shopping_instructions text,p_payment_instructions text,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Final settings save including payment-display instructions. |
| `save_live_session_overlay(p_overlay_id uuid,p_session_id uuid,p_title text,p_message text,p_position text,p_is_active boolean,p_is_pinned boolean,p_expires_at timestamptz,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Session-scoped overlay create/update/audit. |
| `set_live_session_pinned_text(p_session_id uuid,p_message text,p_position text,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Replace/clear pinned text; session overlay and audit; final 5-arg signature. |
| `set_live_customer_moderation(p_session_id uuid,p_customer_id uuid,p_customer_name text,p_action text,p_enabled boolean,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Mute/block toggle and audit; active session/customer-scoped. |
| `heartbeat_live_room_viewer(p_session_id uuid,p_customer_id uuid,p_client_id uuid) RETURNS jsonb` | Upsert presence and active count; `live_room_viewer_presence`. |
| `leave_live_room_viewer(p_session_id uuid,p_customer_id uuid,p_client_id uuid) RETURNS jsonb` | Remove presence and count. |
| `get_live_room_viewer_count(p_session_id uuid) RETURNS integer` | Distinct customers with fresh presence; app viewers, not YouTube analytics. |
| `get_live_room_viewers(p_session_id uuid) RETURNS jsonb` | Active audience and reaction ranking; customer display name/join time/reaction count. |
| `get_daavi_follow_state(p_customer_id uuid DEFAULT NULL) RETURNS jsonb` | Following state and aggregate follower count. |
| `set_daavi_customer_follow(p_customer_id uuid,p_is_following boolean) RETURNS jsonb` | Insert/remove follow; `business_follows`. |
| `record_live_room_audit(p_actor_role text,p_actor_identity text,p_action text,p_resource_type text,p_details jsonb DEFAULT '{}'::jsonb) RETURNS jsonb` | Generic audit event. |
| `page_live_messages(p_session_id uuid,p_before_created_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL,p_limit integer DEFAULT 50,p_include_removed boolean DEFAULT false) RETURNS SETOF public.live_messages` | Keyset comment pagination; limit 1-100; stable timestamp/UUID cursor. |
| `record_dashboard_auth_event(p_event_type text,p_subject_role text,p_actor_identity text DEFAULT NULL,p_failure_code text DEFAULT NULL) RETURNS jsonb` | Sanitized dashboard login/logout audit details; no passwords/tokens. |
| `set_live_data_retention_settings(p_comments_after_session_days integer,p_reactions_after_session_days integer,p_resolved_claims_after_update_days integer,p_expired_push_after_days integer,p_push_notification_markers_after_session_days integer,p_actor_role text,p_actor_identity text) RETURNS jsonb` | Developer retention policy write. |
| `preview_live_data_cleanup() RETURNS jsonb` | Read-only eligible counts and preservation counts. |
| `run_live_data_cleanup(p_actor_role text,p_actor_identity text,p_confirm boolean) RETURNS jsonb` | Destructive cleanup RPC; Developer/system and explicit confirmation required; not run during inspection. |
| `get_daavi_database_overview() RETURNS jsonb` | Aggregate database/control-centre counts. |
| `get_daavi_database_diagnostics() RETURNS jsonb` | Read-only database integrity diagnostics. |
| `get_push_notification_delivery_summary() RETURNS jsonb` | Aggregate delivery status. |
| `enqueue_push_notification_run(p_session_id uuid) RETURNS jsonb` | Idempotent notification run/delivery snapshot. |
| `claim_push_notification_deliveries(p_session_id uuid DEFAULT NULL,p_limit integer DEFAULT 25,p_lease_seconds integer DEFAULT 90) RETURNS TABLE(...)` | Lease eligible notification deliveries; full returned columns are in push lifecycle migration. |
| `complete_push_notification_delivery(p_delivery_id uuid,p_lease_token uuid,p_outcome text,p_failure_code text DEFAULT NULL,p_retry_delay_seconds integer DEFAULT 15) RETURNS jsonb` | Completes a leased delivery, records delivery/failure, or schedules retry. |

Trigger-only SQL functions, not normal application RPCs: `capture_live_claim_status_history()` and `enqueue_push_notification_run_on_session_start()` (both return `trigger`); `deactivate_live_session_overlays()` also returns `trigger`. Their triggers are listed above. The five read-only health RPC probes currently include pagination, cleanup preview, database overview, diagnostics, and push summary; existence/path advertisement does not validate all write signatures.

## 7. API inventory

`server.js` is the route registry. Requests pass JSON size/security headers and configured CORS handling. Exact successful response shapes are validated in source/tests; summary contracts here are intentionally concise.

| Method/path | Caller/authorization | Purpose / store |
|---|---|---|
| `GET /api/health/live`, `GET /api/health/ready` | Public | Liveness; readiness runs database control-centre inspection. |
| `POST /api/dev-auth/login`, `GET /api/dev-auth/session` | Public login / Owner token | Owner login/session check. |
| `POST /api/dev-admin/login`, `GET /api/dev-admin/session` | Public login / Developer token | Separate Developer login/session check. |
| `POST /api/dashboard/logout` | Authenticated dashboard | Revoke/record logout. |
| `GET /api/dev-admin/protected` | Developer only | Authorization test endpoint. |
| `GET/POST /api/customer/identity` | Public identity with device cookie | Read/create/edit recognized customer identity. |
| `GET /api/live/youtube`, `GET /api/live/youtube/events` | Public read/SSE | Shared connection status and updates. |
| `PUT/PATCH/DELETE /api/live/youtube` and `/api/live-room/youtube` | Owner/Developer | Save/verify/update/clear shared YouTube connection. |
| `POST /api/live/youtube/verify` | Dashboard | Recheck connected video status. |
| `GET /api/live-room/session`, `GET /api/live-room/session/events` | Public read/SSE | Current app-session state/history view. |
| `POST /api/live-room/session/start`, `/end` | Owner/Developer | Start/end Premium Collections session; does not control YouTube broadcast. |
| `GET /api/live-room/operations`, `/operations/events` | Customer snapshot / dashboard-aware snapshot, SSE | Comments, reactions, counts, announcements, settings, overlays, claims, moderation as allowed by actor. |
| `GET/POST /api/live-room/follow` | Recognized customer | Read/set follow state. |
| `POST /api/live-room/viewer/heartbeat`, `/leave` | Recognized customer | Presence heartbeat/leave. |
| `GET /api/live-room/messages` | Customer/admin context | Keyset page using session/cursor/limit. |
| `POST /api/live-room/messages`, `/reactions` | Live customer or dashboard | Comment/reaction; session, identity, mute/block and rate checks. |
| `DELETE /api/live-room/messages/:messageId` | Owner/Developer | Comment moderation/removal. |
| `PATCH /api/live-room/claims/:claimId` | Owner/Developer | Claim status/details. |
| `POST/DELETE /api/live-room/announcements` | Owner/Developer | Save/delete announcement. |
| `POST /api/live-room/overlays`, `/pinned-text`, `/customer-moderation` | Owner/Developer | Save overlay, replace pinned text, mute/block. |
| `PUT /api/live-room/settings` | Owner/Developer | Business payment/contact/information values. |
| `GET /api/dev-admin/system/health`, `/database/control-centre` | Developer only | Operational diagnostics and selected database probes. |
| `PUT /api/dev-admin/database/retention` | Developer only | Retention settings. |
| `GET /api/dev-admin/database/cleanup/preview`, `POST /api/dev-admin/database/cleanup` | Developer only | Preview and explicitly confirmed destructive cleanup. |
| `GET /api/push/public-key`, `POST/DELETE /api/push/subscriptions` | Public/customer device | Push subscription management. |
| Protected `/api/dev-admin/push/*` and diagnostic routes | Developer only | Diagnostics/broadcast controls; see route handlers around lines 2127 onward in `server.js`. |

No current share-event endpoint was found. Unknown API paths return JSON 404 in production-runtime tests.

## 8. Feature-to-database and validation gaps

1. **Remote schema is unknown.** Local migrations/readiness probes do not prove deployed migration ledger, function argument names, types, ownership, indexes, triggers, RLS/grants or policies.
2. **Rose reaction deployment drift risk.** The current repository includes an additive local migration for the RPC allow-list, but its deployed status is not known. Local type/backend allow-lists, base table check, and migration ordering must be compared to remote.
3. **Three distinct like behaviors need product confirmation.** Heart count is per reaction event; no unique-per-viewer rule. Tap animates locally and also persists one heart event. Viewer sees activity but not original screen coordinates. The desired meaning of “like count” (per tap vs unique viewer) is not encoded as a product-level invariant.
4. **YouTube verification is point-in-time.** A saved video ID is not equivalent to a live broadcast; verification depends on optional API key and is not continuous. Embedding settings, video privacy, playback policy, region/device and actual latency need external tests.
5. **Customer names are self-entered.** They can be duplicates, are not TikTok-verified; UI uses them as display labels. Internal UUID/device hashes provide differentiation where DB identity is active.
6. **Presence requires customer identity.** Without configured/applied identity persistence, presence and writes may be unavailable even if a page renders. Count is a 45-second app presence estimate, not YouTube views.
7. **Realtime is process local.** SSE sets and rate-limit maps are per Express process. Render blueprint has one instance; scaling to multiple instances risks delayed/missing immediate updates and inconsistent throttling.
8. **Service-role readiness has limits.** A successful service-role read bypasses browser RLS; it says nothing about whether browser-role policies exist. Local source deliberately revokes browser access; application should continue using only the backend.
9. **Protected demo/admin auth is environment-based.** Accounts are not first-class Supabase user/profile rows; there is no user-management business/account schema. Provisioning/rotation depends on operational secret handling.
10. **Comment scroll and realtime UX require browser validation.** Unit tests cover cursors/ordering but not actual mobile keyboard, scroll anchoring, multiple clients, or event fallback races.
11. **Share target behavior is platform-dependent.** URI schemes may open app or fallback browser, not necessarily a contact picker. Current flow has clipboard fallback but no native `navigator.share()` path.
12. **Gift/rules wording mismatch.** Current source has Rose/Gift coming-soon dialogs; no Rules control found in customer source. Gift is conditional on dashboard mode. These are not payment features.
13. **Paid commerce is absent by scope.** No wallet, paid gift, Paystack, MoMo wallet, purchase settlement or refund ledger should be inferred from displayed Mobile Money business details or free reaction placeholders.
14. **Migration/deployment tooling does not auto-apply the local migration set.** Render build/start config does not run migrations. New migration adoption requires explicit review and deployment workflow.
15. **Legacy share table remains.** There is no current caller; remote presence/data and deletion safety remain unknown.
16. **Performance risk.** Last build output showed a main minified JS chunk around 516 KB, over Vite's 500 KB advisory. No load or concurrency benchmark establishes initial target support.

## 9. Test inventory and evidence quality

`backend/test/` contains 16 files:

- `customer-experience.test.js`, `foundations.test.js`, `dashboard-auth-client.test.js`, `production-runtime.test.js`
- `shared-live-operations.test.js`, `shared-live-activity.test.js`, `supabase-live-room-store.test.js`, `database-control-centre.test.js`
- `youtube-live-url.test.js`, `youtube-live-verifier.test.js`
- `push-notification-lifecycle.test.js`, `supabase-push-subscription.test.js`, `push-encryption-key-rotation.test.js`
- `local-secrets-setup.test.js`, `supabase-config-setup.test.js`, `supabase-db-lint.test.js`

Commands: `npm run test:backend`, `npm run build`, `npm run lint`, `npm run parse:sql`. A previous run during the prior audit reported 128/128 backend tests passing, build/type-check and lint passing, and the SQL verification parser passing. It is not a test run performed as part of this Prompt 1 inventory. Recent comment-tag CSS was separately followed by a successful build/lint; activity unit tests were run. Most database store tests inject fake fetch responses or use temporary local JSON files. No true end-to-end test against a Supabase project was identified. Production-runtime tests launch a local test server with test configuration, not a hosted deployment. Do not represent these as live database validation.

Untested/high-impact flows include real Supabase writes for all RPCs, actual migration-ledger/catalog comparison, real YouTube Live playback on phone browsers, push delivery to a subscribed device, multiple independently connected viewers, cross-instance event delivery, 50-viewer load, Android/iOS install/update and offline behavior, and mobile keyboard/comment scrolling.

## 10. Security and privacy observations

- Local source keeps `SUPABASE_SERVICE_ROLE_KEY` on backend; frontend build variable `VITE_API_BASE_URL` is an API origin, not a secret.
- Owner/Developer bcrypt verification, signed sessions, separate role subjects, backend protected routes and server-derived actor identities exist in source.
- Customer device credential is sent as HttpOnly cookie; DB stores SHA-256 hash, and duplicate TikTok names are allowed.
- Customer text and names are rendered through React text nodes; input validation is present at frontend/backend/database levels.
- Customer comment/reaction throttles and several login/push limits use process-local maps and therefore do not coordinate across instances.
- Dashboard mutation routes check authorization server-side. The database control centre cleanup path requires fresh preview, unchanged counts, exact `CLEAN UP`, and developer/system actor. No cleanup was run.
- SQL migrations enable RLS and revoke direct browser-role privileges. No RLS policy declarations were found, consistent with backend-only access. Actual remote state remains unknown.
- Some security-definer functions in early/local migration sources use `search_path = public`; later hardening explicitly pins several functions. Deployed attributes and schema `CREATE` privileges need read-only forensic comparison before any vulnerability conclusion.
- No secret values were read or included in this report.

## 11. Performance and reliability

- Three shared data contexts use SSE with polling fallback; operations polls at 8 seconds, session/YouTube at 10 seconds. Fallback supports eventual refresh, not instantaneous cross-instance broadcasts.
- Viewer presence heartbeat interval is 15 seconds with 45-second expiry. One customer may have multiple client IDs; count distincts customer IDs.
- Requests have bounded timeouts in shared clients and API parsing; player/browser/provider network states have explicit errors.
- Service worker precaches shell, hashed JS/CSS and discovered bundled images; navigation is network-first with cached shell fallback. API writes/media/video are not cached as offline mutations.
- Production build gives a ~516 KB main JS chunk warning. No performance guarantee/load benchmark verified.
- Render blueprint describes one free-plan Node service with auto-deploy disabled; provider quotas/sleep/limits apply and are not unlimited.

## 12. Explicit future-scope parking lot

The following are explicitly **OUT OF SCOPE / NOT IMPLEMENTED**: paid roses/gifts, purchasable gift catalog/prices, wallet balances, wallet funding/withdrawal, MoMo wallet transactions, Paystack, payment callbacks/settlement, commissions, refunds and paid-gift ledger. Mobile Money/account details are display-only business configuration. Free emoji reactions are separate from paid gifting.

## 13. Prioritized recommendations

### Blockers before production sign-off
1. Compare the intended Supabase project to all local migrations and verify remote migration ledger, columns/types, constraints, indexes, trigger state, all 35 required RPC signatures/security settings, RLS and grants using read-only queries.
2. Verify production Render/Cloudflare environment values and same-origin/CORS/API wiring without exposing secrets. Confirm health/readiness and role protections on hosted URLs.
3. Test one public, embeddable YouTube Live broadcast through URL validation, player playback, verified session start, viewer join/comments/reactions and session end on target phones.

### High
4. Verify rose RPC migration status before relying on 🌹 reaction persistence; do not infer applied state from local SQL.
5. Establish rate-limit and event delivery strategy before adding backend instances; current design is process-local.
6. End-to-end test comment identity, mutation/moderation enforcement and device identity on isolated staging with multiple customers.
7. Verify push end-to-end (permission, subscription, delivery, expiration/retry) on supported devices.

### Medium
8. Product owner to decide whether like count is total tap events or unique participants, and whether counts are intended per session or lifetime.
9. Verify audience list privacy/ordering and whether same-name users should be visually distinguishable beyond identical display names.
10. Validate comment scroll/keyboard/accessibility and portrait sizing across Android/iOS/desktop.
11. Test share scheme behavior on target operating systems and document fallbacks.
12. Reduce/split the main JS bundle or record an accepted performance budget.

### Low / maintenance
13. Track unused `live_share_events` schema for later review; do not drop it until remote deployment and data are known.
14. Maintain forward-only migration review and drift checks. Do not edit/replay applied migrations as a shortcut.

## 14. Decisions/questions for product owner

1. Is a “like” one durable row per tap (current behavior) or one like per customer/session?
2. Does every tap generate a count update even if visual heart animation is reduced/disabled?
3. Should customer show a Gift button (currently dashboard-mode only) and should a Rules button remain absent as earlier requested?
4. Should viewer count/audience names be public to all live participants, and should duplicate names be disambiguated in presentation?
5. Session start currently requires YouTube's current live status to be verified; confirm the YouTube API key and recheck workflow before live testing.
6. Which domain/origin will Cloudflare Pages and Render use, and which environment owns credential setup/migration execution? Do not place server-only secrets in Pages variables.
7. What retention periods are approved for comments, reactions, claims and push markers? The migration defaults are technical defaults, not confirmed policy.

## 15. Scope boundary and final status

This section records the scope and status when the original feature inventory was created. Subsequent local stabilization work and its limitations are recorded in `AUTOPILOT_EXECUTION_REPORT.md` and `DATABASE_READINESS_REPORT.md`. This inventory does not authorize migrations, production writes, deployment or paid commerce work.

For this 33-row feature register, source-level status counts are: **1 COMPLETE, 29 PARTIAL, 1 UI-ONLY, 1 NOT VERIFIED, 1 LEGACY, 0 BROKEN, 0 BACKEND-ONLY**. These counts describe the inventory classification, not launch readiness. The most important current mappings are described above; remote schema status remains unknown.

No database write, migration execution, destructive action, Git reset/restore/clean, commit, push or deployment was performed for the original inventory task. The repository already contained extensive modified/untracked work and that work was preserved.

## 16. Latest local stabilization verification

The later pre-launch stabilization pass made two focused corrections: customer identity snapshot GETs no longer update `last_seen_at`, and Owner/Developer session-start controls now require a verified-live YouTube connection and explain blocked states. The server-side session-start guard remains authoritative.

Local checks completed: **130 backend tests passed**, SQL verification file parsing passed, ESLint passed, and the TypeScript/Vite production build passed. The build reports a non-blocking 516.90 kB minified JavaScript chunk, above Vite's 500 kB advisory threshold. These checks use local tests/build tooling; they do not establish remote Supabase readiness, YouTube playback compatibility, cross-device event delivery, or C13 recovery behavior. The configured Supabase project remains **UNKNOWN**, so live functional testing is not authorized.
