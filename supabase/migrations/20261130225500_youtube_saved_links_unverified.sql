update public.live_room_state
set youtube_status = case
      when youtube_status = 'live' then 'unverified'
      else youtube_status
    end,
    youtube_verified_at = null
where youtube_video_id is not null;

create or replace function public.set_live_room_youtube(
  p_video_id text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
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

  update live_room_state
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
  from live_room_state
  where room_key = 'daavi';

  insert into audit_logs (actor_role, actor_identity, action, resource_type, details)
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'youtube.connection.updated',
    'live-room',
    jsonb_build_object('videoId', p_video_id)
  );

  return jsonb_build_object('connection', v_connection);
end;
$$;

create or replace function public.set_live_room_youtube_status(
  p_status text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_connection jsonb;
begin
  if p_status is distinct from 'ended'
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid YouTube connection status update';
  end if;

  update live_room_state
  set youtube_status = 'ended',
      youtube_verified_at = null,
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi'
    and youtube_video_id is not null;

  select jsonb_build_object(
    'videoId', youtube_video_id,
    'status', youtube_status,
    'verifiedAt', youtube_verified_at,
    'updatedAt', youtube_updated_at,
    'updatedBy', youtube_updated_by,
    'updatedByIdentity', youtube_updated_by_identity
  )
  into v_connection
  from live_room_state
  where room_key = 'daavi'
    and youtube_video_id is not null;

  if v_connection is not null then
    insert into audit_logs (actor_role, actor_identity, action, resource_type, details)
    values (
      p_actor_role,
      btrim(p_actor_identity),
      'youtube.connection.ended',
      'live-room',
      jsonb_build_object('videoId', v_connection->>'videoId')
    );
  end if;

  return jsonb_build_object('connection', v_connection);
end;
$$;

revoke all on function public.set_live_room_youtube(text, text, text)
  from public, anon, authenticated;
revoke all on function public.set_live_room_youtube_status(text, text, text)
  from public, anon, authenticated;

grant execute on function public.set_live_room_youtube(text, text, text)
  to service_role;
grant execute on function public.set_live_room_youtube_status(text, text, text)
  to service_role;
