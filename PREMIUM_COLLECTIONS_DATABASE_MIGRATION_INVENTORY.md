# Premium Collections — Database and Migration Inventory

## Inspection boundary

This inventory describes repository files, not a remote Supabase project's applied migration history. No remote database was contacted, no SQL was applied, and no PostgreSQL server executed these migrations. “Active” means present in `supabase/migrations`; it does not mean applied remotely.

## Active migration files

| Order | Migration | Scope observed |
|---:|---|---|
| 1 | `20261130010209_customer_identities.sql` | Customer identity schema and server-side identity support. |
| 2 | `20261130012200_shared_live_operations.sql` | Shared live operations schema and RPCs. |
| 3 | `20261130023000_live_announcements_and_session_overlays.sql` | Announcements, overlays, and related RPCs. |
| 4 | `20261130024000_youtube_live_verification.sql` | YouTube live verification. |
| 5 | `20261130225500_youtube_saved_links_unverified.sql` | Saved YouTube links and unverified connection state. |
| 6 | `20261130231000_purchase_claim_sizes_and_colours.sql` | Purchase-request size/colour fields. |
| 7 | `20261201000000_live_session_text_and_viewer_moderation.sql` | Session text and viewer moderation. |
| 8 | `20261201090000_youtube_data_api_verification.sql` | YouTube Data API verification. |
| 9 | `20261202090000_youtube_upcoming_broadcasts.sql` | Upcoming broadcast handling. |
| 10 | `20261202120000_live_presence_follows_and_roses.sql` | Presence, follows, and rose interactions. |
| 11 | `20261202130000_live_room_viewer_ranking.sql` | Viewer ranking. |
| 12 | `20261202140000_live_room_viewer_moderation_identity.sql` | Viewer moderation identity. |
| 13 | `20261202150000_live_share_events.sql` | Live share events. |
| 14 | `20261202160000_live_session_pinned_text_position.sql` | Pinned text position. |
| 15 | `20261203010000_live_reaction_rose_rpc.sql` | Live reaction/rose RPC. |
| 16 | `20261204010000_shared_live_pause_control.sql` | Historical pause migration; the later readiness cleanup removes its state and RPC from the final schema. |
| 17 | `20261204020000_live_overlay_size_positions_and_timed_mutes.sql` | Overlay size/position and timed mutes. |
| 18 | `20261206090000_durable_youtube_readiness.sql` | Durable readiness table, connection generation, player ownership, readiness/session RPCs and grants. |
| 19 | `20261207090000_youtube_readiness_session_epoch.sql` | Adds readiness epochs, binds reports to the current epoch, and invalidates stale readiness. |
| 20 | `20261207100000_remove_live_session_pause_state.sql` | Removes the historical pause state, trigger, and RPC after the session/readiness routines have been replaced. |
| 21 | `20261207120000_push_notification_lifecycle_baseline.sql` | Establishes durable push notification lifecycle tables and routines. |
| 22 | `20261207130000_cancel_ended_live_session_push.sql` | Cancels pending notification delivery when a live session ends. |
| 23 | `20261208090000_live_room_viewer_aggregates.sql` | Adds session/customer freshness aggregates, deduplicated heartbeat reporting, and bounded expiry cleanup. |
| 24 | `20261208100000_live_message_idempotency.sql` | Adds customer comment request IDs and idempotent comment creation. |
| 25 | `20261208110000_harden_security_definer_routines.sql` | Fixes search paths and restricts public SECURITY DEFINER routines to `service_role`. |
| 26 | `20261208120000_live_room_dashboard_viewer_presence.sql` | Adds dashboard viewer presence tracking and scoped viewer aggregation. |
| 27 | `20261208130000_live_room_viewer_like_leaderboard.sql` | Adds live viewer like batching and leaderboard support. |
| 28 | `20261208140000_page_live_messages_rpc.sql` | Adds the paginated live-message RPC. |

## Per-file SQL object cross-check

The following matrix is based on the 29 SQL files currently present. Functions listed as “replaced” are successive definitions of the same PostgreSQL name/signature; they must not be interpreted as separately callable versions. “Review-only” files are not included in the active migration order.

| File | Tables/columns/constraints/indexes | Functions and triggers |
|---|---|---|
| `20261130010209_customer_identities.sql` | Creates `customer_identities`, device-hash uniqueness/format and name/metadata checks, last-seen index, RLS and service-role access. | No RPC. |
| `20261130012200_shared_live_operations.sql` | Creates the eight core tables: `live_room_state`, `live_session_history`, `live_messages`, `live_reactions`, `live_claims`, `business_announcements`, `business_settings`, `audit_logs`; singleton, actor, text, state, foreign-key and emoji constraints; core indexes; RLS and service-role grants. | `set_live_room_youtube(text,text,text)`, initial `set_live_room_session(boolean,text,text,text)`, `create_live_message(uuid,uuid,text,text,text,text)`, `create_live_reaction(uuid,uuid,text,text,text,text)`, `remove_live_message(uuid,text,text)`, initial `update_live_claim(uuid,text,text,text,text,text)`, `save_live_announcement(uuid,text,text,text,boolean,boolean,text,text)`, `delete_live_announcement(uuid,text,text)`, `save_business_settings(text,text,text,text,text,text,text)`, `record_live_room_audit(text,text,text,text,jsonb)`. |
| `20261130023000_live_announcements_and_session_overlays.sql` | Creates `live_session_overlays`; adds announcement overlay and payment-instruction fields, constraints/indexes, RLS/grants. | `save_business_announcement(uuid,text,text,text,boolean,boolean,boolean,text,text)`, `save_business_settings_with_payment_instructions(text,text,text,text,text,text,text,text)`, `save_live_session_overlay(uuid,uuid,text,text,text,boolean,boolean,timestamptz,text,text)`, `deactivate_live_session_overlays()`; trigger `live_session_overlays_deactivate_on_end`. |
| `20261130024000_youtube_live_verification.sql` | Adds YouTube status/verification fields and constraints to `live_room_state`. | Defines/replaces `set_live_room_youtube(text,text,text)`, `set_live_room_youtube_status(text,text,text)`, `clear_live_room_youtube(text,text)`. |
| `20261130225500_youtube_saved_links_unverified.sql` | Updates existing connection constraints/defaults. | Replaces `set_live_room_youtube(text,text,text)` and `set_live_room_youtube_status(text,text,text)`. |
| `20261130231000_purchase_claim_sizes_and_colours.sql` | Adds claim size/colour fields and length checks. | Drops the prior six-argument claim function and defines `update_live_claim(uuid,text,text,text,text,text,text,text)`; size/colour defaults are nullable. |
| `20261201000000_live_session_text_and_viewer_moderation.sql` | Creates `live_customer_moderation` with composite key, role/action checks, RLS/grants and index. | Initial `set_live_session_pinned_text(uuid,text,text,text)` and `set_live_customer_moderation(uuid,uuid,text,text,boolean,text,text)`. |
| `20261201090000_youtube_data_api_verification.sql` | Adds verification timestamp/metadata fields. | Defines `set_live_room_youtube_verification(text,text,text,text)`. |
| `20261202090000_youtube_upcoming_broadcasts.sql` | Adds upcoming-broadcast state fields/checks. | Replaces `set_live_room_youtube(text,text,text)` and `set_live_room_youtube_verification(text,text,text,text)`. |
| `20261202120000_live_presence_follows_and_roses.sql` | Creates `live_room_viewer_presence` and `business_follows`; adds rose to the reaction constraint; composite keys/FKs, RLS/grants and indexes. | `get_live_room_viewer_count(uuid)`, `heartbeat_live_room_viewer(uuid,uuid,uuid)`, `leave_live_room_viewer(uuid,uuid,uuid)`, `get_daavi_follow_state(uuid)`, `set_daavi_customer_follow(uuid,boolean)`. |
| `20261202130000_live_room_viewer_ranking.sql` | Adds presence/reaction ranking support. | Defines `get_live_room_viewers(uuid)`. |
| `20261202140000_live_room_viewer_moderation_identity.sql` | No table change. | Replaces `get_live_room_viewers(uuid)` with moderation identity-aware output. |
| `20261202150000_live_share_events.sql` | Creates legacy `live_share_events`, session/customer FKs, RLS/grants and index. | No RPC; no current runtime caller found. |
| `20261202160000_live_session_pinned_text_position.sql` | No table change. | Drops the earlier four-argument pinned-text function and defines the five-argument `set_live_session_pinned_text(uuid,text,text,text,text)`. |
| `20261203010000_live_reaction_rose_rpc.sql` | No table change. | Replaces the six-argument `create_live_reaction` implementation to accept 🌹; signature unchanged. |
| `20261204010000_shared_live_pause_control.sql` | Adds `session_paused boolean NOT NULL DEFAULT false`; installs the pause reset trigger. | `reset_live_room_pause_state()`; trigger `live_room_state_reset_pause`; `set_live_room_session_paused(boolean,text,text)`. |
| `20261204020000_live_overlay_size_positions_and_timed_mutes.sql` | Adds overlay text size and moderation mute expiry; replaces position/text-size and mute-duration constraints. | Drops/redefines pinned-text as `set_live_session_pinned_text(uuid,text,text,integer,text,text)` and moderation as `set_live_customer_moderation(uuid,uuid,text,text,boolean,integer,text,text)`. |
| `20261206090000_durable_youtube_readiness.sql` | Adds the positive connection generation and assigned player UUID; creates `youtube_playback_readiness` with video/status/sequence checks, primary key and lookup index; enables RLS and restricts direct access to `service_role`. | Defines generation-bound readiness report/get/invalidate RPCs and the current `set_live_room_youtube` and five-argument `set_live_room_session` contracts. |
| `20261207090000_youtube_readiness_session_epoch.sql` | Adds positive epochs to shared state and readiness rows, clears pre-epoch transient reports, and retains RLS/service-role grants. | Replaces readiness, connection/verification/status/clear and session RPCs with fixed search paths and service-role-only execution. The getter and session-start RPC both accept current `ready` or `playing` reports. |
| `20261207100000_remove_live_session_pause_state.sql` | Drops the legacy session-pause RPC, reset trigger/function, and `live_room_state.session_paused` column. | Forward cleanup after readiness/session routines no longer depend on pause state. |
| `20261208090000_live_room_viewer_aggregates.sql` | Creates `live_room_viewer_customers` keyed by session/customer, indexes session freshness and expiry, enables RLS, and grants table access only to `service_role`. | Replaces viewer count/ranking and heartbeat/leave RPCs to use the aggregate, serialize same-customer updates, return count-change indicators, and prune expired rows in bounded batches. |
| `20261208100000_live_message_idempotency.sql` | Adds nullable `live_messages.client_request_id` and a partial unique index on `(session_id, customer_id, client_request_id)` for non-null IDs. | Drops the prior six-argument message RPC and defines the seven-argument `create_live_message(...,uuid)` with customer retry replay and active-session checks. |
| `20261208110000_harden_security_definer_routines.sql` | No table change. | Iterates public SECURITY DEFINER functions and sets `search_path` to `pg_catalog, public, pg_temp`, revokes execution from `PUBLIC`, `anon`, and `authenticated`, and grants it to `service_role`. The migration is local and PostgreSQL-unverified. |
| `20261130015000_phase_2_follow_up.sql` (review-only) | Creates `live_claim_status_history`, `live_data_retention_settings`, `push_subscriptions`, `push_session_notifications`, `database_cleanup_runs`; alters core checks, RLS/grants, FKs and indexes. | `capture_live_claim_status_history()` plus trigger `live_claim_status_history_write`; review versions of `update_live_claim`, `page_live_messages(uuid,timestamptz,uuid,integer,boolean)`, `record_dashboard_auth_event(text,text,text,text)`, `set_live_data_retention_settings(integer,integer,integer,integer,integer,text,text)`, `preview_live_data_cleanup()`, `run_live_data_cleanup(text,text,boolean)`, `get_daavi_database_overview()`, `get_daavi_database_diagnostics()`. |
| `20261130020000_push_notification_delivery_lifecycle.sql` (review-only) | Creates `push_notification_runs` and `push_notification_deliveries`, constraints/FKs/indexes, RLS/grants. | `enqueue_push_notification_run(uuid)`, `enqueue_push_notification_run_on_session_start()` plus trigger, `claim_push_notification_deliveries(uuid,integer,integer)`, `complete_push_notification_delivery(uuid,uuid,text,text,integer)`, `get_push_notification_delivery_summary()`. |
| `20261203020000_cancel_ended_live_session_push.sql` (review-only) | Alters delivery state constraints/fields for cancellation. | `cancel_push_notification_run(uuid)`, `cancel_push_notification_run_on_session_end()` plus trigger; depends on the review-only push lifecycle schema/functions. |
| `phase-2-follow-up-draft.sql` (review-only) | Partial duplicate of phase-2 tables, constraints and grants. | Partial/older variants of claim history, retention, cleanup, and overview functions. |
| `phase-2-follow-up-final.sql` (review-only) | Duplicate/finalized phase-2 schema and grants. | Repeats phase-2 functions including pagination, auth audit, retention/cleanup, overview and diagnostics. Do not apply alongside the timestamped phase-2 copy without an approved deduplication plan. |
| `phase-2-verification.sql` and `phase-2-verification-final.sql` (review-only) | No schema DDL identified; validation queries/assertions only. | No function definitions identified. These are inspection/verification scripts, not migrations. |

## Review-only SQL (not active migration history)

| File | Status/evidence |
|---|---|
| `20261130015000_phase_2_follow_up.sql` | Review-only phase-2 follow-up. |
| `20261130020000_push_notification_delivery_lifecycle.sql` | Review-only push delivery lifecycle. |
| `20261203020000_cancel_ended_live_session_push.sql` | Review-only cancellation behavior. |
| `phase-2-follow-up-draft.sql` | Draft; not an active migration. |
| `phase-2-follow-up-final.sql` | Review artifact; not an active migration. |
| `phase-2-verification.sql` | Review artifact; not an active migration. |
| `phase-2-verification-final.sql` | Review artifact; parsed by `npm run parse:sql`; not an active migration. |

Review-only SQL may describe requirements expected by backend functionality, but must not be treated as applied, production-ready, or part of clean-install history until approved and moved into a deliberately ordered migration.

## Phase 6.1 active migration dependency additions

These are repository/backend contracts only. The new migrations have not been applied to any database.

| Backend feature | Backend call site | Required schema/RPC contract | Migration | Status / rollout |
|---|---|---|---|---|
| Customer comment retry deduplication | `SharedLiveOperationsStore.createMessage` and `hasMessageRequest` | `live_messages.client_request_id`; unique `(session_id, customer_id, client_request_id)` for non-null IDs; seven-argument `create_live_message` | `20261208100000_live_message_idempotency.sql` | Backend requires the new RPC argument. Deploy the migration and backend together after PostgreSQL validation. |
| Authoritative current viewer counts | `SharedLiveOperationsStore` presence heartbeat, leave, count and ranking methods | `live_room_viewer_customers`; aggregate-backed `heartbeat_live_room_viewer`, `leave_live_room_viewer`, `get_live_room_viewer_count`, and `get_live_room_viewers` | `20261208090000_live_room_viewer_aggregates.sql` | Local mock/JSON tests pass; PostgreSQL transactions, expiry and concurrency remain unverified. |

## Phase 3B.1 review-only dependency matrix

The following links the current backend call sites to the review-only definitions. These are repository dependencies only; none of the review SQL is established as applied in any hosted database.

| Backend feature | Backend route/store method | Required object(s) | Defining file and status | Dependency / reconciliation |
|---|---|---|---|---|
| Customer comment pagination | `SharedLiveOperationsStore` pagination query in `backend/src/sharedLiveOperationsStore.js` (`page_live_messages`) | RPC `page_live_messages(uuid,timestamptz,uuid,integer,boolean)`; existing `live_messages` session/cursor columns and index | `supabase/review/20261130015000_phase_2_follow_up.sql` — review-only; byte-identical to `phase-2-follow-up-final.sql` | Depends on the active core live-operations schema. The draft's extra cursor index is absent from the finalized copy; the active `(session_id, created_at)` index already supports the cursor predicate, so do not apply the draft merely for that index. |
| Claim status history and claim listing | Claim reads/updates in `backend/src/sharedLiveOperationsStore.js` | `live_claim_status_history`, status-history trigger/function, `live_claims.updated_by_identity`, claim indexes, replacement `update_live_claim` | `supabase/review/20261130015000_phase_2_follow_up.sql` — review-only; final copy is identical | Depends on active claims and messages. The older six-argument claim RPC in this review file is superseded by active `20261130231000_purchase_claim_sizes_and_colours.sql`, which drops that arity and defines the eight-argument size/colour version. Applying this follow-up after the active size/colour migration would reintroduce a stale overload; its grants also refer to the old four-argument session RPC later dropped by durable readiness. Place it only at its timestamped position, before those replacements, if separately approved. |
| Dashboard authentication audit | Dashboard auth routes through `recordDashboardAuthentication` / `record_dashboard_auth_event` in `backend/src/server.js` and `backend/src/sharedLiveOperationsStore.js` | RPC `record_dashboard_auth_event(text,text,text,text)` and `audit_logs` | `supabase/review/20261130015000_phase_2_follow_up.sql` — review-only; not in the draft | Depends on active `audit_logs`; the finalized copy adds the RPC, while the draft does not. |
| Developer retention and cleanup centre | `DatabaseControlCentre` retention, cleanup preview/run/history, overview, and diagnostics methods in `backend/src/databaseControlCentre.js` | `live_data_retention_settings`, `database_cleanup_runs`; RPCs `set_live_data_retention_settings`, `preview_live_data_cleanup`, `run_live_data_cleanup`, `get_daavi_database_overview`, `get_daavi_database_diagnostics`; related indexes, constraints and grants | `supabase/review/20261130015000_phase_2_follow_up.sql` — review-only; diagnostics RPC absent from the draft | Depends on active core tables and customer identity data. Cleanup is invoked only by the authenticated developer backend path; it is not part of active migrations. |
| Push subscription persistence and session notifications | `SupabasePushSubscriptionStore` in `backend/src/supabasePushSubscriptionStore.js`; push subscription routes and session-start worker in `backend/src/server.js` | `push_subscriptions`, `push_session_notifications`; associated constraints/indexes and RLS/grants | `supabase/review/20261130015000_phase_2_follow_up.sql` — review-only | Required prerequisite for the delivery lifecycle migration. Active migrations do not currently define these objects. |
| Push delivery queue | `SupabasePushSubscriptionStore` enqueue/claim/complete/summary methods; push delivery worker | `push_notification_runs`, `push_notification_deliveries`; RPCs `enqueue_push_notification_run(uuid)`, `claim_push_notification_deliveries(uuid,integer,integer)`, `complete_push_notification_delivery(uuid,uuid,text,text,integer)`, `get_push_notification_delivery_summary()`; session-start enqueue trigger | `supabase/review/20261130020000_push_notification_delivery_lifecycle.sql` — review-only | Explicitly checks for the follow-up subscription/marker tables. Must follow the single approved follow-up migration. The `SECURITY DEFINER` routines use `search_path = public, pg_temp`; effective schema privileges and function grants require PostgreSQL review before promotion. |
| Cancellation of queued push after session end | `SupabasePushSubscriptionStore.cancelNotificationRun` and session-end route in `backend/src/supabasePushSubscriptionStore.js` / `backend/src/server.js` | Delivery status `cancelled`; RPC `cancel_push_notification_run(uuid)`; session-history end trigger | `supabase/review/20261203020000_cancel_ended_live_session_push.sql` — review-only | Depends on the push queue tables/RPCs above and `live_session_history`; place after push delivery and before later migrations only if approved. It includes a backfill that cancels eligible deliveries for already-ended sessions. |
| Verification-only checks | No runtime backend caller | Catalog/RPC/grant inspection queries; no schema objects are defined | `supabase/review/phase-2-verification.sql` and `phase-2-verification-final.sql` — read-only review scripts | Not migrations. The final script inspects expected tables, functions, SECURITY DEFINER attributes, search paths and grants; it requires the inspected objects to exist to report them as present. |
| Superseded alternatives | No runtime backend caller | Partial claim-history/retention/push schema and older RPC variants | `supabase/review/phase-2-follow-up-draft.sql` — explicitly draft; `phase-2-follow-up-final.sql` — duplicate of timestamped final | Do not apply either alongside the timestamped final. SHA-256 comparison confirmed the timestamped and non-timestamped final files are byte-identical (`1B47B19FB7A1FDB2A507EC789D03FF2A86EC25B031CA5FA34B4967D7988C3763`). |

### Review-only ordering conclusion

If these candidates are approved for a clean install, use timestamp order; the historical pause migration is followed by the readiness/session updates and `20261207100000_remove_live_session_pause_state.sql`, which removes its pause state before later comment migrations. The follow-up must precede the active size/colour claim migration and the durable five-argument session RPC, because its function grants target older signatures. The two verification scripts are run as inspections, not inserted into migration history. This is a proposed clean-install order, not a promotion or a claim about a hosted database.

## Legacy pause-state removal and readiness ordering

The historical [`20261204010000_shared_live_pause_control.sql`](./supabase/migrations/20261204010000_shared_live_pause_control.sql) predates the continuous-playback requirement and introduces pause state. It is not rewritten, preserving its migration identity. The later [`20261207100000_remove_live_session_pause_state.sql`](./supabase/migrations/20261207100000_remove_live_session_pause_state.sql) is ordered after the readiness/session functions are replaced.

- The readiness/session migrations no longer need the pause column or pause RPC to start/end the Premium Collections session.
- The cleanup migration drops the pause RPC and reset trigger before removing the transient column. It uses no `CASCADE`; unexpected database dependencies stop the migration rather than being dropped.
- The comment idempotency migration gates posting only on the matching active session, not a pause flag.
- The cleanup discards only legacy pause state; it does not delete live-session history, customer records, or the YouTube connection.
- This local sequence was verified in PGlite. Current production schema and dependencies remain unverified because no production access was authorized.

## Durable readiness design and review

The durable migration:

- Adds a connection-generation counter and assigned player-instance UUID to `live_room_state`.
- Stores readiness in `youtube_playback_readiness` with video ID, generation, optional session ID, reporter identity, player UUID, monotonically increasing sequence, playback status, report time, and lease expiration.
- Uses a five-minute provider-verification freshness window and a 45-second readiness lease.
- Increments connection generation on connection replacement, even for the same video ID, and clears old readiness.
- Serializes state changes by locking `live_room_state`; the report RPC checks the assigned player's lease and permits takeover after expiration/missing record.
- Binds accepted readiness to a newly started session in the session-start transaction, and requires exact session ID matching for an active session.
- Explicitly revokes direct table access from `PUBLIC`, `anon`, and `authenticated`; grants required table access and privileged RPC execution to `service_role`; retains RLS.
- Uses a fixed search path in the new SECURITY DEFINER routines.

### Phase 3B.1 confirmed session-boundary defect and correction

The current report RPC validates video, connection generation, provider freshness and player ownership, but it does not bind a report to a readiness/session epoch and accepts reports while the room is offline. It inserts such reports with `session_id = NULL`. The session-start RPC deliberately accepts an unbound record and binds it to the new session. Therefore, a delayed player report after session end can be accepted as unbound and become eligible for a later session; this is a confirmed source-level correctness defect, not merely a hypothetical missing-lock race. The report/start/end SQL operations all lock `live_room_state`, so they serialize, but serialization alone does not distinguish an old player from a fresh preview.

The readiness epoch migration adds a monotonically increasing `youtube_readiness_epoch` on `live_room_state` and records it with each readiness row. It advances the initial epoch and clears existing transient reports so pre-epoch players cannot authorize a session. The report RPC requires an exact epoch; session end and explicit invalidation increment it while holding the state-row lock and delete readiness; connection replacement also advances the epoch; start accepts only current-epoch `ready` or `playing` readiness and binds it atomically; retrieval requires an unbound row only while offline or the exact session ID while live.

The report RPC contract is `(text,bigint,bigint,text,uuid,bigint,text)` and is called with named generation/epoch arguments. The readiness/session migrations and cleanup migration are local only and have not been applied. PGlite validates migration execution and the core report/get/start/end path; hosted PostgreSQL behavior and production grants remain unverified. See DB-02 in the [findings register](./PREMIUM_COLLECTIONS_FINDINGS_REGISTER.md).

## Permission and SECURITY DEFINER inventory notes

- The new readiness table and RPC privileges are explicitly restricted in the durable migration.
- Several older routines use `SET search_path = public`, notably in `20261130012200_shared_live_operations.sql`, `20261130024000_youtube_live_verification.sql`, `20261130225500_youtube_saved_links_unverified.sql`, and `20261204010000_shared_live_pause_control.sql`.
- New `20261208110000_harden_security_definer_routines.sql` locally sets an explicit safe search path and grants execution only to `service_role` for public SECURITY DEFINER functions. It is not applied; effective grants, function owners, schema CREATE privileges, and RLS behavior remain unverified.
- Avoid treating successful SQL parsing as a security or grant audit.
- No `CREATE POLICY` statements were found in the 29 local SQL files. The local design is RLS plus backend/service-role access, with browser-role grants revoked. Effective remote RLS/grants remain unknown.

## Backend dependency and signature comparison

The data-centre source in [`databaseControlCentre.js`](./backend/src/databaseControlCentre.js) declares 21 required tables and 40 required RPC names. The readiness store in [`supabaseLiveRoomStore.js`](./backend/src/supabaseLiveRoomStore.js) also calls the following functions:

| Backend call | Current active signature and argument contract | Inventory result |
|---|---|---|
| `set_live_room_session` | `(boolean,text,text,text,bigint)` with `p_is_live`, `p_actor_role`, `p_video_id`, `p_actor_identity`, `p_connection_generation` | Active final definition matches the backend call; old four-argument function is dropped. |
| `report_live_room_youtube_readiness` | `(text,bigint,bigint,text,uuid,bigint,text)` with `p_video_id`, `p_connection_generation`, `p_readiness_epoch`, `p_reporter_identity`, `p_player_instance_id`, `p_report_sequence`, `p_playback_status` | New local migration and backend store use named arguments; PostgreSQL signature execution remains unverified. |
| `get_live_room_youtube_readiness` | `(text,bigint,uuid)` with video, generation, and exact/null session ID | Active definition matches; no row/NULL status maps to `"unknown"` in the backend store. |
| `invalidate_live_room_youtube_readiness` | `(text,bigint)` with video and generation | Active definition matches. |
| `create_live_message` | New `(uuid,uuid,text,text,text,text,uuid)` with `p_request_id`; customer requests require a stable UUID | New local migration changes the RPC arity; backend and migration must be deployed together. PostgreSQL execution remains unverified. |
| `page_live_messages` | `(uuid,timestamptz,uuid,integer,boolean)` with session, cursor timestamp/ID, limit, and removed flag | Review-only; required for Supabase comment pagination. |
| `update_live_claim` | Active final `(uuid,text,text,text,text,text,text,text)` with size/colour; backend sends all eight named arguments | Active definition matches. The old six-argument function is explicitly dropped in the active size/colour migration. |
| `set_live_session_pinned_text` | Active final `(uuid,text,text,integer,text,text)` with `p_text_size` | Active definition matches; older arities are dropped in the later migrations. |
| `set_live_customer_moderation` | Active final `(uuid,uuid,text,text,boolean,integer,text,text)` with `p_mute_duration_minutes` | Active definition matches; older seven-argument arity is dropped. |
| Push delivery / cancellation functions | Signatures listed in the review-only file matrix above | Backend worker dependencies are not created by the active migration directory. |

Other `DatabaseControlCentre.requiredRpcs` names map to the active definitions listed above or the review-only functions. The earlier readiness-inventory gap has been corrected locally: `requiredTables` now checks the durable readiness table and the live-session columns required by the readiness flow; `requiredRpcs` includes report/get/invalidate readiness; and both the health check and control-centre inspection execute only the read-only getter with its named parameters, accepting the documented empty result and validating non-empty result shape. The side-effecting report and invalidate RPCs are inventory-checked but deliberately not executed by health checks.

This correction improves source-level diagnostics; it does not prove that the target database has the schema, grants, or matching RPC signatures. The active/review separation means a clean active-only install still lacks several runtime dependencies, including pagination, retention/cleanup, claim-history, and push delivery. Remote deployment state remains unverified.

## SQL validation results

| Validation | Result | Limitation |
|---|---|---|
| `npm run parse:sql` | Passed for `phase-2-verification-final.sql` in the Phase 3B.1 correction pass | This script parses only the verification file; it does not parse the active migrations. |
| Earlier SQL helper over active migration directory | 18/18 parsed before the session-epoch migration was added | Historical formatting/parser result only; it did not validate the new migration or PostgreSQL semantics. |
| Earlier SQL helper over review directory | 7/7 parsed | Historical parser result; does not confer active status. |
| Session-epoch migration review | Manually reviewed against the preceding durable-readiness migration and backend RPC contract; parsed successfully by the installed `sql-formatter` PostgreSQL dialect | A formatter parser is not PostgreSQL execution or semantic validation. |
| Viewer aggregate, comment idempotency, and SECURITY DEFINER migrations | All three parsed with the installed PostgreSQL `sql-formatter` dialect during Phase 6.1 | Parsing does not establish PostgreSQL compilation, runtime behavior, lock safety, or grants. |
| `npm run db:lint:secure` | Not completed; the script reported that it requires an interactive terminal | No alternate invocation was attempted. |
| Disposable PostgreSQL / Supabase | Not run | No local database execution or migration application. |
| Remote migration history/catalog | Not queried | Current production/staging schema state remains unknown. |

## Phase 3B.1 correction-pass validation

| Check | Result | Notes |
|---|---|---|
| Focused readiness, database-control-centre, session-operation and Supabase-store tests | Passed: 82/82 | Mocked/local-store tests and SQL text-contract assertions; not PostgreSQL concurrency tests. |
| `npm run test:backend` | Passed: 182/182 | Full backend suite; no Windows `EPERM` failure in this run. |
| `npm run lint` | Passed | ESLint completed successfully. |
| `npm run build` | Passed | TypeScript and production Vite build completed; Vite reported the existing large-chunk advisory. |
| `npm run parse:sql` | Passed | Parses `phase-2-verification-final.sql` only; not a parser check of the new migration. |
| `git diff --check` | Passed | Git emitted only LF-to-CRLF working-copy warnings for two existing changed files. |
| PostgreSQL migration/RPC/concurrency verification | Not run | Requires a disposable local PostgreSQL/Supabase instance; no remote database was accessed. |

## Phase 6.1 stabilization verification

| Check | Result | Notes |
|---|---|---|
| Focused engagement, local presence, and comment/idempotency tests | Passed: 50/50 | Mocked Supabase and local JSON tests; not real PostgreSQL verification. |
| Same-path local JSON concurrency regression | Passed in three focused runs | Same-process store instances on Windows; cross-process file locking is not provided. |
| `npm run test:backend` | Passed: 195/195 | Local backend suite; no hosted database proof. |
| `npm run lint` | Passed | ESLint. |
| `npm run build` | Passed | TypeScript and production Vite build; Vite reported the existing >500 kB chunk advisory. |
| SQL formatter parse | Passed for all three Phase 6.1 migrations | Syntax-oriented formatter check only. |
| `git diff --check` | Passed before the documentation update | Final diff check must be repeated after documentation edits. |
| Local Owner login screen | Screen loaded; empty-submit validation showed required username/password messages | Valid-credential submission and navigation to Enter Live could not be verified because backend data requests returned 500 following upstream Supabase 400 responses. |
| PostgreSQL / Supabase integration and migration execution | Not run | `psql` is unavailable; no remote migration or database write was performed. |
| YouTube broadcast, device compatibility, and scale/load | Not run | No real broadcast or representative production environment was available. |

## Required pre-production database gates

1. Approve a single migration sequence that includes every object required by deployed backend code.
2. Apply it only to a disposable local PostgreSQL/Supabase instance and test clean install plus upgrade from the supported prior schema.
3. Test the final schema has no pause state/RPC, plus same-video reconnect, player takeover, report/session races, permissions, and exact session matching.
4. Capture migration history and effective grants through an approved read-only process before any production change.
5. Do not run `supabase db push` or apply the migration as part of this audit.
