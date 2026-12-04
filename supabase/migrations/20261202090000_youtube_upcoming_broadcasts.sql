alter table public.live_room_state
  drop constraint if exists live_room_state_youtube_status_check;

alter table public.live_room_state
  add constraint live_room_state_youtube_status_check
  check (
    youtube_status in (
      'live',
      'not_live',
      'upcoming',
      'ended',
      'unverified',
      'unavailable'
    )
  );

create or replace function public.set_live_room_youtube(
  p_video_id text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_connection jsonb;
begin
  if p_video_id is null
    or p_video_id !~ '^[A-Za-z0-9_-]{11}$'
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid YouTube connection update';
  end if;

  update public.live_room_state
  set youtube_video_id = p_video_id,
      youtube_status = 'unverified',
      youtube_verified_at = null,
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi';

  select jsonb_build_object(
    'videoId', youtube_video_id,
    'status', youtube_status,
    'verifiedAt', youtube_verified_at,
    'updatedAt', youtube_updated_at,
    'updatedBy', youtube_updated_by,
    'updatedByIdentity', youtube_updated_by_identity
  )
  into v_connection
  from public.live_room_state
  where room_key = 'daavi';

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'youtube.connection.updated',
    'live-room',
    jsonb_build_object('videoId', p_video_id, 'status', 'unverified')
  );

  return jsonb_build_object('connection', v_connection);
end;
$$;

create or replace function public.set_live_room_youtube_verification(
  p_video_id text,
  p_status text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_connection jsonb;
begin
  if p_video_id is null
    or p_video_id !~ '^[A-Za-z0-9_-]{11}$'
    or p_status is null
    or p_status not in (
      'live',
      'not_live',
      'upcoming',
      'ended',
      'unverified',
      'unavailable'
    )
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid YouTube verification update';
  end if;

  update public.live_room_state
  set youtube_status = p_status,
      youtube_verified_at = case when p_status = 'live' then now() else null end,
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi'
    and youtube_video_id = p_video_id;

  select jsonb_build_object(
    'videoId', youtube_video_id,
    'status', youtube_status,
    'verifiedAt', youtube_verified_at,
    'updatedAt', youtube_updated_at,
    'updatedBy', youtube_updated_by,
    'updatedByIdentity', youtube_updated_by_identity
  )
  into v_connection
  from public.live_room_state
  where room_key = 'daavi';

  if v_connection is null or v_connection->>'videoId' is distinct from p_video_id then
    raise exception 'The YouTube connection changed during verification';
  end if;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    case p_status
      when 'live' then 'youtube.connection.verified'
      when 'upcoming' then 'youtube.connection.upcoming'
      when 'not_live' then 'youtube.connection.not_live'
      when 'ended' then 'youtube.connection.ended'
      when 'unavailable' then 'youtube.connection.unavailable'
      else 'youtube.connection.unverified'
    end,
    'live-room',
    jsonb_build_object('videoId', p_video_id, 'status', p_status)
  );

  return jsonb_build_object('connection', v_connection);
end;
$$;

revoke all on function public.set_live_room_youtube_verification(
  text, text, text, text
) from public, anon, authenticated;

revoke all on function public.set_live_room_youtube(text, text, text)
  from public, anon, authenticated;

grant execute on function public.set_live_room_youtube(text, text, text)
  to service_role;

grant execute on function public.set_live_room_youtube_verification(
  text, text, text, text
) to service_role;
