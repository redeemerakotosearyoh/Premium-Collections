-- SUPERSEDED. Do not use this incomplete verification draft.
-- Use phase-2-verification-final.sql after the approved migration scripts.

-- 1. Expected tables.
select
  table_name,
  to_regclass(format('public.%I', table_name)) is not null as exists
from (values
  ('customer_identities'),
  ('live_room_state'),
  ('live_session_history'),
  ('live_messages'),
  ('live_reactions'),
  ('live_claims'),
  ('business_announcements'),
  ('business_settings'),
  ('audit_logs'),
  ('live_claim_status_history'),
  ('live_data_retention_settings'),
  ('push_subscriptions'),
  ('push_session_notifications'),
  ('database_cleanup_runs')
) as expected(table_name)
order by table_name;

-- 2. Required columns for operational reads/writes.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and (table_name, column_name) in (
    ('customer_identities', 'device_token_hash'),
    ('customer_identities', 'tiktok_name'),
    ('live_room_state', 'session_id'),
    ('live_room_state', 'youtube_video_id'),
    ('live_session_history', 'ended_at'),
    ('live_messages', 'session_id'),
    ('live_messages', 'created_at'),
    ('live_claims', 'status'),
    ('live_claims', 'message_id'),
    ('live_claim_status_history', 'actor_identity'),
    ('business_announcements', 'is_pinned'),
    ('business_settings', 'mobile_money_number'),
    ('audit_logs', 'actor_identity'),
    ('push_subscriptions', 'endpoint_sha256'),
    ('push_subscriptions', 'encrypted_subscription'),
    ('live_data_retention_settings', 'comments_after_session_days'),
    ('database_cleanup_runs', 'deleted_counts')
  )
order by table_name, column_name;

-- 3. Foreign keys and deletion behavior.
select
  constraint_record.conrelid::regclass as table_name,
  constraint_record.conname as constraint_name,
  pg_get_constraintdef(constraint_record.oid) as definition
from pg_constraint as constraint_record
where constraint_record.contype = 'f'
  and constraint_record.connamespace = 'public'::regnamespace
order by table_name::text, constraint_name;

-- 4. Indexes used for chronological comments, claims, identities, cleanup.
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in (
    'customer_identities',
    'live_messages',
    'live_claims',
    'live_claim_status_history',
    'live_reactions',
    'live_session_history',
    'business_announcements',
    'audit_logs',
    'push_subscriptions',
    'database_cleanup_runs'
  )
order by tablename, indexname;

-- 5. RLS status and policies. No public policies are expected: Express is the
-- only application entry point and uses server-side service_role credentials.
select
  class_record.relname as table_name,
  class_record.relrowsecurity as rls_enabled,
  class_record.relforcerowsecurity as rls_forced
from pg_class as class_record
join pg_namespace as namespace_record
  on namespace_record.oid = class_record.relnamespace
where namespace_record.nspname = 'public'
  and class_record.relkind = 'r'
order by class_record.relname;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- 6. Table privileges: anon/authenticated should not read customer/admin data.
select
  role_name,
  has_table_privilege(role_name, 'public.customer_identities', 'SELECT') as can_read_customers,
  has_table_privilege(role_name, 'public.live_claims', 'SELECT') as can_read_claims,
  has_table_privilege(role_name, 'public.audit_logs', 'SELECT') as can_read_audit
from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name);

-- 7. RPC existence and execute grants.
select
  procedure_record.oid::regprocedure as function_signature,
  has_function_privilege('anon', procedure_record.oid, 'EXECUTE') as anon_can_execute,
  has_function_privilege('authenticated', procedure_record.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('service_role', procedure_record.oid, 'EXECUTE') as service_role_can_execute
from pg_proc as procedure_record
join pg_namespace as namespace_record
  on namespace_record.oid = procedure_record.pronamespace
where namespace_record.nspname = 'public'
  and procedure_record.proname in (
    'set_live_room_youtube',
    'set_live_room_session',
    'create_live_message',
    'create_live_reaction',
    'remove_live_message',
    'update_live_claim',
    'save_live_announcement',
    'delete_live_announcement',
    'save_business_settings',
    'record_live_room_audit',
    'set_live_data_retention_settings',
    'preview_live_data_cleanup',
    'run_live_data_cleanup',
    'get_daavi_database_overview'
  )
order by function_signature::text;

-- 8. Retention safeguards and configured values.
select * from public.live_data_retention_settings;

select
  count(*) filter (where session_status = 'live') as live_sessions,
  count(*) filter (where session_status <> 'live') as non_live_sessions
from public.live_room_state;

select
  count(*) filter (where status not in ('completed', 'cancelled')) as unresolved_claims,
  count(*) filter (where status in ('completed', 'cancelled')) as resolved_or_cancelled_claims
from public.live_claims;

-- 9. Database size and record counts, only through the restricted function.
select public.get_daavi_database_overview();

-- 10. Migration history. Supabase CLI-managed deployments should record the
-- existing migration versions in this internal ledger. If this relation is
-- absent, verify table existence above and inspect how the migrations were run.
select version, name
from supabase_migrations.schema_migrations
where version in ('20261130010209', '20261130012200')
order by version;
