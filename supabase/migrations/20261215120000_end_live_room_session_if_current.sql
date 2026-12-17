begin;

create or replace function public.end_live_room_session_if_current(
  p_expected_session_id uuid,
  p_actor_role text,
  p_actor_identity text,
  p_connection_generation bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_state public.live_room_state%rowtype;
begin
  if p_expected_session_id is null
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_connection_generation is null
    or p_connection_generation < 1 then
    raise exception 'Invalid session actor or expected session';
  end if;

  select *
  into v_state
  from public.live_room_state
  where room_key = 'daavi'
  for update;

  if not found then
    raise exception 'The Premium Collections session state is unavailable';
  end if;

  if v_state.session_id is distinct from p_expected_session_id then
    return jsonb_build_object(
      'session',
      jsonb_build_object(
        'sessionId', v_state.session_id,
        'videoId', v_state.session_video_id,
        'status', v_state.session_status,
        'readinessEpoch', v_state.youtube_readiness_epoch,
        'startedAt', v_state.session_started_at,
        'endedAt', v_state.session_ended_at,
        'updatedAt', v_state.session_updated_at,
        'updatedBy', v_state.session_updated_by,
        'updatedByIdentity', v_state.session_updated_by_identity
      ),
      'changed', false,
      'stale', true
    );
  end if;

  return public.set_live_room_session(
    false,
    p_actor_role,
    null,
    p_actor_identity,
    p_connection_generation
  );
end;
$$;

revoke all on function public.end_live_room_session_if_current(
  uuid, text, text, bigint
) from public, anon, authenticated;

grant execute on function public.end_live_room_session_if_current(
  uuid, text, text, bigint
) to service_role;

commit;
