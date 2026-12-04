begin;

drop function if exists public.set_live_session_pinned_text(
  uuid, text, text, text
);

create function public.set_live_session_pinned_text(
  p_session_id uuid,
  p_message text,
  p_position text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_current_session_id uuid;
  v_overlay public.live_session_overlays%rowtype;
  v_changed integer;
begin
  if p_session_id is null
    or (p_message is not null and (
      char_length(btrim(p_message)) not between 1 and 280
      or p_message ~ '[[:cntrl:]]'
    ))
    or p_position is null
    or p_position not in ('top-center', 'bottom-center')
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid pinned live text';
  end if;

  select session_id
  into v_current_session_id
  from public.live_room_state
  where room_key = 'daavi'
    and session_status = 'live'
  for update;
  if not found or v_current_session_id is distinct from p_session_id then
    raise exception 'The live session is not active';
  end if;

  update public.live_session_overlays
  set is_active = false,
      is_pinned = false,
      updated_at = now(),
      updated_by_role = p_actor_role,
      updated_by_identity = btrim(p_actor_identity)
  where session_id = p_session_id
    and (is_active or is_pinned);
  get diagnostics v_changed = row_count;

  if p_message is not null then
    insert into public.live_session_overlays (
      session_id, title, message, position, is_active, is_pinned, expires_at,
      created_by_role, created_by_identity, updated_by_role,
      updated_by_identity
    )
    values (
      p_session_id, '', btrim(p_message), p_position, true, true, null,
      p_actor_role, btrim(p_actor_identity), p_actor_role,
      btrim(p_actor_identity)
    )
    returning * into v_overlay;
  end if;

  if p_message is not null or v_changed > 0 then
    insert into public.audit_logs (
      actor_role, actor_identity, action, resource_type, resource_id, details
    )
    values (
      p_actor_role,
      btrim(p_actor_identity),
      case
        when p_message is null then 'session-overlay.pinned-text-cleared'
        else 'session-overlay.pinned-text-set'
      end,
      'live-session',
      p_session_id::text,
      jsonb_build_object('sessionId', p_session_id, 'position', p_position)
    );
  end if;

  if p_message is null then
    return jsonb_build_object('overlay', null);
  end if;

  return jsonb_build_object(
    'overlay',
    jsonb_build_object(
      'id', v_overlay.id,
      'sessionId', v_overlay.session_id,
      'title', v_overlay.title,
      'message', v_overlay.message,
      'position', v_overlay.position,
      'isActive', v_overlay.is_active,
      'isPinned', v_overlay.is_pinned,
      'expiresAt', v_overlay.expires_at,
      'createdAt', v_overlay.created_at,
      'updatedAt', v_overlay.updated_at,
      'createdByRole', v_overlay.created_by_role,
      'createdByIdentity', v_overlay.created_by_identity,
      'updatedByRole', v_overlay.updated_by_role,
      'updatedByIdentity', v_overlay.updated_by_identity
    )
  );
end;
$$;

alter function public.set_live_session_pinned_text(
  uuid, text, text, text, text
) set search_path = pg_catalog, public, pg_temp;
revoke all on function public.set_live_session_pinned_text(
  uuid, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.set_live_session_pinned_text(
  uuid, text, text, text, text
) to service_role;

notify pgrst, 'reload schema';

commit;
