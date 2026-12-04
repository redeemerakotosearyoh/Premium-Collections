begin;

alter table public.live_reactions
  drop constraint if exists live_reactions_emoji_check;
alter table public.live_reactions
  add constraint live_reactions_emoji_check
  check (emoji in ('❤️', '👏', '🔥', '😍', '🌹'));

create table if not exists public.live_room_viewer_presence (
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  customer_id uuid not null references public.customer_identities (id) on delete cascade,
  client_id uuid not null,
  last_seen_at timestamptz not null default now(),
  primary key (session_id, customer_id, client_id)
);

create index if not exists live_room_viewer_presence_seen_idx
  on public.live_room_viewer_presence (session_id, last_seen_at desc);
create index if not exists live_room_viewer_presence_expiry_idx
  on public.live_room_viewer_presence (last_seen_at);

alter table public.live_room_viewer_presence enable row level security;
revoke all on table public.live_room_viewer_presence
  from public, anon, authenticated;
grant select, insert, update, delete on table public.live_room_viewer_presence
  to service_role;

create table if not exists public.business_follows (
  customer_id uuid not null references public.customer_identities (id) on delete cascade,
  business_key text not null default 'daavi' check (business_key = 'daavi'),
  created_at timestamptz not null default now(),
  primary key (customer_id, business_key)
);

alter table public.business_follows enable row level security;
revoke all on table public.business_follows from public, anon, authenticated;
grant select, insert, delete on table public.business_follows to service_role;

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
      select count(distinct customer_id)::integer
      from public.live_room_viewer_presence
      where session_id = p_session_id
        and last_seen_at > now() - interval '45 seconds'
    )
    else 0
  end;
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
  v_count_before integer;
  v_count_after integer;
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

  select count(distinct customer_id)::integer into v_count_before
  from public.live_room_viewer_presence
  where session_id = p_session_id
    and last_seen_at > now() - interval '45 seconds';

  delete from public.live_room_viewer_presence
  where last_seen_at <= now() - interval '45 seconds';

  insert into public.live_room_viewer_presence (
    session_id, customer_id, client_id, last_seen_at
  ) values (
    p_session_id, p_customer_id, p_client_id, now()
  )
  on conflict (session_id, customer_id, client_id)
  do update set last_seen_at = excluded.last_seen_at;

  select count(distinct customer_id)::integer into v_count_after
  from public.live_room_viewer_presence
  where session_id = p_session_id
    and last_seen_at > now() - interval '45 seconds';

  return jsonb_build_object(
    'viewerCount', v_count_after,
    'changed', v_count_before is distinct from v_count_after
  );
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
  v_count_before integer;
  v_count_after integer;
begin
  if p_session_id is null or p_customer_id is null or p_client_id is null then
    raise exception 'A live session, customer and client ID are required';
  end if;

  select count(distinct customer_id)::integer into v_count_before
  from public.live_room_viewer_presence
  where session_id = p_session_id
    and last_seen_at > now() - interval '45 seconds';

  delete from public.live_room_viewer_presence
  where session_id = p_session_id
    and customer_id = p_customer_id
    and client_id = p_client_id;

  select count(distinct customer_id)::integer into v_count_after
  from public.live_room_viewer_presence
  where session_id = p_session_id
    and last_seen_at > now() - interval '45 seconds';

  return jsonb_build_object(
    'viewerCount', v_count_after,
    'changed', v_count_before is distinct from v_count_after
  );
end;
$$;

create or replace function public.get_daavi_follow_state(p_customer_id uuid default null)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'isFollowing', case when p_customer_id is null then null else exists (
      select 1 from public.business_follows
      where customer_id = p_customer_id and business_key = 'daavi'
    ) end,
    'followerCount', (
      select count(*)::integer from public.business_follows
      where business_key = 'daavi'
    )
  );
$$;

create or replace function public.set_daavi_customer_follow(
  p_customer_id uuid,
  p_is_following boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_customer_id is null or p_is_following is null then
    raise exception 'A customer ID and follow state are required';
  end if;

  if p_is_following then
    insert into public.business_follows (customer_id, business_key)
    values (p_customer_id, 'daavi')
    on conflict (customer_id, business_key) do nothing;
  else
    delete from public.business_follows
    where customer_id = p_customer_id and business_key = 'daavi';
  end if;

  return public.get_daavi_follow_state(p_customer_id);
end;
$$;

revoke all on function public.get_live_room_viewer_count(uuid)
  from public, anon, authenticated;
revoke all on function public.heartbeat_live_room_viewer(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.leave_live_room_viewer(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.get_daavi_follow_state(uuid)
  from public, anon, authenticated;
revoke all on function public.set_daavi_customer_follow(uuid, boolean)
  from public, anon, authenticated;

grant execute on function public.get_live_room_viewer_count(uuid)
  to service_role;
grant execute on function public.heartbeat_live_room_viewer(uuid, uuid, uuid)
  to service_role;
grant execute on function public.leave_live_room_viewer(uuid, uuid, uuid)
  to service_role;
grant execute on function public.get_daavi_follow_state(uuid)
  to service_role;
grant execute on function public.set_daavi_customer_follow(uuid, boolean)
  to service_role;

commit;
