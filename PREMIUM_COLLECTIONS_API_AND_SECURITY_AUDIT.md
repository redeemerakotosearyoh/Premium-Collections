# Premium Collections — API and Security Audit

## Scope and evidence limits

Local source review of all Express route declarations in `backend/src/server.js`, authorization helpers, store construction/selection, backend RPC callers, `DatabaseControlCentre`, and local migrations. No remote database, API deployment, credentials, or network trace was used.

## Route inventory and control boundaries

All route declarations in `server.js` were enumerated. Closely related aliases are grouped below; the grouping does not imply they share identical authorization.

| Route group | Endpoints/capabilities | Authorization and validation observations |
|---|---|---|
| Health | `GET /api/health`, `/api/health/live`, `/api/health/ready` | Liveness is distinct from readiness. Readiness probes only `live_room_state.room_key`; it is not a full required-schema check. |
| Dashboard authentication | `POST /api/dev-auth/login`, `GET /api/dev-auth/session`, `POST /api/dev-admin/login`, `GET /api/dev-admin/session`, `POST /api/dashboard/logout`, `GET /api/dev-admin/protected` | Login rate limits are process-local. Protected Developer paths use server-validated signed claims. Logout/auth events attempt audit logging. |
| Customer identity | `GET/POST /api/customer/identity` | Device credential is in an HTTP cookie; TikTok display name is validated and mapped to an internal ID. No TikTok login/lookup is performed. Hosted storage is Supabase; local identity JSON is selected only in development. |
| YouTube connection and events | `GET /api/live/youtube`, `/api/live-room/youtube`, and each `/events` alias; `PUT/PATCH/DELETE` on both connection aliases; `POST /api/live/youtube/verify` | Read access is customer/dashboard-aware and blocked customers are rejected. Mutations require dashboard claims. Connection generation and readiness invalidation live in the room store/RPC. |
| Premium Collections session and readiness | `GET /api/live-room/session`, `/events`; `POST /session/start`, `/session/end`, `/session/pause`, `/session/resume`, `/api/live/youtube/player-readiness` | Start/end/pause/readiness report require dashboard claims derived server-side; customer identity cannot select the privileged actor. Start checks provider verification plus player readiness. Session transitions use a process-local serialization queue as well as database operations. |
| Operations and presence | `GET /api/live-room/operations`, `/operations/events`, `/follow`; `POST /follow`, `/viewer/heartbeat`, `/viewer/leave` | Operations snapshot supports public/customer views with customer identifier redaction; dashboard claims expose administrative fields. Operations SSE is public and emits only an update notification, not the snapshot itself. Customer presence/follow endpoints validate identity/session. GET follow currently has an unbound `store` reference (API-01). In-memory fanout/rate-limit maps are per process. |
| Customer live interactions | `GET/POST /api/live-room/messages`; `POST /api/live-room/likes`, `/reactions`; `DELETE /messages/:messageId` | Comment/reaction content is validated and React renders text. Like counters use process-local state; emoji reactions use a separate persisted RPC path. Comment deletion requires dashboard claims. |
| Owner live controls | `PATCH /claims/:claimId`; `POST /announcements`, `/overlays`, `/pinned-text`, `/customer-moderation`; `DELETE /announcements/:announcementId`; `PUT /settings` | These mutations use `requireDashboard`, validate their inputs, and derive actor role/identity from signed claims. Overlay and moderation changes require the current live session. |
| Developer administration | `GET /api/dev-admin/system/health`, `/database/control-centre`, `/database/cleanup/preview`; `PUT /database/retention`; `POST /database/cleanup` | Each path uses `requireDeveloper`. Cleanup requires a fresh actor-bound preview, unchanged counts, and exact confirmation. |
| Push | `GET /api/push/public-key`, `POST/DELETE /api/push/subscriptions`; `POST /api/dev-admin/push/test`, `/push/broadcast` | Public key and subscription routes do not require a dashboard session; write rates and payloads are validated. Developer sends require Developer claims and explicit confirmation. Subscription refresh may redundantly write. |
| Fallbacks | Unknown `/api/*` returns JSON 404; hosted non-API paths use the SPA fallback | Error middleware returns safe generic text for unknown failures and logs error name/stack server-side. No credential values are intentionally returned. |

This is a route/source inventory, not a penetration test or proof of deployed behavior. A confirmed route defect and non-bug risks are separated in the [findings register](./PREMIUM_COLLECTIONS_FINDINGS_REGISTER.md).

## Authentication, identity, and store authority

- Owner and Developer dashboard requests use server-validated signed dashboard sessions. The `requireDashboard` and `requireDeveloper` helpers verify claims on the server; request-body roles are not used to authorize privileged routes.
- The server derives actor role and identity from validated claim subjects. Customer identity is separate and cannot call privileged session/readiness paths through customer routes.
- Customer-entered TikTok names are display identity only. Internal customer records distinguish duplicate names; cookie credentials map the device to a server-side ID.
- At startup, production/staging requires `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` together and requires an HTTPS Supabase URL. Missing configuration prevents startup. Local JSON room/customer/push stores are development-only; tests may inject fake/local stores explicitly.
- When Supabase is configured, the actual store constructors select Supabase stores. A Supabase request failure is propagated; it does not switch a hosted operation to local JSON or process-memory success. Readiness errors therefore prevent session start/admission.
- The Like Counter is an exception to database durability: the current implementation uses per-process maps even when the shared-operations store otherwise uses Supabase. It is not the emoji-reaction persistence path. Semantics/durability require inspection, not an assumed bug fix.
- The audit did not inspect deployed environment values, hosted logs, effective remote grants, cookie behavior in real browsers, or real PostgREST responses.

## RPC names, parameter source, and results

The backend store call sites were compared with local active/review SQL. Important active RPC contracts are:

| RPC | Backend parameter contract | Result/error behavior |
|---|---|---|
| `set_live_room_session` | `p_is_live`, `p_actor_role`, `p_video_id`, `p_actor_identity`, `p_connection_generation` | Called from privileged session start/end. Actor fields come from server claims; database errors propagate. |
| `set_live_room_session_paused` | `p_is_paused`, `p_actor_role`, `p_actor_identity` | Called by authenticated dashboard pause/resume paths. |
| `report_live_room_youtube_readiness` | `p_video_id`, `p_connection_generation`, `p_reporter_identity`, `p_player_instance_id`, `p_report_sequence`, `p_playback_status` | Called only after dashboard authentication; player telemetry is not cryptographic proof. |
| `get_live_room_youtube_readiness` | video ID, generation, exact session ID (null only before a session) | Empty result is treated as `"unknown"`/not ready, not success. |
| `invalidate_live_room_youtube_readiness` | video ID and generation | Used to clear stale readiness; failure is not converted into local success. |
| `page_live_messages` | Session ID, cursor timestamp/ID, page limit, removed-message flag | Backend dependency is defined in review-only SQL, not the active migration directory. |
| `update_live_claim`, `set_live_session_pinned_text`, `set_live_customer_moderation` | Backend sends the final size/colour, text-size, and mute-duration arguments respectively | Active migrations replace older arities; no PostgreSQL/PostgREST invocation was run. |

`DatabaseControlCentre` declares 20 required tables and 37 RPC names. It omits `youtube_playback_readiness`, `live_room_state.session_paused`, and the three report/get/invalidate readiness RPCs. Its quick readiness endpoint checks only `room_key`; its generic catalog checks do not prove all required parameter/result signatures. These are diagnostics coverage gaps, not proof the runtime calls fail. Detailed migration and RPC mapping is in the [database inventory](./PREMIUM_COLLECTIONS_DATABASE_MIGRATION_INVENTORY.md).

## Provider verification and player readiness

- YouTube provider verification is fresh for five minutes in the inspected implementation. It verifies broadcast state; it is separate from iframe load and IFrame API `PLAYING`.
- Browser/player reports validate video, connection generation, player instance UUID, report sequence, and status. Browser `PLAYING` is application telemetry, not cryptographic attestation.
- The player lease is 45 seconds. Active ownership rejects a competing player; expired or missing readiness permits takeover under a row lock. Local tests exercise the cases but do not prove simultaneous PostgreSQL serialization.
- Readiness before start must be unbound; start binds it to the new session; active-session lookup requires the exact ID. End invalidates current readiness. A report arriving after end may be accepted as unbound for the same connection generation; whether that specific report is stale is timing-dependent and needs concurrent PostgreSQL validation.
- No iframe, browser, real broadcast, or provider API call was made in this audit.

## Database permissions and SECURITY DEFINER

### Durable readiness objects

- `youtube_playback_readiness` retains RLS.
- The active durable migration explicitly revokes direct table access from `PUBLIC`, `anon`, and `authenticated` and grants necessary access to `service_role`.
- New readiness/session functions use a fixed search path and qualify sensitive table references; execution is intended for service-role backend calls.
- The local backend invokes PostgREST with its service-role key. No actual RPC call was made.

### Older routines and remaining uncertainty

Several older SECURITY DEFINER routines use `SET search_path = public`. A fixed path is better than a caller-controlled path, but public-schema resolution can still be sensitive to effective schema CREATE permissions, ownership, unqualified names, and EXECUTE grants. No exploitable path was established from local code alone.

No `CREATE POLICY` statement was found in the 25 local SQL files. Local access is designed around RLS and backend/service-role access, but successful parsing does not prove effective grants, RLS state, routine ownership, or execution privileges on a target database.

Before production reliance, use a disposable PostgreSQL instance to enumerate SECURITY DEFINER owners, search paths, object qualification, schema rights, and EXECUTE grants; verify untrusted roles cannot execute privileged RPCs or create shadow objects. Do not weaken existing authorization while hardening.

## Customer-facing failure behavior

Database failures are surfaced and do not become local success. The customer flow preserves the entered name but does not bypass server identity registration; failure stops joining rather than inventing a customer ID. Improve retry clarity without weakening admission, moderation, or audit boundaries. The full backend test run also has a Windows local-file replacement failure described in the [test coverage audit](./PREMIUM_COLLECTIONS_TEST_COVERAGE_AUDIT.md).

## Validation boundary

Backend tests in this audit are Node tests using local/fake stores and mocked Supabase responses. SQL files were parsed/reviewed locally, not executed. No live PostgreSQL, remote Supabase, Render, GitHub, browser/device, or real YouTube broadcast validation was performed.
