# Premium Collections — Backend API Endpoint Audit

## Scope and evidence

This inventory maps frontend requests to Express handlers, auth gates, and principal database/provider dependencies. Route existence and source-level path alignment were inspected in `backend/src/server.js` and `src/`. Current remote probes established a missing `live_room_state.session_paused` field; they did not exercise these API routes. Earlier local backend logs recorded Supabase-backed 400s on:

- `GET /api/live-room/session` (1,545 occurrences in the captured local process log).
- `GET /api/live/youtube` (1,547).
- `GET /api/live-room/session/events` (3).
- `GET /api/live/youtube/events` (3).
- `GET /api/live-room/operations` (1).

Counts are local log totals, not production metrics. The backend error log did not retain the upstream PostgREST error body. The separate zero-row metadata query confirmed the missing pause column, which explains the shared state projection failure. It does not explain every historical 400/404.

Frontend URLs found in source align with declared Express handlers. No specific missing frontend-called Express route was identified. `server.js` deliberately returns JSON 404 for unmatched `/api/*` paths. No exact URL/method was available for the separately reported 404.

## Endpoint inventory

“Dashboard” means a valid Business Owner or Developer bearer session. “Developer” means the distinct Developer subject is required. “Customer/device” means a recognized HttpOnly device credential when the configured identity store is active. Public-read routes may still apply customer blocking checks.

| Method and path | Frontend caller | Backend auth | Principal dependency / notes | Test coverage |
|---|---|---|---|---|
| `GET /api/health`, `/api/health/live` | Deployment/probes | Public | Liveness only; no DB check. | `production-runtime.test.js`; fake/local. |
| `GET /api/health/ready` | Render readiness path | Public | `DatabaseControlCentre.checkReadiness()` checks only `live_room_state.room_key`; shallow relative to application contract. | `production-runtime.test.js`; fake DB centre. |
| `POST /api/dev-auth/login`, `GET /api/dev-auth/session` | `business/devAuth.ts` | Login public + rate-limited; session requires a valid owner token | Env username/bcrypt hash; signed owner session. | `dashboard-auth-client.test.js`, `foundations.test.js`. |
| `POST /api/dev-admin/login`, `GET /api/dev-admin/session` | `developer/devAdminAuth.ts` | Login public + rate-limited; session requires Developer token | Separate Developer env username/hash and signed session. | `dashboard-auth-client.test.js`, `foundations.test.js`. |
| `POST /api/dashboard/logout` | `src/App.tsx` | Dashboard | Checks revocation state and records audit event; both roles. | Auth/foundations tests. |
| `GET /api/dev-admin/protected` | Test/admin guard | Developer | Server-side authorization probe; not a frontend dashboard data route. | `foundations.test.js`, `production-runtime.test.js`. |
| `GET/POST /api/customer/identity` | `customerIdentityApi.ts` | Public entry; read uses device cookie if present; POST creates/renames | `customer_identities`; device token hash. TikTok name is display identity only. | `customer-experience.test.js`, identity-store tests. |
| `GET /api/live/youtube`, `/api/live-room/youtube` | `SharedYouTubeConnection.tsx` | Public read; blocked customer checks where applicable | `live_room_state` projection via `SupabaseLiveRoomStore`. Current projection fails on missing `session_paused`. | Store and foundations tests; fake/local. |
| `GET /api/live/youtube/events`, `/api/live-room/youtube/events` | YouTube connection context `EventSource` | Public read; customer moderation checks | SSE initialization reads session and connection state; 25s heartbeat. | Foundations/runtime SSE tests; fake/local. |
| `GET /api/live-room/session` | `SharedLiveSession.tsx` | Public read; blocked customer checks | `live_room_state`; current projection fails on missing pause column. | Customer experience/foundations tests; fake/local. |
| `GET /api/live-room/session/events` | Session context `EventSource` | Public read; blocked customer checks | SSE initial session read and 25s heartbeat. | Foundations/runtime SSE tests; fake/local. |
| `POST /api/live-room/session/start` | Shared session context | Dashboard | Requires saved video plus YouTube live verification (or narrowly defined operator confirmation when verification is unavailable); updates shared session, audit/history and push. | `customer-experience.test.js`, foundations tests; fake verifier/store. |
| `POST /api/live-room/session/pause`, `/resume`, `/end` | Shared session context | Dashboard | Pause/resume call `set_live_room_session_paused`; end calls shared session mutation and cancels queued push runs. | `customer-experience.test.js`, store tests; fake/local. Pause RPC not advertised in remote OpenAPI. |
| `PUT /api/live/youtube`, `/api/live-room/youtube` | `SharedYouTubeConnection.tsx` | Dashboard | Validates HTTPS viewer-facing URL, compares expected connection snapshot, calls YouTube Data API verifier, persists via Supabase RPCs. | URL/store/foundations tests; fake/local. |
| `POST /api/live/youtube/verify` | `SharedYouTubeConnection.tsx` | Dashboard | Reads saved connection, calls YouTube Data API, persists verification. | Verifier/store/foundations tests; fake/local. |
| `PATCH /api/live/youtube`, `/api/live-room/youtube` | `SharedYouTubeConnection.tsx` | Dashboard | Marks verified broadcast ended; Supabase connection RPC. | Store/foundations tests; fake/local. |
| `DELETE /api/live/youtube`, `/api/live-room/youtube` | `SharedYouTubeConnection.tsx` | Dashboard | Clears saved connection only when app session is not live. | Store/foundations tests; fake/local. |
| `GET /api/live-room/operations` | `useSharedLiveOperations.ts` | Public/customer or dashboard | Reads shared session first, then messages, reactions, audience, announcements, settings and admin-only data. Current session projection fails before snapshot load. | `shared-live-operations.test.js`, customer/foundations tests; fake/local. |
| `GET /api/live-room/operations/events` | `useSharedLiveOperations.ts` `EventSource` | Public SSE | Process-local event stream; client then refreshes snapshot. Does not itself query Supabase. | SSE/runtime tests; fake/local. |
| `GET /api/live-room/messages` | `useSharedLiveOperations.ts` | Public/customer or dashboard | Session UUID and cursor validation; `page_live_messages` or local keyset store; customer sees no removed comments/IDs. | Operations/foundations tests; fake/local. |
| `POST /api/live-room/messages`, `/likes`, `/reactions` | Shared live operations and comments UI | Recognized customer or dashboard, subject to session/moderation checks | Message/reaction RPCs; likes are process-local activity; customer rate limits. Reactions accept ❤️, 👏, 🔥, 😍, 🌹. | Customer/foundations/operations tests; fake/local. |
| `DELETE /api/live-room/messages/:messageId` | Shared operations moderation action | Dashboard | Removes a comment and audits actor. | Foundations/operations tests. |
| `PATCH /api/live-room/claims/:claimId` | Owner/Developer claim controls | Dashboard | Updates garment, size, colour, notes, status via claim RPC/history. | Customer-experience/foundations tests. |
| `POST /api/live-room/announcements`, `DELETE /api/live-room/announcements/:announcementId` | Owner/Developer content controls | Dashboard | Saves/deletes announcements and audit records. | Shared operations/foundations tests. |
| `POST /api/live-room/overlays`, `/pinned-text`, `/customer-moderation` | Owner/Developer live controls | Dashboard | Session-scoped overlay, pinned text and moderation RPCs. | Operations/customer-experience tests. |
| `PUT /api/live-room/settings` | Owner/Developer business settings | Dashboard | Business settings RPC; public snapshot exposes relevant payment/WhatsApp information. | Shared operations/foundations tests. |
| `GET/POST /api/live-room/follow` | No frontend caller found | GET public/customer; POST recognized customer only | `get_daavi_follow_state` / `set_daavi_customer_follow`; requires Supabase config. Backend route exists, but no current frontend follow action calls it. | Backend/store tests may cover RPC; no frontend integration path identified. |
| `POST /api/live-room/viewer/heartbeat`, `/leave` | `useLiveRoomPresence.ts` | Recognized customer | Presence RPCs; heartbeat each 15s, server rate-limited; leave is best-effort. | `local-customer-presence.test.js`, foundations. |
| `GET /api/dev-admin/system/health`, `/database/control-centre` | Developer dashboard | Developer | Read-only health/schema/RPC probes; control-centre inspection also calls selected read/preview RPCs. Do not assume it is a complete catalog audit. | `database-control-centre.test.js`, foundations; fakes. |
| `PUT /api/dev-admin/database/retention` | Developer control centre | Developer | Mutating retention RPC; not called in this audit. | `database-control-centre.test.js`; mocked. |
| `GET /api/dev-admin/database/cleanup/preview` | Developer control centre | Developer | Creates an in-memory preview token after read-only counts/preview. | Control-centre tests; mocked. |
| `POST /api/dev-admin/database/cleanup` | Developer control centre | Developer + fresh preview and exact confirmation | Destructive cleanup RPC; not called in this audit. | Test coverage uses fake stores; no production test. |
| `GET /api/push/public-key` | Customer push hook | Public | Returns VAPID public key or 503; no secret value is returned. | Push lifecycle tests. |
| `POST/DELETE /api/push/subscriptions` | `usePushNotifications.ts` | Public; optional recognized device association | Encrypted subscription upsert/removal; per-IP and per-endpoint rate limits. POST upsert can be automatically repeated on status refresh. | Push lifecycle/Supabase push tests; fake/local. |
| `POST /api/dev-admin/push/test`, `/broadcast` | Developer dashboard | Developer + explicit confirmation; broadcast also validates text/destination and cooldown | Sends real notifications if invoked with configured provider credentials. Not invoked in this audit. | Push lifecycle tests use fake provider. |
| `ANY /api/*` without a matching route | Any | Public | Express returns `{error:"API route not found."}` with 404. | `production-runtime.test.js`. |

## Failure analysis

### Confirmed 400

The `live_room_state` projection in `SupabaseLiveRoomStore.#readState()` includes `session_paused`. The remote zero-row query confirmed that column is missing. Both `getLiveSession()` and `getYouTubeConnection()` use this projection; `/api/live-room/operations` reads the session before loading the operations snapshot. This accounts for a shared cluster of read failures without implying that every 400 in the product has the same cause.

### Reported 404

The captured log evidence in this audit is 400s on existing routes. No exact 404 URL/method/body was available. A 404 may come from the Express catch-all, a missing PostgREST table/RPC, or a provider; the status by itself cannot identify the layer. The current browser paths located in source have matching backend route declarations. Do not characterize the untraced 404 as a Supabase failure.

### Authentication and permissions

Owner and Developer logins have separate server-side credentials and signed subjects. Mutating dashboard routes call `requireDashboard` or validate dashboard claims; Developer administration routes call `requireDeveloper`. Customer device identity is distinct from TikTok verification. A frontend route guard is not the only control for Developer APIs.

## Error behavior and test coverage

The backend error middleware logs method/path/error name and returns a status-bearing `SupabaseRestError` to the client. The REST client discards PostgREST error details, reducing diagnostic value. Several frontend paths show `error` strings directly; this includes comment actions and push settings. Other code paths map errors to generic messages. There is no single API error catalog shared by all features.

Automated tests cover route groups, auth, local stores, fake PostgREST behavior, SSE, YouTube URL/verifier behavior, push lifecycle, and missing-object readiness behavior. The 158 passing backend tests use test/fake persistence and are not production-service coverage. No test establishes the current remote migration ledger or write-RPC arguments.

## Safe follow-up

For the reported 404 or customer identity screenshot, capture the exact request method/path, response status/body (redacted), and timestamp on approved staging. For any schema repair, first classify the target, inspect the approved staging migration ledger, and validate the session/YouTube state dependency before exploring downstream operations. Never execute cleanup or test writes on the unclassified remote target.
