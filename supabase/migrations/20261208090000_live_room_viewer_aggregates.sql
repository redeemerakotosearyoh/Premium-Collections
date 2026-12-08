begin;

create table if not exists public.live_room_viewer_customers (
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  customer_id uuid not null references public.customer_identities (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (session_id, customer_id)
);

create index if not exists live_room_viewer_customers_seen_idx
  on public.live_room_viewer_customers (session_id, last_seen_at desc);
create index if not exists live_room_viewer_customers_expiry_idx
  on public.live_room_viewer_customers (last_seen_at);

insert into public.live_room_viewer_customers (
  session_id, customer_id, joined_at, last_seen_at
)
select
  session_id,
  customer_id,
  min(first_seen_at),
  max(last_seen_at)
from public.live_room_viewer_presence
where last_seen_at > now() - interval '45 seconds'
group by session_id, customer_id
on conflict (session_id, customer_id)
do update set
  joined_at = excluded.joined_at,
  last_seen_at = excluded.last_seen_at;

alter table public.live_room_viewer_customers enable row level security;
revoke all on table public.live_room_viewer_customers
  from public, anon, authenticated;
grant select, insert, update, delete on table public.live_room_viewer_customers
  to service_role;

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
    ) then (
      select count(*)::integer
      from public.live_room_viewer_customers
      where session_id = p_session_id
        and last_seen_at > now() - interval '45 seconds'
    )
    else 0
  end;
$$;

create or replace function public.get_live_room_viewers(p_session_id uuid)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  with active_viewers as (
    select customer_id, joined_at, last_seen_at
    from public.live_room_viewer_customers
    where session_id = p_session_id
      and last_seen_at > now() - interval '45 seconds'
  ), scored_viewers as (
    select
      identities.tiktok_name as display_name,
      active_viewers.customer_id,
      active_viewers.joined_at,
      active_viewers.last_seen_at,
      count(reactions.id)::integer as reaction_count
    from active_viewers
    join public.customer_identities as identities
      on identities.id = active_viewers.customer_id
    left join public.live_reactions as reactions
      on reactions.session_id = p_session_id
      and reactions.customer_id = active_viewers.customer_id
      and reactions.actor_role = 'customer'
    group by
      identities.tiktok_name,
      active_viewers.customer_id,
      active_viewers.joined_at,
      active_viewers.last_seen_at
  ), ranked_viewers as (
    select
      row_number() over (
        order by reaction_count desc, joined_at asc, display_name asc
      )::integer as rank,
      customer_id,
      display_name,
      reaction_count,
      joined_at,
      last_seen_at
    from scored_viewers
    order by reaction_count desc, joined_at asc, display_name asc
    limit 100
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'rank', rank,
        'customerId', customer_id,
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
    select 1 from public.live_room_state
    where room_key = 'daavi'
      and session_status = 'live'
      and session_id = p_session_id
  );
$$;

create or replace function public.heartbeat_live_room_viewer(
  p_session_id uuid,
  p_customer_id uuid,
  p_client_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_previous_last_seen timestamptz;
  v_changed boolean;
begin
  if p_session_id is null or p_customer_id is null or p_client_id is null then
    raise exception 'A live session, customer and client ID are required';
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
    hashtextextended(p_session_id::text || ':' || p_customer_id::text, 0)
  );

  select last_seen_at
    into v_previous_last_seen
  from public.live_room_viewer_customers
  where session_id = p_session_id
    and customer_id = p_customer_id
  for update;
  v_changed :=
    not found or v_previous_last_seen <= v_now - interval '45 seconds';

  insert into public.live_room_viewer_presence (
    session_id, customer_id, client_id, first_seen_at, last_seen_at
  ) values (
    p_session_id, p_customer_id, p_client_id, v_now, v_now
  )
  on conflict (session_id, customer_id, client_id)
  do update set last_seen_at = excluded.last_seen_at;

  if v_changed then
    insert into public.live_room_viewer_customers (
      session_id, customer_id, joined_at, last_seen_at
    ) values (
      p_session_id, p_customer_id, v_now, v_now
    )
    on conflict (session_id, customer_id)
    do update set joined_at = excluded.joined_at, last_seen_at = excluded.last_seen_at;
  else
    update public.live_room_viewer_customers
    set last_seen_at = v_now
    where session_id = p_session_id
      and customer_id = p_customer_id;
  end if;

  with expired_clients as (
    select ctid
    from public.live_room_viewer_presence
    where last_seen_at <= v_now - interval '45 seconds'
    order by last_seen_at
    limit 250
  )
  delete from public.live_room_viewer_presence as presence
  using expired_clients
  where presence.ctid = expired_clients.ctid;

  with expired_customers as (
    select ctid
    from public.live_room_viewer_customers
    where last_seen_at <= v_now - interval '45 seconds'
    order by last_seen_at
    limit 250
  )
  delete from public.live_room_viewer_customers as viewers
  using expired_customers
  where viewers.ctid = expired_customers.ctid;

  return jsonb_build_object('changed', v_changed);
end;
$$;

create or replace function public.leave_live_room_viewer(
  p_session_id uuid,
  p_customer_id uuid,
  p_client_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_previous_last_seen timestamptz;
  v_changed boolean := false;
begin
  if p_session_id is null or p_customer_id is null or p_client_id is null then
    raise exception 'A live session, customer and client ID are required';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_session_id::text || ':' || p_customer_id::text, 0)
  );

  delete from public.live_room_viewer_presence
  where session_id = p_session_id
    and customer_id = p_customer_id
    and client_id = p_client_id;

  if not exists (
    select 1
    from public.live_room_viewer_presence
    where session_id = p_session_id
      and customer_id = p_customer_id
      and last_seen_at > now() - interval '45 seconds'
  ) then
    select last_seen_at
      into v_previous_last_seen
    from public.live_room_viewer_customers
    where session_id = p_session_id
      and customer_id = p_customer_id
    for update;
    delete from public.live_room_viewer_customers
    where session_id = p_session_id
      and customer_id = p_customer_id;
    v_changed :=
      found and v_previous_last_seen > now() - interval '45 seconds';
  end if;

  return jsonb_build_object('changed', v_changed);
end;
$$;

revoke all on function public.get_live_room_viewer_count(uuid)
  from public, anon, authenticated;
revoke all on function public.get_live_room_viewers(uuid)
  from public, anon, authenticated;
revoke all on function public.heartbeat_live_room_viewer(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.leave_live_room_viewer(uuid, uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.get_live_room_viewer_count(uuid)
  to service_role;
grant execute on function public.get_live_room_viewers(uuid)
  to service_role;
grant execute on function public.heartbeat_live_room_viewer(uuid, uuid, uuid)
  to service_role;
grant execute on function public.leave_live_room_viewer(uuid, uuid, uuid)
  to service_role;

commit;
