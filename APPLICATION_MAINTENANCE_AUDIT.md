# Premium Collections — Application Maintenance Audit

## Executive summary

This is a read-only audit of the existing Premium Collections application. No source, configuration, environment, database, migration history, or deployment was changed. No SQL or RPC mutation was executed, and no production data rows were read. The configured remote Supabase target is treated as production-sensitive; its actual production/staging classification is not independently known.

The project is a React 19/TypeScript/Vite frontend with an Express 5 backend. The browser calls same-origin `/api` endpoints; the backend uses a server-only Supabase/PostgREST client and a service-role credential. The source has local JSON stores for supported development paths, but configured Supabase credentials select the remote target even when `NODE_ENV=development`.

The strongest confirmed failure is a remote schema/API mismatch: `SupabaseLiveRoomStore` selects `live_room_state.session_paused`, but a zero-row PostgREST request to that column returned HTTP 400 / PostgreSQL code `42703` (“column does not exist”). The `20261204010000_shared_live_pause_control.sql` migration defines that column, a reset trigger, and `set_live_room_session_paused`; its production migration status is not available. The pause RPC is absent from the exposed PostgREST OpenAPI document. Because session, YouTube, and operations reads share this table projection, the mismatch breaks more than the pause button.

Other source-level findings include a shallow readiness check that probes only `live_room_state.room_key`, automatic push-subscription upserts when a saved subscription is rediscovered, and UI paths that display backend status/error text directly. The reported HTTP 404, customer identity screenshot, and overlay positioning cannot be tied to a specific failing request or screenshot from the evidence available.

## Architecture and feature ownership

| Area | Implementation and evidence |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, and Lucide. `src/main.tsx` mounts the shared session and YouTube contexts; `src/App.tsx` owns route selection, customer bootstrap, dashboard login flow, and automatic customer transition into the active app session. |
| Backend | Express 5 in `backend/src/server.js`. It performs validation, rate limiting, server-side dashboard authorization, SSE fan-out, static hosting in hosted modes, and generic API error conversion. |
| API / database | Frontend calls Express `/api` routes. `SupabaseRestClient` sends the service-role credential only from backend code. Shared session/YouTube state uses `live_room_state`; shared activity and business data use `SharedLiveOperationsStore` and RPCs. |
| Authentication | Owner and Developer have separate environment-configured usernames and bcrypt hashes. The backend signs bearer sessions and enforces dashboard roles on protected routes. The Developer dashboard additionally uses `requireDeveloper`. No `profiles` or `user_roles` Supabase model is used. |
| Customer identity | A customer enters an unverified display name. The app does not perform TikTok login or verification. When the identity store is configured, an HttpOnly device cookie maps to an internal customer UUID; the database stores a hash of the device credential. Duplicate TikTok display names are allowed. |
| Live/realtime | Express keeps process-local SSE client sets; the shared frontend contexts use SSE with fixed-interval polling fallback. This is not Supabase Realtime, and multi-instance fan-out is not established by this architecture. |
| Video | An official YouTube iframe, using the privacy-enhanced embed origin and visible controls, is driven by the YouTube IFrame API. The business and Developer dashboards share the saved connection and Premium Collections app-session state. |
| Deployment | `render.yaml` declares one Node web service on `main`, commit-triggered deploys, build `npm ci && npm run build`, and `/api/health/ready`. This file does not establish current Render settings or deployment status. |
| Tests | Node's built-in backend test suite, ESLint, TypeScript/Vite build, and a SQL parser are present. Tests exercise fake stores/HTTP responses or local test stores; they do not prove current production schema or provider behavior. |

There are exactly two dashboard roles in the backend: Business Owner and Developer. No helper account or dashboard was found. Business Owner and Developer operate on the same authoritative session and YouTube connection; their mutations reach the same server stores and RPCs. Ending the Premium Collections session is separate from ending the YouTube broadcast.

## Findings

### AUD-DB-001 — Missing shared pause-state column

- **Feature:** Customer live discovery, live session state, YouTube connection reads, dashboard controls.
- **Severity:** High.
- **Observed:** Read-only `GET live_room_state?select=session_paused&limit=0` returned HTTP 400 with PostgREST/PostgreSQL code `42703`; the configured remote API does not expose this column. The OpenAPI document also did not list `session_paused`.
- **Expected:** The backend's shared-state projection can read the pause state, including when returning otherwise valid session or connection data.
- **Root cause:** Confirmed schema/API mismatch. `backend/src/supabaseLiveRoomStore.js` includes `session_paused` in every `#readState()` projection and `getLiveSession()` reads it. Local migration `supabase/migrations/20261204010000_shared_live_pause_control.sql` adds the column.
- **Affected endpoints:** `GET /api/live-room/session`, `GET /api/live/youtube` and alias, `/api/live-room/operations`, session/YouTube SSE initialization, session start/pause/resume, and YouTube save/verify/status/disconnect flows that read the shared state first. The route handlers exist and frontend paths match them.
- **Dependencies:** Approved migration review and owner-confirmed isolated staging; migration-history comparison before any production action.
- **Recommended repair:** On an explicitly approved non-production target, reconcile the migration ledger and schema; validate the migration and all dependent session/YouTube/operations reads before production approval. Do not infer deployment status from the local SQL file.
- **Verification:** On approved staging, inspect the column and migration ledger read-only, validate the trigger/function, then exercise session and YouTube reads and writes with test records. Confirm both roles see the same state and customer auto-transition works.

### AUD-DB-002 — Pause RPC not advertised

- **Feature:** Owner/Developer pause and resume controls.
- **Severity:** Medium.
- **Observed:** `set_live_room_session_paused` was absent from the current PostgREST OpenAPI paths.
- **Expected:** `POST /api/live-room/session/pause` and `/resume` can call the corresponding backend RPC.
- **Root cause:** **UNCONFIRMED.** The function may be absent from the database, or absent from the exposed PostgREST schema cache. The current column failure prevents a meaningful end-to-end pause request. The migration defines the RPC, but local source is not proof of remote state.
- **Dependencies:** AUD-DB-001 and safe, approved staging catalog/migration-ledger access.
- **Recommended repair:** Determine function existence/signature and PostgREST schema-cache state on approved staging. Do not apply the migration as part of this audit.
- **Verification:** Compare RPC signature/privileges with the backend JSON argument names, then test authorized pause/resume and the emitted SSE session update on staging.

### AUD-OPS-001 — Development process configured for an unclassified remote database

- **Feature:** Operational safety and database access.
- **Severity:** High.
- **Observed:** `backend/.env` is configured with a remote Supabase URL and server credential while the backend runs in development mode. The URL reference matches its expected-reference setting. The project is not independently classified as production or staging.
- **Expected:** Local development uses local/test persistence, or a separately approved isolated staging target.
- **Root cause:** Confirmed environment-selection behavior: the backend chooses Supabase when both URL and service-role key are set; `NODE_ENV=development` is not a data-safety boundary. The project README warns against using this configuration for test writes.
- **Evidence:** `backend/src/server.js`, `backend/src/supabaseEnvironment.js`, `README.md`, and the local environment configuration (values intentionally omitted).
- **Dependencies:** Project owner classification of the remote project and provision of an approved isolated staging environment.
- **Recommended repair:** Keep future diagnostics read-only until classification is confirmed. Move local development to blank Supabase settings or a separate staging secret scope. Do not change environment variables in this audit.
- **Verification:** Before future tests, prove the effective URL/reference and credential scope are staging-only; verify local-only mode selects local persistence and does not contact the remote API.

### AUD-API-001 — Readiness does not cover the failing schema dependency

- **Feature:** Render/backend health and deployment gating.
- **Severity:** Medium.
- **Observed:** `/api/health/ready` calls `DatabaseControlCentre.checkReadiness()`, which probes only `live_room_state` with `select=room_key&limit=0`. The remote `session_paused` probe fails, but that readiness query does not include it.
- **Expected:** Readiness should fail when required live-session fields or RPCs are unavailable.
- **Root cause:** Confirmed source-level gap. The health endpoint can report database readiness while a required application column is missing. A current runtime readiness response was not requested during this audit.
- **Dependencies:** AUD-DB-001; approval for changing health/readiness behavior.
- **Recommended repair:** Expand readiness to cover the minimal critical columns/RPCs used by customer live-state and dashboard session flows, without running write probes.
- **Verification:** A test fixture with `room_key` present but `session_paused` absent must produce not-ready; a complete schema must produce ready.

### AUD-PUSH-001 — Existing push subscriptions are upserted on every status refresh

- **Feature:** Customer push subscription lifecycle.
- **Severity:** Medium.
- **Observed:** `usePushNotifications.refreshStatus()` calls `getSubscription()` and immediately POSTs the existing subscription to `/api/push/subscriptions`. The endpoint counts even idempotent upserts against per-IP and per-endpoint limits (20 and 5 requests per minute respectively); it responds 429 with “Too many push-subscription requests.” The UI renders that backend message directly on the customer page.
- **Expected:** A valid existing subscription should be recognized without repeated writes; explicit enable/disable should be the normal write path.
- **Root cause:** Confirmed repeated-write mechanism. The exact sequence that exceeded the limit in the reported screenshot is **UNCONFIRMED** because the screenshot/request history is unavailable. Multiple mounts/tabs, rapid revisits, or shared-IP traffic can reach the limit; the current upsert is idempotent but still rate-limited.
- **Dependencies:** Push service worker registration, browser subscription state, endpoint rate-limit policy.
- **Recommended repair:** Make subscription refresh read-only or deduplicate writes by endpoint and subscription state; return a retry hint for actual throttling and avoid exposing raw rate-limit text to customers. Preserve explicit unsubscribe semantics.
- **Verification:** Test one subscription across remounts, concurrent tabs, shared IPs, repeated explicit enable/disable, and genuine 429 handling using fake/test persistence; do not make repeated production requests.

### AUD-UX-001 — Backend technical status text can reach end users

- **Feature:** Customer comments, push settings, and dashboard error presentation.
- **Severity:** Medium.
- **Observed:** The local browser displayed “Supabase request failed (HTTP 400).” `SupabaseRestError` exposes a status-only message; `useSharedLiveOperations` reads the API `error` field and action errors are rendered by `CustomerCommentsPanel`. Push errors are likewise displayed by `CustomerPushNotifications`. Customer identity code does map several errors to friendlier text, but handling is inconsistent across features.
- **Expected:** Customers receive an understandable action-specific message and safe retry guidance; operators retain enough diagnostic detail to identify the failing endpoint/resource.
- **Root cause:** Confirmed split error handling. `SupabaseRestClient` discards the PostgREST response body and retains only HTTP status, while several frontend hooks surface backend text directly.
- **Dependencies:** API error contract and telemetry/logging policy.
- **Recommended repair:** Introduce a structured, safe API error code/message mapping. Keep internal upstream details out of customer responses while logging a correlation ID, route, upstream status/code, and safe context server-side.
- **Verification:** Test status classes 400/401/403/404/429/500, invalid JSON, network timeout, and SSE disconnect. Assert customer copy is safe and operator diagnostics preserve the underlying cause without secret values.

### AUD-API-002 — Reported 404 is not tied to a captured request

- **Feature:** Any frontend API or database operation associated with the reported 404.
- **Severity:** Medium, unconfirmed.
- **Observed:** No exact failing URL/method or response body for the reported 404 was supplied. All frontend `/api` paths located in source have matching backend route declarations; unknown API paths deliberately return 404.
- **Expected:** The failing request should map to an existing route/resource and correct method.
- **Root cause:** **UNCONFIRMED.** Possible sources include the Express `/api` catch-all, a missing PostgREST resource/RPC, stale schema cache, or another provider; the status alone cannot distinguish these.
- **Evidence:** `backend/src/server.js` has an explicit `app.use("/api", ...)` 404 handler; the current source path inventory is documented in [BACKEND_API_ENDPOINT_AUDIT.md](./BACKEND_API_ENDPOINT_AUDIT.md).
- **Recommended repair:** Capture method, exact URL, response body/code, request ID, and timestamp from a safe environment, then trace that specific call. Do not label every 404 a Supabase failure.
- **Verification:** Reproduce on isolated staging and confirm the API route, PostgREST path, resource, and method independently.

### AUD-CUST-001 — Customer identity screenshot failure cannot be established

- **Feature:** Customer TikTok-name entry and remembered device identity.
- **Severity:** Medium, unconfirmed.
- **Observed:** No screenshot or failing request trace was attached in this audit context. Source uses `GET/POST /api/customer/identity`; it accepts a TikTok display name and does not verify a TikTok account. Recognized identity uses an HttpOnly device cookie and `customer_identities`.
- **Expected:** Entered name is accepted without login/lookup/verification; the device identity is remembered where practical.
- **Root cause:** **UNCONFIRMED.** The audited remote probe tested `live_room_state.session_paused`, not `customer_identities`; production table/column/policy status was not established.
- **Recommended repair:** First capture the exact identity request, status, and safe error code on approved staging. Compare the table migration, backend identity store, cookie behavior, and browser persistence.
- **Verification:** Test first-time entry, duplicate names, rename, returning device, expired/missing cookie, and unavailable identity storage on staging without TikTok login.

### AUD-RESP-001 — Reported overlay-position issue is not reproducible from available evidence

- **Feature:** YouTube, text-overlay, viewer-moderation, and session-control panels on mobile/desktop.
- **Severity:** Low, unconfirmed.
- **Observed:** No screenshot was attached. The prior local browser check opened and closed the four shared control drawers at 320, 390, and 1440 CSS pixels; after the entrance animation the narrow panels filled the viewport and desktop panels aligned to the right, with no horizontal page overflow.
- **Expected:** Panels should remain within the visual viewport, respect safe areas, avoid clipping, and be operable at mobile and desktop sizes.
- **Root cause:** Not established; no positioning issue reproduced in the checked layouts.
- **Evidence:** `LiveControlDrawer.tsx`, responsive CSS in `src/styles/index.css`, and the browser check described above. This is not iPhone/Android device certification.
- **Recommended repair:** Obtain the referenced screenshots/device/browser details and reproduce before changing layout.
- **Verification:** Test real Android/iPhone browsers and desktop with safe-area insets, keyboard open, portrait video, all four panels, and 320px minimum width.

## Database and migration boundary

Local migration definitions describe customer identities, shared live state, comments/reactions/claims, announcements/settings, presence/moderation, audit, push, retention, and session pause state. Their presence does not prove deployment. The current remote metadata check established only:

1. PostgREST OpenAPI returned HTTP 200.
2. `live_room_state` exists sufficiently for PostgREST to resolve its fields.
3. `live_room_state.session_paused` is missing from the exposed table schema (HTTP 400 / `42703`).
4. `set_live_room_session_paused` was not listed in the exposed OpenAPI paths.

The associated pause trigger, migration ledger, full table/column inventory, constraints, indexes, RLS state, grants, and underlying function definition were not directly verified. A previous local report recorded 20/20 selected table/column probes and 35/35 advertised RPC routes on an earlier inspection; that dated result is not a current full-catalog guarantee.

## Safe checks and results

| Check | Result | Scope limitation |
|---|---|---|
| `npm run lint` | Passed | Static lint only. |
| `npm run build` | Passed; Vite reported the existing large-chunk advisory (about 526 kB minified JS). | Local production build, not deployment validation. |
| `npm run parse:sql` | Passed for `supabase/review/phase-2-verification-final.sql`. | Parser-only; no execution or PostgreSQL semantic validation. |
| `npm run test:backend` | 158/158 passed. | Test/fake persistence; not production Supabase, YouTube, push, or Render verification. |
| Mobile/desktop drawer check | No horizontal overflow observed at 320, 390, and 1440 CSS pixels for the four control drawers. | Browser emulation only; no physical-device certification. |

No push subscription request, YouTube provider verification request, database write, migration, cleanup, or deployment was performed during this audit.

## Repair order

See [REPAIR_PRIORITY_AND_DEPENDENCY_PLAN.md](./REPAIR_PRIORITY_AND_DEPENDENCY_PLAN.md). Do not begin repairs until the project owner approves a separate task and classifies an isolated staging target.
