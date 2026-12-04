alter table public.live_room_state
  add column if not exists session_paused boolean not null default false;

create or replace function public.reset_live_room_pause_state()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.session_id is distinct from old.session_id
    or new.session_status <> 'live' then
    new.session_paused := false;
  end if;
  return new;
end;
$$;

drop trigger if exists live_room_state_reset_pause on public.live_room_state;
create trigger live_room_state_reset_pause
before update of session_id, session_status on public.live_room_state
for each row
execute function public.reset_live_room_pause_state();

create or replace function public.set_live_room_session_paused(
  p_is_paused boolean,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state live_room_state%rowtype;
  v_changed boolean := false;
begin
  if p_is_paused is null
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid live-session pause update';
  end if;

  select *
  into v_state
  from live_room_state
  where room_key = 'daavi'
  for update;

  if v_state.session_status <> 'live' then
    raise exception 'Start the Premium Collections live before changing its pause state';
  end if;

  if v_state.session_paused is distinct from p_is_paused then
    update live_room_state
    set session_paused = p_is_paused,
        session_updated_at = now(),
        session_updated_by = p_actor_role,
        session_updated_by_identity = btrim(p_actor_identity),
        updated_at = now()
    where room_key = 'daavi'
    returning * into v_state;
    v_changed := true;

    insert into audit_logs (
      actor_role, actor_identity, action, resource_type, resource_id, details
    )
    values (
      p_actor_role,
      btrim(p_actor_identity),
      case when p_is_paused then 'live-session.paused' else 'live-session.resumed' end,
      'live-session',
      v_state.session_id::text,
      jsonb_build_object('videoId', v_state.session_video_id)
    );
  end if;

  return jsonb_build_object(
    'session', jsonb_build_object(
      'sessionId', v_state.session_id,
      'videoId', v_state.session_video_id,
      'status', v_state.session_status,
      'isPaused', v_state.session_paused,
      'startedAt', v_state.session_started_at,
      'endedAt', v_state.session_ended_at,
      'updatedAt', v_state.session_updated_at,
      'updatedBy', v_state.session_updated_by,
      'updatedByIdentity', v_state.session_updated_by_identity
    ),
    'changed', v_changed
  );
end;
$$;

revoke all on function public.reset_live_room_pause_state()
  from public, anon, authenticated;
revoke all on function public.set_live_room_session_paused(boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.set_live_room_session_paused(boolean, text, text)
  to service_role;
