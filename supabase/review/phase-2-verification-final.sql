-- READ ONLY. Run only after all three migration scripts are approved and
-- applied. These queries inspect metadata and counts, not customer content.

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
  ('audit_logs'),
  ('live_claim_status_history'),
  ('live_data_retention_settings'),
  ('push_subscriptions'),
  ('push_session_notifications'),
  ('database_cleanup_runs')
) as expected(table_name)
order by expected.table_name;

-- 2. Full column inventory for those application tables.
select table_name, ordinal_position, column_name, data_type, is_nullable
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
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'database_cleanup_runs'
  )
order by table_name, ordinal_position;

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
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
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
    ('audit_logs', 'p', 1),
    ('live_claim_status_history', 'p', 1),
    ('live_data_retention_settings', 'p', 1),
    ('push_subscriptions', 'p', 1),
    ('push_session_notifications', 'p', 1),
    ('database_cleanup_runs', 'p', 1),
    ('customer_identities', 'u', 1),
    ('live_claims', 'u', 1),
    ('push_subscriptions', 'u', 1),
    ('live_room_state', 'f', 1),
    ('live_messages', 'f', 2),
    ('live_reactions', 'f', 2),
    ('live_claims', 'f', 3),
    ('live_claim_status_history', 'f', 1),
    ('push_subscriptions', 'f', 1),
    ('push_session_notifications', 'f', 1),
    ('customer_identities', 'c', 1),
    ('live_room_state', 'c', 1),
    ('live_session_history', 'c', 1),
    ('live_messages', 'c', 1),
    ('live_reactions', 'c', 1),
    ('live_claims', 'c', 1),
    ('business_announcements', 'c', 1),
    ('business_settings', 'c', 1),
    ('audit_logs', 'c', 1),
    ('live_claim_status_history', 'c', 1),
    ('live_data_retention_settings', 'c', 1),
    ('push_subscriptions', 'c', 1),
    ('database_cleanup_runs', 'c', 1)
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
    'audit_logs',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'database_cleanup_runs'
  )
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
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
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
    'audit_logs',
    'live_claim_status_history',
    'live_data_retention_settings',
    'push_subscriptions',
    'push_session_notifications',
    'database_cleanup_runs'
  )
order by tablename, policyname;

-- 6. Full table-grant matrix. anon/authenticated should have no privileges.
-- service_role should have only the grants required by the backend stores.
select
  role_name,
  table_name,
  has_table_privilege(role_name, format('public.%I', table_name), 'SELECT')
    as can_select,
  has_table_privilege(role_name, format('public.%I', table_name), 'INSERT')
    as can_insert,
  has_table_privilege(role_name, format('public.%I', table_name), 'UPDATE')
    as can_update,
  has_table_privilege(role_name, format('public.%I', table_name), 'DELETE')
    as can_delete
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
  ('audit_logs'),
  ('live_claim_status_history'),
  ('live_data_retention_settings'),
  ('push_subscriptions'),
  ('push_session_notifications'),
  ('database_cleanup_runs')
) as tables(table_name)
order by role_name, table_name;

select rolname, rolbypassrls
from pg_roles
where rolname in ('anon', 'authenticated', 'service_role')
order by rolname;

-- 7. RPC existence, SECURITY DEFINER status, search_path, and execute grants.
select
  procedure_record.oid::regprocedure as function_signature,
  procedure_record.prosecdef as security_definer,
  procedure_record.proconfig as function_settings,
  has_function_privilege('anon', procedure_record.oid, 'EXECUTE')
    as anon_can_execute,
  has_function_privilege('authenticated', procedure_record.oid, 'EXECUTE')
    as authenticated_can_execute,
  has_function_privilege('service_role', procedure_record.oid, 'EXECUTE')
    as service_role_can_execute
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
    'capture_live_claim_status_history',
    'page_live_messages',
    'record_dashboard_auth_event',
    'set_live_data_retention_settings',
    'preview_live_data_cleanup',
    'run_live_data_cleanup',
    'get_daavi_database_overview',
    'get_daavi_database_diagnostics'
  )
order by procedure_record.oid::regprocedure::text;

-- 8. Retention values and aggregate safeguards. These return counts only.
select * from public.live_data_retention_settings;

select
  count(*) filter (where session_status = 'live') as live_room_rows,
  count(*) filter (where session_status <> 'live') as offline_room_rows
from public.live_room_state;

select
  count(*) filter (where status not in ('completed', 'cancelled'))
    as unresolved_claims,
  count(*) filter (where status in ('completed', 'cancelled'))
    as resolved_or_cancelled_claims
from public.live_claims;

select public.preview_live_data_cleanup();
select public.get_daavi_database_overview();
select public.get_daavi_database_diagnostics();

-- 9. Migration ledger discovery. If this is non-NULL and migrations were
-- applied with Supabase CLI, run the following separately:
-- select version, name from supabase_migrations.schema_migrations
-- where version in ('20261130010209', '20261130012200')
-- order by version;
select to_regclass('supabase_migrations.schema_migrations') as migration_ledger;
