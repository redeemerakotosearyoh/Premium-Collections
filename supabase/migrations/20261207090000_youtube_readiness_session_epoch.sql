alter table public.live_room_state
  add column if not exists youtube_readiness_epoch bigint not null default 1;

alter table public.youtube_playback_readiness
  add column if not exists readiness_epoch bigint not null default 1;

update public.live_room_state
set youtube_readiness_epoch = greatest(youtube_readiness_epoch, 2),
    youtube_readiness_player_instance = null,
    updated_at = now()
where room_key = 'daavi';

delete from public.youtube_playback_readiness
where room_key = 'daavi';

alter table public.live_room_state
  alter column youtube_readiness_epoch set default 1,
  alter column youtube_readiness_epoch set not null;

update public.youtube_playback_readiness
set readiness_epoch = 1
where readiness_epoch is null
   or readiness_epoch < 1;

alter table public.youtube_playback_readiness
  alter column readiness_epoch set default 1,
  alter column readiness_epoch set not null;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.live_room_state'::regclass
      and conname = 'live_room_state_youtube_readiness_epoch_check'
  ) then
    alter table public.live_room_state
      add constraint live_room_state_youtube_readiness_epoch_check
      check (youtube_readiness_epoch >= 1);
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.youtube_playback_readiness'::regclass
      and conname = 'youtube_playback_readiness_epoch_check'
  ) then
    alter table public.youtube_playback_readiness
      add constraint youtube_playback_readiness_epoch_check
      check (readiness_epoch >= 1);
  end if;
end;
$$;

drop function if exists public.report_live_room_youtube_readiness(
  text, bigint, text, uuid, bigint, text
);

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
    or v_state.youtube_verified_at < v_now - interval '5 minutes' then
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
    and s.youtube_verified_at >= now() - interval '5 minutes'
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

create or replace function public.invalidate_live_room_youtube_readiness(
  p_video_id text,
  p_connection_generation bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_state public.live_room_state%rowtype;
  v_invalidated boolean := false;
begin
  if p_video_id is null
    or p_video_id !~ '^[A-Za-z0-9_-]{11}$'
    or p_connection_generation is null
    or p_connection_generation < 1 then
    raise exception 'Invalid YouTube readiness invalidation';
  end if;

  select *
  into v_state
  from public.live_room_state
  where room_key = 'daavi'
  for update;

  delete from public.youtube_playback_readiness
  where room_key = 'daavi'
    and video_id = p_video_id
    and connection_generation = p_connection_generation;

  if v_state.youtube_video_id = p_video_id
    and v_state.youtube_connection_generation = p_connection_generation then
    update public.live_room_state
    set youtube_readiness_epoch = youtube_readiness_epoch + 1,
        youtube_readiness_player_instance = null,
        updated_at = now()
    where room_key = 'daavi';
    v_invalidated := true;
  end if;

  return jsonb_build_object(
    'invalidated', v_invalidated,
    'readinessEpoch', case
      when v_invalidated then v_state.youtube_readiness_epoch + 1
      else v_state.youtube_readiness_epoch
    end
  );
end;
$$;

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
  v_state public.live_room_state%rowtype;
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

  select *
  into v_state
  from public.live_room_state
  where room_key = 'daavi'
  for update;

  update public.live_room_state
  set youtube_video_id = p_video_id,
      youtube_connection_generation = v_state.youtube_connection_generation + 1,
      youtube_readiness_epoch = v_state.youtube_readiness_epoch + 1,
      youtube_status = 'unverified',
      youtube_verified_at = null,
      youtube_readiness_player_instance = null,
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi';

  delete from public.youtube_playback_readiness
  where room_key = 'daavi';

  select jsonb_build_object(
    'videoId', youtube_video_id,
    'status', youtube_status,
    'verifiedAt', youtube_verified_at,
    'connectionGeneration', youtube_connection_generation,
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
    jsonb_build_object(
      'videoId', p_video_id,
      'status', 'unverified',
      'connectionGeneration', v_connection->>'connectionGeneration'
    )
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
      'live', 'not_live', 'upcoming', 'ended', 'unverified', 'unavailable'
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
      youtube_readiness_epoch = case
        when p_status = 'live' then youtube_readiness_epoch
        else youtube_readiness_epoch + 1
      end,
      youtube_readiness_player_instance = case
        when p_status = 'live' then youtube_readiness_player_instance
        else null
      end,
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi'
    and youtube_video_id = p_video_id;

  if p_status <> 'live' then
    delete from public.youtube_playback_readiness
    where room_key = 'daavi';
  end if;

  select jsonb_build_object(
    'videoId', youtube_video_id,
    'status', youtube_status,
    'verifiedAt', youtube_verified_at,
    'connectionGeneration', youtube_connection_generation,
    'updatedAt', youtube_updated_at,
    'updatedBy', youtube_updated_by,
    'updatedByIdentity', youtube_updated_by_identity
  )
  into v_connection
  from public.live_room_state
  where room_key = 'daavi';

  if v_connection is null
    or v_connection->>'videoId' is distinct from p_video_id then
    raise exception 'The YouTube connection changed during verification';
  end if;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    case
      when p_status = 'live' then 'youtube.connection.verified'
      when p_status = 'upcoming' then 'youtube.connection.upcoming'
      when p_status = 'not_live' then 'youtube.connection.not_live'
      when p_status = 'ended' then 'youtube.connection.ended'
      when p_status = 'unavailable' then 'youtube.connection.unavailable'
      else 'youtube.connection.unverified'
    end,
    'live-room',
    jsonb_build_object('videoId', p_video_id, 'status', p_status)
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
set search_path = pg_catalog, public, pg_temp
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

  update public.live_room_state
  set youtube_status = 'ended',
      youtube_verified_at = null,
      youtube_readiness_epoch = youtube_readiness_epoch + 1,
      youtube_readiness_player_instance = null,
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi'
    and youtube_video_id is not null;

  delete from public.youtube_playback_readiness
  where room_key = 'daavi';

  select jsonb_build_object(
    'videoId', youtube_video_id,
    'status', youtube_status,
    'verifiedAt', youtube_verified_at,
    'connectionGeneration', youtube_connection_generation,
    'updatedAt', youtube_updated_at,
    'updatedBy', youtube_updated_by,
    'updatedByIdentity', youtube_updated_by_identity
  )
  into v_connection
  from public.live_room_state
  where room_key = 'daavi'
    and youtube_video_id is not null;

  if v_connection is not null then
    insert into public.audit_logs (
      actor_role, actor_identity, action, resource_type, details
    )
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

create or replace function public.clear_live_room_youtube(
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid YouTube disconnection';
  end if;

  update public.live_room_state
  set youtube_video_id = null,
      youtube_status = 'unverified',
      youtube_verified_at = null,
      youtube_readiness_epoch = youtube_readiness_epoch + 1,
      youtube_readiness_player_instance = null,
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi';

  delete from public.youtube_playback_readiness
  where room_key = 'daavi';

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'youtube.connection.disconnected',
    'live-room',
    '{}'::jsonb
  );

  return jsonb_build_object('connection', null);
end;
$$;

create or replace function public.set_live_room_session(
  p_is_live boolean,
  p_actor_role text,
  p_video_id text,
  p_actor_identity text,
  p_connection_generation bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_state public.live_room_state%rowtype;
  v_readiness public.youtube_playback_readiness%rowtype;
  v_session_id uuid;
  v_now timestamptz := now();
  v_session jsonb;
  v_changed boolean := false;
begin
  if p_is_live is null
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_connection_generation is null
    or p_connection_generation < 1
    or (p_is_live and (
      p_video_id is null
      or p_video_id !~ '^[A-Za-z0-9_-]{11}$'
    )) then
    raise exception 'Invalid session actor';
  end if;

  select *
  into v_state
  from public.live_room_state
  where room_key = 'daavi'
  for update;

  if p_is_live then
    if v_state.youtube_video_id is distinct from p_video_id
      or v_state.youtube_status is distinct from 'live'
      or v_state.youtube_verified_at is null
      or v_state.youtube_verified_at < v_now - interval '5 minutes'
      or v_state.youtube_connection_generation is distinct from p_connection_generation then
      raise exception 'The YouTube connection is not current and provider-verified';
    end if;

    select *
    into v_readiness
    from public.youtube_playback_readiness
    where room_key = 'daavi'
      and video_id = p_video_id
      and connection_generation = v_state.youtube_connection_generation
      and readiness_epoch = v_state.youtube_readiness_epoch
      and playback_status in ('ready', 'playing')
      and expires_at > v_now
      and (
        (v_state.session_status = 'live' and session_id = v_state.session_id)
        or (v_state.session_status <> 'live' and session_id is null)
      )
    order by server_reported_at desc
    limit 1
    for update;

    if v_readiness.player_instance_id is null then
      raise exception 'The YouTube player is not currently playing';
    end if;

    if v_state.session_status = 'live' then
      v_session_id := v_state.session_id;
    else
      v_session_id := gen_random_uuid();
      insert into public.live_session_history (
        id, video_id, started_at, started_by, started_by_identity
      )
      values (
        v_session_id, p_video_id, v_now, p_actor_role, btrim(p_actor_identity)
      );
      update public.live_room_state
      set session_id = v_session_id,
          session_video_id = p_video_id,
          session_status = 'live',
          session_started_at = v_now,
          session_ended_at = null,
          session_updated_at = v_now,
          session_updated_by = p_actor_role,
          session_updated_by_identity = btrim(p_actor_identity),
          updated_at = v_now
      where room_key = 'daavi';
      v_changed := true;

      update public.youtube_playback_readiness
      set session_id = v_session_id,
          updated_at = v_now
      where room_key = 'daavi'
        and player_instance_id = v_readiness.player_instance_id
        and readiness_epoch = v_state.youtube_readiness_epoch;
    end if;
  elsif v_state.session_status = 'live' then
    v_session_id := v_state.session_id;
    update public.live_session_history
    set ended_at = v_now,
        ended_by = p_actor_role,
        ended_by_identity = btrim(p_actor_identity)
    where id = v_session_id;
    update public.live_room_state
    set session_status = 'offline',
        session_ended_at = v_now,
        session_updated_at = v_now,
        session_updated_by = p_actor_role,
        session_updated_by_identity = btrim(p_actor_identity),
        youtube_readiness_epoch = youtube_readiness_epoch + 1,
        youtube_readiness_player_instance = null,
        updated_at = v_now
    where room_key = 'daavi';
    delete from public.youtube_playback_readiness
    where room_key = 'daavi';
    v_changed := true;
  else
    v_session_id := v_state.session_id;
  end if;

  if v_changed then
    insert into public.audit_logs (
      actor_role, actor_identity, action, resource_type, resource_id, details
    )
    values (
      p_actor_role,
      btrim(p_actor_identity),
      case when p_is_live then 'live-session.started' else 'live-session.ended' end,
      'live-session',
      v_session_id::text,
      jsonb_build_object('videoId', coalesce(p_video_id, v_state.youtube_video_id))
    );
  end if;

  select jsonb_build_object(
    'sessionId', session_id,
    'videoId', session_video_id,
    'status', session_status,
    'readinessEpoch', youtube_readiness_epoch,
    'startedAt', session_started_at,
    'endedAt', session_ended_at,
    'updatedAt', session_updated_at,
    'updatedBy', session_updated_by,
    'updatedByIdentity', session_updated_by_identity
  )
  into v_session
  from public.live_room_state
  where room_key = 'daavi';

  return jsonb_build_object('session', v_session, 'changed', v_changed);
end;
$$;

drop function if exists public.set_live_room_session(boolean, text, text, text);

revoke all on function public.report_live_room_youtube_readiness(
  text, bigint, bigint, text, uuid, bigint, text
) from public, anon, authenticated;
revoke all on function public.get_live_room_youtube_readiness(text, bigint, uuid)
  from public, anon, authenticated;
revoke all on function public.invalidate_live_room_youtube_readiness(text, bigint)
  from public, anon, authenticated;
revoke all on function public.set_live_room_youtube(text, text, text)
  from public, anon, authenticated;
revoke all on function public.set_live_room_youtube_verification(text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.set_live_room_youtube_status(text, text, text)
  from public, anon, authenticated;
revoke all on function public.clear_live_room_youtube(text, text)
  from public, anon, authenticated;
revoke all on function public.set_live_room_session(boolean, text, text, text, bigint)
  from public, anon, authenticated;

grant execute on function public.report_live_room_youtube_readiness(
  text, bigint, bigint, text, uuid, bigint, text
) to service_role;
grant execute on function public.get_live_room_youtube_readiness(text, bigint, uuid)
  to service_role;
grant execute on function public.invalidate_live_room_youtube_readiness(text, bigint)
  to service_role;
grant execute on function public.set_live_room_youtube(text, text, text)
  to service_role;
grant execute on function public.set_live_room_youtube_verification(text, text, text, text)
  to service_role;
grant execute on function public.set_live_room_youtube_status(text, text, text)
  to service_role;
grant execute on function public.clear_live_room_youtube(text, text)
  to service_role;
grant execute on function public.set_live_room_session(boolean, text, text, text, bigint)
  to service_role;
