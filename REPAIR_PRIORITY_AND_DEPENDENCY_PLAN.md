# Premium Collections — Repair Priority and Dependency Plan

## Audit-only disposition

This is a prioritized plan, not an authorization to implement repairs. No application or database changes were made. Do not start any repair, migration, cleanup, or deployment until the project owner approves a separate task and the configured remote project is classified.

## Priority summary

| Priority | Finding | Severity | Depends on |
|---|---|---|---|
| P0 — Safety gate | AUD-OPS-001: local development backend has service-role credentials for an environment-unclassified remote project | High | Owner classifies target; separate approved staging configuration |
| P1 — Restore core live state | AUD-DB-001: remote `live_room_state.session_paused` missing; AUD-DB-002: pause RPC not advertised | High / Medium | P0; approved migration-set review and staging catalog/ledger check |
| P1 — Correct health gating | AUD-API-001: readiness checks only `room_key`, not critical feature schema | Medium | P1 schema contract |
| P2 — Reduce customer push failures | AUD-PUSH-001 / ERR-002: saved subscriptions are upserted on every status refresh and can hit 429 | Medium | Safe API contract and isolated test environment |
| P2 — Improve error handling | AUD-UX-001 / ERR-001: status-only backend errors can surface directly; upstream PostgREST details are discarded | Medium | Shared error-code contract and logging review |
| P2 — Bound outage retries | ERR-003: fixed SSE fallback polling continues on persistent failures | Medium | Agreed reconnect/backoff behavior |
| P3 — Trace reported edge cases | AUD-API-002: reported 404 lacks URL/method; AUD-CUST-001: identity screenshot unavailable | Medium, unconfirmed | Request captures/screenshots from approved staging |
| P3 — Device verification | AUD-RESP-001 and YT-001: overlay screenshots and real YouTube/device behavior not available | Low / Medium, unverified | Test broadcast and Android/iPhone devices |

## Dependency-ordered repair sequence

### 0. Confirm environment and contain risk

1. Project owner identifies whether the configured Supabase project is production, staging, or development using authoritative provider/deployment records.
2. If classification is unknown, do not test-write or run remote migration tools. Create/provide a distinct staging project and separate service-role, dashboard, YouTube, VAPID, and push-encryption credentials.
3. Keep secrets server-side. Local development with no remote Supabase credentials should use local/test persistence. Verify `.gitignore` excludes `.env` files and do not copy credentials into reports or frontend variables.

**Exit condition:** Owner-approved staging URL/reference and secret scope are verified outside the source tree; no production secrets are exposed to the staging process.

### 1. Reconcile database migration state on approved staging

1. Review the migration directory in order and compare it with the staging migration ledger.
2. Resolve the review-only status of `20261130015000_phase_2_follow_up.sql`; do not treat its presence in `supabase/migrations/` as approval.
3. Confirm whether `20261204010000_shared_live_pause_control.sql` is applied. Inspect the column, trigger function/trigger, RPC signature, privileges and PostgREST schema cache with read-only checks.
4. Reconcile all 20 required table/selected-column probes and 35 required RPC names/signatures before exercising dependent workflows.
5. Apply only an explicitly reviewed migration set to staging through the approved workflow; do not use production for validation.

**Exit condition:** Staging schema, migration history and RPC contract match an approved migration set; pause/resume works with an authorized actor and produces a correct session update.

### 2. Restore critical live application paths

1. Verify state reads: YouTube connection, Premium Collections session, operations snapshot, and SSE bootstrap.
2. Verify Owner and Developer share authoritative state; test start, pause, resume, end, and stale connection conflict handling.
3. Verify customer auto-transition, comment retrieval/submission, reaction allow-list, presence heartbeat/leave, and blocked/muted behavior.
4. Verify announcements/settings, overlays/pinned text, claims, moderation, history and audit separately. Do not assume fixing one shared projection fixes all subsequent schema mismatches.

**Exit condition:** All critical routes pass against staging data with owner and developer roles, and customer-facing failures are safe and actionable.

### 3. Correct readiness and observability

1. Expand `/api/health/ready` to check the minimal critical session-state columns/RPCs rather than only `room_key`; use read-only probes.
2. Introduce stable API error codes and a request/correlation ID.
3. Preserve upstream status/code in secret-redacted server logs without forwarding database/provider messages to customers.
4. Set route-specific safe retry behavior and visibility-aware SSE fallback with bounded backoff.

**Exit condition:** Missing critical schema causes readiness to fail; injected 400/401/403/404/429/500/503, timeout, malformed JSON and SSE-disconnect tests produce safe user messages and useful operator diagnostics.

### 4. Fix push subscription lifecycle

1. Remove or deduplicate automatic POST upserts when a saved browser subscription is merely being rediscovered.
2. Keep explicit user opt-in, idempotent persistence, and correct server-first removal semantics.
3. Add a bounded retry delay/`Retry-After` for 429 and safe customer copy.
4. Exercise encrypted storage and delivery lifecycle on staging/test devices only.

**Exit condition:** Reloading/remounting an existing subscription does not create repeated writes; subscribe/unsubscribe and delivery retries work without triggering 429 under normal use.

### 5. Capture and resolve unconfirmed reports

1. Capture exact method, URL, safe response body/code, timestamp, and request ID for the reported 404.
2. Reproduce the customer identity screenshot failure on approved staging; verify `customer_identities` and the device cookie path without TikTok authentication.
3. Obtain the overlay screenshots and device/browser/viewport dimensions. Reproduce with visual viewport, safe-area insets, and keyboard state.
4. Run a controlled YouTube test broadcast to validate embed permission, live/upcoming/ended state transitions, and phone playback.

**Exit condition:** Each remaining report has a traced root cause or is closed as not reproducible with evidence.

### 6. Deployment and regression validation

1. Run targeted API, store, error-contract and integration tests against isolated staging.
2. Run lint, type-check/build, SQL parsing/review, mobile browser checks, and bounded load tests using test-only data.
3. Confirm Render's actual service/branch/environment and deployment status from the authorized Render account; `render.yaml` alone is not proof.
4. Obtain approval before production rollout; monitor health and errors after deployment.

**Exit condition:** Owner approves a staged release and separately confirms the production deployment outcome.

## Validation constraints

- Do not run `supabase db lint --remote`, migrations, direct database writes, or cleanup while the target remains unclassified.
- Do not use the Developer cleanup endpoint as a diagnostic.
- Do not send repeated production push subscriptions or diagnostic notifications.
- Do not test against customers' real devices, identities, or push endpoints.
- A local test/fake pass is not equivalent to a remote schema, provider, or deployment check.
