# Backend and PWA foundations

## Local development and authentication

The Express backend supports development and production. The Business Owner and Developer have separate four-hour signed bearer sessions; passwords are verified against bcrypt hashes, Developer-only routes authorize the Developer subject server-side, and logout revocations are recorded in the configured persistence layer. Production startup requires Supabase, HTTPS for its URL, a built frontend, and configured Owner and Developer credentials. Local JSON persistence remains development-only.

For a local-only setup, copy `backend/.env.example` to `backend/.env`, set `DEV_AUTH_USERNAME`, and leave `SUPABASE_URL`, `SUPABASE_EXPECTED_PROJECT_REF`, and `SUPABASE_SERVICE_ROLE_KEY` empty. Run `npm run setup:secrets` from the repository root in an interactive terminal to create local Owner and Developer credentials and generated local secrets. `backend/.env` is ignored by Git. Do not copy production credentials into it.

The backend loads `backend/.env` for normal development and `backend/.env.staging` when started with `NODE_ENV=staging` or `npm run backend:staging`. For staging, set `NODE_ENV=staging` and the owner-approved Supabase URL, service-role key, and matching project reference in `backend/.env.staging`. Vite reads frontend build variables from root-level environment files. For optional local Vite settings, copy the root [`.env.example`](../.env.example) to `.env.local`; `DEV_BACKEND_URL` configures the development proxy and `VITE_API_BASE_URL` is only for a separately hosted API. Leave the latter empty for the normal same-origin setup. Never put secrets in `VITE_*` variables.

When configuring a remote Supabase project in development, staging, or production, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and the matching 20-character `SUPABASE_EXPECTED_PROJECT_REF`. The backend rejects a mismatched URL/reference before creating stores. The `setup:supabase` helper can update these values in `backend/.env`, but use it only after the project has been explicitly approved for that environment.

## Render deployment

The root `render.yaml` defines one free-tier Node web service on `main`, rooted at the repository root. It builds the Vite frontend and serves `dist` from Express alongside the `/api` routes, so browser traffic is same-origin and does not require production CORS or a second API URL. Render supplies `PORT`; production listens on `0.0.0.0`. Once the private repository is connected and the Blueprint is synced, `autoDeployTrigger: commit` deploys commits to `main`. No database migration is run during build or startup. Review the Render Blueprint preview for existing-service conflicts before syncing; the local repository cannot verify resources in the Render account.

Set the `sync: false` values in the Render dashboard. Keep `SUPABASE_SERVICE_ROLE_KEY`, password hashes, `DEV_SESSION_SECRET`, `VAPID_PRIVATE_KEY`, `PUSH_STORAGE_ENCRYPTION_KEY`, and all Google OAuth secrets server-side; never put them in `VITE_*` variables. Set `SUPABASE_EXPECTED_PROJECT_REF` to the owner-approved project reference so startup verifies the configured Supabase URL. Configure `APP_PUBLIC_ORIGIN` and the VAPID/encryption settings separately to enable push. `YOUTUBE_API_KEY` is optional and remains server-side. `/api/health/live` checks only process liveness; `/api/health/ready` checks the core live-room columns, durable YouTube-readiness table, and read-only readiness lookup, returning 503 if any dependency is unavailable. It is not a full inventory of every backend table and RPC; use the Developer database control centre for that check. Production requires a valid HTTPS Supabase project URL and rejects HTTP, non-Supabase, credential-bearing, or mismatched project URLs/references.

The blueprint deliberately starts with one instance. SSE connections, comment/auth rate limits, cooldowns, and recent-error diagnostics are process-local; multiple instances would not share immediate event delivery or these limits. Polling eventually refreshes data, but reliable horizontal scaling requires shared realtime transport and shared rate limiting. Render's free tier has provider limits and is not an always-on or unlimited capacity guarantee.

Copy `backend/.env.example` to `backend/.env`, set the business-owner username, then run `npm run setup:secrets` in an interactive terminal. The setup script requests the Owner password when none is configured, hashes it, and removes any legacy plaintext Owner password without changing it. It also requests the Developer password twice, writes only its bcrypt hash, and creates missing VAPID and encrypted-subscription storage keys. Password input is hidden and secret values are not printed. `backend/.env` is ignored by Git.

To migrate only an already-configured Owner password while preserving other credentials, run `npm run migrate:owner-password`. This hashes the existing password and removes its plaintext environment entry without printing it; it does not change the Owner password.

To reset a forgotten Owner password, run `npm run reset:owner-password` in an interactive terminal. It prompts for a new password twice with hidden input, updates only the Owner bcrypt hash, and removes any legacy plaintext Owner password. Other environment settings and the Developer password are preserved. Restart the backend after resetting; existing signed-in sessions remain valid until they expire.

If the session-signing secret is exposed, stop the backend and run `npm run rotate:session-secret`. This replaces only `DEV_SESSION_SECRET`; restart the backend to apply it and invalidate existing Owner and Developer sessions. The push-storage encryption key is separate and must not be changed without re-encrypting stored push subscriptions.

To rotate the push-storage encryption key without discarding subscriptions, stop the backend and run `npm run rotate:push-key -- --dry-run` first. If validation passes, run `npm run rotate:push-key`. The command temporarily keeps the previous key as a decryption fallback, re-encrypts the local file and any configured Supabase subscription records, verifies them with the new key, and then removes the fallback. If interrupted after staging, keep both key entries and rerun the command to resume. The command reports counts only, never key or subscription contents.

`npm run db:lint:secure` lints the database linked in the local Supabase CLI context; it is a remote operation. Do not run it until the owner has confirmed the exact target is isolated staging and approved the check. It prompts for the database password without echoing it and passes it only to the Supabase CLI child process; it is not saved in `backend/.env`.

Run `npm run setup:supabase` in an interactive terminal to update the Supabase project URL, publishable key, and server-only service-role/secret key in `backend/.env`. Key input is masked, unrelated environment entries are preserved, and the script asks before saving. The Supabase CLI login token remains managed by the CLI and is never written to the application environment. The environment file is Git-ignored but is not encrypted on disk.

The authenticated `GET /api/dev-admin/protected` endpoint is an authorization test route. `POST /api/dev-admin/push/test` is a development-only notification test; it is not connected to a production live-session start action.

## YouTube OAuth and automatic broadcast creation

The Developer connects the designated YouTube channel once from Developer
App Management. The Business Owner is never asked to sign in to Google,
connect a channel, or enter a stream key. The backend uses Google's
authorization-code web-server flow with `access_type=offline`,
`prompt=consent`, signed one-time state, and the
`https://www.googleapis.com/auth/youtube.force-ssl` scope. This scope is
documented for `channels.list(mine=true)` and YouTube Live Streaming API
operations. Enable YouTube Data API v3 in the same Google Cloud project as the
OAuth client.

Set `APP_PUBLIC_ORIGIN` to the exact HTTPS site origin and set
`GOOGLE_OAUTH_REDIRECT_URI` to that origin followed by
`/api/youtube/oauth/callback`. The URI must exactly match the authorized
redirect URI on a Google OAuth **Web application** client. Configure
`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and
`YOUTUBE_OAUTH_ENCRYPTION_KEY` in the backend/Render environment. Use a
dedicated random encryption key of at least 32 characters; the YouTube service
does not reuse the push-subscription key.

Google Cloud setup:

1. Select the Google Cloud project for Premium Collections and enable
   **YouTube Data API v3**.
2. Configure the OAuth consent screen and add the developer Google account as
   a test user while the app remains in Testing. Google may require its OAuth
   verification process before broader external use of YouTube scopes.
3. Create an OAuth client ID of type **Web application**. Add the exact
   `GOOGLE_OAUTH_REDIRECT_URI` value under Authorized redirect URIs.
4. Put the client ID, client secret, callback URI, public origin, and dedicated
   encryption key in the backend environment (Render Dashboard for hosting;
   never a `VITE_*` setting). Keep the OAuth client secret and encryption key
   private.

For the default local Vite origin in `vite.config.ts`, use
`http://localhost:4173` as both the local `APP_PUBLIC_ORIGIN` and callback
origin when deliberately testing OAuth locally. The callback then is
`http://localhost:4173/api/youtube/oauth/callback`. For Render, the Blueprint
service is named `premium-collections`; if that is still the service's actual
default public host, register
`https://premium-collections.onrender.com/api/youtube/oauth/callback` and set
`APP_PUBLIC_ORIGIN=https://premium-collections.onrender.com`. Verify the
service URL in the Render Dashboard first; if a custom domain is in use, use
that exact HTTPS origin instead.

The backend verifies the channel list returned by YouTube. A single eligible
channel is selected automatically; if Google returns multiple channels, the
Developer must explicitly choose the designated one. Before creating a live
stream/broadcast, the backend verifies the channel ID returned by YouTube
matches that selection. YouTube documents `onBehalfOfContentOwner` and
`onBehalfOfContentOwnerChannel` as content-partner-only parameters; this app
does not claim to switch arbitrary Brand Accounts with those parameters.
New Android broadcasts request YouTube's `low` latency preference; actual
latency and playback stability depend on YouTube and the network, so this is
not a zero-latency guarantee.

In hosted environments the service refuses to use local-file token storage.
The Render blueprint defines no persistent disk, so local files may be lost on
restart/redeploy. Tokens and broadcast ingest details are encrypted with
AES-256-GCM in the service-role-only
`youtube_oauth_broadcast_accounts` Supabase table. The owner reported that the
approved `20261215140000_youtube_oauth_broadcast_metadata.sql` migration was
applied to the hosted project and its schema verification passed. This
implementation did not apply a migration; any additional migration requires
separate approval.

The browser never receives refresh tokens or YouTube stream keys.
`GET /api/youtube/live/publisher-readiness` requires an Owner or Developer
dashboard session and returns only the connection status, channel title, and
safe error code; it does not expose the channel ID or credentials. OAuth
status, connect, disconnect, and channel selection remain Developer-only.
Native Android publishing must authenticate separately and request
`/api/youtube/live/publisher-config` with
`X-Premium-Collections-Publisher: android-native`.

The existing browser camera preview is not an RTMP publisher. Normal Android
operation requires a native publisher bridge and the proof-of-concept steps in
[`docs/android-publisher-proof-of-concept.md`](../docs/android-publisher-proof-of-concept.md).

## Shared YouTube connection

The Developer and Business Owner dashboards update one shared YouTube video ID through `PUT /api/live-room/youtube`. The backend accepts only HTTPS YouTube watch, live, embed, shorts, or `youtu.be` URLs, validates and extracts the 11-character video ID, then records the authenticated role and update time. An unauthenticated write is rejected. The read endpoint exposes the shared connection to both dashboards and the customer room. An Owner with no reusable connection is routed to the connection screen, where the official embedded player must begin playback before the shared link can be connected. A saved `unverified` connection remains available when the optional YouTube API key is not configured.

With Supabase server credentials configured, the connection is stored through the server-only Supabase RPCs. Otherwise it is stored in `backend/data/live-room.json` (or at `LIVE_ROOM_CONFIG_FILE`) and broadcast to connected clients with Server-Sent Events. The frontend also polls as a fallback. The local JSON store and in-process events are development-only, not a production database or horizontally scaled realtime service. `backend/test/concurrent-viewer-entry.test.js` exercises 45 independent local identities through discovery, SSE, presence, comments, likes, leave/rejoin, and session end; its timings are not production-capacity evidence.

`YOUTUBE_API_KEY` is optional for backend startup, but required to start a Premium Collections customer session: it enables official YouTube Data API verification. A successful live-status check is not proof that an embedded player can play. Starting the Premium Collections session requires both a current YouTube Data API live result and a fresh, authenticated dashboard report that the IFrame player loaded the saved video ID and is playing it. Player readiness reports expire after 45 seconds unless refreshed by the active dashboard preview; when a playing lease expires, the backend publishes the reconciled state, and reconnecting session clients receive a fresh snapshot. There is no manual-confirmation bypass when API verification is unavailable. The player report is browser evidence authenticated as an Owner or Developer; it is not an independent server-side inspection of the viewer's device. For local Windows development, run `.\backend\scripts\set-youtube-api-key.ps1` from the repository root in the integrated PowerShell terminal; it checks that `backend/.env` is Git-ignored, requests hidden input, and updates only this variable. Enable YouTube Data API v3 for its Google Cloud project and review its API restrictions and quota. Never expose the key in frontend code or a `VITE_*` variable. Saving a viewer-facing video link asks the official YouTube Data API for its current broadcast state. Positive non-live, inaccessible, or non-embeddable results block the customer room. The Owner interface retries scheduled and transient verification results a limited number of times and supports manual rechecks. Verification does not start or control the YouTube broadcast. Paste a viewer-facing watch, live, embed, or youtu.be URL; Studio and Live Control Room URLs are not viewer links and are rejected.

## Shared Premium Collections session status

The authenticated Business Owner and Developer dashboards start and end the same Premium Collections app session through `/api/live-room/session/start` and `/api/live-room/session/end`. The backend derives the role from the signed session, stores the app-session ID and lifecycle status, and publishes changes through `GET /api/live-room/session/events`. Customer status reads are uncached; the client also refreshes on foreground/online transitions and polls when session events stop arriving. Viewer admission depends on the active app-session ID and status, not YouTube readiness, player buffering, or an individual viewer's playback result. The response may include best-effort YouTube readiness details for dashboards, but failures to load those details do not erase the app-session status. The current Owner start flow still requires a connected viewer-facing video, a verified current live status, and a fresh player report that says playback is playing; this is separate from the Viewer admission rule. Ending requires the expected current session ID and rejects stale end requests rather than ending a newer session. It closes the Premium Collections app session only; it does not stop the YouTube broadcast. Pause/resume endpoints have been removed.

With Supabase configured, the session and YouTube connection are stored in shared database tables. Without it, both fall back to local JSON files for development only. Conditional Supabase session ending requires `supabase/migrations/20261215120000_end_live_room_session_if_current.sql`; the migration is prepared locally and must be applied before deploying backend code that uses it. Production still requires deployment-ready authentication, cross-instance event delivery, and authorization testing.

## Push notification configuration and limits

Push subscription records are encrypted at rest in `backend/data/push-subscriptions.enc`. The encryption key and VAPID private key remain in `backend/.env`. The public VAPID key is returned by the backend to the consenting client. Expired push endpoints are removed after a provider returns HTTP 404 or 410, and repeat test sends for a session ID are suppressed. Configuration and provider responses do not prove delivery to a device; an end-to-end notification test has not yet been performed.

Customer subscription registration, status checks, and removal require the existing HttpOnly customer-device credential. Supabase records are associated with the authenticated customer UUID; endpoint ownership is checked before updating and included in deletion filters. The browser checks whether its current subscription is already registered before repairing a missing server record, so ordinary status refreshes do not rewrite it. A changed browser subscription is saved before its previous endpoint is removed.

Owner live-start notifications are dispatched only after the backend accepts a verified, ready session start; retries use the same session-scoped delivery run. Developer broadcasts require Developer authorization, confirmation, and a client-generated request ID. The backend coalesces duplicate requests for up to 24 hours in the running process (bounded to 2,000 cached request IDs), keeps a one-minute cooldown, reads recipients in pages of 25, and retries transient provider failures up to two times. HTTP 404/410 endpoints are invalidated. The response distinguishes provider-accepted, failed, and expired counts; it is not proof of device delivery. Developer broadcast idempotency is process-local and is not preserved across a server restart or multiple instances.

Push database prerequisites remain review-only: `supabase/review/phase-2-follow-up-final.sql` defines the subscription table and its `customer_id`; `supabase/review/20261130020000_push_notification_delivery_lifecycle.sql` defines durable live-start runs and delivery RPCs; and `supabase/review/20261203020000_cancel_ended_live_session_push.sql` adds end-session cancellation. These scripts have not been applied remotely or promoted to the active migration sequence. Production Supabase push subscriptions and durable live-start delivery therefore remain blocked until the approved dependency sequence is reviewed and applied. No additional database migration was created for this repair.

Backend values by environment:

- Required for backend startup: `DEV_AUTH_USERNAME`, bcrypt `DEV_AUTH_PASSWORD_HASH`, and `DEV_SESSION_SECRET` (at least 32 characters).
- Required outside development/test: `DEV_ADMIN_USERNAME`, bcrypt `DEV_ADMIN_PASSWORD_HASH`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and matching `SUPABASE_EXPECTED_PROJECT_REF`.
- Required to enable push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_STORAGE_ENCRYPTION_KEY`, and an HTTPS `APP_PUBLIC_ORIGIN` when hosted.
- Optional: `YOUTUBE_API_KEY` for server-side YouTube Data API verification; `CORS_ALLOWED_ORIGINS` only when serving a separate frontend origin.

Starting a Premium Collections customer session may trigger push notifications if VAPID configuration is present. Notifications are best-effort and do not determine the live status. Push testing requires real VAPID configuration and an eligible subscribed device.

Customers are asked for notification permission only after they have entered the customer experience and explicitly choose **Enable notifications**. Following the business is a separate action and never requests notification permission. Customers can turn notifications off from the session home or live-room notification settings. iPhone and iPad users may need to install and open the app from the Home Screen in a supported OS/browser version.

Developer broadcasts may include an optional same-origin destination such as `/live/VIDEO_ID`. The backend rejects external, protocol-relative, credential-bearing, malformed, or oversized destinations; notification clicks open that route in an existing app window when possible and open a new window if navigation fails. The broadcast remains Developer-authorized and audited.

Pending and retryable live-session invitations are cancelled when the Premium Collections session ends. The database migration is kept at `supabase/review/20261203020000_cancel_ended_live_session_push.sql` because it depends on the review-only push-delivery schema. Do not rely on database-backed cancellation until an approved migration sequence has been reviewed and applied. Local development storage also cancels outstanding deliveries when the session-end route runs.

Notification sounds and presentation are controlled by the operating system, browser, and device settings; this app cannot override silent mode or Do Not Disturb.

## PWA updates and customer identity

The custom service worker caches the current shell and hashed assets. Production builds generate a build-specific worker cache identifier. The app checks for deployments when opened, when it returns to the foreground, after network recovery, and periodically while open. A downloaded update activates and reloads only when all responding app tabs report that no live room is active and no unsaved TikTok-name edit is in progress. If a tab is unresponsive, activation waits rather than risk interrupting a live session.

The customer-facing install banner appears on public customer pages only in Android and iOS browsers; it is hidden on desktop/other platforms and while the app is detected in standalone mode. Supported browsers open their genuine installation prompt when available; otherwise the banner provides platform-specific steps. Dismissal is remembered on that browser, with a compact Install app control available to reopen the instructions. iOS uses Safari's Share → Add to Home Screen flow and does not claim success until standalone mode is detected. Browsers do not consistently expose whether a PWA was installed separately on the same device, so an installed app opened again in a normal browser may still show the banner. Installation requires a secure HTTPS origin or localhost. A plain-HTTP private-LAN preview is useful for feature checks but cannot verify PWA installation or push permission.

The manifest requests preferred handling for same-origin links and navigation in an existing app window where supported. This is best-effort: browser versions, device link settings, and whether the link is opened from a supported context affect the result. iOS does not provide a universal guarantee that external links will launch an installed web app. The iPhone install screen explains that links may open in Safari and directs installed users to launch Premium Collections from its Home Screen icon; installation guidance uses Safari's Share → Add to Home Screen flow.

Automatic updates require the hosting provider to successfully publish the new build. `public/_headers` sets the service worker, HTML shell, and manifest to revalidate promptly and hashed assets to immutable caching on Cloudflare Pages-compatible static hosts. When Express serves `dist` in production, it applies the same cache policy and same-origin `/api` routing. The Vite proxy remains development-only. Offline users continue on the last successfully cached build until the network returns.

Customer identity is stored in Supabase only when the Supabase environment variables are configured and the migration at `supabase/migrations/20261130010209_customer_identities.sql` has been applied. Configure `SUPABASE_URL` and the server-only `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env`; never expose the service-role key to the frontend. The backend stores a unique customer UUID, TikTok name, registration and last-seen timestamps, metadata, and a SHA-256 hash of a random device credential. TikTok names are intentionally not unique. RLS denies direct `anon` and `authenticated` table access; server requests use the service-role key.

The device credential is sent only in an HttpOnly, SameSite=Lax cookie scoped to `/api` so it can authorize both identity and customer live-room interactions; it is not returned in JSON. The frontend also caches the TikTok name in `localStorage` for device continuity. In development without Supabase, the backend persists recognized customer identities in `backend/data/customer-identities.json` (override with `LOCAL_CUSTOMER_IDENTITIES_FILE`); the data directory is Git-ignored. This local identity store is for development only: production and staging require Supabase. If customer registration is unavailable, the app surfaces the error and does not admit an unrecognized customer into the live room. Recognition survives refresh and reopening the same browser/PWA while its HttpOnly cookie and backend identity record remain; clearing browser/app data or switching devices loses that credential, with no cross-device recovery mechanism.

With Supabase configured, customer and dashboard heartbeats use the existing service-role presence RPCs, and active viewer counts/rankings are read from Supabase. Likes are batched by the client (maximum 50 per request) and recorded through `record_live_room_viewer_likes`; one aggregate row is maintained per session and actor, while batch request IDs provide retry idempotency. The aggregate table, ranking/summary RPCs, and session-end batch cleanup are defined in `supabase/migrations/20261208130000_live_room_viewer_like_leaderboard.sql`. The service-role RPC is authoritative for persisted totals and rankings; the backend does not fall back to process-memory totals if it is unavailable. In that case snapshots mark like aggregation unavailable and the like endpoint returns a generic retryable response, never a database error. TikTok names remain display-only and are not unique or verified; the backend derives customer UUIDs from HttpOnly device credentials and ignores client-supplied identity or count values.

Viewer presence expires after 45 seconds without a heartbeat. Live-like totals are scoped to a Premium Collections session, survive backend restarts, and are not derived from individual reaction rows. Ending a session removes its temporary batch-idempotency records while retaining its aggregate history; a new session receives a separate session ID and starts at zero. In local development without Supabase, likes and presence remain process-local and are explicitly not durable. SSE notifications are still single-process; clients retain the existing polling fallback, so live data refreshes if an event is missed or the backend restarts.

## Shared live operations and Developer Control Centre

Apply `supabase/migrations/20261130010209_customer_identities.sql` first, then `supabase/migrations/20261130012200_shared_live_operations.sql`. Configure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only in the backend environment. When both values are present, live-session state, YouTube connection metadata, messages, reactions, W claims, announcements, business settings, session history, and audit entries use Supabase. Tables have RLS enabled, direct `anon`/`authenticated` access is revoked, and frontend code never receives the service-role key. The server derives owner/developer roles from signed tokens; role values supplied by the browser are not trusted.

The Developer dashboard's Live Monitor manages the same records used by the Business Owner controls and customer room. Customers can read active pinned announcements and public business payment/contact information; internal customer UUIDs, claims, history, and audit records are returned only to an authenticated dashboard. `W` comments create claims linked to the customer UUID when database identity is configured. Successful Owner and Developer logins, logout, and operational actions record the role and configured account username in audit logs; failed logins retain only the role and sanitized outcome. The backend derives dashboard identity from the authenticated signed session, never from browser-supplied actor fields. Developer push-diagnostic attempts are audited as well.

Realtime operations use server-sent events within the current backend process and a frontend polling fallback that uses bounded exponential backoff with jitter, honors `Retry-After`, and stops on permanent client errors. SSE reconnect delays include 8–12 seconds of jitter. This is not Supabase Realtime and does not provide instantaneous cross-instance broadcasts; a horizontally scaled deployment should configure Supabase Realtime or another shared event transport. Customer comment throttling is also in-memory per backend process (800 ms minimum interval and 30 messages per minute). Production deployments with multiple backend instances need a shared rate limiter. Rate-limited API responses include a `Retry-After` header and matching `retryAfterSeconds` JSON field.

Live likes use a temporary in-memory counter per live session. Individual likes and their short-lived activity notices are not written to Supabase or local JSON, and the counter resets when a session starts or ends and when the backend restarts. The Render blueprint currently declares one backend instance; shared counts and notices depend on that single-instance configuration. Do not scale horizontally without adding an approved shared ephemeral counter and event transport.

Linked migration history and the production database catalog are reviewed before deployment. Do not use `--include-all` or manually edit migration history. Apply only additive reviewed migrations to production after comparing local migration contents with the live catalog. The moderation and pinned-text objects are included in the current migration set and must remain service-role-only through their RPC contracts.

When both Supabase credentials are configured, customer identities, live-session state/history, comments, reactions, purchase claims, YouTube connection metadata, announcements, moderation records, and audit entries use Supabase. Customer device recognition survives refresh/reopening while its HttpOnly cookie remains; dashboard bearer tokens are held in browser session storage. Without both Supabase credentials, operational stores can use local JSON only in development; production startup refuses that fallback. Use the Developer health panel to inspect the active persistence mode.

The official YouTube player does not provide app-wide audio mute; mute remains local to each viewer/player. Viewer presence is session-scoped and expires after missed heartbeats; it is not YouTube analytics. YouTube verification is a point-in-time Data API check, not a guarantee of continued broadcast status. The Developer health endpoint is protected by Developer authorization; recent request errors are an in-memory, process-local diagnostic ring. Set optional `APP_VERSION` at deployment time to display a build version.

The Developer push diagnostic requires a deliberate confirmation and sends a clearly labelled test notification to all currently subscribed devices. It is not a private test to the Developer's device. Push delivery still depends on VAPID configuration, `APP_PUBLIC_ORIGIN`, subscription validity, browser permission, and the push provider.
