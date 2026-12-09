# Premium Collections — Supabase Database Reconciliation and Repair Readiness

**Status:** Investigation and repair planning only. No repair is implemented or authorized by this report.

**Project reference:** `drqjlayhoxpmvkworyyu` (the production target named by the earlier preflight; verify target identity again before any future operation).

**Application migrations:** 29 local versions; 10 recorded applied, 19 pending in the latest migration-history evidence.

**Conclusion:** The production schema is not aligned with current application contracts. The missing readiness and live-room database objects explain important shared-state failures and can block starting or admitting a Premium Collections session. They do not prove that every generic error or YouTube iframe playback failure has the same cause.

## 1. Scope, evidence, and limits

This report combines:

1. Local migrations, review-only SQL, verification scripts, backend database contracts, and existing source/database audit reports.
2. The read-only production schema catalog and migration-history observations recorded during the reconciliation.
3. The schema-only backup snapshot from the 2026-12-07 21:03 UTC production preflight. Its archive SHA-256 was `5498fd7443a2e749e55aed04bbe5017d3dc116b862ea307c7c873619cdf9bb49`. The schema snapshot was structurally checked but not restore-tested.
4. Local-only migration replay and focused backend database tests listed in Section 8.

The later catalog observations and the 21:03 UTC schema snapshot are not a single synchronized capture. The catalog query results are treated as the more recent evidence for object counts and missing/incompatible objects; the snapshot supplies field-level definitions for the extant tables. Recheck the live catalog before any repair.

**Remote-access disclosure:** The preceding reconciliation work did perform read-only production catalog queries. Those catalog queries did not select application rows and made no remote writes. An earlier preflight also created a full backup containing table-data entries; that archive was structurally checked but not restore-tested, and no customer content was examined while drafting this report. No additional remote request was made while drafting. No `.env` values or credential contents were read or exposed.

**Not established:** Exact hosted PostgreSQL execution behavior, deployed application revision, effective runtime behavior under concurrent load, a verified production restore, and YouTube iframe/device/browser behavior. REST/API exposure alone does not prove a function's complete definition or behavior.

## 2. Executive findings

| Area | Finding |
|---|---|
| Current production public schema | 20 tables, 45 valid/ready indexes, 123 validated constraints (79 checks, 20 foreign keys, 20 primary keys, 4 unique constraints); no public sequences, views, or materialized views were found. |
| Required tables | Five are missing: `youtube_playback_readiness`, `live_room_viewer_customers`, `live_room_dashboard_viewer_presence`, `live_room_viewer_likes`, and `live_room_viewer_like_batches`. |
| Required columns | Missing: `live_room_state.youtube_connection_generation`, `youtube_readiness_epoch`, `youtube_readiness_player_instance`; `live_messages.client_request_id`; `live_session_overlays.text_size`; `live_customer_moderation.muted_until`. |
| Required RPCs | Eight are missing: the three YouTube readiness report/get/invalidate RPCs; dashboard viewer heartbeat/leave; `get_live_room_summary`; `record_live_room_viewer_likes`; and `cancel_push_notification_run`. `set_live_room_session_paused` is also absent, but is no longer required by the current product sequence. |
| Existing incompatible RPCs | Production has old arities for `set_live_room_session` (4 rather than 5 args), `create_live_message` (6 rather than 7), pinned text (4 rather than 6), and customer moderation (7 rather than 8). |
| Existing incompatible checks/logic | YouTube status check excludes `upcoming` and `unavailable`; overlay position constraint accepts only two positions; reaction table permits rose but the production reaction RPC implementation does not. |
| Security posture | RLS is enabled on all 20 public tables; no policies were found. Direct `anon`/`authenticated` table grants were not found. Backend access uses `service_role`. All 39 inspected public functions are `SECURITY DEFINER`; eight do not place `pg_catalog` first in `search_path`. Default ACLs broadly grant privileges on future objects created by `postgres`/`supabase_admin`, requiring careful review. |
| Migration history | 10 applied and 19 pending, with no remote-only versions. The first pending local version predates the latest applied remote version. Several migration hashes and the approval batch do not reconcile. |
| Recovery readiness | The latest backup was structurally checked, but not restored because a compatible Supabase PostgreSQL image with `supabase_vault` was unavailable. No verified current staging project/branch was established. Production changes must remain blocked until recovery is proven. |

## 3. Production database object inventory

### 3.1 Public tables and columns

Notation: `!` means `NOT NULL`; `?` means nullable. Any stated `DEFAULT` is the production definition in the available schema snapshot. `id` UUID defaults generally use `gen_random_uuid()`; timestamps generally default to `now()`. The missing fields in Section 3.2 are not silently included in these snapshot definitions.

| Table | Columns (type, nullability, and nonstandard defaults) |
|---|---|
| `audit_logs` | `id uuid! DEFAULT gen_random_uuid()`, `actor_role text!`, `actor_identity text!`, `action text!`, `resource_type text!`, `resource_id text?`, `details jsonb! DEFAULT '{}'`, `created_at timestamptz! DEFAULT now()` |
| `business_announcements` | `id uuid! DEFAULT gen_random_uuid()`, `kind text! DEFAULT 'general'`, `title text!`, `message text!`, `is_active boolean! DEFAULT true`, `is_pinned boolean! DEFAULT false`, `created_at timestamptz! DEFAULT now()`, `updated_at timestamptz! DEFAULT now()`, `created_by text!`, `updated_by text!`, `overlay_enabled boolean! DEFAULT false`, `overlay_position text! DEFAULT 'top-center'` |
| `business_follows` | `customer_id uuid!`, `business_key text! DEFAULT 'daavi'`, `created_at timestamptz! DEFAULT now()` |
| `business_settings` | `room_key text! DEFAULT 'daavi'`, `mobile_money_number text! DEFAULT ''`, `mobile_money_account_name text! DEFAULT ''`, `whatsapp_number text! DEFAULT ''`, `delivery_information text! DEFAULT ''`, `shopping_instructions text! DEFAULT ''`, `updated_at timestamptz! DEFAULT now()`, `updated_by text! DEFAULT 'developer'`, `payment_instructions text! DEFAULT ''` |
| `customer_identities` | `id uuid! DEFAULT gen_random_uuid()`, `tiktok_name text!`, `registered_at timestamptz! DEFAULT now()`, `last_seen_at timestamptz! DEFAULT now()`, `device_token_hash text!`, `metadata jsonb! DEFAULT '{}'` |
| `database_cleanup_runs` | `id uuid! DEFAULT gen_random_uuid()`, `actor_role text!`, `actor_identity text!`, `status text!`, `deleted_counts jsonb! DEFAULT '{}'`, `error_code text?`, `started_at timestamptz! DEFAULT now()`, `finished_at timestamptz?` |
| `live_claim_status_history` | `id uuid! DEFAULT gen_random_uuid()`, `claim_id uuid!`, `from_status text?`, `to_status text!`, `actor_role text!`, `actor_identity text!`, `changed_at timestamptz! DEFAULT now()` |
| `live_claims` | `id uuid! DEFAULT gen_random_uuid()`, `message_id uuid?`, `session_id uuid!`, `customer_id uuid?`, `tiktok_name text!`, `status text! DEFAULT 'new'`, `garment_label text! DEFAULT ''`, `notes text! DEFAULT ''`, `created_at timestamptz! DEFAULT now()`, `updated_at timestamptz! DEFAULT now()`, `updated_by text!`, `updated_by_identity text?`, `size text! DEFAULT ''`, `colour text! DEFAULT ''` |
| `live_customer_moderation` | `session_id uuid!`, `customer_id uuid!`, `customer_name text!`, `is_muted boolean! DEFAULT false`, `is_blocked boolean! DEFAULT false`, `updated_at timestamptz! DEFAULT now()`, `updated_by_role text!`, `updated_by_identity text!` |
| `live_data_retention_settings` | `singleton boolean! DEFAULT true`, `comments_after_session_days integer! DEFAULT 30`, `reactions_after_session_days integer! DEFAULT 1`, `resolved_claims_after_update_days integer! DEFAULT 30`, `expired_push_after_days integer! DEFAULT 30`, `push_notification_markers_after_session_days integer! DEFAULT 30`, `updated_at timestamptz! DEFAULT now()`, `updated_by_role text! DEFAULT 'system'`, `updated_by_identity text! DEFAULT 'initial-configuration'` |
| `live_messages` | `id uuid! DEFAULT gen_random_uuid()`, `session_id uuid!`, `customer_id uuid?`, `author_name text!`, `actor_role text!`, `message text!`, `created_at timestamptz! DEFAULT now()`, `removed_at timestamptz?`, `removed_by text?` |
| `live_reactions` | `id uuid! DEFAULT gen_random_uuid()`, `session_id uuid!`, `customer_id uuid?`, `author_name text!`, `actor_role text!`, `emoji text!`, `created_at timestamptz! DEFAULT now()` |
| `live_room_state` | `room_key text! DEFAULT 'daavi'`, `youtube_video_id text?`, `youtube_updated_at timestamptz?`, `youtube_updated_by text?`, `youtube_updated_by_identity text?`, `session_id uuid?`, `session_video_id text?`, `session_status text! DEFAULT 'offline'`, `session_started_at timestamptz?`, `session_ended_at timestamptz?`, `session_updated_at timestamptz?`, `session_updated_by text?`, `session_updated_by_identity text?`, `updated_at timestamptz! DEFAULT now()`, `youtube_status text! DEFAULT 'unverified'`, `youtube_verified_at timestamptz?` |
| `live_room_viewer_presence` | `session_id uuid!`, `customer_id uuid!`, `client_id uuid!`, `last_seen_at timestamptz! DEFAULT now()`, `first_seen_at timestamptz! DEFAULT now()` |
| `live_session_history` | `id uuid!`, `video_id text!`, `started_at timestamptz!`, `ended_at timestamptz?`, `started_by text!`, `started_by_identity text!`, `ended_by text?`, `ended_by_identity text?`, `created_at timestamptz! DEFAULT now()` |
| `live_session_overlays` | `id uuid! DEFAULT gen_random_uuid()`, `session_id uuid!`, `title text! DEFAULT ''`, `message text!`, `position text!`, `is_active boolean! DEFAULT true`, `is_pinned boolean! DEFAULT false`, `expires_at timestamptz?`, `created_at timestamptz! DEFAULT now()`, `updated_at timestamptz! DEFAULT now()`, `created_by_role text!`, `created_by_identity text!`, `updated_by_role text!`, `updated_by_identity text!` |
| `push_notification_deliveries` | `id uuid! DEFAULT gen_random_uuid()`, `session_id uuid!`, `subscription_id uuid?`, `endpoint_sha256 text!`, `status text! DEFAULT 'pending'`, `attempt_count integer! DEFAULT 0`, `max_attempts integer! DEFAULT 5`, `last_attempt_at timestamptz?`, `next_retry_at timestamptz! DEFAULT now()`, `lease_token uuid?`, `lease_expires_at timestamptz?`, `delivered_at timestamptz?`, `completed_at timestamptz?`, `last_failure_code text?`, `created_at timestamptz! DEFAULT now()`, `updated_at timestamptz! DEFAULT now()` |
| `push_notification_runs` | `session_id uuid!`, `status text! DEFAULT 'pending'`, `total_deliveries integer! DEFAULT 0`, `created_at timestamptz! DEFAULT now()`, `updated_at timestamptz! DEFAULT now()`, `completed_at timestamptz?` |
| `push_session_notifications` | `session_id uuid!`, `claimed_at timestamptz! DEFAULT now()` |
| `push_subscriptions` | `id uuid! DEFAULT gen_random_uuid()`, `customer_id uuid?`, `endpoint_sha256 text!`, `encrypted_subscription text!`, `created_at timestamptz! DEFAULT now()`, `updated_at timestamptz! DEFAULT now()`, `last_success_at timestamptz?`, `expired_at timestamptz?`, `last_failure_code text?` |

The table/column list is scoped to the 20 application tables in `public`, not Supabase-managed `auth`, `storage`, or `realtime` schemas. The live catalog reported no application `profiles`, `businesses`, or `user_roles` tables; the current product contract does not require them.

### 3.2 Missing tables and columns

| Object | Expected application contract / local definition | Current classification |
|---|---|---|
| `youtube_playback_readiness` | Durable readiness keyed to video/generation/epoch/player, with session binding, report sequence/status, timestamps, RLS, and service-role access. Defined by `20261206090000_durable_youtube_readiness.sql` and extended by `20261207090000_youtube_readiness_session_epoch.sql`. | **Missing.** Blocks durable readiness report/get/invalidate and readiness-gated session start. |
| `live_room_viewer_customers` | Aggregate/freshness rows keyed by session/customer, indexes for session freshness/expiry, service-role-only access. `20261208090000_live_room_viewer_aggregates.sql`. | **Missing.** Current presence/count/ranking contract expects aggregate storage. |
| `live_room_dashboard_viewer_presence` | Dashboard viewer identity/session/presence records and RPC support. `20261208120000_live_room_dashboard_viewer_presence.sql`. | **Missing.** Dashboard-presence workflow is incomplete. |
| `live_room_viewer_likes` | Per-session/customer aggregate counters and ranking data. `20261208130000_live_room_viewer_like_leaderboard.sql`. | **Missing.** Persisted likes/leaderboard dependency is incomplete. |
| `live_room_viewer_like_batches` | Like batch idempotency records, with session-end cleanup behavior. Same migration as above. | **Missing.** Batch deduplication/replay contract is incomplete. |
| `live_room_state.youtube_connection_generation` | Monotonic generation used to reject stale YouTube/readiness reports. | **Missing.** |
| `live_room_state.youtube_readiness_epoch` | Epoch used to invalidate old player reports across session boundaries. | **Missing.** |
| `live_room_state.youtube_readiness_player_instance` | Assigned player instance UUID/lease identity. | **Missing.** |
| `live_messages.client_request_id` | Nullable client idempotency UUID with a partial unique key on `(session_id, customer_id, client_request_id)`. | **Missing.** |
| `live_session_overlays.text_size` | Pinned/overlay text-size contract required by the current six-argument RPC and UI. | **Missing.** |
| `live_customer_moderation.muted_until` | Timed-mute expiry required by the current moderation contract. | **Missing.** |

`live_room_state.session_paused` and `set_live_room_session_paused` are absent in production. This is **not** a current missing requirement: the later local migration `20261207100000_remove_live_session_pause_state.sql` removes this historical pause feature, consistent with the continuous-playback product requirement. Do not restore it by applying the older pause migration out of sequence.

### 3.3 Keys, constraints, indexes, and relationships

The live catalog reported **123 validated constraints**: 20 primary keys, 20 foreign keys, 4 unique constraints, and 79 checks. The production schema snapshot's primary-key layout is:

| Table | Primary/unique key |
|---|---|
| `audit_logs` | PK `(id)` |
| `business_announcements` | PK `(id)` |
| `business_follows` | PK `(customer_id, business_key)` |
| `business_settings` | PK `(room_key)` |
| `customer_identities` | PK `(id)`; unique `device_token_hash` |
| `database_cleanup_runs` | PK `(id)` |
| `live_claim_status_history` | PK `(id)` |
| `live_claims` | PK `(id)`; unique `message_id` |
| `live_customer_moderation` | PK `(session_id, customer_id)` |
| `live_data_retention_settings` | PK `(singleton)` |
| `live_messages` | PK `(id)` |
| `live_reactions` | PK `(id)` |
| `live_room_state` | PK `(room_key)` |
| `live_room_viewer_presence` | PK `(session_id, customer_id, client_id)` |
| `live_session_history` | PK `(id)` |
| `live_session_overlays` | PK `(id)` |
| `push_notification_deliveries` | PK `(id)`; unique `(session_id, endpoint_sha256)` |
| `push_notification_runs` | PK `(session_id)` |
| `push_session_notifications` | PK `(session_id)` |
| `push_subscriptions` | PK `(id)`; unique `endpoint_sha256` |

The 20 application foreign keys are: follows to customer identity (cascade); claim-status history to claim (cascade); claims to customer (set null), message (set null), and session history (restrict); moderation to customer/session (restrict); messages and reactions to customer (set null) and session (restrict); room state to session history (restrict); viewer presence to customer/session (cascade); overlays to session history (restrict); push deliveries to runs (cascade) and subscriptions (set null); push runs to session-notification marker (cascade); push markers to session history (restrict); and push subscriptions to customer (set null).

The 79 check constraints are grouped below by the table names in the schema snapshot. Their exact expressions are in the schema evidence; the known incompatible expressions are stated in Section 4.2.

```text
audit_logs:
  audit_logs_action_check, audit_logs_actor_identity_check,
  audit_logs_actor_role_check, audit_logs_resource_type_check
business_announcements:
  business_announcements_created_by_check, business_announcements_kind_check,
  business_announcements_message_check, business_announcements_overlay_position_check,
  business_announcements_title_check, business_announcements_updated_by_check
business_follows:
  business_follows_business_key_check
business_settings:
  business_settings_payment_instructions_length_check,
  business_settings_room_key_check, business_settings_updated_by_check
customer_identities:
  customer_identities_device_token_hash_format_check,
  customer_identities_metadata_object_check, customer_identities_tiktok_name_check
database_cleanup_runs:
  database_cleanup_runs_actor_identity_check, database_cleanup_runs_actor_role_check,
  database_cleanup_runs_deleted_counts_check, database_cleanup_runs_status_check
live_claim_status_history:
  live_claim_status_history_actor_identity_check, live_claim_status_history_actor_role_check,
  live_claim_status_history_from_status_check, live_claim_status_history_to_status_check
live_claims:
  live_claims_colour_check, live_claims_size_check, live_claims_status_check,
  live_claims_tiktok_name_check, live_claims_updated_by_check
live_customer_moderation:
  live_customer_moderation_customer_name_check,
  live_customer_moderation_updated_by_identity_check,
  live_customer_moderation_updated_by_role_check
live_data_retention_settings:
  live_data_retention_settings_comments_after_session_days_check,
  live_data_retention_settings_expired_push_after_days_check,
  live_data_retention_settings_push_notification_markers_af_check,
  live_data_retention_settings_reactions_after_session_days_check,
  live_data_retention_settings_resolved_claims_after_update_check,
  live_data_retention_settings_singleton_check,
  live_data_retention_settings_updated_by_identity_check,
  live_data_retention_settings_updated_by_role_check
live_messages:
  live_messages_actor_role_check, live_messages_author_name_check,
  live_messages_message_check, live_messages_removed_by_check
live_reactions:
  live_reactions_actor_role_check, live_reactions_author_name_check,
  live_reactions_emoji_check
live_room_state:
  live_room_state_room_key_check, live_room_state_session_status_check,
  live_room_state_session_updated_by_check, live_room_state_session_video_id_check,
  live_room_state_youtube_status_check, live_room_state_youtube_updated_by_check,
  live_room_state_youtube_video_id_check
live_session_history:
  live_session_history_ended_by_check, live_session_history_started_by_check,
  live_session_history_video_id_check
live_session_overlays:
  live_session_overlays_created_by_identity_check, live_session_overlays_created_by_role_check,
  live_session_overlays_message_check, live_session_overlays_position_check,
  live_session_overlays_title_check, live_session_overlays_updated_by_identity_check,
  live_session_overlays_updated_by_role_check
push_notification_deliveries:
  push_notification_deliveries_attempt_count_check, push_notification_deliveries_check,
  push_notification_deliveries_check1, push_notification_deliveries_check2,
  push_notification_deliveries_check3, push_notification_deliveries_endpoint_sha256_check,
  push_notification_deliveries_last_failure_code_check,
  push_notification_deliveries_max_attempts_check, push_notification_deliveries_status_check
push_notification_runs:
  push_notification_runs_check, push_notification_runs_status_check,
  push_notification_runs_total_deliveries_check
push_subscriptions:
  push_subscriptions_endpoint_sha256_check, push_subscriptions_last_failure_code_check
```

The catalog reported **45 valid/ready indexes**. This count includes 20 primary-key indexes, four unique-constraint indexes, and 21 explicit application indexes in the schema snapshot. The explicit index names and key definitions are:

```text
audit_logs_created_at_idx (created_at DESC)
business_announcements_visible_idx (is_active, is_pinned DESC, updated_at DESC)
customer_identities_last_seen_at_idx (last_seen_at DESC)
database_cleanup_runs_started_idx (started_at DESC)
live_claim_status_history_claim_changed_idx (claim_id, changed_at DESC, id DESC)
live_claims_created_at_idx (created_at DESC, id DESC)
live_claims_session_created_idx (session_id, created_at DESC)
live_claims_status_updated_idx (status, updated_at DESC)
live_customer_moderation_session_updated_idx (session_id, updated_at DESC)
live_messages_session_created_idx (session_id, created_at DESC)
live_reactions_session_created_idx (session_id, created_at DESC)
live_room_viewer_presence_seen_idx (session_id, last_seen_at DESC)
live_session_history_started_at_idx (started_at DESC)
live_session_overlays_expiry_idx (expires_at) WHERE is_active AND expires_at IS NOT NULL
live_session_overlays_visibility_idx (session_id, is_active, is_pinned, updated_at DESC)
push_notification_deliveries_processing_idx (lease_expires_at) WHERE status = 'processing'
push_notification_deliveries_ready_idx (next_retry_at, created_at, id)
  WHERE status IN ('pending', 'retryable_failure')
push_notification_deliveries_session_status_idx (session_id, status)
push_notification_runs_status_idx (status, updated_at)
push_subscriptions_customer_idx (customer_id) WHERE customer_id IS NOT NULL
push_subscriptions_expired_idx (expired_at) WHERE expired_at IS NOT NULL
```

The live catalog did not report invalid or not-ready indexes.

### 3.4 Sequences, views, functions, and RPCs

- **Public sequences:** none found. Application identifiers use UUID defaults or explicit keys.
- **Identity columns:** none found among the 20 public application tables.
- **Public views/materialized views:** none found.
- **Public routines:** 39 inspected. All 39 were reported `SECURITY DEFINER`.
- **Missing required RPCs:** 8 (listed in Section 2).
- **Existing RPCs with incompatible arguments:** 4 (Section 4.2).
- **Pagination RPC:** `page_live_messages(uuid,timestamptz,uuid,integer,boolean)` exists with `RETURNS SETOF public.live_messages`, a fixed `pg_catalog, public, pg_temp` search path, and service-role-only execution. Do not recreate or mark its migration applied without comparing the exact deployed definition and ledger.

The 39 extant production function signatures in the schema snapshot are:

```text
capture_live_claim_status_history() RETURNS trigger
claim_push_notification_deliveries(uuid,integer,integer)
  RETURNS TABLE(delivery_id uuid, session_id uuid, video_id text,
    subscription_id uuid, endpoint_sha256 text, encrypted_subscription text,
    attempt_count integer, lease_token uuid)
clear_live_room_youtube(text,text) RETURNS jsonb
complete_push_notification_delivery(uuid,uuid,text,text,integer) RETURNS jsonb
create_live_message(uuid,uuid,text,text,text,text) RETURNS jsonb
create_live_reaction(uuid,uuid,text,text,text,text) RETURNS jsonb
deactivate_live_session_overlays() RETURNS trigger
delete_live_announcement(uuid,text,text) RETURNS jsonb
enqueue_push_notification_run(uuid) RETURNS jsonb
enqueue_push_notification_run_on_session_start() RETURNS trigger
get_daavi_database_diagnostics() RETURNS jsonb
get_daavi_database_overview() RETURNS jsonb
get_daavi_follow_state(uuid) RETURNS jsonb
get_live_room_viewer_count(uuid) RETURNS integer
get_live_room_viewers(uuid) RETURNS jsonb
get_push_notification_delivery_summary() RETURNS jsonb
heartbeat_live_room_viewer(uuid,uuid,uuid) RETURNS jsonb
leave_live_room_viewer(uuid,uuid,uuid) RETURNS jsonb
page_live_messages(uuid,timestamptz,uuid,integer,boolean) RETURNS SETOF public.live_messages
preview_live_data_cleanup() RETURNS jsonb
record_dashboard_auth_event(text,text,text,text) RETURNS jsonb
record_live_room_audit(text,text,text,text,jsonb) RETURNS jsonb
remove_live_message(uuid,text,text) RETURNS jsonb
rls_auto_enable() RETURNS event_trigger
run_live_data_cleanup(text,text,boolean) RETURNS jsonb
save_business_announcement(uuid,text,text,text,boolean,boolean,boolean,text,text) RETURNS jsonb
save_business_settings(text,text,text,text,text,text,text) RETURNS jsonb
save_business_settings_with_payment_instructions(text,text,text,text,text,text,text,text) RETURNS jsonb
save_live_announcement(uuid,text,text,text,boolean,boolean,text,text) RETURNS jsonb
save_live_session_overlay(uuid,uuid,text,text,text,boolean,boolean,timestamptz,text,text) RETURNS jsonb
set_daavi_customer_follow(uuid,boolean) RETURNS jsonb
set_live_customer_moderation(uuid,uuid,text,text,boolean,text,text) RETURNS jsonb
set_live_data_retention_settings(integer,integer,integer,integer,integer,text,text) RETURNS jsonb
set_live_room_session(boolean,text,text,text) RETURNS jsonb
set_live_room_youtube(text,text,text) RETURNS jsonb
set_live_room_youtube_status(text,text,text) RETURNS jsonb
set_live_room_youtube_verification(text,text,text,text) RETURNS jsonb
set_live_session_pinned_text(uuid,text,text,text) RETURNS jsonb
update_live_claim(uuid,text,text,text,text,text,text,text) RETURNS jsonb
```

Defaulted arguments are omitted above for readability; the backend's named argument payloads and local SQL definitions remain the authoritative contract. Functions not in this extant list must not be inferred to exist just because a local migration defines them.

Current application RPC argument names and results for the principal changed/missing contracts:

| RPC | Required argument signature | Return |
|---|---|---|
| `set_live_room_session` | `(p_is_live boolean, p_actor_role text, p_video_id text, p_actor_identity text, p_connection_generation bigint)` | `jsonb` |
| `report_live_room_youtube_readiness` | `(p_video_id text, p_connection_generation bigint, p_readiness_epoch bigint, p_reporter_identity text, p_player_instance_id uuid, p_report_sequence bigint, p_playback_status text)` | `jsonb` |
| `get_live_room_youtube_readiness` | `(p_video_id text, p_connection_generation bigint, p_session_id uuid)` | `jsonb` |
| `invalidate_live_room_youtube_readiness` | `(p_video_id text, p_connection_generation bigint)` | `jsonb` |
| `heartbeat_live_room_dashboard_viewer` | `(p_session_id uuid, p_actor_role text, p_actor_identity text, p_client_id uuid, p_display_name text)` | `jsonb` |
| `leave_live_room_dashboard_viewer` | `(p_session_id uuid, p_actor_role text, p_actor_identity text, p_client_id uuid)` | `jsonb` |
| `get_live_room_summary` | `(p_session_id uuid)` | `jsonb` |
| `record_live_room_viewer_likes` | `(p_session_id uuid, p_request_id uuid, p_actor_role text, p_actor_identity text, p_customer_id uuid, p_display_name text, p_count integer)` | `jsonb` |
| `cancel_push_notification_run` | `(p_session_id uuid)` | `jsonb` |
| `create_live_message` | `(p_session_id uuid, p_customer_id uuid, p_author_name text, p_actor_role text, p_actor_identity text, p_message text, p_request_id uuid)` | `jsonb` |
| `set_live_session_pinned_text` | `(p_session_id uuid, p_message text, p_position text, p_text_size integer, p_actor_role text, p_actor_identity text)` | `jsonb` |
| `set_live_customer_moderation` | `(p_session_id uuid, p_customer_id uuid, p_customer_name text, p_action text, p_enabled boolean, p_mute_duration_minutes integer, p_actor_role text, p_actor_identity text)` | `jsonb` |
| `page_live_messages` | `(p_session_id uuid, p_before_created_at timestamptz, p_before_id uuid, p_limit integer, p_include_removed boolean)` | `SETOF public.live_messages` |

These are local final contracts, not proof the hosted server has them. In particular, the first four listed absent readiness/dashboard/summary/likes/cancellation RPC groups must be created or reconciled before relying on their callers.

### 3.5 Triggers, RLS, grants, and SECURITY DEFINER

Application table triggers found in the schema snapshot:

| Trigger | Table/event | Function | Current application relevance |
|---|---|---|---|
| `live_claim_status_history_write` | `live_claims`, after insert or status update | `capture_live_claim_status_history()` | Required for claim status history; local defining SQL is currently review-only. |
| `live_session_overlays_deactivate_on_end` | `live_room_state`, after session-status update | `deactivate_live_session_overlays()` | Deactivates overlays on session end. |
| `live_session_push_notification_enqueue` | `live_session_history`, after insert | `enqueue_push_notification_run_on_session_start()` | Enqueues push work; associated push schema provenance is unresolved. |

The `ensure_rls` DDL event trigger is active and enables RLS on created tables. `pgrst_ddl_watch` and `pgrst_drop_watch` are active for PostgREST schema refresh. No session-end push cancellation trigger was found. Other event triggers in the dump are Supabase-managed extensions.

All 20 public tables have RLS enabled; none were forced; no policies were found. Direct table grants to `anon` or `authenticated` were not found, and current application access is intended through the backend `service_role`. `service_role` has the required table access. `public` schema `CREATE` was false for `anon`, `authenticated`, and `service_role`; `USAGE` was true.

No direct `anon`/`authenticated` execute grant was found for the application RPC set. The `rls_auto_enable` event-trigger function has execute privilege visible to those roles, but it is an event-trigger routine, not a PostgREST-callable RPC. Eight `SECURITY DEFINER` routines do not put `pg_catalog` first in `search_path`, including YouTube connection/status routines and five push lifecycle routines. This is a hardening/review item, not by itself proof of exploitability.

Default ACLs for objects created by `postgres` and `supabase_admin` broadly grant table, sequence, and function privileges to `anon`, `authenticated`, and `service_role`. This is a future-object configuration and does not contradict the absence of grants on the current 20 tables. Review it against Supabase defaults and future DDL before changing it.

## 4. Application-to-database reconciliation

The current backend routes through server-side Supabase stores and PostgREST RPCs; it does not intentionally fall back to local JSON or process-memory success for hosted database failures. The control-centre source declares 21 required tables and 40 RPC names; its diagnostics are a useful check, not a complete signature/behavior proof. See the [API/security audit](./PREMIUM_COLLECTIONS_API_AND_SECURITY_AUDIT.md) and [database migration inventory](./PREMIUM_COLLECTIONS_DATABASE_MIGRATION_INVENTORY.md) for prior source-level route and migration mapping. The server and relevant stores are locally modified, so re-check source and route authorization against the exact release revision before deployment.

| Workflow | Main database contract | Reconciliation |
|---|---|---|
| Shared room state and YouTube connection | `live_room_state`; `set_live_room_youtube`, `set_live_room_youtube_status`, `clear_live_room_youtube`, `set_live_room_youtube_verification`; status/connection generation | Base state exists, but three generation/readiness columns are missing. Status check excludes `upcoming` and `unavailable`, despite current source and local migration expectations. |
| YouTube verification | Stored link/status and verification timestamp/metadata; server-side provider verification | The base verification functions exist, but the status constraint and current readiness coupling are incompatible. Provider verification is distinct from iframe playback. |
| Playback readiness | `youtube_playback_readiness`; report/get/invalidate RPCs; generation, epoch, assigned player; freshness/lease and session binding | Table, three RPCs, and three `live_room_state` fields are missing. This is a direct schema cause for readiness and session-start failures. |
| Live-session start/end and history | `live_session_state`, `live_session_history`, `set_live_room_session(boolean,text,text,text,bigint)` | History/state exist. Production only has the older four-argument RPC, so current five-argument calls are incompatible. No pause column/RPC is required in the current final design. |
| Customer identity/entry | `customer_identities`; `get`/create/update identity flows through server store | Identity table exists with unique device hash and bounded display name. Duplicate TikTok display names remain allowed because internal identity is UUID. No TikTok login or verification is required. |
| Comments and moderation | `live_messages`, seven-argument idempotent create RPC, `client_request_id`; removal RPC; `live_customer_moderation.muted_until` and eight-argument moderation RPC | Core tables exist, but request idempotency field and mute expiry are missing. Create and moderation function arities are old. |
| Pinned messages and overlays | `live_session_overlays`, `text_size`, nine-position constraint; six-argument pinned-text RPC | Overlay table exists, but text-size column and full position constraint are absent; pinned-text RPC is four arguments instead of six. |
| Reactions | `live_reactions`, `create_live_reaction` | Reaction table allows rose, but the installed function body rejects it. Correct RPC behavior is needed; do not change unrelated reactions. |
| Customer viewer presence/count | `live_room_viewer_presence`; aggregate table and heartbeat/leave/count/ranking RPCs | Legacy presence exists. Required aggregate table is missing, so current aggregate-based count/expiry/ranking calls are not fully supported. |
| Dashboard viewer presence | `live_room_dashboard_viewer_presence`; dashboard heartbeat/leave RPCs | Table and both RPCs are missing. |
| Likes and ranking | `live_room_viewer_likes`, `live_room_viewer_like_batches`; summary and batch-record RPCs | Both tables and two RPCs are missing. Existing Like Counter behavior is process-local in the audited source; it is not the same as persisted emoji reactions. |
| Announcements/business settings | `business_announcements`, `business_settings`, save/delete routines and audit log | Base objects exist. Validate current named-argument signatures and payment-instruction fields against source before any repair. |
| Purchase requests/claims | `live_claims`, `live_claim_status_history`, message/customer/session FKs; `update_live_claim` | Base claims and eight-argument update RPC exist. History table/trigger are present in production but their only reviewed creation source is review-only SQL; provenance must be reconciled. |
| Push subscription and lifecycle | `push_subscriptions`, `push_session_notifications`, `push_notification_runs`, `push_notification_deliveries`; enqueue/claim/complete/summary RPCs | Tables and most RPCs exist, but related migrations were moved to review-only and absent from the production migration ledger. Cancellation RPC, cancelled delivery state support, and session-end cancellation trigger are missing. |
| Developer health/control centre | `database_cleanup_runs`, `live_data_retention_settings`, overview/diagnostics/cleanup RPCs, read-only catalog probes | Production objects exist, but their provenance is review-only and source/migration coverage has changed. Health probes do not prove all required RPC signatures. Developer route authorization was documented in the source audit; revalidate on the exact dirty `server.js` release. |
| Audit records | `audit_logs`, audit RPCs, auth-history routines | Core audit table exists. Preserve service-role-only access and actor derivation from server-validated claims. |
| Live shares | `live_share_events` | Table is absent and no current backend caller was found; do not create it unless a current requirement is demonstrated. |
| Pause controls | `session_paused`, pause RPC | Absent and no longer required by current product behavior. Preserve this absence. |

### 4.1 Error and playback interpretation

Missing readiness columns/table/functions, plus the old session RPC signature, can produce PostgREST errors and generic application failures on shared live-room/session paths. Those are credible causes of the database-related “something went wrong” behavior and may prevent the application from starting a live session.

They do **not** establish that the YouTube stream itself fails to play for the same reason. Playback also depends on a valid embeddable broadcast, YouTube availability/embedding settings, browser autoplay restrictions, iframe/device compatibility, and client player state. No browser, real broadcast, or device test is part of this reconciliation. Do not modify YouTube verification or relax readiness based on this schema report.

### 4.2 Incompatible existing objects

| Existing object | Production definition | Current application contract | Classification and needed action |
|---|---|---|---|
| `set_live_room_session` | `(boolean,text,text,text) RETURNS jsonb` | `(boolean,text,text,text,bigint)` with connection generation | **Incompatible.** Reconcile history and replace with the approved final signature; do not add a competing overload. |
| `create_live_message` | `(uuid,uuid,text,text,text,text) RETURNS jsonb` | Seven arguments, adding request UUID | **Incompatible.** Add idempotency column/index and replace the old arity as defined by local migration, after checking duplicate/request data and rollout compatibility. |
| `set_live_session_pinned_text` | `(uuid,text,text,text) RETURNS jsonb` | `(uuid,text,text,integer,text,text)` including position/text size | **Incompatible.** Add `text_size` and the complete accepted position constraint; replace rather than leave stale overloads. |
| `set_live_customer_moderation` | `(uuid,uuid,text,text,boolean,text,text) RETURNS jsonb` | Eight arguments including mute duration | **Incompatible.** Add `muted_until` and use the exact current function contract. |
| `live_room_state.youtube_status_check` | `live`, `not_live`, `ended`, `unverified` | Also `upcoming`, `unavailable` | **Incompatible.** Widen check with the ordered verified migration; preserve current stored values. |
| `live_session_overlays.position_check` | `top-center`, `bottom-center` | Nine supported positions in current migration/source | **Incompatible.** Reconcile the accepted set to the current contract; confirm existing rows remain valid. |
| `create_live_reaction` body | Does not accept rose | Table constraint and current source accept rose | **Incompatible.** Replace function implementation without altering unrelated reaction semantics. |
| Push delivery status/checks | No `cancelled` support | Session-end cancellation workflow expects cancelled state and RPC | **Incomplete.** Reconcile the delivery status check and cancellation operation/trigger. |
| `page_live_messages` | Five-argument RPC, stable security definer, fixed search path, service-role-only | Same arguments and result shape | **Exists and currently compatible by catalog evidence.** Compare full deployed definition before treating local migration as already applied. |

## 5. Migration and history reconciliation

### 5.1 Current local and remote history

There are 29 local migration files. The latest recorded production ledger has 10 applied and 19 pending, with no remote-only versions.

**Applied (10):**

```text
20261130010209
20261130012200
20261130023000
20261130024000
20261130225500
20261130231000
20261201000000
20261201090000
20261202120000
20261202130000
```

**Pending (19):**

```text
20261202090000  youtube upcoming broadcasts
20261202140000  viewer moderation identity
20261202150000  live share events
20261202160000  pinned text position (intermediate signature)
20261203010000  rose reaction RPC
20261204010000  historical pause control
20261204020000  overlay size/positions and timed mutes
20261206090000  durable YouTube readiness
20261207090000  readiness session epoch
20261207100000  remove historical pause state
20261207120000  push lifecycle baseline
20261207130000  cancel ended-session push
20261208090000  viewer aggregates
20261208100000  comment idempotency
20261208110000  SECURITY DEFINER hardening
20261208120000  dashboard viewer presence
20261208130000  likes/leaderboard
20261208140000  page live messages
20261208150000  database control centre
```

The first pending local version (`20261202090000`) is earlier than the latest applied remote version (`20261202130000`). A previous CLI dry run failed closed on this ordering conflict and proposed `--include-all`; do not bypass that gate casually. The earlier run had 27 local migrations and 17 pending, so its counts are stale; its ordering failure remains relevant.

### 5.2 Provenance, hash, and ordering conflicts

- Git commit `89acf71` removed `20261130015000_phase_2_follow_up.sql` and `20261130020000_push_notification_delivery_lifecycle.sql` from active migrations and moved them into `supabase/review/`. Production has related push/control-centre objects, but those migration versions are absent from the production ledger.
- `supabase/review/phase-2-follow-up-final.sql` is byte-identical to the timestamped phase-2 review file. Other review artifacts include a draft, older push lifecycle/cancellation SQL, and verification scripts. Do not apply a review-only file blindly.
- Four current migration hashes differ from the current approval manifest: `20261206090000`, `20261207090000`, `20261208100000`, and `20261208110000`. `20261207130000` matches its corrected manifest hash. `20261208140000` is a supplemental migration, not part of the original approved set.
- The batch manifest omits `20261207100000`, `20261207120000`, and `20261208150000`; `verify:migrations` reports `candidateBatchAuthorization: false`.
- The batch manifest says `clearsReadinessRows: false`, but `20261207090000` advances the readiness epoch and deletes readiness rows. This is a direct approval-manifest conflict.
- `20261202140000` is an intermediate ranking implementation later replaced by `20261208090000`; `20261202160000` is an intermediate pinned-text signature later replaced by `20261204020000`. Applying or promoting them out of timestamp order can regress behavior or leave stale function overloads.
- `20261204010000` introduces a pause feature that `20261207100000` removes. The final state is intentionally pause-free; avoid applying only the historical half.
- `20261207120000` is a local push lifecycle baseline, but production already has related push objects from unclear provenance. Compare exact DDL, constraints, grants, triggers, and data before considering this file.
- `20261208150000` creates/replaces Developer control-centre objects already present in production and backfills missing claim-history rows. Compare exact definitions and existing data before any replay.
- The current local inventory report is itself stale at 28 files; this report uses 29. Older preflight and approval reports also contain stale counts/hash claims and must not be used as current evidence without reconciliation.

### 5.3 Migration data effects and dependencies

| Migration | Material effect / dependency to review |
|---|---|
| `20261206090000` | Adds readiness generation/player state and readiness table/RPCs. |
| `20261207090000` | Advances readiness epoch, clears assigned player, and **deletes readiness rows**. This conflicts with the batch manifest's no-clear claim and requires explicit data-effect approval. |
| `20261207100000` | Drops the pause RPC/reset trigger and `session_paused`; must follow the historical pause migration only in a clean ordered replay, while production must preserve the intended final pause-free design. |
| `20261207120000` | Establishes push lifecycle baseline; overlaps production push objects whose creator migration is not in the ledger. Exact-definition comparison is mandatory. |
| `20261207130000` | Adds cancellation behavior and backfills eligible pending deliveries for ended sessions; inspect current queue rows before any future execution. |
| `20261208090000` | Creates aggregate viewer table, updates viewer RPCs, and backfills currently fresh presence (last 45 seconds). |
| `20261208100000` | Adds request UUID and partial unique index; replaces old comment RPC arity. Check any duplicate/non-null request IDs and deployment ordering. |
| `20261208110000` | Sets safer search paths and restricts execution on public security-definer functions; validate owners and grants in PostgreSQL before relying on it. |
| `20261208120000` | Creates dashboard viewer presence and heartbeat/leave RPCs. |
| `20261208130000` | Creates like aggregate/batch tables; session-end cleanup deletes like-batch idempotency rows, not leaderboard totals. |
| `20261208140000` | Defines pagination RPC. Production catalog already reported an equivalent secure RPC; compare exact signature, body, grants, and migration history before promotion. |
| `20261208150000` | Adds/replaces database control-centre objects and claim-history backfill; production already has related objects, so do not duplicate or replay without comparison. |

## 6. Complete repair-readiness matrix

| Database object | Current local definition | Required application contract | Problem | Proposed action (not authorized) | Dependencies | Risk |
|---|---|---|---|---|---|---|
| `live_room_state` | Base table exists; current local readiness migrations add generation, epoch, and player assignment. | Session and YouTube identity plus readiness generation/epoch. | Three required columns missing; status check too narrow. | Forward-reconcile columns and status constraint to exact final state; preserve room/session identity and history. | `live_session_history`; readiness table/RPCs. | High: start/readiness state transitions; avoid unintended reset. |
| `youtube_playback_readiness` | Defined in durable-readiness migrations. | Persisted, leased, epoch-bound player readiness. | Table and readiness RPCs missing. | Create exactly once from reviewed final migration; verify RLS, service-role grants, indexes, and functions. | `live_room_state` columns; PostgREST exposure. | High: gates live-session start. |
| `set_live_room_session` | Local final definition takes five args. | Atomic start/end with connection generation and audit/history. | Production has four-arg routine. | Replace old arity, verify no stale overload, grants, body, and transaction behavior. | Readiness functions/table; session history. | High: session lifecycle. |
| `live_room_viewer_customers` | Defined in `20261208090000`. | Aggregate freshness and authoritative viewer counts. | Table absent; production has legacy presence. | Add aggregate table and replace RPCs; backfill only fresh presence, validate expiry. | Customer identities and session history. | Medium/high: counts, privacy, concurrency. |
| Dashboard presence table/RPCs | Defined in `20261208120000`. | Dashboard-specific presence heartbeat/leave. | Missing. | Create exact schema and service-role-only routines; validate customer/dashboard scope. | Shared session key and route auth. | Medium: presence correctness and privacy. |
| Viewer likes/batches/RPCs | Defined in `20261208130000`. | Durable totals, ranking, idempotent batches. | Two tables and two RPCs missing. | Create tables/RPCs and session-end batch cleanup; preserve totals. | Session history; backend batch calls. | Medium/high: data semantics and idempotency. |
| `live_messages` and create RPC | Current local migration adds request UUID and partial unique key. | Seven-arg idempotent creation. | Column absent; production function has old arity. | Add nullable field/index and replace old function; check conflicts before index creation. | Customer/session FKs; API deploy coordination. | High: comment write availability and replay. |
| Overlay/mute schema | Current local final migration adds text size, full positions, and timed mute. | Six-arg pinned text; eight-arg moderation; timed expiry. | `text_size`, `muted_until` absent; position check narrow; RPCs old. | Extend columns/constraints and replace exact RPCs; validate stored values. | Active overlays/session history; owner authorization. | Medium/high: owner controls and moderation. |
| YouTube status and reaction routines | Current migrations widen status and accept rose. | `upcoming`/`unavailable`; reaction whitelist consistent with table. | Status check and rose RPC body disagree with source. | Replace constraints/functions from reviewed final definitions. | Existing connection records; audit logs. | Medium: verification behavior. |
| Push lifecycle | Review-only history plus current local baseline/cancellation migrations. | Durable queue, cancellation on session end, valid cancelled status. | Existing objects have unclear migration provenance; cancellation RPC, trigger, and status support missing. | Compare existing table/function definitions first; then forward-reconcile only absent/different objects. | Session markers/history, subscriptions, push worker. | High: queue integrity and unwanted notifications. |
| Claim history/control centre | Objects exist in production; definitions are review-only or pending local. | Developer audit/cleanup/history and health checks. | Ledger provenance mismatch; current checker does not validate all signatures/results. | Compare catalog definitions, backfill effects, grants, and row counts; make diagnostics signature-aware. | Core claims, audit, retention. | Medium/high: audit trail and cleanup actions. |
| `page_live_messages` | Local migration and review SQL define it. | Five-arg stable page RPC. | Production catalog says compatible/secure; migration still pending. | Preserve deployed function; reconcile ledger only after exact SQL/hash/history proof. | Messages/cursor index, PostgREST cache. | Medium: duplicate migration or unsafe baseline risk. |
| `live_share_events` | Pending migration creates it. | No current runtime caller found. | Not present and not evidenced as needed. | Do not create unless a current feature requirement is confirmed. | None. | Low to avoid adding unused data surface. |
| Pause column/RPC | Historical migration adds; later local migration removes. | No pause state in final playback model. | Absent in production, as intended. | Preserve absence. | Correct migration ordering. | High if accidentally reintroduced. |
| Schema cache | PostgREST DDL/drop watchers active. | New RPCs/columns must be visible after DDL. | API cache behavior not independently exercised. | After approved DDL, verify schema exposure and named-argument signatures without treating cache refresh as schema repair. | Correct database definitions. | Medium. |
| Default ACLs / security-definer | Existing defaults and 39 routines cataloged. | Least privilege and fixed safe search paths. | Broad future-object defaults; eight routines lack `pg_catalog` first. | Review exact owner/path/grants; alter only with an explicit security plan. | Supabase role defaults; migration runner role. | High: privilege/security regression risk. |

## 7. Recommended dependency-ordered production reconciliation and recovery procedure

This is a safe proposed process, **not permission to execute it**.

1. **Freeze the target and evidence.** Reconfirm project reference, environment, application release, migration ledger, and full catalog using an authorized read-only path. Keep application rows out of diagnostic queries.
2. **Resolve migration authority first.** Review all 29 file hashes, the four approval-manifest mismatches, the three omitted migrations, the readiness-row deletion conflict, and push-schema provenance. Produce one explicitly approved, dependency-ordered manifest. Do not use `--include-all` simply to bypass ordering, and do not manually mark versions applied without exact-object equivalence proof.
3. **Prove recovery.** Produce a fresh backup and restore it into an isolated Supabase-compatible PostgreSQL environment with required extensions (including `supabase_vault`). Verify schema, selected synthetic data invariants, and restore procedure. The current backup is not restore-tested, so it is not yet a sufficient production recovery gate.
4. **Establish staging.** Use a disposable project/branch with matching extensions and PostgreSQL/Supabase behavior. Do not use production for migration replay or stress tests.
5. **Reconcile current state, not assumptions.** Compare table columns, constraint/index definitions, full routine bodies/signatures, triggers, RLS, grants/default ACLs, owners, search paths, and ledger. Existing push/control-centre/pagination objects must be compared before deciding create/replace/preserve. Keep `live_share_events` and pause controls out unless evidence changes.
6. **Build one forward-only repair sequence.** Prefer minimal additive/replace changes from verified state. Avoid destructive drops and broad `CASCADE`. Explicitly assess data effects: readiness-row deletion/epoch bump, active presence backfill, push cancellation backfill, claim-history backfill, and session-end batch cleanup.
7. **Replay and test in staging.** Test both clean install and upgrade from a production-like clone; verify RPC argument names/types/results, constraints, foreign keys, RLS/grants, start/end/readiness epochs, comments/idempotency, moderation expiry, presence expiry/counting, likes, push cancellation, and customer/developer boundaries.
8. **Run an isolated migration dry run.** Confirm exact target, ordered versions, hashes, expected DDL, and no unrelated migrations. Resolve any history-order failure by a reviewed reconciliation plan, not an automatic bypass.
9. **Plan production release separately.** Require owner approval of the exact reviewed SQL and rollback/recovery plan. Apply only the approved sequence during a controlled window, monitor health and affected workflows, and verify PostgREST schema visibility. Do not claim YouTube playback fixed until the browser/player path is independently tested.
10. **Recovery rule.** If the verified restore gate is unavailable or migration state differs from the approved manifest, stop before writes. Prefer a reviewed forward correction over destructive rollback; do not restore production from an unverified archive.

## 8. Local validation evidence

| Command | Result | Boundary |
|---|---|---|
| `npm run verify:migrations` | Passed. 29 local migration files; static candidate ordering verification completed; `candidateBatchAuthorization: false`, `proposedCount: 16`. | Static ordering/inventory check only; not semantic PostgreSQL validation or production authorization. |
| `npm run test:migrations` | Passed. PGlite replayed all 29 migrations; 0 failures. | Local PGlite only; output explicitly reports `hostedPostgresqlValidation: false`. |
| `npm run parse:sql` | Passed for `supabase/review/phase-2-verification-final.sql`. | Parses that review script only; not all migrations or PostgreSQL semantics. |
| `node --test backend/test/database-control-centre.test.js backend/test/shared-live-operations.test.js backend/test/supabase-live-room-store.test.js backend/test/supabase-push-subscription.test.js` | 68 passed, 0 failed. | Mocked/local backend tests; not production RPC or concurrency verification. |
| `npm run lint` | Not run during this reconciliation. | No application source changes were made by the reconciliation. |
| `npm run build` | Not run during this reconciliation. | No application source changes were made by the reconciliation. |
| PostgreSQL migration replay on hosted Supabase | Not performed. | No production migration was applied. |
| Backup restore test | Not available for the latest archive. | Compatible Supabase PostgreSQL image/`supabase_vault` unavailable; current archive is structurally verified only. |

## 9. What remains unverified

- Whether the current hosted schema still matches the catalog evidence at the time of those read-only queries.
- Whether every production function body and parameter name behaves exactly like local SQL; only selected catalog contracts were compared.
- Whether default ACLs and security-definer routines are safe under the exact runtime owners/role memberships and Supabase defaults.
- Whether the current dirty `server.js` still matches the previously documented route authorization map.
- Whether all reported customer-facing errors arise from database incompatibilities; individual request traces were not correlated here.
- Whether YouTube embed permission, player state, autoplay policy, mobile browser behavior, or broadcast availability causes the specific playback failure.
- Production performance, concurrency, connection pressure, 4–6 hour operation, and target viewer load.
- Whether a production restore can succeed with all required extensions and service configuration.

## 10. Files and worktree disposition

This report is the only file created by this reconciliation. No migrations, application source, database objects, credentials, deployment settings, or existing reports were edited. The worktree was already substantially modified before this report; all unrelated tracked and untracked changes were preserved.

Related existing evidence:

- [Database and migration inventory](./PREMIUM_COLLECTIONS_DATABASE_MIGRATION_INVENTORY.md) — local migration-by-migration review; stale at 28 files.
- [Production migration preflight](./SUPABASE_PRODUCTION_MIGRATION_PREFLIGHT_REPORT.md) — production history/backup/hash evidence; older sections contain stale counts.
- [API and security audit](./PREMIUM_COLLECTIONS_API_AND_SECURITY_AUDIT.md) — prior local route/store/auth mapping; revalidate the dirty release source.
- [Database repair plan](./PREMIUM_COLLECTIONS_DATABASE_REPAIR_PLAN.md) — prior planning-only sequence.
- [Migration order verifier](./backend/scripts/verify-migration-order.js) — static local checker.
- [PGlite migration replay](./backend/scripts/test-migrations-pglite.js) — local disposable replay.

No repair or production apply should begin until there is separate explicit approval for an exact, reviewed sequence and the recovery/staging gates above are satisfied.
