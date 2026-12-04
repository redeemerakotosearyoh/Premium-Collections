# Premium Collections — Supabase Database Audit

## Scope and safety

This report distinguishes local schema expectations from metadata verified on the configured remote Supabase project. That project is environment-unclassified and was treated as production-sensitive. All current remote requests were read-only API metadata/zero-row probes. No data rows, SQL migrations, RPC mutations, schema changes, or cleanup operations were performed.

The backend `.env` contains configured remote Supabase credentials; their values are intentionally omitted. The URL's project reference matched the configured expected reference. This establishes target consistency, not whether the project is production or staging. The root `.gitignore` excludes local environment files; the local `.env` was not staged or added.

## Architecture and expected database contract

The backend uses a custom server-only `SupabaseRestClient` for PostgREST and sends its service-role key in server-side `apikey` and `Authorization` headers. The browser uses Express API routes and contains no service-role client. With both `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` configured, the backend selects Supabase even with `NODE_ENV=development`; Supabase failures do not transparently switch the core live-room/operations stores to local JSON.

The application contract is registered in `backend/src/databaseControlCentre.js`: 20 required tables with selected column probes, 35 required RPC names, and five read-only health probes. Principal tables include:

- Customer and live state: `customer_identities`, `live_room_state`, `live_session_history`.
- Interactions and customer requests: `live_messages`, `live_reactions`, `live_claims`, `live_claim_status_history`.
- Business and moderation: `business_announcements`, `business_settings`, `live_session_overlays`, `live_customer_moderation`, `audit_logs`.
- Presence and follows: `live_room_viewer_presence`, `business_follows`.
- Push and developer operations: `push_subscriptions`, `push_session_notifications`, `push_notification_runs`, `push_notification_deliveries`, `live_data_retention_settings`, `database_cleanup_runs`.

RPC families cover YouTube/session state, comments/reactions/claims, business settings/announcements, overlays, presence/moderation/follows, audit, retention/cleanup, diagnostics, and push delivery lifecycle.

`profiles` and `user_roles` are not part of this implementation. The backend's own signed sessions define Business Owner and Developer identities. The proposed customer display name is not a verified TikTok account.

## Production-sensitive metadata results

| Check | Result | What it establishes |
|---|---|---|
| `GET /rest/v1/` requesting PostgREST OpenAPI | HTTP 200 | The configured Supabase REST API is reachable and returns a schema document. |
| OpenAPI search for `session_paused` | Not present | The exposed API contract does not advertise that field. |
| `GET /rest/v1/live_room_state?select=session_paused&limit=0` | HTTP 400, code `42703`, `live_room_state.session_paused` does not exist | Confirmed missing column in the configured project's exposed `live_room_state` relation. The zero-row query did not retrieve business/customer rows. |
| OpenAPI search for `/rpc/set_live_room_session_paused` | Not present | The pause RPC is not advertised by the current PostgREST schema. This alone cannot distinguish an absent DB function from an unrefreshed API schema cache. |

The current configured project's environment classification is unknown; therefore the finding is stated as a mismatch in the configured remote target, not as a claim about a specifically identified production instance.

### Migration `20261204010000_shared_live_pause_control.sql`

The local migration defines:

- `live_room_state.session_paused boolean not null default false`.
- Trigger function `reset_live_room_pause_state()` and trigger `live_room_state_reset_pause`, which resets pause state when the session changes or is no longer live.
- RPC `set_live_room_session_paused(boolean, text, text)`, which validates role/identity, updates pause state, records audit data, and returns a session snapshot.
- Revocation from `public`, `anon`, and `authenticated`, with execute granted to `service_role`.

**Verified missing:** `session_paused` from the remote API schema.

**Not verified:** whether the pause trigger/function exists, whether the pause RPC exists in the underlying PostgreSQL catalog, whether its grants match the migration, whether migration `20261204010000_shared_live_pause_control.sql` is recorded as applied, or whether the current PostgREST schema cache is stale. No migration or RPC was invoked.

## Local migration and schema review

The repository contains ordered timestamped migrations under `supabase/migrations/`. Local SQL describes the application data model and its constraints/triggers; it is not proof of remote deployment. An earlier source review counted 17 migrations and reported a review-only migration in that set. The current source also includes later migration files, including the pause and overlay/mute migrations. The current remote migration ledger was not queried.

Local migration files enable RLS and revoke direct `anon`/`authenticated` access for covered tables; the source review found no explicit table policies in the migration files. This fits the server-mediated service-role model but means backend authorization and credential isolation are critical. Service-role access bypasses ordinary RLS enforcement. Local function definitions include `SECURITY DEFINER` routines and per-function privileges; actual remote function definitions, owners, `search_path`, and grants remain unverified.

## Object verification matrix

| Object/domain | Local expectation | Current remote evidence |
|---|---|---|
| `live_room_state` relation | Required; used for shared YouTube/session state | Relation recognized by PostgREST; `session_paused` missing. Other required columns were not re-probed in this audit. |
| Pause column | Added by `20261204010000_shared_live_pause_control.sql` | Confirmed missing. |
| Pause trigger/function | Defined by that migration | Not inspectable through the available PostgREST OpenAPI/zero-row API probe; unverified. |
| `set_live_room_session_paused` | Listed in `DatabaseControlCentre.requiredRpcs` and called by `SupabaseLiveRoomStore` | Absent from current OpenAPI paths; underlying catalog/function/grants unverified. |
| Other tables, columns, RPC arguments | Listed in application stores and readiness contract | Not fully re-probed in this audit. Earlier dated health evidence is not a current assurance. |
| Foreign keys, indexes, check constraints | Defined across local migrations | Remote catalog not inspected; unverified. |
| RLS, policies, grants/default privileges | Defined partially across local migrations | Remote catalog not inspected; unverified. |
| Migration history | Local ordered files | Remote `supabase_migrations` history not read; unverified. |

## Failure impact

`SupabaseLiveRoomStore.#readState()` selects a single comma-separated projection containing `session_paused`. Both `getYouTubeConnection()` and `getLiveSession()` call it. Consequently, this one missing field can make the following reads fail before their intended feature-specific work:

- `GET /api/live-room/session` and its SSE initialization.
- `GET /api/live/youtube` (and the `/api/live-room/youtube` alias) and its SSE initialization.
- `GET /api/live-room/operations`, which reads the live session before loading its snapshot.
- Owner/Developer session start and pause/resume flows, and YouTube save/verify/status/disconnect flows that first read the connection/session.
- Customer auto-join decisions, comments, and presence that depend on the shared session snapshot.

The pause RPC's absence from OpenAPI is an additional potential failure, but the missing field can mask that failure first. Other operations routes may expose additional schema mismatches after this projection is repaired; the present audit did not execute them against the remote target.

## Prior evidence and limits

`APPLICATION_STABILIZATION_REPORT.txt` records an earlier read-only Database Control Centre observation of 20/20 selected table/column probes, 35/35 advertised RPC paths, and five read-only RPC probes. That report also explicitly says it did not verify every column, write signature, constraint, index, trigger, grant, RLS state, or migration-ledger entry. The current probe adds a confirmed pause-column discrepancy; the previous readiness result cannot override it.

The current audit did not execute the Database Control Centre's broader inspect method because it invokes several RPCs and the environment is unclassified. No attempt was made to query production catalog views through an unreviewed RPC.

## Repair prerequisites and verification plan

1. Obtain owner confirmation of the configured project's environment and a separate isolated staging project.
2. Compare the staging migration ledger with the approved migration set; resolve the explicit review-only migration before any migration tooling.
3. On staging only, inspect the pause column, trigger/function, RPC signature and grants, plus all required table/column/RPC objects.
4. Apply only an explicitly approved migration set through the approved staging workflow; this audit did not apply it.
5. Test reads and writes on disposable data: session start/pause/resume/end; shared YouTube connection; customer auto-join; comments, reactions, presence, overlays, moderation, announcements/settings, and push lifecycle.
6. Confirm readiness rejects a missing critical session column or RPC.
7. Retain the production boundary: no changes or writes to the unknown/production-sensitive project without separate explicit approval.
