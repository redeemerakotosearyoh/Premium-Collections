begin;

alter table public.live_room_viewer_presence
  add column if not exists first_seen_at timestamptz not null default now();

create or replace function public.get_live_room_viewers(p_session_id uuid)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  with active_viewers as (
    select
      customer_id,
      min(first_seen_at) as joined_at,
      max(last_seen_at) as last_seen_at
    from public.live_room_viewer_presence
    where session_id = p_session_id
      and last_seen_at > now() - interval '45 seconds'
    group by customer_id
  ), scored_viewers as (
    select
      identities.tiktok_name as display_name,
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

revoke all on function public.get_live_room_viewers(uuid)
  from public, anon, authenticated;
grant execute on function public.get_live_room_viewers(uuid)
  to service_role;

commit;
