begin;

create table if not exists public.live_room_dashboard_viewer_presence (
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  actor_role text not null check (actor_role in ('business-owner', 'developer')),
  actor_identity text not null check (
    char_length(btrim(actor_identity)) between 1 and 120
  ),
  client_id uuid not null,
  display_name text not null check (
    char_length(btrim(display_name)) between 1 and 80
  ),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (session_id, actor_role, actor_identity, client_id)
);

create index if not exists live_room_dashboard_viewer_presence_expiry_idx
  on public.live_room_dashboard_viewer_presence (last_seen_at);
create index if not exists live_room_dashboard_viewer_presence_session_idx
  on public.live_room_dashboard_viewer_presence (
    session_id, actor_role, actor_identity, last_seen_at desc
  );

alter table public.live_room_dashboard_viewer_presence enable row level security;
revoke all on table public.live_room_dashboard_viewer_presence
  from public, anon, authenticated;
grant select, insert, update, delete
  on table public.live_room_dashboard_viewer_presence to service_role;

create or replace function public.get_live_room_viewer_count(p_session_id uuid)
returns integer
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when exists (
      select 1
      from public.live_room_state
      where room_key = 'daavi'
        and session_status = 'live'
        and session_id = p_session_id
    ) then
      (
        select count(*)::integer
        from public.live_room_viewer_customers
        where session_id = p_session_id
          and last_seen_at > now() - interval '45 seconds'
      )
      + case when exists (
          select 1
          from public.live_room_dashboard_viewer_presence
          where session_id = p_session_id
            and actor_role = 'business-owner'
            and last_seen_at > now() - interval '45 seconds'
        ) then 1 else 0 end
    else 0
  end;
$$;

create or replace function public.get_live_room_viewers(p_session_id uuid)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  with active_customers as (
    select customer_id, joined_at, last_seen_at
    from public.live_room_viewer_customers
    where session_id = p_session_id
      and last_seen_at > now() - interval '45 seconds'
  ), scored_customers as (
    select
      identities.tiktok_name as display_name,
      active_customers.customer_id,
      active_customers.joined_at,
      active_customers.last_seen_at,
      count(reactions.id)::integer as reaction_count
    from active_customers
    join public.customer_identities as identities
      on identities.id = active_customers.customer_id
    left join public.live_reactions as reactions
      on reactions.session_id = p_session_id
      and reactions.customer_id = active_customers.customer_id
      and reactions.actor_role = 'customer'
    group by
      identities.tiktok_name,
      active_customers.customer_id,
      active_customers.joined_at,
      active_customers.last_seen_at
  ), active_dashboard_viewers as (
    select
      actor_role,
      actor_identity,
      display_name,
      min(joined_at) as joined_at,
      max(last_seen_at) as last_seen_at
    from public.live_room_dashboard_viewer_presence
    where session_id = p_session_id
      and last_seen_at > now() - interval '45 seconds'
    group by actor_role, actor_identity, display_name
  ), all_viewers as (
    select
      display_name,
      customer_id,
      'customer'::text as actor_role,
      joined_at,
      last_seen_at,
      reaction_count
    from scored_customers
    union all
    select
      display_name,
      null::uuid as customer_id,
      actor_role,
      joined_at,
      last_seen_at,
      0::integer as reaction_count
    from active_dashboard_viewers
  ), ranked_viewers as (
    select
      row_number() over (
        order by reaction_count desc, joined_at asc, display_name asc,
          actor_role asc
      )::integer as rank,
      customer_id,
      actor_role,
      display_name,
      reaction_count,
      joined_at,
      last_seen_at
    from all_viewers
    order by reaction_count desc, joined_at asc, display_name asc, actor_role asc
    limit 100
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'rank', rank,
        'customerId', customer_id,
        'actorRole', actor_role,
        'displayName', display_name,
        'reactionCount', reaction_count,
        'joinedAt', joined_at,
        'lastSeenAt', last_seen_at
      ) order by rank
    ),
    '[]'::jsonb
  )
  from ranked_viewers
  where exists (
    select 1
    from public.live_room_state
    where room_key = 'daavi'
      and session_status = 'live'
      and session_id = p_session_id
  );
$$;

create or replace function public.heartbeat_live_room_dashboard_viewer(
  p_session_id uuid,
  p_actor_role text,
  p_actor_identity text,
  p_client_id uuid,
  p_display_name text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_changed boolean;
begin
  if p_session_id is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_client_id is null
    or p_display_name is null
    or char_length(btrim(p_display_name)) not between 1 and 80
  then
    raise exception 'A valid dashboard viewer identity is required';
  end if;

  if not exists (
    select 1 from public.live_room_state
    where room_key = 'daavi'
      and session_status = 'live'
      and session_id = p_session_id
  ) then
    raise exception 'The live session is not active';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      p_session_id::text || ':' || p_actor_role || ':' || p_actor_identity,
      0
    )
  );

  select not exists (
    select 1
    from public.live_room_dashboard_viewer_presence
    where session_id = p_session_id
      and actor_role = p_actor_role
      and actor_identity = p_actor_identity
      and last_seen_at > v_now - interval '45 seconds'
  ) into v_changed;

  insert into public.live_room_dashboard_viewer_presence (
    session_id, actor_role, actor_identity, client_id, display_name,
    joined_at, last_seen_at
  ) values (
    p_session_id, p_actor_role, btrim(p_actor_identity), p_client_id,
    btrim(p_display_name), v_now, v_now
  )
  on conflict (session_id, actor_role, actor_identity, client_id)
  do update set
    display_name = excluded.display_name,
    last_seen_at = excluded.last_seen_at;

  with expired_rows as (
    select ctid
    from public.live_room_dashboard_viewer_presence
    where last_seen_at <= v_now - interval '45 seconds'
    order by last_seen_at
    limit 250
  )
  delete from public.live_room_dashboard_viewer_presence as presence
  using expired_rows
  where presence.ctid = expired_rows.ctid;

  return jsonb_build_object('changed', v_changed);
end;
$$;

create or replace function public.leave_live_room_dashboard_viewer(
  p_session_id uuid,
  p_actor_role text,
  p_actor_identity text,
  p_client_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_changed boolean := false;
begin
  if p_session_id is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_client_id is null
  then
    raise exception 'A valid dashboard viewer identity is required';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      p_session_id::text || ':' || p_actor_role || ':' || p_actor_identity,
      0
    )
  );

  delete from public.live_room_dashboard_viewer_presence
  where session_id = p_session_id
    and actor_role = p_actor_role
    and actor_identity = btrim(p_actor_identity)
    and client_id = p_client_id;

  v_changed := found and not exists (
    select 1
    from public.live_room_dashboard_viewer_presence
    where session_id = p_session_id
      and actor_role = p_actor_role
      and actor_identity = btrim(p_actor_identity)
      and last_seen_at > now() - interval '45 seconds'
  );

  return jsonb_build_object('changed', v_changed);
end;
$$;

revoke all on function public.get_live_room_viewer_count(uuid)
  from public, anon, authenticated;
revoke all on function public.get_live_room_viewers(uuid)
  from public, anon, authenticated;
revoke all on function public.heartbeat_live_room_dashboard_viewer(
  uuid, text, text, uuid, text
) from public, anon, authenticated;
revoke all on function public.leave_live_room_dashboard_viewer(
  uuid, text, text, uuid
) from public, anon, authenticated;

grant execute on function public.get_live_room_viewer_count(uuid)
  to service_role;
grant execute on function public.get_live_room_viewers(uuid)
  to service_role;
grant execute on function public.heartbeat_live_room_dashboard_viewer(
  uuid, text, text, uuid, text
) to service_role;
grant execute on function public.leave_live_room_dashboard_viewer(
  uuid, text, text, uuid
) to service_role;

commit;
