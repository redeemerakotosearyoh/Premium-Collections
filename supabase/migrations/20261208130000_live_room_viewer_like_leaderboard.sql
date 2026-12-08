begin;

create table if not exists public.live_room_viewer_likes (
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  actor_role text not null check (
    actor_role in ('customer', 'business-owner', 'developer')
  ),
  actor_identity text not null check (
    char_length(btrim(actor_identity)) between 1 and 120
  ),
  customer_id uuid references public.customer_identities (id) on delete cascade,
  display_name text not null check (
    char_length(btrim(display_name)) between 1 and 80
  ),
  like_count bigint not null default 0 check (like_count >= 0),
  last_liked_at timestamptz not null default now(),
  primary key (session_id, actor_role, actor_identity),
  check (actor_role <> 'customer' or customer_id is not null)
);

create index if not exists live_room_viewer_likes_ranking_idx
  on public.live_room_viewer_likes (
    session_id, like_count desc, last_liked_at, display_name
  );

create table if not exists public.live_room_viewer_like_batches (
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  request_id uuid not null,
  actor_role text not null check (
    actor_role in ('customer', 'business-owner', 'developer')
  ),
  actor_identity text not null check (
    char_length(btrim(actor_identity)) between 1 and 120
  ),
  count smallint not null check (count between 1 and 50),
  display_name text not null check (
    char_length(btrim(display_name)) between 1 and 80
  ),
  accepted_at timestamptz not null default now(),
  primary key (session_id, request_id)
);

alter table public.live_room_viewer_likes enable row level security;
alter table public.live_room_viewer_like_batches enable row level security;
revoke all on table
  public.live_room_viewer_likes,
  public.live_room_viewer_like_batches
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.live_room_viewer_likes,
  public.live_room_viewer_like_batches
  to service_role;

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
      coalesce(max(likes.like_count), 0)::bigint as like_count
    from active_customers
    join public.customer_identities as identities
      on identities.id = active_customers.customer_id
    left join public.live_room_viewer_likes as likes
      on likes.session_id = p_session_id
      and likes.actor_role = 'customer'
      and likes.customer_id = active_customers.customer_id
    group by
      identities.tiktok_name,
      active_customers.customer_id,
      active_customers.joined_at,
      active_customers.last_seen_at
  ), active_dashboard_viewers as (
    select
      presence.actor_role,
      presence.actor_identity,
      coalesce(likes.display_name, presence.display_name) as display_name,
      min(presence.joined_at) as joined_at,
      max(presence.last_seen_at) as last_seen_at,
      coalesce(max(likes.like_count), 0)::bigint as like_count
    from public.live_room_dashboard_viewer_presence as presence
    left join public.live_room_viewer_likes as likes
      on likes.session_id = presence.session_id
      and likes.actor_role = presence.actor_role
      and likes.actor_identity = presence.actor_identity
    where presence.session_id = p_session_id
      and presence.last_seen_at > now() - interval '45 seconds'
    group by
      presence.actor_role,
      presence.actor_identity,
      coalesce(likes.display_name, presence.display_name)
  ), all_viewers as (
    select
      display_name,
      customer_id,
      'customer'::text as actor_role,
      joined_at,
      last_seen_at,
      like_count
    from scored_customers
    union all
    select
      display_name,
      null::uuid as customer_id,
      actor_role,
      joined_at,
      last_seen_at,
      like_count
    from active_dashboard_viewers
  ), ranked_viewers as (
    select
      row_number() over (
        order by like_count desc, joined_at asc, display_name asc,
          actor_role asc
      )::integer as rank,
      customer_id,
      actor_role,
      display_name,
      like_count,
      joined_at,
      last_seen_at
    from all_viewers
    order by like_count desc, joined_at asc, display_name asc, actor_role asc
    limit 100
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'rank', rank,
        'customerId', customer_id,
        'actorRole', actor_role,
        'displayName', display_name,
        'likeCount', like_count,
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

create or replace function public.get_live_room_summary(p_session_id uuid)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'viewerCount',
      public.get_live_room_viewer_count(p_session_id),
    'likeCount',
      case when exists (
        select 1
        from public.live_room_state
        where room_key = 'daavi'
          and session_status = 'live'
          and session_id = p_session_id
      ) then coalesce((
        select sum(like_count)::bigint
        from public.live_room_viewer_likes
        where session_id = p_session_id
      ), 0) else 0 end
  );
$$;

create or replace function public.record_live_room_viewer_likes(
  p_session_id uuid,
  p_request_id uuid,
  p_actor_role text,
  p_actor_identity text,
  p_customer_id uuid,
  p_display_name text,
  p_count integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_batch public.live_room_viewer_like_batches%rowtype;
  v_inserted_request_id uuid;
  v_actor_like_count bigint;
  v_total_like_count bigint;
  v_activity_event jsonb;
begin
  if p_session_id is null
    or p_request_id is null
    or p_actor_role not in ('customer', 'business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_display_name is null
    or char_length(btrim(p_display_name)) not between 1 and 80
    or p_count not between 1 and 50
    or (p_actor_role = 'customer' and p_customer_id is null)
    or (p_actor_role <> 'customer' and p_customer_id is not null)
  then
    raise exception 'A valid live-like batch and actor are required';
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

  insert into public.live_room_viewer_like_batches (
    session_id, request_id, actor_role, actor_identity, count, display_name,
    accepted_at
  ) values (
    p_session_id, p_request_id, p_actor_role, btrim(p_actor_identity),
    p_count, btrim(p_display_name), v_now
  )
  on conflict (session_id, request_id) do nothing
  returning request_id into v_inserted_request_id;

  if v_inserted_request_id is null then
    select * into v_batch
    from public.live_room_viewer_like_batches
    where session_id = p_session_id
      and request_id = p_request_id;
    if v_batch.actor_role <> p_actor_role
      or v_batch.actor_identity <> btrim(p_actor_identity)
      or v_batch.count <> p_count
    then
      raise exception 'The live-like request ID was already used';
    end if;
  else
    insert into public.live_room_viewer_likes (
      session_id, actor_role, actor_identity, customer_id, display_name,
      like_count, last_liked_at
    ) values (
      p_session_id, p_actor_role, btrim(p_actor_identity), p_customer_id,
      btrim(p_display_name), p_count, v_now
    )
    on conflict (session_id, actor_role, actor_identity)
    do update set
      display_name = excluded.display_name,
      customer_id = excluded.customer_id,
      like_count = public.live_room_viewer_likes.like_count + excluded.like_count,
      last_liked_at = excluded.last_liked_at;
    v_batch.session_id := p_session_id;
    v_batch.request_id := p_request_id;
    v_batch.actor_role := p_actor_role;
    v_batch.actor_identity := btrim(p_actor_identity);
    v_batch.count := p_count;
    v_batch.display_name := btrim(p_display_name);
    v_batch.accepted_at := v_now;
  end if;

  select like_count into v_actor_like_count
  from public.live_room_viewer_likes
  where session_id = p_session_id
    and actor_role = p_actor_role
    and actor_identity = btrim(p_actor_identity);

  select coalesce(sum(like_count), 0)::bigint into v_total_like_count
  from public.live_room_viewer_likes
  where session_id = p_session_id;

  if v_total_like_count > 9007199254740991
    or v_actor_like_count > 9007199254740991
  then
    raise exception 'The live-like count exceeded the supported range';
  end if;

  v_activity_event := jsonb_build_object(
    'id', v_batch.request_id,
    'sessionId', v_batch.session_id,
    'type', 'like',
    'displayName', v_batch.display_name,
    'createdAt', v_batch.accepted_at,
    'requestId', v_batch.request_id
  );

  return jsonb_build_object(
    'likeCount', v_total_like_count,
    'actorLikeCount', v_actor_like_count,
    'activityEvent', v_activity_event
  );
end;
$$;

create or replace function public.cleanup_live_room_like_batches_after_session_end()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if old.ended_at is null and new.ended_at is not null then
    delete from public.live_room_viewer_like_batches
    where session_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists live_room_like_batches_session_end_cleanup
  on public.live_session_history;
create trigger live_room_like_batches_session_end_cleanup
  after update of ended_at on public.live_session_history
  for each row
  execute function public.cleanup_live_room_like_batches_after_session_end();

revoke all on function public.get_live_room_viewers(uuid)
  from public, anon, authenticated;
revoke all on function public.get_live_room_summary(uuid)
  from public, anon, authenticated;
revoke all on function public.record_live_room_viewer_likes(
  uuid, uuid, text, text, uuid, text, integer
) from public, anon, authenticated;
revoke all on function public.cleanup_live_room_like_batches_after_session_end()
  from public, anon, authenticated;

grant execute on function public.get_live_room_viewers(uuid)
  to service_role;
grant execute on function public.get_live_room_summary(uuid)
  to service_role;
grant execute on function public.record_live_room_viewer_likes(
  uuid, uuid, text, text, uuid, text, integer
) to service_role;

commit;
