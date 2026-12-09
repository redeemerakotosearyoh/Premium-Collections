begin;

create or replace function public.report_live_room_youtube_readiness(
  p_video_id text,
  p_connection_generation bigint,
  p_readiness_epoch bigint,
  p_reporter_identity text,
  p_player_instance_id uuid,
  p_report_sequence bigint,
  p_playback_status text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_state public.live_room_state%rowtype;
  v_now timestamptz := now();
  v_expires_at timestamptz := now() + interval '45 seconds';
  v_existing public.youtube_playback_readiness%rowtype;
  v_assigned_owner public.youtube_playback_readiness%rowtype;
begin
  if p_video_id is null
    or p_video_id !~ '^[A-Za-z0-9_-]{11}$'
    or p_connection_generation is null
    or p_connection_generation < 1
    or p_readiness_epoch is null
    or p_readiness_epoch < 1
    or p_reporter_identity is null
    or char_length(btrim(p_reporter_identity)) not between 1 and 120
    or p_player_instance_id is null
    or p_report_sequence is null
    or p_report_sequence < 1
    or p_playback_status is null
    or p_playback_status not in (
      'checking', 'ready', 'playing', 'paused', 'buffering', 'ended',
      'unavailable', 'error'
    ) then
    raise exception 'Invalid YouTube readiness report';
  end if;

  select *
  into v_state
  from public.live_room_state
  where room_key = 'daavi'
  for update;

  if v_state.youtube_video_id is distinct from p_video_id
    or v_state.youtube_connection_generation is distinct from p_connection_generation
    or v_state.youtube_status is distinct from 'live'
    or v_state.youtube_verified_at is null
    or (
      v_state.youtube_verified_at < v_now - interval '5 minutes'
      and not (
        v_state.session_status = 'live'
        and v_state.session_id is not null
        and v_state.session_video_id = p_video_id
      )
    ) then
    raise exception 'The YouTube connection changed';
  end if;

  if v_state.youtube_readiness_epoch is distinct from p_readiness_epoch then
    return jsonb_build_object(
      'accepted', false,
      'status', 'unknown',
      'reason', 'readiness-epoch-changed'
    );
  end if;

  select *
  into v_existing
  from public.youtube_playback_readiness
  where room_key = 'daavi'
    and player_instance_id = p_player_instance_id;

  if v_existing.player_instance_id is not null
    and v_existing.report_sequence >= p_report_sequence
    and v_existing.connection_generation = p_connection_generation
    and v_existing.video_id = p_video_id then
    return jsonb_build_object(
      'accepted', false,
      'status', v_existing.playback_status,
      'expiresAt', v_existing.expires_at
    );
  end if;

  if v_state.youtube_readiness_player_instance is not null
    and v_state.youtube_readiness_player_instance is distinct from p_player_instance_id then
    select *
    into v_assigned_owner
    from public.youtube_playback_readiness
    where room_key = 'daavi'
      and player_instance_id = v_state.youtube_readiness_player_instance
      and video_id = p_video_id
      and connection_generation = p_connection_generation
      and readiness_epoch = p_readiness_epoch
      and expires_at > v_now;

    if v_assigned_owner.player_instance_id is not null then
      return jsonb_build_object(
        'accepted', false,
        'status', 'unknown',
        'expiresAt', v_assigned_owner.expires_at
      );
    end if;

    delete from public.youtube_playback_readiness
    where room_key = 'daavi'
      and player_instance_id = v_state.youtube_readiness_player_instance;
  end if;

  if p_playback_status in ('checking', 'ready', 'playing') then
    update public.live_room_state
    set youtube_readiness_player_instance = p_player_instance_id,
        updated_at = v_now
    where room_key = 'daavi';
  end if;

  insert into public.youtube_playback_readiness (
    room_key, video_id, connection_generation, readiness_epoch, session_id,
    reporter_identity, player_instance_id, report_sequence, playback_status,
    server_reported_at, expires_at, updated_at
  )
  values (
    'daavi', p_video_id, p_connection_generation, p_readiness_epoch,
    case when v_state.session_status = 'live' then v_state.session_id else null end,
    btrim(p_reporter_identity), p_player_instance_id, p_report_sequence,
    p_playback_status, v_now, v_expires_at, v_now
  )
  on conflict (room_key, player_instance_id) do update
  set video_id = excluded.video_id,
      connection_generation = excluded.connection_generation,
      readiness_epoch = excluded.readiness_epoch,
      session_id = excluded.session_id,
      reporter_identity = excluded.reporter_identity,
      report_sequence = excluded.report_sequence,
      playback_status = excluded.playback_status,
      server_reported_at = excluded.server_reported_at,
      expires_at = excluded.expires_at,
      updated_at = excluded.updated_at;

  return jsonb_build_object(
    'accepted', true,
    'status', p_playback_status,
    'expiresAt', v_expires_at
  );
end;
$$;

create or replace function public.get_live_room_youtube_readiness(
  p_video_id text,
  p_connection_generation bigint,
  p_session_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'status', r.playback_status,
    'playing', r.playback_status = 'playing',
    'expiresAt', r.expires_at,
    'playerInstanceId', r.player_instance_id,
    'sequence', r.report_sequence,
    'videoId', r.video_id,
    'connectionGeneration', r.connection_generation,
    'readinessEpoch', r.readiness_epoch,
    'sessionId', r.session_id
  )
  from public.live_room_state as s
  left join public.youtube_playback_readiness as r
    on r.room_key = s.room_key
   and r.video_id = p_video_id
   and r.connection_generation = p_connection_generation
   and r.readiness_epoch = s.youtube_readiness_epoch
   and r.expires_at > now()
   and r.playback_status in ('ready', 'playing')
   and (
     (s.session_status <> 'live' and p_session_id is null and r.session_id is null)
     or (
       s.session_status = 'live'
       and s.session_id = p_session_id
       and r.session_id = p_session_id
     )
   )
  where s.room_key = 'daavi'
    and s.youtube_video_id = p_video_id
    and s.youtube_connection_generation = p_connection_generation
    and s.youtube_status = 'live'
    and s.youtube_verified_at is not null
    and (
      s.youtube_verified_at >= now() - interval '5 minutes'
      or (
        s.session_status = 'live'
        and s.session_id = p_session_id
        and s.session_video_id = p_video_id
      )
    )
    and (
      (s.session_status <> 'live' and p_session_id is null)
      or (
        s.session_status = 'live'
        and p_session_id is not null
        and s.session_id = p_session_id
      )
    )
  order by r.server_reported_at desc
  limit 1;
$$;

commit;
