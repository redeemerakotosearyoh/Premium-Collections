begin;

alter table public.live_claims
  add column if not exists updated_by_identity text;

create table if not exists public.live_claim_status_history (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.live_claims(id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_role text not null,
  actor_identity text not null,
  changed_at timestamptz not null default now(),
  constraint live_claim_status_history_from_status_check
    check (from_status is null or from_status in ('new','noted','labelled','completed','cancelled')),
  constraint live_claim_status_history_to_status_check
    check (to_status in ('new','noted','labelled','completed','cancelled')),
  constraint live_claim_status_history_actor_role_check
    check (actor_role in ('customer','business-owner','developer','system')),
  constraint live_claim_status_history_actor_identity_check
    check (char_length(btrim(actor_identity)) between 1 and 120)
);

create index if not exists live_claim_status_history_claim_changed_idx
  on public.live_claim_status_history (claim_id, changed_at desc, id desc);

create or replace function public.capture_live_claim_status_history()
returns trigger language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.live_claim_status_history
      (claim_id, from_status, to_status, actor_role, actor_identity, changed_at)
    values (
      new.id, null, new.status, new.updated_by,
      coalesce(nullif(btrim(new.updated_by_identity), ''),
               new.customer_id::text, new.updated_by),
      new.updated_at
    );
  elsif old.status is distinct from new.status then
    insert into public.live_claim_status_history
      (claim_id, from_status, to_status, actor_role, actor_identity, changed_at)
    values (
      new.id, old.status, new.status, new.updated_by,
      coalesce(nullif(btrim(new.updated_by_identity), ''),
               new.customer_id::text, new.updated_by),
      new.updated_at
    );
  end if;
  return new;
end;
$$;

drop trigger if exists live_claim_status_history_write on public.live_claims;
create trigger live_claim_status_history_write
after insert or update of status on public.live_claims
for each row execute function public.capture_live_claim_status_history();

insert into public.live_claim_status_history
  (claim_id, from_status, to_status, actor_role, actor_identity, changed_at)
select
  claim.id, null, claim.status, claim.updated_by,
  coalesce(nullif(btrim(claim.updated_by_identity), ''),
           claim.customer_id::text, claim.updated_by),
  claim.updated_at
from public.live_claims claim
where not exists (
  select 1 from public.live_claim_status_history history
  where history.claim_id = claim.id
);

create or replace function public.record_dashboard_auth_event(
  p_event_type text,
  p_subject_role text,
  p_actor_identity text default null,
  p_failure_code text default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_actor_role text;
  v_actor_identity text;
  v_record public.audit_logs%rowtype;
begin
  if p_event_type not in ('login.succeeded', 'login.failed')
    or p_subject_role not in ('business-owner', 'developer') then
    raise exception 'Invalid dashboard authentication event';
  end if;
  if p_event_type = 'login.succeeded' then
    if p_actor_identity is null
      or char_length(btrim(p_actor_identity)) not between 1 and 120
      or p_actor_identity ~ '[[:cntrl:]]'
      or p_failure_code is not null then
      raise exception 'Invalid successful login event';
    end if;
    v_actor_role := p_subject_role;
    v_actor_identity := btrim(p_actor_identity);
  else
    if p_actor_identity is not null
      or p_failure_code not in ('invalid_credentials', 'not_configured') then
      raise exception 'Invalid failed login event';
    end if;
    v_actor_role := 'system';
    v_actor_identity := 'dashboard-auth';
  end if;
  insert into public.audit_logs
    (actor_role, actor_identity, action, resource_type, details)
  values (
    v_actor_role, v_actor_identity, 'auth.' || p_event_type,
    'dashboard-auth',
    pg_catalog.jsonb_build_object(
      'dashboardRole', p_subject_role, 'failureCode', p_failure_code
    )
  ) returning * into v_record;
  return pg_catalog.jsonb_build_object(
    'id', v_record.id,
    'action', v_record.action,
    'createdAt', v_record.created_at
  );
end;
$$;

create table if not exists public.live_data_retention_settings (
  singleton boolean primary key default true check (singleton),
  comments_after_session_days integer not null default 30
    check (comments_after_session_days between 1 and 3650),
  reactions_after_session_days integer not null default 1
    check (reactions_after_session_days between 1 and 3650),
  resolved_claims_after_update_days integer not null default 30
    check (resolved_claims_after_update_days between 1 and 3650),
  expired_push_after_days integer not null default 30
    check (expired_push_after_days between 1 and 3650),
  push_notification_markers_after_session_days integer not null default 30
    check (push_notification_markers_after_session_days between 1 and 3650),
  updated_at timestamptz not null default now(),
  updated_by_role text not null default 'system',
  updated_by_identity text not null default 'initial-configuration'
);

insert into public.live_data_retention_settings (singleton)
values (true) on conflict (singleton) do nothing;

create table if not exists public.database_cleanup_runs (
  id uuid primary key default gen_random_uuid(),
  actor_role text not null,
  actor_identity text not null,
  status text not null,
  deleted_counts jsonb not null default '{}'::jsonb,
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint database_cleanup_runs_actor_role_check
    check (actor_role in ('developer', 'system')),
  constraint database_cleanup_runs_actor_identity_check
    check (char_length(btrim(actor_identity)) between 1 and 120),
  constraint database_cleanup_runs_status_check
    check (status in ('running', 'succeeded', 'failed')),
  constraint database_cleanup_runs_deleted_counts_check
    check (pg_catalog.jsonb_typeof(deleted_counts) = 'object')
);

create index if not exists database_cleanup_runs_started_idx
  on public.database_cleanup_runs (started_at desc);

create or replace function public.set_live_data_retention_settings(
  p_comments_after_session_days integer,
  p_reactions_after_session_days integer,
  p_resolved_claims_after_update_days integer,
  p_expired_push_after_days integer,
  p_push_notification_markers_after_session_days integer,
  p_actor_role text,
  p_actor_identity text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_settings public.live_data_retention_settings%rowtype;
begin
  if p_actor_role is distinct from 'developer'
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_comments_after_session_days not between 1 and 3650
    or p_reactions_after_session_days not between 1 and 3650
    or p_resolved_claims_after_update_days not between 1 and 3650
    or p_expired_push_after_days not between 1 and 3650
    or p_push_notification_markers_after_session_days not between 1 and 3650
  then
    raise exception 'Invalid retention settings or actor';
  end if;
  update public.live_data_retention_settings
  set comments_after_session_days = p_comments_after_session_days,
      reactions_after_session_days = p_reactions_after_session_days,
      resolved_claims_after_update_days = p_resolved_claims_after_update_days,
      expired_push_after_days = p_expired_push_after_days,
      push_notification_markers_after_session_days =
        p_push_notification_markers_after_session_days,
      updated_at = now(),
      updated_by_role = p_actor_role,
      updated_by_identity = btrim(p_actor_identity)
  where singleton
  returning * into v_settings;
  if not found then
    raise exception 'Retention settings are not initialized';
  end if;
  insert into public.audit_logs
    (actor_role, actor_identity, action, resource_type, details)
  values (
    p_actor_role, btrim(p_actor_identity),
    'data-retention.updated', 'data-retention-settings',
    pg_catalog.jsonb_build_object(
      'commentsAfterSessionDays', v_settings.comments_after_session_days,
      'reactionsAfterSessionDays', v_settings.reactions_after_session_days,
      'resolvedClaimsAfterUpdateDays', v_settings.resolved_claims_after_update_days,
      'expiredPushAfterDays', v_settings.expired_push_after_days,
      'pushNotificationMarkersAfterSessionDays',
        v_settings.push_notification_markers_after_session_days
    )
  );
  return pg_catalog.jsonb_build_object(
    'commentsAfterSessionDays', v_settings.comments_after_session_days,
    'reactionsAfterSessionDays', v_settings.reactions_after_session_days,
    'resolvedClaimsAfterUpdateDays', v_settings.resolved_claims_after_update_days,
    'expiredPushAfterDays', v_settings.expired_push_after_days,
    'pushNotificationMarkersAfterSessionDays',
      v_settings.push_notification_markers_after_session_days,
    'updatedAt', v_settings.updated_at,
    'updatedByRole', v_settings.updated_by_role,
    'updatedByIdentity', v_settings.updated_by_identity
  );
end;
$$;

create or replace function public.preview_live_data_cleanup()
returns jsonb language sql stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select pg_catalog.jsonb_build_object(
    'comments', (
      select count(*) from public.live_messages message
      join public.live_session_history session on session.id = message.session_id
      cross join public.live_data_retention_settings retention
      where session.ended_at is not null
        and session.ended_at <= now()
          - pg_catalog.make_interval(days => retention.comments_after_session_days)
        and not exists (
          select 1 from public.live_room_state room
          where room.session_id = session.id and room.session_status = 'live'
        )
    ),
    'reactions', (
      select count(*) from public.live_reactions reaction
      join public.live_session_history session on session.id = reaction.session_id
      cross join public.live_data_retention_settings retention
      where session.ended_at is not null
        and session.ended_at <= now()
          - pg_catalog.make_interval(days => retention.reactions_after_session_days)
        and not exists (
          select 1 from public.live_room_state room
          where room.session_id = session.id and room.session_status = 'live'
        )
    ),
    'resolvedClaims', (
      select count(*) from public.live_claims claim
      join public.live_session_history session on session.id = claim.session_id
      cross join public.live_data_retention_settings retention
      where claim.status in ('completed','cancelled')
        and session.ended_at is not null
        and claim.updated_at <= now()
          - pg_catalog.make_interval(days => retention.resolved_claims_after_update_days)
        and not exists (
          select 1 from public.live_room_state room
          where room.session_id = session.id and room.session_status = 'live'
        )
    ),
    'expiredPushSubscriptions', (
      select count(*) from public.push_subscriptions subscription
      cross join public.live_data_retention_settings retention
      where subscription.expired_at is not null
        and subscription.expired_at <= now()
          - pg_catalog.make_interval(days => retention.expired_push_after_days)
    ),
    'pushNotificationMarkers', (
      select count(*) from public.push_session_notifications notification
      join public.live_session_history session on session.id = notification.session_id
      cross join public.live_data_retention_settings retention
      where session.ended_at is not null
        and session.ended_at <= now()
          - pg_catalog.make_interval(
              days => retention.push_notification_markers_after_session_days
            )
        and not exists (
          select 1 from public.live_room_state room
          where room.session_id = session.id and room.session_status = 'live'
        )
    )
  );
$$;

create or replace function public.run_live_data_cleanup(
  p_actor_role text,
  p_actor_identity text,
  p_confirm boolean
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_run_id uuid;
  v_comments bigint := 0;
  v_reactions bigint := 0;
  v_claims bigint := 0;
  v_push bigint := 0;
  v_markers bigint := 0;
  v_error text;
  v_counts jsonb;
begin
  if p_confirm is distinct from true
    or p_actor_role is distinct from 'developer'
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Explicit confirmation and a valid cleanup actor are required';
  end if;
  insert into public.database_cleanup_runs (actor_role, actor_identity, status)
  values (p_actor_role, btrim(p_actor_identity), 'running')
  returning id into v_run_id;
  begin
    delete from public.live_messages message
    using public.live_session_history session,
          public.live_data_retention_settings retention
    where session.id = message.session_id
      and session.ended_at is not null
      and session.ended_at <= now() - pg_catalog.make_interval(days => retention.comments_after_session_days)
      and not exists (select 1 from public.live_room_state room
                      where room.session_id = session.id and room.session_status = 'live');
    get diagnostics v_comments = row_count;

    delete from public.live_reactions reaction
    using public.live_session_history session,
          public.live_data_retention_settings retention
    where session.id = reaction.session_id
      and session.ended_at is not null
      and session.ended_at <= now() - pg_catalog.make_interval(days => retention.reactions_after_session_days)
      and not exists (select 1 from public.live_room_state room
                      where room.session_id = session.id and room.session_status = 'live');
    get diagnostics v_reactions = row_count;

    delete from public.live_claims claim
    using public.live_session_history session,
          public.live_data_retention_settings retention
    where session.id = claim.session_id
      and claim.status in ('completed','cancelled')
      and session.ended_at is not null
      and claim.updated_at <= now() - pg_catalog.make_interval(days => retention.resolved_claims_after_update_days)
      and not exists (select 1 from public.live_room_state room
                      where room.session_id = session.id and room.session_status = 'live');
    get diagnostics v_claims = row_count;

    delete from public.push_subscriptions subscription
    using public.live_data_retention_settings retention
    where subscription.expired_at is not null
      and subscription.expired_at <= now() - pg_catalog.make_interval(days => retention.expired_push_after_days);
    get diagnostics v_push = row_count;

    delete from public.push_session_notifications notification
    using public.live_session_history session,
          public.live_data_retention_settings retention
    where session.id = notification.session_id
      and session.ended_at is not null
      and session.ended_at <= now() - pg_catalog.make_interval(days => retention.push_notification_markers_after_session_days)
      and not exists (select 1 from public.live_room_state room
                      where room.session_id = session.id and room.session_status = 'live');
    get diagnostics v_markers = row_count;

    v_counts := pg_catalog.jsonb_build_object(
      'comments', v_comments,
      'reactions', v_reactions,
      'resolvedClaims', v_claims,
      'expiredPushSubscriptions', v_push,
      'pushNotificationMarkers', v_markers
    );
    update public.database_cleanup_runs
    set status = 'succeeded', deleted_counts = v_counts, finished_at = now()
    where id = v_run_id;
    insert into public.audit_logs
      (actor_role, actor_identity, action, resource_type, resource_id, details)
    values (
      p_actor_role, btrim(p_actor_identity),
      'data-cleanup.completed', 'database', v_run_id::text, v_counts
    );
    return pg_catalog.jsonb_build_object(
      'ok', true, 'runId', v_run_id, 'deletedCounts', v_counts
    );
  exception when others then
    get stacked diagnostics v_error = returned_sqlstate;
    update public.database_cleanup_runs
    set status = 'failed', error_code = v_error,
        deleted_counts = '{}'::jsonb, finished_at = now()
    where id = v_run_id;
    return pg_catalog.jsonb_build_object(
      'ok', false, 'runId', v_run_id, 'errorCode', v_error
    );
  end;
end;
$$;

create or replace function public.get_daavi_database_overview()
returns jsonb language sql stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select pg_catalog.jsonb_build_object(
    'checkedAt', now(),
    'databaseBytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'recordCounts', pg_catalog.jsonb_build_object(
      'customerIdentities', (select count(*) from public.customer_identities),
      'liveRoomState', (select count(*) from public.live_room_state),
      'liveSessions', (select count(*) from public.live_session_history),
      'comments', (select count(*) from public.live_messages),
      'reactions', (select count(*) from public.live_reactions),
      'claims', (select count(*) from public.live_claims),
      'claimStatusHistory', (select count(*) from public.live_claim_status_history),
      'announcements', (select count(*) from public.business_announcements),
      'auditLogs', (select count(*) from public.audit_logs),
      'pushSubscriptions', (select count(*) from public.push_subscriptions),
      'cleanupRuns', (select count(*) from public.database_cleanup_runs)
    )
  );
$$;

create or replace function public.get_daavi_database_diagnostics()
returns jsonb language sql stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select pg_catalog.jsonb_build_object(
    'checkedAt', now(),
    'tables', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'table', stats.relname,
          'sequentialScans', stats.seq_scan,
          'indexScans', stats.idx_scan,
          'estimatedLiveRows', stats.n_live_tup,
          'estimatedDeadRows', stats.n_dead_tup,
          'lastVacuum', stats.last_vacuum,
          'lastAutovacuum', stats.last_autovacuum,
          'lastAnalyze', stats.last_analyze,
          'lastAutoanalyze', stats.last_autoanalyze
        ) order by stats.relname
      )
      from pg_catalog.pg_stat_user_tables stats
      where stats.schemaname = 'public'
        and stats.relname in (
          'customer_identities','live_room_state','live_session_history',
          'live_messages','live_reactions','live_claims',
          'business_announcements','business_settings','audit_logs',
          'live_claim_status_history','live_data_retention_settings',
          'push_subscriptions','push_session_notifications','database_cleanup_runs'
        )
    ), '[]'::jsonb)
  );
$$;

alter table public.live_claim_status_history enable row level security;
alter table public.live_data_retention_settings enable row level security;
alter table public.database_cleanup_runs enable row level security;

revoke all on table
  public.live_claim_status_history,
  public.live_data_retention_settings,
  public.database_cleanup_runs
from public, anon, authenticated;

grant select, insert, update on table
  public.live_claim_status_history,
  public.live_data_retention_settings,
  public.database_cleanup_runs
to service_role;

revoke all on function public.capture_live_claim_status_history()
  from public, anon, authenticated;
revoke all on function public.record_dashboard_auth_event(text,text,text,text)
  from public, anon, authenticated;
revoke all on function public.set_live_data_retention_settings(integer,integer,integer,integer,integer,text,text)
  from public, anon, authenticated;
revoke all on function public.preview_live_data_cleanup()
  from public, anon, authenticated;
revoke all on function public.run_live_data_cleanup(text,text,boolean)
  from public, anon, authenticated;
revoke all on function public.get_daavi_database_overview()
  from public, anon, authenticated;
revoke all on function public.get_daavi_database_diagnostics()
  from public, anon, authenticated;

grant execute on function public.capture_live_claim_status_history()
  to service_role;
grant execute on function public.record_dashboard_auth_event(text,text,text,text)
  to service_role;
grant execute on function public.set_live_data_retention_settings(integer,integer,integer,integer,integer,text,text)
  to service_role;
grant execute on function public.preview_live_data_cleanup()
  to service_role;
grant execute on function public.run_live_data_cleanup(text,text,boolean)
  to service_role;
grant execute on function public.get_daavi_database_overview()
  to service_role;
grant execute on function public.get_daavi_database_diagnostics()
  to service_role;

commit;
