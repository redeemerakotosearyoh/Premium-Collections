begin;

set local lock_timeout = '5s';

do $preflight$
declare
  v_attempt_type text;
  v_attempt_nullable text;
  v_attempt_default text;
  v_attempt_exists boolean;
  v_status_constraint text;
  v_verification_definition text;
  v_report_oid regprocedure;
  v_get_oid regprocedure;
  v_report_definition text;
  v_get_definition text;
  v_report_normalized text;
  v_get_normalized text;
  v_report_source_hash text;
  v_get_source_hash text;
  v_report_is_old boolean;
  v_report_is_target boolean;
  v_get_is_old boolean;
  v_get_is_target boolean;
  v_report_old_logic constant text := $report_old$
    or v_state.youtube_verified_at < v_now - interval '5 minutes'
    then raise exception 'the youtube connection changed'
  $report_old$;
  v_report_target_logic constant text := $report_target$
    or (
      v_state.youtube_verified_at < v_now - interval '5 minutes'
      and not (
        v_state.session_status = 'live'
        and v_state.session_id is not null
        and v_state.session_video_id = p_video_id
      )
    )
    then raise exception 'the youtube connection changed'
  $report_target$;
  v_report_epoch_logic constant text := $report_epoch$
    if v_state.youtube_readiness_epoch is distinct from p_readiness_epoch
    then return jsonb_build_object(
      'accepted', false,
      'status', 'unknown',
      'reason', 'readiness-epoch-changed'
    )
  $report_epoch$;
  v_get_old_logic constant text := $get_old$
    and s.youtube_verified_at >= now() - interval '5 minutes'
    and (
      (s.session_status <> 'live' and p_session_id is null)
      or (
        s.session_status = 'live'
        and p_session_id is not null
        and s.session_id = p_session_id
      )
    )
  $get_old$;
  v_get_target_logic constant text := $get_target$
    and (
      s.youtube_verified_at >= now() - interval '5 minutes'
      or (
        s.session_status = 'live'
        and s.session_id = p_session_id
        and s.session_video_id = p_video_id
      )
    )
  $get_target$;
begin
  if to_regclass('public.youtube_oauth_broadcast_accounts') is null then
    raise exception 'Missing prerequisite table public.youtube_oauth_broadcast_accounts';
  end if;

  if to_regclass('public.live_room_state') is null then
    raise exception 'Missing prerequisite table public.live_room_state';
  end if;

  if to_regclass('public.youtube_playback_readiness') is null then
    raise exception 'Missing prerequisite table public.youtube_playback_readiness';
  end if;

  select udt_name, is_nullable, column_default
    into v_attempt_type, v_attempt_nullable, v_attempt_default
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'youtube_oauth_broadcast_accounts'
    and column_name = 'attempt_id';
  v_attempt_exists := found;

  if v_attempt_exists and (
    v_attempt_type is distinct from 'uuid'
    or v_attempt_nullable is distinct from 'YES'
    or v_attempt_default is not null
  ) then
    raise exception
      'Existing attempt_id column does not match nullable UUID with no default';
  end if;

  select pg_get_constraintdef(con.oid)
    into v_status_constraint
  from pg_constraint con
  join pg_class c on c.oid = con.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'live_room_state'
    and con.conname = 'live_room_state_youtube_status_check';

  if v_status_constraint is distinct from
      $old_constraint$CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'ended'::text, 'unverified'::text])))$old_constraint$
    and v_status_constraint is distinct from
      $new_constraint$CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'upcoming'::text, 'ended'::text, 'unverified'::text, 'unavailable'::text])))$new_constraint$
  then
    raise exception
      'The live_room_state YouTube status constraint differs from the reviewed old and target definitions';
  end if;

  if not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'youtube_oauth_broadcast_accounts'
      and c.relrowsecurity
      and not c.relforcerowsecurity
  ) then
    raise exception
      'Broadcast table RLS state differs from the reviewed production definition';
  end if;

  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'youtube_oauth_broadcast_accounts'
      and t.tgname = 'youtube_oauth_broadcast_metadata_touch'
      and not t.tgisinternal
  ) then
    raise exception 'Expected broadcast metadata trigger is missing';
  end if;

  if to_regprocedure(
    'public.set_live_room_youtube_verification(text,text,text,text)'
  ) is null then
    raise exception 'Expected YouTube verification RPC is missing';
  end if;

  v_verification_definition := pg_get_functiondef(
    to_regprocedure(
      'public.set_live_room_youtube_verification(text,text,text,text)'
    )
  );

  if position('upcoming' in v_verification_definition) = 0
    or position('unavailable' in v_verification_definition) = 0
  then
    raise exception
      'YouTube verification RPC status contract differs from the reviewed production definition';
  end if;

  v_report_oid := to_regprocedure(
    'public.report_live_room_youtube_readiness(text,bigint,bigint,text,uuid,bigint,text)'
  );
  v_get_oid := to_regprocedure(
    'public.get_live_room_youtube_readiness(text,bigint,uuid)'
  );

  if v_report_oid is null or v_get_oid is null then
    raise exception 'Expected YouTube readiness RPC is missing';
  end if;

  v_report_definition := pg_get_functiondef(v_report_oid);
  v_get_definition := pg_get_functiondef(v_get_oid);
  v_report_normalized := lower(
    regexp_replace(v_report_definition, '[[:space:]]+', ' ', 'g')
  );
  v_get_normalized := lower(
    regexp_replace(v_get_definition, '[[:space:]]+', ' ', 'g')
  );
  select md5(btrim(regexp_replace(lower(p.prosrc), '[[:space:]]+', ' ', 'g')))
    into v_report_source_hash
  from pg_proc p
  where p.oid = v_report_oid;
  select md5(btrim(regexp_replace(lower(p.prosrc), '[[:space:]]+', ' ', 'g')))
    into v_get_source_hash
  from pg_proc p
  where p.oid = v_get_oid;

  v_report_is_old := v_report_source_hash =
      'b5803956bff1bee528289b313cf8fe29'
    and
    position(
      btrim(regexp_replace(v_report_old_logic, '[[:space:]]+', ' ', 'g'))
      in v_report_normalized
    ) > 0;
  v_report_is_target := v_report_source_hash =
      'b84cfa6f537695bab170f4ec514cdcde'
    and
    position(
      btrim(regexp_replace(v_report_target_logic, '[[:space:]]+', ' ', 'g'))
      in v_report_normalized
    ) > 0;
  if v_report_is_old = v_report_is_target then
    raise exception
      'Readiness-report RPC does not match exactly one reviewed old or target active-session guard';
  end if;

  v_get_is_old := v_get_source_hash =
      'b750b4c7bc218cbebb4c2af1fb813870'
    and position(
      btrim(regexp_replace(v_get_old_logic, '[[:space:]]+', ' ', 'g'))
      in v_get_normalized
    ) > 0;
  v_get_is_target := v_get_source_hash =
      '041829544170967c5babae23ccecc429'
    and position(
      btrim(regexp_replace(v_get_target_logic, '[[:space:]]+', ' ', 'g'))
      in v_get_normalized
    ) > 0;
  if v_get_is_old = v_get_is_target then
    raise exception
      'Readiness-lookup RPC does not match exactly one reviewed old or target active-session guard';
  end if;

  if position('v_state.youtube_video_id is distinct from p_video_id' in v_report_normalized) = 0
    or position('v_state.youtube_connection_generation is distinct from p_connection_generation' in v_report_normalized) = 0
    or position('v_state.youtube_status is distinct from ''live''' in v_report_normalized) = 0
    or position(
      btrim(regexp_replace(v_report_epoch_logic, '[[:space:]]+', ' ', 'g'))
      in v_report_normalized
    ) = 0
    or position('v_existing.report_sequence >= p_report_sequence' in v_report_normalized) = 0
    or position(
      'v_state.youtube_readiness_player_instance is not null and v_state.youtube_readiness_player_instance is distinct from p_player_instance_id'
      in v_report_normalized
    ) = 0
  then
    raise exception
      'Readiness-report RPC differs from the reviewed connection, epoch, or stale-report fencing logic';
  end if;

  if position('s.youtube_video_id = p_video_id' in v_get_normalized) = 0
    or position('s.youtube_connection_generation = p_connection_generation' in v_get_normalized) = 0
    or position('s.youtube_status = ''live''' in v_get_normalized) = 0
    or position('r.readiness_epoch = s.youtube_readiness_epoch' in v_get_normalized) = 0
  then
    raise exception
      'Readiness-lookup RPC differs from the reviewed connection and epoch matching logic';
  end if;

  if not exists (
    select 1
    from pg_proc p
    where p.oid = v_report_oid
      and p.proowner = 'postgres'::regrole
      and p.prosecdef
      and p.provolatile = 'v'
      and p.proconfig = array['search_path=pg_catalog, public, pg_temp']::text[]
      and array(
        select acl_entry::text
        from unnest(p.proacl) as acl(acl_entry)
        order by acl_entry::text
      ) = array['postgres=X/postgres', 'service_role=X/postgres']::text[]
  ) then
    raise exception
      'Readiness-report RPC owner, security, search_path, volatility, or ACL differs from reviewed production';
  end if;

  if not exists (
    select 1
    from pg_proc p
    where p.oid = v_get_oid
      and p.proowner = 'postgres'::regrole
      and p.prosecdef
      and p.provolatile = 's'
      and p.proconfig = array['search_path=pg_catalog, public, pg_temp']::text[]
      and array(
        select acl_entry::text
        from unnest(p.proacl) as acl(acl_entry)
        order by acl_entry::text
      ) = array['postgres=X/postgres', 'service_role=X/postgres']::text[]
  ) then
    raise exception
      'Readiness-lookup RPC owner, security, search_path, volatility, or ACL differs from reviewed production';
  end if;
end;
$preflight$;

alter table public.youtube_oauth_broadcast_accounts
  add column if not exists attempt_id uuid;

do $status_constraint$
declare
  v_status_constraint text;
begin
  select pg_get_constraintdef(con.oid)
    into v_status_constraint
  from pg_constraint con
  join pg_class c on c.oid = con.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'live_room_state'
    and con.conname = 'live_room_state_youtube_status_check';

  if v_status_constraint is distinct from
    $target_constraint$CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'upcoming'::text, 'ended'::text, 'unverified'::text, 'unavailable'::text])))$target_constraint$
  then
    execute
      'alter table public.live_room_state drop constraint live_room_state_youtube_status_check';
    execute $add_constraint$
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
        )
    $add_constraint$;
  end if;
end;
$status_constraint$;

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

do $postflight$
declare
  v_report_oid regprocedure;
  v_get_oid regprocedure;
  v_report_definition text;
  v_get_definition text;
  v_report_normalized text;
  v_get_normalized text;
  v_report_source_hash text;
  v_get_source_hash text;
  v_constraint text;
  v_report_active_logic constant text := $report_active$
    or (
      v_state.youtube_verified_at < v_now - interval '5 minutes'
      and not (
        v_state.session_status = 'live'
        and v_state.session_id is not null
        and v_state.session_video_id = p_video_id
      )
    )
    then raise exception 'the youtube connection changed'
  $report_active$;
  v_report_epoch_logic constant text := $report_epoch$
    if v_state.youtube_readiness_epoch is distinct from p_readiness_epoch
    then return jsonb_build_object(
      'accepted', false,
      'status', 'unknown',
      'reason', 'readiness-epoch-changed'
    )
  $report_epoch$;
  v_get_active_logic constant text := $get_active$
    and (
      s.youtube_verified_at >= now() - interval '5 minutes'
      or (
        s.session_status = 'live'
        and s.session_id = p_session_id
        and s.session_video_id = p_video_id
      )
    )
  $get_active$;
  v_get_session_logic constant text := $get_session$
    and (
      (s.session_status <> 'live' and p_session_id is null)
      or (
        s.session_status = 'live'
        and p_session_id is not null
        and s.session_id = p_session_id
      )
    )
  $get_session$;
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'youtube_oauth_broadcast_accounts'
      and column_name = 'attempt_id'
      and udt_name = 'uuid'
      and is_nullable = 'YES'
      and column_default is null
  ) then
    raise exception 'Postflight failed: attempt_id is not a nullable UUID without a default';
  end if;

  select pg_get_constraintdef(con.oid)
    into v_constraint
  from pg_constraint con
  join pg_class c on c.oid = con.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'live_room_state'
    and con.conname = 'live_room_state_youtube_status_check';

  if v_constraint is distinct from
    $expected_constraint$CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'upcoming'::text, 'ended'::text, 'unverified'::text, 'unavailable'::text])))$expected_constraint$
  then
    raise exception 'Postflight failed: YouTube status constraint is not the expected definition';
  end if;

  v_report_oid := to_regprocedure(
    'public.report_live_room_youtube_readiness(text,bigint,bigint,text,uuid,bigint,text)'
  );
  v_get_oid := to_regprocedure(
    'public.get_live_room_youtube_readiness(text,bigint,uuid)'
  );

  if v_report_oid is null or v_get_oid is null then
    raise exception 'Postflight failed: readiness RPC signature is missing';
  end if;

  v_report_definition := pg_get_functiondef(v_report_oid);
  v_get_definition := pg_get_functiondef(v_get_oid);
  v_report_normalized := lower(
    regexp_replace(v_report_definition, '[[:space:]]+', ' ', 'g')
  );
  v_get_normalized := lower(
    regexp_replace(v_get_definition, '[[:space:]]+', ' ', 'g')
  );
  select md5(btrim(regexp_replace(lower(p.prosrc), '[[:space:]]+', ' ', 'g')))
    into v_report_source_hash
  from pg_proc p
  where p.oid = v_report_oid;
  select md5(btrim(regexp_replace(lower(p.prosrc), '[[:space:]]+', ' ', 'g')))
    into v_get_source_hash
  from pg_proc p
  where p.oid = v_get_oid;

  if v_report_source_hash is distinct from
      'b84cfa6f537695bab170f4ec514cdcde'
    or v_get_source_hash is distinct from
      '041829544170967c5babae23ccecc429'
    or position(
      btrim(regexp_replace(v_report_active_logic, '[[:space:]]+', ' ', 'g'))
      in v_report_normalized
    ) = 0
    or position(
      btrim(regexp_replace(v_report_epoch_logic, '[[:space:]]+', ' ', 'g'))
      in v_report_normalized
    ) = 0
    or position('v_state.youtube_video_id is distinct from p_video_id' in v_report_normalized) = 0
    or position('v_state.youtube_connection_generation is distinct from p_connection_generation' in v_report_normalized) = 0
    or position('v_state.youtube_status is distinct from ''live''' in v_report_normalized) = 0
    or position('v_existing.report_sequence >= p_report_sequence' in v_report_normalized) = 0
    or position(
      'v_state.youtube_readiness_player_instance is not null and v_state.youtube_readiness_player_instance is distinct from p_player_instance_id'
      in v_report_normalized
    ) = 0
    or position(
      btrim(regexp_replace(v_get_active_logic, '[[:space:]]+', ' ', 'g'))
      in v_get_normalized
    ) = 0
    or position(
      btrim(regexp_replace(v_get_session_logic, '[[:space:]]+', ' ', 'g'))
      in v_get_normalized
    ) = 0
    or position('s.youtube_video_id = p_video_id' in v_get_normalized) = 0
    or position('s.youtube_connection_generation = p_connection_generation' in v_get_normalized) = 0
    or position('s.youtube_status = ''live''' in v_get_normalized) = 0
    or position('r.readiness_epoch = s.youtube_readiness_epoch' in v_get_normalized) = 0
  then
    raise exception
      'Postflight failed: complete active-session, matching-video, or readiness-epoch logic is missing';
  end if;

  if not exists (
    select 1
    from pg_proc p
    where p.oid = v_report_oid
      and p.proowner = 'postgres'::regrole
      and p.prosecdef
      and p.provolatile = 'v'
      and p.proconfig = array['search_path=pg_catalog, public, pg_temp']::text[]
      and array(
        select acl_entry::text
        from unnest(p.proacl) as acl(acl_entry)
        order by acl_entry::text
      ) = array['postgres=X/postgres', 'service_role=X/postgres']::text[]
  ) then
    raise exception 'Postflight failed: readiness-report RPC security properties changed';
  end if;

  if not exists (
    select 1
    from pg_proc p
    where p.oid = v_get_oid
      and p.proowner = 'postgres'::regrole
      and p.prosecdef
      and p.provolatile = 's'
      and p.proconfig = array['search_path=pg_catalog, public, pg_temp']::text[]
      and array(
        select acl_entry::text
        from unnest(p.proacl) as acl(acl_entry)
        order by acl_entry::text
      ) = array['postgres=X/postgres', 'service_role=X/postgres']::text[]
  ) then
    raise exception 'Postflight failed: readiness-lookup RPC security properties changed';
  end if;

  if not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'youtube_oauth_broadcast_accounts'
      and c.relrowsecurity
      and not c.relforcerowsecurity
  ) then
    raise exception 'Postflight failed: broadcast table RLS state changed';
  end if;

  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'youtube_oauth_broadcast_accounts'
      and t.tgname = 'youtube_oauth_broadcast_metadata_touch'
      and not t.tgisinternal
  ) then
    raise exception 'Postflight failed: broadcast metadata trigger is missing';
  end if;
end;
$postflight$;

commit;
