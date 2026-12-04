-- REVIEW ONLY: additive third script, not a Supabase CLI migration yet.
-- Do not run until explicitly approved.
-- Run only after:
--   1. supabase/migrations/20261130010209_customer_identities.sql
--   2. supabase/migrations/20261130012200_shared_live_operations.sql
-- This script does not reset tables or delete customer, session, comment,
-- announcement, settings, or audit data. Its cleanup function is dormant
-- until an authorized backend explicitly calls it with p_confirm = true.

begin;

-- Keep session history and its operational records from being removed by
-- accidental parent-row deletion. The application has no session-delete API.
alter table public.live_messages
  drop constraint if exists live_messages_session_id_fkey;
alter table public.live_messages
  add constraint live_messages_session_id_fkey
  foreign key (session_id)
  references public.live_session_history (id)
  on delete restrict;

alter table public.live_reactions
  drop constraint if exists live_reactions_session_id_fkey;
alter table public.live_reactions
  add constraint live_reactions_session_id_fkey
  foreign key (session_id)
  references public.live_session_history (id)
  on delete restrict;

alter table public.live_claims
  drop constraint if exists live_claims_session_id_fkey;
alter table public.live_claims
  add constraint live_claims_session_id_fkey
  foreign key (session_id)
  references public.live_session_history (id)
  on delete restrict;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.live_room_state'::regclass
      and conname = 'live_room_state_session_id_fkey'
  ) then
    alter table public.live_room_state
      add constraint live_room_state_session_id_fkey
      foreign key (session_id)
      references public.live_session_history (id)
      on delete restrict;
  end if;
end;
$$;

-- W claims survive comment retention; the claim history remains attached to
-- the claim and is removed only when a resolved/cancelled claim expires.
alter table public.live_claims
  alter column message_id drop not null;

alter table public.live_claims
  drop constraint if exists live_claims_message_id_fkey;

alter table public.live_claims
  add constraint live_claims_message_id_fkey
  foreign key (message_id)
  references public.live_messages (id)
  on delete set null;

alter table public.live_claims
  add column if not exists updated_by_identity text;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.customer_identities'::regclass
      and conname = 'customer_identities_device_token_hash_format_check'
  ) then
    alter table public.customer_identities
      add constraint customer_identities_device_token_hash_format_check
      check (device_token_hash ~ '^[0-9a-f]{64}$') not valid;
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.customer_identities'::regclass
      and conname = 'customer_identities_metadata_object_check'
  ) then
    alter table public.customer_identities
      add constraint customer_identities_metadata_object_check
      check (pg_catalog.jsonb_typeof(metadata) = 'object') not valid;
  end if;
end;
$$;

alter table public.customer_identities
  validate constraint customer_identities_device_token_hash_format_check;
alter table public.customer_identities
  validate constraint customer_identities_metadata_object_check;

-- The original (session_id, created_at DESC) index supports the cursor filter.
-- The UUID tie-breaker keeps ordering stable without adding a redundant index.

create index if not exists live_claims_created_at_idx
  on public.live_claims (created_at desc, id desc);

create index if not exists live_claims_status_updated_idx
  on public.live_claims (status, updated_at desc);

create table if not exists public.live_claim_status_history (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null
    references public.live_claims (id) on delete cascade,
  from_status text check (
    from_status is null
    or from_status in ('new', 'noted', 'labelled', 'completed', 'cancelled')
  ),
  to_status text not null check (
    to_status in ('new', 'noted', 'labelled', 'completed', 'cancelled')
  ),
  actor_role text not null check (
    actor_role in ('customer', 'business-owner', 'developer', 'system')
  ),
  actor_identity text not null check (
    char_length(btrim(actor_identity)) between 1 and 120
  ),
  changed_at timestamptz not null default now()
);

create index if not exists live_claim_status_history_claim_changed_idx
  on public.live_claim_status_history (claim_id, changed_at desc, id desc);

-- Backfill one initial state per existing claim; repeated runs do not duplicate
-- rows. The deployed database was reported empty, but this also preserves data
-- safely if the script is later reviewed against an existing installation.
insert into public.live_claim_status_history (
  claim_id, from_status, to_status, actor_role, actor_identity, changed_at
)
select
  claim.id,
  null,
  claim.status,
  claim.updated_by,
  coalesce(
    nullif(btrim(claim.updated_by_identity), ''),
    claim.customer_id::text,
    claim.updated_by
  ),
  claim.updated_at
from public.live_claims as claim
where not exists (
  select 1
  from public.live_claim_status_history as history
  where history.claim_id = claim.id
);

create or replace function public.capture_live_claim_status_history()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.live_claim_status_history (
      claim_id, from_status, to_status, actor_role, actor_identity, changed_at
    )
    values (
      new.id,
      null,
      new.status,
      new.updated_by,
      coalesce(
        nullif(btrim(new.updated_by_identity), ''),
        new.customer_id::text,
        new.updated_by
      ),
      new.updated_at
    );
  elsif old.status is distinct from new.status then
    insert into public.live_claim_status_history (
      claim_id, from_status, to_status, actor_role, actor_identity, changed_at
    )
    values (
      new.id,
      old.status,
      new.status,
      new.updated_by,
      coalesce(
        nullif(btrim(new.updated_by_identity), ''),
        new.customer_id::text,
        new.updated_by
      ),
      new.updated_at
    );
  end if;
  return new;
end;
$$;

drop trigger if exists live_claim_status_history_write
  on public.live_claims;

create trigger live_claim_status_history_write
after insert or update of status on public.live_claims
for each row
execute function public.capture_live_claim_status_history();

create or replace function public.update_live_claim(
  p_claim_id uuid,
  p_status text,
  p_garment_label text,
  p_notes text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_claim public.live_claims%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_status is null
    or p_status not in ('new', 'noted', 'labelled', 'completed', 'cancelled')
    or p_garment_label is null
    or char_length(btrim(p_garment_label)) > 120
    or p_notes is null
    or char_length(btrim(p_notes)) > 500 then
    raise exception 'Invalid claim update';
  end if;

  update public.live_claims
  set status = p_status,
      garment_label = btrim(p_garment_label),
      notes = btrim(p_notes),
      updated_at = now(),
      updated_by = p_actor_role,
      updated_by_identity = btrim(p_actor_identity)
  where id = p_claim_id
  returning * into v_claim;

  if not found then
    raise exception 'The garment claim could not be found';
  end if;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'live-claim.updated',
    'live-claim',
    p_claim_id::text,
    pg_catalog.jsonb_build_object('status', v_claim.status)
  );

  return pg_catalog.jsonb_build_object(
    'id', v_claim.id,
    'messageId', v_claim.message_id,
    'sessionId', v_claim.session_id,
    'customerId', v_claim.customer_id,
    'tiktokName', v_claim.tiktok_name,
    'status', v_claim.status,
    'garmentLabel', v_claim.garment_label,
    'notes', v_claim.notes,
    'createdAt', v_claim.created_at,
    'updatedAt', v_claim.updated_at,
    'updatedBy', v_claim.updated_by
  );
end;
$$;

-- Keyset pagination returns the newest page in chronological display order.
-- Older pages use the first (oldest) row's (created_at, id) as the next cursor.
create or replace function public.page_live_messages(
  p_session_id uuid,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50,
  p_include_removed boolean default false
)
returns setof public.live_messages
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_session_id is null
    or p_limit is null
    or p_limit not between 1 and 100
    or p_include_removed is null
    or ((p_before_created_at is null) <> (p_before_id is null)) then
    raise exception 'Invalid live-message page request';
  end if;

  return query
  select page_row.*
  from (
    select message.*
    from public.live_messages as message
    where message.session_id = p_session_id
      and (p_include_removed or message.removed_at is null)
      and (
        p_before_created_at is null
        or (message.created_at, message.id)
          < (p_before_created_at, p_before_id)
      )
    order by message.created_at desc, message.id desc
    limit p_limit
  ) as page_row
  order by page_row.created_at asc, page_row.id asc;
end;
$$;

-- Authentication remains the backend's existing environment-configured,
-- stateless signed-session flow. This RPC adds sanitized login audit events;
-- it never stores passwords, bearer tokens, raw IP addresses, or raw failures.
create or replace function public.record_dashboard_auth_event(
  p_event_type text,
  p_subject_role text,
  p_actor_identity text default null,
  p_failure_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_actor_role text;
  v_actor_identity text;
  v_record public.audit_logs%rowtype;
begin
  if p_event_type is null
    or p_event_type not in ('login.succeeded', 'login.failed')
    or p_subject_role is null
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
      or p_failure_code is null
      or p_failure_code not in ('invalid_credentials', 'not_configured') then
      raise exception 'Invalid failed login event';
    end if;
    v_actor_role := 'system';
    v_actor_identity := 'dashboard-auth';
  end if;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    v_actor_role,
    v_actor_identity,
    'auth.' || p_event_type,
    'dashboard-auth',
    pg_catalog.jsonb_build_object(
      'dashboardRole', p_subject_role,
      'failureCode', p_failure_code
    )
  )
  returning * into v_record;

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
  updated_by_role text not null default 'system'
    check (updated_by_role in ('developer', 'system')),
  updated_by_identity text not null default 'initial-configuration'
    check (char_length(btrim(updated_by_identity)) between 1 and 120)
);

insert into public.live_data_retention_settings (singleton)
values (true)
on conflict (singleton) do nothing;

-- Subscription endpoints are indexed by a one-way hash; the complete Web
-- Push subscription JSON must be encrypted by the backend before persistence.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customer_identities (id) on delete set null,
  endpoint_sha256 text not null unique
    check (endpoint_sha256 ~ '^[0-9a-f]{64}$'),
  encrypted_subscription text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_success_at timestamptz,
  expired_at timestamptz,
  last_failure_code text check (
    last_failure_code is null or char_length(last_failure_code) <= 80
  )
);

create index if not exists push_subscriptions_customer_idx
  on public.push_subscriptions (customer_id)
  where customer_id is not null;

create index if not exists push_subscriptions_expired_idx
  on public.push_subscriptions (expired_at)
  where expired_at is not null;

create table if not exists public.push_session_notifications (
  session_id uuid primary key
    references public.live_session_history (id) on delete restrict,
  claimed_at timestamptz not null default now()
);

create table if not exists public.database_cleanup_runs (
  id uuid primary key default gen_random_uuid(),
  actor_role text not null check (actor_role in ('developer', 'system')),
  actor_identity text not null check (
    char_length(btrim(actor_identity)) between 1 and 120
  ),
  status text not null check (status in ('running', 'succeeded', 'failed')),
  deleted_counts jsonb not null default '{}'::jsonb
    check (jsonb_typeof(deleted_counts) = 'object'),
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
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
)
returns jsonb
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
    or p_comments_after_session_days is null
    or p_comments_after_session_days not between 1 and 3650
    or p_reactions_after_session_days is null
    or p_reactions_after_session_days not between 1 and 3650
    or p_resolved_claims_after_update_days is null
    or p_resolved_claims_after_update_days not between 1 and 3650
    or p_expired_push_after_days is null
    or p_expired_push_after_days not between 1 and 3650
    or p_push_notification_markers_after_session_days is null
    or p_push_notification_markers_after_session_days not between 1 and 3650 then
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

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'data-retention.updated',
    'data-retention-settings',
    pg_catalog.jsonb_build_object(
      'commentsAfterSessionDays', v_settings.comments_after_session_days,
      'reactionsAfterSessionDays', v_settings.reactions_after_session_days,
      'resolvedClaimsAfterUpdateDays',
        v_settings.resolved_claims_after_update_days,
      'expiredPushAfterDays', v_settings.expired_push_after_days,
      'pushNotificationMarkersAfterSessionDays',
        v_settings.push_notification_markers_after_session_days
    )
  );

  return pg_catalog.jsonb_build_object(
    'commentsAfterSessionDays', v_settings.comments_after_session_days,
    'reactionsAfterSessionDays', v_settings.reactions_after_session_days,
    'resolvedClaimsAfterUpdateDays',
      v_settings.resolved_claims_after_update_days,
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
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select pg_catalog.jsonb_build_object(
    'comments', (
      select count(*)
      from public.live_messages as message
      join public.live_session_history as session
        on session.id = message.session_id
      cross join public.live_data_retention_settings as retention
      where session.ended_at is not null
        and session.ended_at <= now()
          - pg_catalog.make_interval(
              days => retention.comments_after_session_days
            )
        and not exists (
          select 1
          from public.live_room_state as current_room
          where current_room.session_id = session.id
            and current_room.session_status = 'live'
        )
    ),
    'reactions', (
      select count(*)
      from public.live_reactions as reaction
      join public.live_session_history as session
        on session.id = reaction.session_id
      cross join public.live_data_retention_settings as retention
      where session.ended_at is not null
        and session.ended_at <= now()
          - pg_catalog.make_interval(
              days => retention.reactions_after_session_days
            )
        and not exists (
          select 1
          from public.live_room_state as current_room
          where current_room.session_id = session.id
            and current_room.session_status = 'live'
        )
    ),
    'resolvedClaims', (
      select count(*)
      from public.live_claims as claim
      join public.live_session_history as session
        on session.id = claim.session_id
      cross join public.live_data_retention_settings as retention
      where claim.status in ('completed', 'cancelled')
        and session.ended_at is not null
        and claim.updated_at <= now()
          - pg_catalog.make_interval(
              days => retention.resolved_claims_after_update_days
            )
        and not exists (
          select 1
          from public.live_room_state as current_room
          where current_room.session_id = session.id
            and current_room.session_status = 'live'
        )
    ),
    'expiredPushSubscriptions', (
      select count(*)
      from public.push_subscriptions as subscription
      cross join public.live_data_retention_settings as retention
      where subscription.expired_at is not null
        and subscription.expired_at <= now()
          - pg_catalog.make_interval(days => retention.expired_push_after_days)
    ),
    'pushNotificationMarkers', (
      select count(*)
      from public.push_session_notifications as notification
      join public.live_session_history as session
        on session.id = notification.session_id
      cross join public.live_data_retention_settings as retention
      where session.ended_at is not null
        and session.ended_at <= now()
          - pg_catalog.make_interval(
              days => retention.push_notification_markers_after_session_days
            )
        and not exists (
          select 1
          from public.live_room_state as current_room
          where current_room.session_id = session.id
            and current_room.session_status = 'live'
        )
    ),
    'activeSessionCommentsPreserved', (
      select count(*)
      from public.live_messages as message
      join public.live_room_state as current_room
        on current_room.session_id = message.session_id
      where current_room.session_status = 'live'
    ),
    'unresolvedClaimsPreserved', (
      select count(*)
      from public.live_claims
      where status not in ('completed', 'cancelled')
    )
  )
$$;

create or replace function public.run_live_data_cleanup(
  p_actor_role text,
  p_actor_identity text,
  p_confirm boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_run_id uuid;
  v_deleted_comments bigint := 0;
  v_deleted_reactions bigint := 0;
  v_deleted_claims bigint := 0;
  v_deleted_push bigint := 0;
  v_deleted_notification_markers bigint := 0;
  v_error_code text;
  v_counts jsonb;
begin
  if p_confirm is distinct from true
    or p_actor_role is null
    or p_actor_role not in ('developer', 'system')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Explicit confirmation and a valid cleanup actor are required';
  end if;

  insert into public.database_cleanup_runs (
    actor_role, actor_identity, status
  )
  values (p_actor_role, btrim(p_actor_identity), 'running')
  returning id into v_run_id;

  begin
    delete from public.live_messages as message
    using public.live_session_history as session,
          public.live_data_retention_settings as retention
    where session.id = message.session_id
      and session.ended_at is not null
      and session.ended_at <= now()
        - pg_catalog.make_interval(
            days => retention.comments_after_session_days
          )
      and not exists (
        select 1
        from public.live_room_state as current_room
        where current_room.session_id = session.id
          and current_room.session_status = 'live'
      );
    get diagnostics v_deleted_comments = row_count;

    delete from public.live_reactions as reaction
    using public.live_session_history as session,
          public.live_data_retention_settings as retention
    where session.id = reaction.session_id
      and session.ended_at is not null
      and session.ended_at <= now()
        - pg_catalog.make_interval(
            days => retention.reactions_after_session_days
          )
      and not exists (
        select 1
        from public.live_room_state as current_room
        where current_room.session_id = session.id
          and current_room.session_status = 'live'
      );
    get diagnostics v_deleted_reactions = row_count;

    delete from public.live_claims as claim
    using public.live_session_history as session,
          public.live_data_retention_settings as retention
    where session.id = claim.session_id
      and claim.status in ('completed', 'cancelled')
      and session.ended_at is not null
      and claim.updated_at <= now()
        - pg_catalog.make_interval(
            days => retention.resolved_claims_after_update_days
          )
      and not exists (
        select 1
        from public.live_room_state as current_room
        where current_room.session_id = session.id
          and current_room.session_status = 'live'
      );
    get diagnostics v_deleted_claims = row_count;

    delete from public.push_subscriptions as subscription
    using public.live_data_retention_settings as retention
    where subscription.expired_at is not null
      and subscription.expired_at <= now()
        - pg_catalog.make_interval(days => retention.expired_push_after_days);
    get diagnostics v_deleted_push = row_count;

    delete from public.push_session_notifications as notification
    using public.live_session_history as session,
          public.live_data_retention_settings as retention
    where session.id = notification.session_id
      and session.ended_at is not null
      and session.ended_at <= now()
        - pg_catalog.make_interval(
            days => retention.push_notification_markers_after_session_days
          )
      and not exists (
        select 1
        from public.live_room_state as current_room
        where current_room.session_id = session.id
          and current_room.session_status = 'live'
      );
    get diagnostics v_deleted_notification_markers = row_count;

    v_counts := pg_catalog.jsonb_build_object(
      'comments', v_deleted_comments,
      'reactions', v_deleted_reactions,
      'resolvedClaims', v_deleted_claims,
      'expiredPushSubscriptions', v_deleted_push,
      'pushNotificationMarkers', v_deleted_notification_markers
    );

    update public.database_cleanup_runs
    set status = 'succeeded',
        deleted_counts = v_counts,
        finished_at = now()
    where id = v_run_id;

    insert into public.audit_logs (
      actor_role, actor_identity, action, resource_type, resource_id, details
    )
    values (
      p_actor_role,
      btrim(p_actor_identity),
      'data-cleanup.completed',
      'database',
      v_run_id::text,
      v_counts
    );

    return pg_catalog.jsonb_build_object(
      'ok', true,
      'runId', v_run_id,
      'deletedCounts', v_counts
    );
  exception when others then
    get stacked diagnostics v_error_code = returned_sqlstate;
    update public.database_cleanup_runs
    set status = 'failed',
        error_code = v_error_code,
        deleted_counts = '{}'::jsonb,
        finished_at = now()
    where id = v_run_id;

    return pg_catalog.jsonb_build_object(
      'ok', false,
      'runId', v_run_id,
      'errorCode', v_error_code
    );
  end;
end;
$$;

create or replace function public.get_daavi_database_overview()
returns jsonb
language sql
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
      'claimStatusHistory',
        (select count(*) from public.live_claim_status_history),
      'announcements', (select count(*) from public.business_announcements),
      'auditLogs', (select count(*) from public.audit_logs),
      'pushSubscriptions', (select count(*) from public.push_subscriptions),
      'cleanupRuns', (select count(*) from public.database_cleanup_runs)
    )
  )
$$;

-- Built-in PostgreSQL statistics only; these are estimates, not query-level
-- tracing. No optional extension or paid observability service is assumed.
create or replace function public.get_daavi_database_diagnostics()
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select pg_catalog.jsonb_build_object(
    'checkedAt', now(),
    'tables', coalesce(
      (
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
          )
          order by stats.relname
        )
        from pg_catalog.pg_stat_user_tables as stats
        where stats.schemaname = 'public'
          and stats.relname in (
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
      ),
      '[]'::jsonb
    )
  )
$$;

-- Existing SECURITY DEFINER RPCs use public as their search_path. Pin the
-- catalog first and keep temporary objects last before relying on them.
alter function public.set_live_room_youtube(text, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.set_live_room_session(boolean, text, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.create_live_message(uuid, uuid, text, text, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.create_live_reaction(uuid, uuid, text, text, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.remove_live_message(uuid, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.save_live_announcement(uuid, text, text, text, boolean, boolean, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.delete_live_announcement(uuid, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.save_business_settings(text, text, text, text, text, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.record_live_room_audit(text, text, text, text, jsonb)
  set search_path = pg_catalog, public, pg_temp;

alter table public.customer_identities enable row level security;
alter table public.live_room_state enable row level security;
alter table public.live_session_history enable row level security;
alter table public.live_messages enable row level security;
alter table public.live_reactions enable row level security;
alter table public.live_claims enable row level security;
alter table public.business_announcements enable row level security;
alter table public.business_settings enable row level security;
alter table public.audit_logs enable row level security;
alter table public.live_claim_status_history enable row level security;
alter table public.live_data_retention_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_session_notifications enable row level security;
alter table public.database_cleanup_runs enable row level security;

-- Express is the only application database client. No browser role receives
-- table access. The service_role key must remain exclusively on the backend.
revoke all on table
  public.customer_identities,
  public.live_room_state,
  public.live_session_history,
  public.live_messages,
  public.live_reactions,
  public.live_claims,
  public.business_announcements,
  public.business_settings,
  public.audit_logs,
  public.live_claim_status_history,
  public.live_data_retention_settings,
  public.push_subscriptions,
  public.push_session_notifications,
  public.database_cleanup_runs
from public, anon, authenticated, service_role;

grant select on table
  public.live_room_state,
  public.live_session_history,
  public.live_messages,
  public.live_reactions,
  public.live_claims,
  public.business_announcements,
  public.business_settings,
  public.audit_logs,
  public.live_claim_status_history,
  public.live_data_retention_settings,
  public.database_cleanup_runs
to service_role;

grant select, insert, update on table public.customer_identities
to service_role;

grant select, insert, update, delete on table
  public.push_subscriptions,
  public.push_session_notifications
to service_role;

revoke all on function public.set_live_room_youtube(text, text, text)
  from public, anon, authenticated;
revoke all on function public.set_live_room_session(boolean, text, text, text)
  from public, anon, authenticated;
revoke all on function public.create_live_message(uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.create_live_reaction(uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.remove_live_message(uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.update_live_claim(uuid, text, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.save_live_announcement(uuid, text, text, text, boolean, boolean, text, text)
  from public, anon, authenticated;
revoke all on function public.delete_live_announcement(uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.save_business_settings(text, text, text, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.record_live_room_audit(text, text, text, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.capture_live_claim_status_history()
  from public, anon, authenticated;
revoke all on function public.page_live_messages(uuid, timestamptz, uuid, integer, boolean)
  from public, anon, authenticated;
revoke all on function public.record_dashboard_auth_event(text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.set_live_data_retention_settings(integer, integer, integer, integer, integer, text, text)
  from public, anon, authenticated;
revoke all on function public.preview_live_data_cleanup()
  from public, anon, authenticated;
revoke all on function public.run_live_data_cleanup(text, text, boolean)
  from public, anon, authenticated;
revoke all on function public.get_daavi_database_overview()
  from public, anon, authenticated;
revoke all on function public.get_daavi_database_diagnostics()
  from public, anon, authenticated;

grant execute on function public.set_live_room_youtube(text, text, text)
  to service_role;
grant execute on function public.set_live_room_session(boolean, text, text, text)
  to service_role;
grant execute on function public.create_live_message(uuid, uuid, text, text, text, text)
  to service_role;
grant execute on function public.create_live_reaction(uuid, uuid, text, text, text, text)
  to service_role;
grant execute on function public.remove_live_message(uuid, text, text)
  to service_role;
grant execute on function public.update_live_claim(uuid, text, text, text, text, text)
  to service_role;
grant execute on function public.save_live_announcement(uuid, text, text, text, boolean, boolean, text, text)
  to service_role;
grant execute on function public.delete_live_announcement(uuid, text, text)
  to service_role;
grant execute on function public.save_business_settings(text, text, text, text, text, text, text)
  to service_role;
grant execute on function public.record_live_room_audit(text, text, text, text, jsonb)
  to service_role;
grant execute on function public.capture_live_claim_status_history()
  to service_role;
grant execute on function public.page_live_messages(uuid, timestamptz, uuid, integer, boolean)
  to service_role;
grant execute on function public.record_dashboard_auth_event(text, text, text, text)
  to service_role;
grant execute on function public.set_live_data_retention_settings(integer, integer, integer, integer, integer, text, text)
  to service_role;
grant execute on function public.preview_live_data_cleanup()
  to service_role;
grant execute on function public.run_live_data_cleanup(text, text, boolean)
  to service_role;
grant execute on function public.get_daavi_database_overview()
  to service_role;
grant execute on function public.get_daavi_database_diagnostics()
  to service_role;

commit;
