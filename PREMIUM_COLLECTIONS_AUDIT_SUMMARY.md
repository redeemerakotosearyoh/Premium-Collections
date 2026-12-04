# Premium Collections — Maintenance Audit Summary

**Audit date:** 2026-12-04
**Scope:** Read-only investigation. No application fixes, configuration changes, database writes, migrations, cleanup, or deployment were performed.

## Bottom line

The main confirmed production-sensitive failure is a Supabase schema mismatch. The backend reads `live_room_state.session_paused`, but the configured remote Supabase API reports that column is missing (HTTP 400, PostgreSQL code `42703`). This shared projection is used for session and YouTube state, so the impact extends beyond pause/resume: customer live discovery, dashboard state, operations snapshots, and related SSE initialization can fail.

The remote project's production/staging classification could not be independently confirmed. Treat it as production-sensitive. Do not apply migrations or run write-capable tests until the owner confirms an isolated staging target.

## Findings that matter

| Priority | Finding | Confidence and impact |
|---|---|---|
| **High** | `live_room_state.session_paused` is missing from the configured remote API schema. | **Confirmed.** A read-only zero-row column probe returned HTTP 400 / `42703`. Shared session and YouTube reads select this field, affecting customer and dashboard flows. |
| **High** | Local development backend is configured with a remote Supabase service credential for an unclassified project. | **Confirmed risk.** The app selects remote Supabase whenever URL and service-role key are set, even with `NODE_ENV=development`. No write was performed. |
| **Medium** | Pause RPC is absent from the exposed PostgREST OpenAPI paths. | **Observed; root cause unconfirmed.** The function may be absent or the schema cache may be stale. The local migration does not prove remote deployment. |
| **Medium** | Backend readiness checks only `live_room_state.room_key`. | **Confirmed source gap.** That check does not detect the missing `session_paused` dependency and can report readiness while live-state reads fail. |
| **Medium** | Existing push subscriptions are POSTed again whenever the customer push hook rediscovers them. | **Confirmed mechanism.** The endpoint limits requests to 5 per device endpoint and 20 per IP per minute; the exact sequence behind the reported 429 is unknown. The technical 429 text is shown to customers. |
| **Medium** | Some customer-facing errors expose backend status text such as “Supabase request failed (HTTP 400).” | **Confirmed.** Error handling is split across features; the Supabase client discards upstream error details while UI paths display the remaining status text. |
| **Medium** | SSE recovery uses fixed 8–10 second polling intervals. | **Confirmed source behavior.** Repeated failures continue polling without observed backoff, potentially adding load during an outage. |

### Reports still requiring evidence

- **HTTP 404:** No exact request URL, method, or response was available. Frontend API paths found in source have matching Express handlers; unmatched `/api/*` paths return 404. The reported 404 could be from Express, PostgREST, or another layer.
- **Customer identity failure:** No screenshot/request trace was available. The app accepts an entered TikTok display name; it does not log in to, look up, or verify TikTok accounts.
- **YouTube behavior:** URL validation and status handling are implemented and covered by mocked tests, but no real broadcast, provider API call, embed permission, Android/iPhone playback, or latency behavior was tested.
- **Overlay positioning:** The referenced screenshots were unavailable. Browser checks at 320, 390, and 1440 CSS pixels found no horizontal overflow in the four control drawers; physical-device behavior remains unverified.

## Architecture and data boundaries

- **Frontend/backend:** React 19, TypeScript, Vite, Tailwind, and Express 5. The frontend calls Express `/api` endpoints.
- **Database:** A backend-only Supabase/PostgREST client uses the service-role credential. Local JSON persistence is available for supported development paths, but configured Supabase credentials select the remote target.
- **Roles:** Business Owner and Developer have separate credentials and server-signed sessions. Developer API authorization is enforced server-side. Both dashboards share the same authoritative YouTube connection and Premium Collections live-session state.
- **Customer identity:** Customers enter a display name; internal IDs distinguish duplicate names. A device cookie supports remembered identity where configured. No TikTok verification is performed.
- **Realtime:** Express SSE with polling fallback; this is not Supabase Realtime. Polling/event fan-out is process-local.
- **Video:** Official YouTube iframe with visible controls. Ending the Premium Collections app session does not end the YouTube broadcast.

## Database and API evidence

The current read-only remote checks established:

1. PostgREST OpenAPI returned HTTP 200.
2. `live_room_state` is recognized by the API.
3. `live_room_state.session_paused` is missing (HTTP 400 / `42703`).
4. `set_live_room_session_paused` is not listed in the exposed OpenAPI paths.

The pause migration defines the missing column, a reset trigger, and the pause RPC. The remote migration ledger, trigger, underlying RPC definition/signature, grants, RLS state, and other tables/columns were not verified. An earlier dated report recorded 20/20 selected table/column probes and 35/35 advertised RPC routes; that is not a current full-schema guarantee.

Local backend logs recorded repeated 400s on existing session, YouTube, and operations routes. Those counts are local-process log totals, not production metrics. The missing column explains the shared state projection failure, but does not establish the cause of every historical 400 or any reported 404.

## Push, errors, and security

- `refreshStatus()` re-saves an already-existing browser subscription. Because the server rate-limits even idempotent upserts, repeated mounts/revisits or shared-IP traffic can lead to HTTP 429. No repeated production subscription requests were sent.
- Backend responses distinguish common status classes, but there is no consistent shared error contract. PostgREST error bodies are discarded; some UI surfaces backend text directly.
- The local `backend/.env` contains configured remote credentials; values were not disclosed. The environment file is ignored by Git and was not tracked or staged. The remote environment is unknown, so future diagnostics must remain read-only until it is classified.
- Local migration files show RLS/revocation patterns, but actual remote RLS policies, grants, and function privileges were not inspected. Service-role access makes backend authorization and credential isolation essential.

## Validation performed

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite large-chunk advisory (about 526 kB minified JavaScript).
- `npm run parse:sql` — passed for the configured review SQL; parsing only, no SQL execution.
- `npm run test:backend` — 158/158 passed using test/fake persistence. This does not verify production Supabase, YouTube, push delivery, or Render.
- Mobile/desktop drawer browser check — no horizontal overflow at 320, 390, and 1440 CSS pixels; not physical-device certification.

## Safe repair order — not authorization to proceed

1. **Classify the Supabase project** and provide a separate owner-approved staging target with staging-only credentials. Do not test-write to the unclassified project.
2. **Compare staging migration history and schema** with the approved migration set. Resolve the review-only migration status; verify the pause column, trigger, RPC signature, and grants before applying anything.
3. **Restore and verify core paths on staging:** session/YouTube reads, SSE initialization, owner/developer controls, customer auto-transition, comments, reactions, and presence.
4. **Fix readiness and error handling:** detect missing critical schema, return stable safe error codes, retain redacted operator diagnostics, and use bounded backoff.
5. **Correct push subscription lifecycle** so rediscovering a saved subscription does not repeatedly write; verify subscribe/unsubscribe and throttling with test data.
6. **Capture evidence for unresolved reports** and test real YouTube/device behavior on approved staging. Confirm Render's actual branch/configuration and deployment from its authorized dashboard before claiming deployment.

## Detailed audit records

The original six reports remain in the project root for endpoint-level and feature-level evidence:

- [Application maintenance audit](./APPLICATION_MAINTENANCE_AUDIT.md)
- [Supabase database audit](./SUPABASE_DATABASE_AUDIT.md)
- [Backend API endpoint audit](./BACKEND_API_ENDPOINT_AUDIT.md)
- [YouTube integration audit](./YOUTUBE_INTEGRATION_AUDIT.md)
- [Application errors and UX audit](./APPLICATION_ERRORS_AND_UX_AUDIT.md)
- [Repair priority and dependency plan](./REPAIR_PRIORITY_AND_DEPENDENCY_PLAN.md)
