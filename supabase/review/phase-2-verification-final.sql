-- READ ONLY. Run against the current database before applying migrations.
-- Inspect sections 1-8 first. Run section 9 only after confirming every
-- referenced table and column exists. No data-changing RPC is invoked.

-- Public-schema relation inventory, including objects outside the application.
select
  class_record.relname as object_name,
  case class_record.relkind
    when 'r' then 'table'
    when 'p' then 'partitioned table'
    when 'v' then 'view'
    when 'm' then 'materialized view'
    when 'f' then 'foreign table'
    when 'S' then 'sequence'
    else class_record.relkind::text
  end as object_type
from pg_class as class_record
join pg_namespace as namespace_record
  on namespace_record.oid = class_record.relnamespace
where namespace_record.nspname = 'public'
  and class_record.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
order by object_type, object_name;

select schemaname, viewname, definition
from pg_views
where schemaname = 'public'
order by viewname;

select schemaname, matviewname, definition, ispopulated
from pg_matviews
where schemaname = 'public'
order by matviewname;

select
  extension_record.extname as extension_name,
  extension_record.extversion as extension_version,
  namespace_record.nspname as extension_schema
from pg_extension as extension_record
join pg_namespace as namespace_record
  on namespace_record.oid = extension_record.extnamespace
order by extension_record.extname;

-- 1. Expected objects.
select
  expected.table_name,
  to_regclass(format('public.%I', expected.table_name)) is not null as exists
from (values
  ('customer_identities'),
  ('live_room_state'),
  ('live_session_history'),
  ('live_messages'),
  ('live_reactions'),
  ('live_claims'),
  ('business_announcements'),
  ('business_settings'),
  ('live_session_overlays'),
  ('live_room_viewer_presence'),
  ('business_follows'),
  ('live_customer_moderation'),
  ('audit_logs'),
  ('live_claim_status_history'),
  ('live_data_retention_settings'),
  ('push_subscriptions'),
  ('push_session_notifications'),
  ('push_notification_runs'),
  ('push_notification_deliveries'),
  ('database_cleanup_runs')
) as expected(table_name)
order by expected.table_name;

-- 2. Full column inventory for those application tables.
select
  table_name,
  ordinal_position,
  column_name,
  data_type,
  is_nullable,
  column_default,
  character_maximum_length
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'customer_identities',
    'live_room_state',
    'live_session_history',
    'live_messages',
    'live_reactions',
    'live_claims',
    'business_announcements',
    'business_settings',
    'live_session_overlays',
    'live_room_viewer_presence',
    'business_follows',
    'live_customer_moderation',
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'push_notification_runs',
    'push_notification_deliveries',
    'database_cleanup_runs'
  )
order by table_name, ordinal_position;

-- Required application columns. Missing columns remain visible in the result.
with expected_columns(table_name, column_name) as (
  values
    ('customer_identities', 'id'),
    ('live_room_state', 'room_key'),
    ('live_session_history', 'id'),
    ('live_messages', 'id'),
    ('live_reactions', 'id'),
    ('live_claims', 'id'),
    ('business_announcements', 'id'),
    ('business_announcements', 'overlay_enabled'),
    ('business_announcements', 'overlay_position'),
    ('business_settings', 'room_key'),
    ('business_settings', 'payment_instructions'),
    ('live_session_overlays', 'id'),
    ('live_room_viewer_presence', 'session_id'),
    ('live_room_viewer_presence', 'customer_id'),
    ('live_room_viewer_presence', 'client_id'),
    ('live_room_viewer_presence', 'first_seen_at'),
    ('live_room_viewer_presence', 'last_seen_at'),
    ('business_follows', 'customer_id'),
    ('business_follows', 'business_key'),
    ('business_follows', 'created_at'),
    ('live_customer_moderation', 'session_id'),
    ('live_customer_moderation', 'customer_id'),
    ('live_customer_moderation', 'customer_name'),
    ('live_customer_moderation', 'is_muted'),
    ('live_customer_moderation', 'is_blocked'),
    ('live_customer_moderation', 'updated_at'),
    ('live_customer_moderation', 'updated_by_role'),
    ('live_customer_moderation', 'updated_by_identity'),
    ('audit_logs', 'id'),
    ('live_claim_status_history', 'id'),
    ('live_data_retention_settings', 'singleton'),
    ('push_subscriptions', 'id'),
    ('push_session_notifications', 'session_id'),
    ('database_cleanup_runs', 'id'),
    ('push_notification_runs', 'session_id'),
    ('push_notification_deliveries', 'id')
)
select
  expected_columns.table_name,
  expected_columns.column_name,
  column_record.data_type,
  column_record.is_nullable,
  column_record.column_default,
  column_record.column_name is not null as column_exists
from expected_columns
left join information_schema.columns as column_record
  on column_record.table_schema = 'public'
 and column_record.table_name = expected_columns.table_name
 and column_record.column_name = expected_columns.column_name
order by expected_columns.table_name, expected_columns.column_name;

-- 3. Primary keys, unique constraints, checks, and foreign-key delete actions.
select
  constraint_record.conrelid::regclass as table_name,
  constraint_record.conname as constraint_name,
  constraint_record.contype as constraint_type,
  pg_get_constraintdef(constraint_record.oid) as definition
from pg_constraint as constraint_record
join pg_class as table_record
  on table_record.oid = constraint_record.conrelid
join pg_namespace as namespace_record
  on namespace_record.oid = table_record.relnamespace
where namespace_record.nspname = 'public'
  and table_record.relname in (
    'customer_identities',
    'live_room_state',
    'live_session_history',
    'live_messages',
    'live_reactions',
    'live_claims',
    'business_announcements',
    'business_settings',
    'live_session_overlays',
    'live_room_viewer_presence',
    'business_follows',
    'live_customer_moderation',
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'push_notification_runs',
    'push_notification_deliveries',
    'database_cleanup_runs'
  )
order by table_record.relname,
         constraint_record.conname;

-- 3a. Expected constraint categories. Missing tables and missing constraint
-- types are shown as false instead of disappearing from the inventory.
with expected_constraints(table_name, constraint_type, minimum_count) as (
  values
    ('customer_identities', 'p', 1),
    ('live_room_state', 'p', 1),
    ('live_session_history', 'p', 1),
    ('live_messages', 'p', 1),
    ('live_reactions', 'p', 1),
    ('live_claims', 'p', 1),
    ('business_announcements', 'p', 1),
    ('business_settings', 'p', 1),
    ('live_session_overlays', 'p', 1),
    ('live_room_viewer_presence', 'p', 1),
    ('business_follows', 'p', 1),
    ('live_customer_moderation', 'p', 1),
    ('audit_logs', 'p', 1),
    ('live_claim_status_history', 'p', 1),
    ('live_data_retention_settings', 'p', 1),
    ('push_subscriptions', 'p', 1),
    ('push_session_notifications', 'p', 1),
    ('push_notification_runs', 'p', 1),
    ('push_notification_deliveries', 'p', 1),
    ('database_cleanup_runs', 'p', 1),
    ('customer_identities', 'u', 1),
    ('live_claims', 'u', 1),
    ('push_subscriptions', 'u', 1),
    ('live_room_state', 'f', 1),
    ('live_messages', 'f', 2),
    ('live_reactions', 'f', 2),
    ('live_claims', 'f', 3),
    ('live_session_overlays', 'f', 1),
    ('live_room_viewer_presence', 'f', 2),
    ('business_follows', 'f', 1),
    ('live_customer_moderation', 'f', 2),
    ('live_claim_status_history', 'f', 1),
    ('push_subscriptions', 'f', 1),
    ('push_session_notifications', 'f', 1),
    ('push_notification_runs', 'f', 1),
    ('push_notification_deliveries', 'f', 2),
    ('customer_identities', 'c', 1),
    ('live_room_state', 'c', 1),
    ('live_session_history', 'c', 1),
    ('live_messages', 'c', 1),
    ('live_reactions', 'c', 1),
    ('live_claims', 'c', 1),
    ('business_announcements', 'c', 1),
    ('business_settings', 'c', 1),
    ('live_session_overlays', 'c', 1),
    ('business_follows', 'c', 1),
    ('live_customer_moderation', 'c', 1),
    ('audit_logs', 'c', 1),
    ('live_claim_status_history', 'c', 1),
    ('live_data_retention_settings', 'c', 1),
    ('push_subscriptions', 'c', 1),
    ('push_session_notifications', 'c', 1),
    ('database_cleanup_runs', 'c', 1),
    ('push_notification_runs', 'c', 1),
    ('push_notification_deliveries', 'c', 1)
)
select
  expected.table_name,
  expected.constraint_type,
  expected.minimum_count,
  table_record.oid is not null as table_exists,
  count(constraint_record.oid)::integer as discovered_count,
  (
    table_record.oid is not null
    and count(constraint_record.oid) >= expected.minimum_count
  ) as meets_expectation
from expected_constraints as expected
left join pg_namespace as namespace_record
  on namespace_record.nspname = 'public'
left join pg_class as table_record
  on table_record.relnamespace = namespace_record.oid
 and table_record.relname = expected.table_name
 and table_record.relkind in ('r', 'p')
left join pg_constraint as constraint_record
  on constraint_record.conrelid = table_record.oid
 and constraint_record.contype = expected.constraint_type
group by
  expected.table_name,
  expected.constraint_type,
  expected.minimum_count,
  table_record.oid
order by expected.table_name, expected.constraint_type;

-- 4. Index inventory.
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in (
    'customer_identities',
    'live_room_state',
    'live_session_history',
    'live_messages',
    'live_reactions',
    'live_claims',
    'live_claim_status_history',
    'business_announcements',
    'business_settings',
    'live_session_overlays',
    'live_room_viewer_presence',
    'business_follows',
    'live_customer_moderation',
    'audit_logs',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'push_notification_runs',
    'push_notification_deliveries',
    'database_cleanup_runs'
  )
order by tablename, indexname;

-- Complete public-schema index inventory, including extension indexes.
select schemaname, tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
order by tablename, indexname;

-- 5. RLS must be enabled on every application table. No policies are expected:
-- all database access goes through the authorized Express backend.
select
  class_record.relname as table_name,
  class_record.relrowsecurity as rls_enabled,
  class_record.relforcerowsecurity as rls_forced
from pg_class as class_record
join pg_namespace as namespace_record
  on namespace_record.oid = class_record.relnamespace
where namespace_record.nspname = 'public'
  and class_record.relkind = 'r'
  and class_record.relname in (
    'customer_identities',
    'live_room_state',
    'live_session_history',
    'live_messages',
    'live_reactions',
    'live_claims',
    'business_announcements',
    'business_settings',
    'live_session_overlays',
    'live_room_viewer_presence',
    'business_follows',
    'live_customer_moderation',
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'push_notification_runs',
    'push_notification_deliveries',
    'database_cleanup_runs'
  )
order by class_record.relname;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'customer_identities',
    'live_room_state',
    'live_session_history',
    'live_messages',
    'live_reactions',
    'live_claims',
    'business_announcements',
    'business_settings',
    'live_session_overlays',
    'live_room_viewer_presence',
    'business_follows',
    'live_customer_moderation',
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'push_notification_runs',
    'push_notification_deliveries',
    'database_cleanup_runs'
  )
order by tablename, policyname;

-- 6. Full table-grant matrix. anon/authenticated should have no privileges.
-- service_role should have only the grants required by the backend stores.
select
  role_name,
  table_name,
  case
    when to_regclass(format('public.%I', table_name)) is null then false
    else has_table_privilege(role_name, format('public.%I', table_name), 'SELECT')
  end
    as can_select,
  case
    when to_regclass(format('public.%I', table_name)) is null then false
    else has_table_privilege(role_name, format('public.%I', table_name), 'INSERT')
  end
    as can_insert,
  case
    when to_regclass(format('public.%I', table_name)) is null then false
    else has_table_privilege(role_name, format('public.%I', table_name), 'UPDATE')
  end
    as can_update,
  case
    when to_regclass(format('public.%I', table_name)) is null then false
    else has_table_privilege(role_name, format('public.%I', table_name), 'DELETE')
  end
    as can_delete,
  case
    when to_regclass(format('public.%I', table_name)) is null then false
    else has_table_privilege(role_name, format('public.%I', table_name), 'TRUNCATE')
  end
    as can_truncate,
  case
    when to_regclass(format('public.%I', table_name)) is null then false
    else has_table_privilege(role_name, format('public.%I', table_name), 'REFERENCES')
  end
    as can_reference,
  case
    when to_regclass(format('public.%I', table_name)) is null then false
    else has_table_privilege(role_name, format('public.%I', table_name), 'TRIGGER')
  end
    as can_trigger
from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
cross join (values
  ('customer_identities'),
  ('live_room_state'),
  ('live_session_history'),
  ('live_messages'),
  ('live_reactions'),
  ('live_claims'),
  ('business_announcements'),
  ('business_settings'),
  ('live_session_overlays'),
  ('live_room_viewer_presence'),
  ('business_follows'),
  ('live_customer_moderation'),
  ('audit_logs'),
  ('live_claim_status_history'),
  ('live_data_retention_settings'),
  ('push_subscriptions'),
  ('push_session_notifications'),
  ('push_notification_runs'),
  ('push_notification_deliveries'),
  ('database_cleanup_runs')
) as tables(table_name)
order by role_name, table_name;

select rolname, rolbypassrls
from pg_roles
where rolname in ('anon', 'authenticated', 'service_role')
order by rolname;

select
  has_schema_privilege('anon', 'public', 'USAGE') as anon_can_use,
  has_schema_privilege('anon', 'public', 'CREATE') as anon_can_create,
  has_schema_privilege('authenticated', 'public', 'USAGE')
    as authenticated_can_use,
  has_schema_privilege('authenticated', 'public', 'CREATE')
    as authenticated_can_create,
  has_schema_privilege('service_role', 'public', 'USAGE')
    as service_role_can_use,
  has_schema_privilege('service_role', 'public', 'CREATE')
    as service_role_can_create;

-- 7. Expected RPCs: SECURITY DEFINER status, search_path, and execute grants.
with expected_rpcs(proname) as (
  values
    ('set_live_room_youtube'),
    ('set_live_room_youtube_verification'),
    ('set_live_room_youtube_status'),
    ('clear_live_room_youtube'),
    ('set_live_room_session'),
    ('create_live_message'),
    ('create_live_reaction'),
    ('remove_live_message'),
    ('update_live_claim'),
    ('save_live_announcement'),
    ('save_business_announcement'),
    ('delete_live_announcement'),
    ('save_business_settings'),
    ('save_business_settings_with_payment_instructions'),
    ('save_live_session_overlay'),
    ('set_live_session_pinned_text'),
    ('set_live_customer_moderation'),
    ('heartbeat_live_room_viewer'),
    ('leave_live_room_viewer'),
    ('get_live_room_viewer_count'),
    ('get_live_room_viewers'),
    ('get_daavi_follow_state'),
    ('set_daavi_customer_follow'),
    ('record_live_room_audit'),
    ('page_live_messages'),
    ('record_dashboard_auth_event'),
    ('set_live_data_retention_settings'),
    ('preview_live_data_cleanup'),
    ('run_live_data_cleanup'),
    ('get_daavi_database_overview'),
    ('get_daavi_database_diagnostics'),
    ('get_push_notification_delivery_summary'),
    ('enqueue_push_notification_run'),
    ('claim_push_notification_deliveries'),
    ('complete_push_notification_delivery'),
    ('capture_live_claim_status_history'),
    ('deactivate_live_session_overlays'),
    ('enqueue_push_notification_run_on_session_start')
)
select
  expected_rpcs.proname as expected_name,
  procedure_record.oid::regprocedure as function_signature,
  pg_get_userbyid(procedure_record.proowner) as function_owner,
  procedure_record.prosecdef as security_definer,
  procedure_record.proconfig as function_settings,
  procedure_record.proacl as access_control_list,
  has_function_privilege('anon', procedure_record.oid, 'EXECUTE')
    as anon_can_execute,
  has_function_privilege('authenticated', procedure_record.oid, 'EXECUTE')
    as authenticated_can_execute,
  has_function_privilege('service_role', procedure_record.oid, 'EXECUTE')
    as service_role_can_execute
from expected_rpcs
left join pg_namespace as namespace_record
  on namespace_record.nspname = 'public'
left join pg_proc as procedure_record
  on procedure_record.pronamespace = namespace_record.oid
 and procedure_record.proname = expected_rpcs.proname
order by expected_rpcs.proname, procedure_record.oid::regprocedure::text;

-- Full public-schema function inventory, including functions outside this app.
select
  procedure_record.oid::regprocedure as function_signature,
  pg_get_userbyid(procedure_record.proowner) as function_owner,
  procedure_record.prokind,
  procedure_record.prosecdef as security_definer,
  procedure_record.proconfig as function_settings,
  procedure_record.proacl as access_control_list
from pg_proc as procedure_record
join pg_namespace as namespace_record
  on namespace_record.oid = procedure_record.pronamespace
where namespace_record.nspname = 'public'
order by procedure_record.oid::regprocedure::text;

-- Inspect the complete definitions, owners, search_path, and ACLs for the
-- security-critical YouTube functions without executing them.
select
  procedure_record.oid::regprocedure as function_signature,
  pg_get_userbyid(procedure_record.proowner) as function_owner,
  procedure_record.prosecdef as security_definer,
  procedure_record.proconfig as function_settings,
  procedure_record.proacl as access_control_list,
  pg_get_functiondef(procedure_record.oid) as function_definition
from pg_proc as procedure_record
join pg_namespace as namespace_record
  on namespace_record.oid = procedure_record.pronamespace
where namespace_record.nspname = 'public'
  and procedure_record.proname in (
    'set_live_room_youtube',
    'set_live_room_youtube_status',
    'clear_live_room_youtube'
  )
order by procedure_record.oid::regprocedure::text;

-- 8. Non-internal triggers on public application tables.
select
  table_record.relname as table_name,
  trigger_record.tgname as trigger_name,
  pg_get_triggerdef(trigger_record.oid) as definition,
  trigger_record.tgenabled as enabled
from pg_trigger as trigger_record
join pg_class as table_record
  on table_record.oid = trigger_record.tgrelid
join pg_namespace as namespace_record
  on namespace_record.oid = table_record.relnamespace
where namespace_record.nspname = 'public'
  and not trigger_record.tgisinternal
order by table_record.relname, trigger_record.tgname;

-- 9. Aggregate integrity checks. Run only after confirming the referenced
-- objects exist. These may scan application tables; prefer low traffic or a
-- read replica for large production datasets. They return counts, not content.
select
  singleton,
  comments_after_session_days,
  reactions_after_session_days,
  resolved_claims_after_update_days,
  expired_push_after_days,
  push_notification_markers_after_session_days,
  updated_at,
  updated_by_role
from public.live_data_retention_settings;

select
  count(*) as room_state_rows,
  count(*) filter (where session_status = 'live') as live_room_rows,
  count(*) filter (
    where session_status = 'live'
      and (
        session_id is null
        or session_video_id is null
        or session_started_at is null
        or session_ended_at is not null
      )
  ) as malformed_live_room_rows,
  (
    select count(*)
    from public.live_session_history
    where ended_at is null
  ) as active_history_sessions
from public.live_room_state;

select
  'orphan_live_room_state_session' as check_name,
  count(*)::bigint as issue_count
from public.live_room_state as room
left join public.live_session_history as session
  on session.id = room.session_id
where room.session_id is not null
  and session.id is null
union all
select
  'orphan_live_messages_session',
  count(*)::bigint
from public.live_messages as message
left join public.live_session_history as session
  on session.id = message.session_id
where session.id is null
union all
select
  'orphan_live_messages_customer',
  count(*)::bigint
from public.live_messages as message
left join public.customer_identities as customer
  on customer.id = message.customer_id
where message.customer_id is not null
  and customer.id is null
union all
select
  'orphan_live_reactions_session',
  count(*)::bigint
from public.live_reactions as reaction
left join public.live_session_history as session
  on session.id = reaction.session_id
where session.id is null
union all
select
  'orphan_live_reactions_customer',
  count(*)::bigint
from public.live_reactions as reaction
left join public.customer_identities as customer
  on customer.id = reaction.customer_id
where reaction.customer_id is not null
  and customer.id is null
union all
select
  'orphan_live_claims_message',
  count(*)::bigint
from public.live_claims as claim
left join public.live_messages as message
  on message.id = claim.message_id
where message.id is null
union all
select
  'live_claims_message_session_mismatch',
  count(*)::bigint
from public.live_claims as claim
join public.live_messages as message
  on message.id = claim.message_id
where message.session_id <> claim.session_id
union all
select
  'invalid_live_session_timestamp_order',
  count(*)::bigint
from public.live_session_history
where ended_at is not null
  and ended_at < started_at
union all
select
  'orphan_live_claims_session',
  count(*)::bigint
from public.live_claims as claim
left join public.live_session_history as session
  on session.id = claim.session_id
where session.id is null
union all
select
  'orphan_live_claims_customer',
  count(*)::bigint
from public.live_claims as claim
left join public.customer_identities as customer
  on customer.id = claim.customer_id
where claim.customer_id is not null
  and customer.id is null
union all
select
  'orphan_live_claim_status_history',
  count(*)::bigint
from public.live_claim_status_history as history
left join public.live_claims as claim
  on claim.id = history.claim_id
where claim.id is null
union all
select
  'orphan_live_viewer_presence_session',
  count(*)::bigint
from public.live_room_viewer_presence as presence
left join public.live_session_history as session
  on session.id = presence.session_id
where session.id is null
union all
select
  'orphan_live_viewer_presence_customer',
  count(*)::bigint
from public.live_room_viewer_presence as presence
left join public.customer_identities as customer
  on customer.id = presence.customer_id
where customer.id is null
union all
select
  'orphan_business_follows_customer',
  count(*)::bigint
from public.business_follows as follow
left join public.customer_identities as customer
  on customer.id = follow.customer_id
where customer.id is null
union all
select
  'orphan_live_session_overlays',
  count(*)::bigint
from public.live_session_overlays as overlay
left join public.live_session_history as session
  on session.id = overlay.session_id
where session.id is null
union all
select
  'orphan_push_subscription_customer',
  count(*)::bigint
from public.push_subscriptions as subscription
left join public.customer_identities as customer
  on customer.id = subscription.customer_id
where subscription.customer_id is not null
  and customer.id is null
union all
select
  'orphan_push_session_notification_session',
  count(*)::bigint
from public.push_session_notifications as notification
left join public.live_session_history as session
  on session.id = notification.session_id
where session.id is null
union all
select
  'orphan_push_notification_run',
  count(*)::bigint
from public.push_notification_runs as run
left join public.push_session_notifications as notification
  on notification.session_id = run.session_id
where notification.session_id is null
union all
select
  'orphan_push_notification_delivery_run',
  count(*)::bigint
from public.push_notification_deliveries as delivery
left join public.push_notification_runs as run
  on run.session_id = delivery.session_id
where run.session_id is null
union all
select
  'orphan_push_notification_delivery_subscription',
  count(*)::bigint
from public.push_notification_deliveries as delivery
left join public.push_subscriptions as subscription
  on subscription.id = delivery.subscription_id
where delivery.subscription_id is not null
  and subscription.id is null
order by check_name;

select
  'duplicate_customer_device_hash' as check_name,
  count(*)::bigint as duplicate_groups
from (
  select device_token_hash
  from public.customer_identities
  group by device_token_hash
  having count(*) > 1
) as duplicates
union all
select
  'duplicate_push_subscription_endpoint_hash',
  count(*)::bigint
from (
  select endpoint_sha256
  from public.push_subscriptions
  group by endpoint_sha256
  having count(*) > 1
) as duplicates
union all
select
  'duplicate_business_follow_customer_key',
  count(*)::bigint
from (
  select customer_id, business_key
  from public.business_follows
  group by customer_id, business_key
  having count(*) > 1
) as duplicates
union all
select
  'duplicate_viewer_presence_session_customer_client',
  count(*)::bigint
from (
  select session_id, customer_id, client_id
  from public.live_room_viewer_presence
  group by session_id, customer_id, client_id
  having count(*) > 1
) as duplicates
union all
select
  'duplicate_claim_message',
  count(*)::bigint
from (
  select message_id
  from public.live_claims
  group by message_id
  having count(*) > 1
) as duplicates
union all
select
  'duplicate_push_delivery_session_endpoint',
  count(*)::bigint
from (
  select session_id, endpoint_sha256
  from public.push_notification_deliveries
  group by session_id, endpoint_sha256
  having count(*) > 1
) as duplicates
union all
select
  'duplicate_active_history_sessions',
  greatest(count(*) - 1, 0)::bigint
from public.live_session_history
where ended_at is null
union all
select
  'active_claim_status_history_mismatch',
  count(*)::bigint
from public.live_claims as claim
join (
  select distinct on (claim_id)
    claim_id,
    to_status
  from public.live_claim_status_history
  order by claim_id, changed_at desc, id desc
) as latest_history
  on latest_history.claim_id = claim.id
where latest_history.to_status <> claim.status
union all
select
  'expired_viewer_presence_rows',
  count(*)::bigint
from public.live_room_viewer_presence
where last_seen_at < now() - interval '45 seconds'
union all
select
  'invalid_reaction_types',
  count(*)::bigint
from public.live_reactions
where emoji not in ('❤️', '👏', '🔥', '😍', '🌹')
union all
select
  'invalid_claim_statuses',
  count(*)::bigint
from public.live_claims
where status not in ('new', 'noted', 'labelled', 'completed', 'cancelled')
union all
select
  'invalid_claim_status_history',
  count(*)::bigint
from public.live_claim_status_history
where to_status not in ('new', 'noted', 'labelled', 'completed', 'cancelled')
   or (
     from_status is not null
     and from_status not in (
       'new', 'noted', 'labelled', 'completed', 'cancelled'
     )
   )
union all
select
  'expired_active_session_overlays',
  count(*)::bigint
from public.live_session_overlays
where is_active
  and expires_at is not null
  and expires_at <= now()
order by check_name;

-- These checks only inspect rows. Do not execute run_live_data_cleanup here.

-- 10. Migration ledger discovery. If this is non-NULL and migrations were
-- applied with Supabase CLI, run the following separately:
-- select version, name from supabase_migrations.schema_migrations
-- where version in (
--   '20261130010209', '20261130012200', '20261130015000',
--   '20261130020000', '20261130023000', '20261130024000',
--   '20261130225500', '20261130231000', '20261201000000',
--   '20261201090000', '20261202120000', '20261202130000'
-- )
-- order by version;
select to_regclass('supabase_migrations.schema_migrations') as migration_ledger;
