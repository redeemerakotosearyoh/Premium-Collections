# Backend and PWA foundations

## Local development and authentication

The Express backend is a development-only service bound to `127.0.0.1`. It preserves the separate business-owner demo login and adds a distinct Developer login. Both use four-hour signed bearer sessions; the Developer password is verified against a bcrypt hash and Developer-only routes verify the Developer subject server-side.

Copy `backend/.env.example` to `backend/.env`, configure the business-owner demo values, then run `npm run setup:secrets` in an interactive terminal. The setup script requests the Developer password twice without echoing it, writes only its bcrypt hash, and creates missing VAPID and encrypted-subscription storage keys. It does not print secret values. `backend/.env` is ignored by Git.

The authenticated `GET /api/dev-admin/protected` endpoint is an authorization test route. `POST /api/dev-admin/push/test` is a development-only notification test; it is not connected to a production live-session start action. Do not expose this development backend as production authentication.

## Shared YouTube connection

The Developer and Business Owner dashboards update one shared YouTube video ID through `PUT /api/live-room/youtube`. The backend accepts only HTTPS YouTube watch, live, embed, shorts, or `youtu.be` URLs, validates and extracts the 11-character video ID, then records the authenticated role and update time. An unauthenticated write is rejected. The read endpoint exposes only the current video ID and its update metadata for the customer room.

The connection is stored in `backend/data/live-room.json` by default (or at `LIVE_ROOM_CONFIG_FILE`) and broadcast to connected clients with Server-Sent Events. The frontend also polls as a fallback. This is a single-process development store, not a production database or horizontally scaled realtime service; production deployment requires a shared durable store and realtime transport.

A saved YouTube URL means only that the URL was accepted and embedded. The application cannot confirm from this connection whether the broadcast is available or actually live.

## Shared Daavi's Live session status

The authenticated Business Owner and Developer dashboards can start or end the same Daavi's Live customer session through `POST /api/live-room/session/start` and `POST /api/live-room/session/end`. The backend derives the role from the signed session, records the session ID, connected video ID, status, timestamps, and role in the shared live-room store, and broadcasts status changes through `GET /api/live-room/session/events`. The customer experience reads the same status, with polling as a fallback. Starting a Daavi's Live session requires a connected YouTube video; ending the app session does not stop the YouTube broadcast.

This session record is stored in the same local JSON file as the YouTube connection. It is suitable only for the current single-process development backend. Production requires durable shared storage, realtime transport, deployment-ready authentication, and authorization testing.

## Push notification configuration and limits

Push subscription records are encrypted at rest in `backend/data/push-subscriptions.enc`. The encryption key and VAPID private key remain in `backend/.env`. The public VAPID key is returned by the backend to the consenting client. Expired push endpoints are removed after a provider returns HTTP 404 or 410, and repeat test sends for a session ID are suppressed.

Required backend values:

- `DEV_ADMIN_USERNAME` and `DEV_ADMIN_PASSWORD_HASH` (written by the setup script; the configured username is `websterdeveloper`)
- `DEV_SESSION_SECRET`
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
- `PUSH_STORAGE_ENCRYPTION_KEY`
- `APP_PUBLIC_ORIGIN` (use the deployed HTTPS origin outside local development)

Starting a Daavi's Live customer session may trigger push notifications if VAPID configuration is present. Notifications are best-effort and do not determine the live status. Push testing requires real VAPID configuration and an eligible subscribed device.

Notification sounds and presentation are controlled by the operating system, browser, and device settings; this app cannot override silent mode or Do Not Disturb.

## PWA updates and customer identity

The custom service worker caches the current shell and hashed assets. Production builds generate a build-specific worker cache identifier. The app checks for deployments when opened, when it returns to the foreground, after network recovery, and periodically while open. A downloaded update activates and reloads only when all responding app tabs report that no live room is active and no unsaved TikTok-name edit is in progress. If a tab is unresponsive, activation waits rather than risk interrupting a live session.

Automatic updates require the hosting provider to successfully publish the new build. Configure hosting so `sw.js`, `index.html`, and the web manifest are revalidated promptly; content-hashed assets can be cached as immutable. Offline users continue on the last successfully cached build until the network returns.

Customer identity is stored in Supabase only when the Supabase environment variables are configured and the migration at `supabase/migrations/20261130010209_customer_identities.sql` has been applied. Configure `SUPABASE_URL` and the server-only `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env`; never expose the service-role key to the frontend. The backend stores a unique customer UUID, TikTok name, registration and last-seen timestamps, metadata, and a SHA-256 hash of a random device credential. TikTok names are intentionally not unique. RLS denies direct `anon` and `authenticated` table access; server requests use the service-role key.

The device credential is sent only in an HttpOnly, SameSite=Lax cookie scoped to `/api` so it can authorize both identity and customer live-room interactions; it is not returned in JSON. The frontend also caches the TikTok name in `localStorage` for device continuity. If Supabase is not configured or unavailable, the interface clearly falls back to device-only identity; this is not permanent backend storage. Database-backed recognition survives refresh and reopening the same browser/PWA while its cookie remains. Clearing browser/app data or switching devices loses that credential; there is no cross-device recovery mechanism.

## Shared live operations and Developer Control Centre

Apply `supabase/migrations/20261130010209_customer_identities.sql` first, then `supabase/migrations/20261130012200_shared_live_operations.sql`. Configure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only in the backend environment. When both values are present, live-session state, YouTube connection metadata, messages, reactions, W claims, announcements, business settings, session history, and audit entries use Supabase. Tables have RLS enabled, direct `anon`/`authenticated` access is revoked, and frontend code never receives the service-role key. The server derives owner/developer roles from signed tokens; role values supplied by the browser are not trusted.

The Developer dashboard's Live Monitor manages the same records used by the Business Owner controls and customer room. Customers can read active pinned announcements and public business payment/contact information; internal customer UUIDs, claims, history, and audit records are returned only to an authenticated dashboard. `W` comments create claims linked to the customer UUID when database identity is configured. Owner and Developer operational actions record both the role and configured account username in audit logs; the backend derives both values from the authenticated signed session, never from browser-supplied actor fields. Developer push-diagnostic attempts are audited as well.

Realtime operations use server-sent events within the current backend process and an 8-second frontend polling fallback. This is not Supabase Realtime and does not provide instantaneous cross-instance broadcasts; a horizontally scaled deployment should configure Supabase Realtime or another shared event transport. Customer comment throttling is also in-memory per backend process (800 ms minimum interval and 30 messages per minute). Production deployments with multiple backend instances need a shared rate limiter.

Without Supabase credentials, operations use the single-process local JSON store at `LIVE_OPERATIONS_FILE` (default `backend/data/shared-live-operations.json`). This fallback is for local development only and is not a permanent hosted database or reliable multi-instance source of truth. The Developer health panel identifies which mode is active. Real Supabase persistence is not verified until the migration is applied and the backend is configured against a project.

The current embedded YouTube player does not expose a verified app-wide pause/mute control, and the application has no viewer-count provider. Those controls and counts remain unavailable rather than displaying pretend behavior. A saved YouTube URL does not verify broadcast status. The Developer health endpoint is protected by Developer authorization; recent request errors are an in-memory, process-local diagnostic ring. Set optional `APP_VERSION` at deployment time to display a build version.

The Developer push diagnostic requires a deliberate confirmation and sends a clearly labelled test notification to all currently subscribed devices. It is not a private test to the Developer's device. Push delivery still depends on VAPID configuration, `APP_PUBLIC_ORIGIN`, subscription validity, browser permission, and the push provider.
