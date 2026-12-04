begin;

alter table public.live_session_overlays
  add column if not exists text_size integer not null default 20;

alter table public.live_session_overlays
  drop constraint if exists live_session_overlays_position_check,
  drop constraint if exists live_session_overlays_text_size_check,
  add constraint live_session_overlays_position_check check (
    position in (
      'top-left',
      'top-center',
      'top-right',
      'center-left',
      'center',
      'center-right',
      'bottom-left',
      'bottom-center',
      'bottom-right'
    )
  ),
  add constraint live_session_overlays_text_size_check
    check (text_size between 14 and 32);

alter table public.live_customer_moderation
  add column if not exists muted_until timestamptz;

drop function if exists public.set_live_session_pinned_text(
  uuid, text, text, text, text
);

create function public.set_live_session_pinned_text(
  p_session_id uuid,
  p_message text,
  p_position text,
  p_text_size integer,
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
    or p_position not in (
      'top-left',
      'top-center',
      'top-right',
      'center-left',
      'center',
      'center-right',
      'bottom-left',
      'bottom-center',
      'bottom-right'
    )
    or p_text_size is null
    or p_text_size not between 14 and 32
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
      session_id, title, message, position, text_size, is_active, is_pinned,
      expires_at, created_by_role, created_by_identity, updated_by_role,
      updated_by_identity
    )
    values (
      p_session_id, '', btrim(p_message), p_position, p_text_size, true, true,
      null, p_actor_role, btrim(p_actor_identity), p_actor_role,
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
      jsonb_build_object(
        'sessionId', p_session_id,
        'position', p_position,
        'textSize', p_text_size
      )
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
      'textSize', v_overlay.text_size,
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

drop function if exists public.set_live_customer_moderation(
  uuid, uuid, text, text, boolean, text, text
);

create function public.set_live_customer_moderation(
  p_session_id uuid,
  p_customer_id uuid,
  p_customer_name text,
  p_action text,
  p_enabled boolean,
  p_mute_duration_minutes integer,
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
  v_moderation public.live_customer_moderation%rowtype;
begin
  if p_session_id is null
    or p_customer_id is null
    or p_customer_name is null
    or char_length(btrim(p_customer_name)) not between 1 and 60
    or p_customer_name ~ '[[:cntrl:]]'
    or p_action is null
    or p_action not in ('mute', 'block')
    or p_enabled is null
    or (
      p_action = 'mute'
      and p_enabled
      and (
        p_mute_duration_minutes is null
        or p_mute_duration_minutes not in (5, 15, 30, 60)
      )
    )
    or (
      (p_action <> 'mute' or not p_enabled)
      and p_mute_duration_minutes is not null
    )
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid customer moderation action';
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

  insert into public.live_customer_moderation as existing (
    session_id, customer_id, customer_name, is_muted, muted_until,
    is_blocked, updated_at, updated_by_role, updated_by_identity
  )
  values (
    p_session_id,
    p_customer_id,
    btrim(p_customer_name),
    p_action = 'mute' and p_enabled,
    case
      when p_action = 'mute' and p_enabled
        then now() + make_interval(mins => p_mute_duration_minutes)
      else null
    end,
    p_action = 'block' and p_enabled,
    now(),
    p_actor_role,
    btrim(p_actor_identity)
  )
  on conflict (session_id, customer_id) do update
  set customer_name = excluded.customer_name,
      is_muted = case
        when p_action = 'mute' then p_enabled
        else existing.is_muted
      end,
      muted_until = case
        when p_action <> 'mute' then existing.muted_until
        when p_enabled
          then now() + make_interval(mins => p_mute_duration_minutes)
        else null
      end,
      is_blocked = case
        when p_action = 'block' then p_enabled
        else existing.is_blocked
      end,
      updated_at = now(),
      updated_by_role = p_actor_role,
      updated_by_identity = btrim(p_actor_identity)
  returning * into v_moderation;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'live-customer.' || p_action || '.' ||
      case when p_enabled then 'enabled' else 'disabled' end,
    'live-customer',
    p_customer_id::text,
    jsonb_build_object(
      'sessionId', p_session_id,
      'customerName', btrim(p_customer_name),
      'action', p_action,
      'enabled', p_enabled,
      'muteDurationMinutes', p_mute_duration_minutes,
      'mutedUntil', v_moderation.muted_until
    )
  );

  return jsonb_build_object(
    'moderation',
    jsonb_build_object(
      'sessionId', v_moderation.session_id,
      'customerId', v_moderation.customer_id,
      'customerName', v_moderation.customer_name,
      'isMuted', v_moderation.is_muted and (
        v_moderation.muted_until is null or v_moderation.muted_until > now()
      ),
      'mutedUntil', v_moderation.muted_until,
      'isBlocked', v_moderation.is_blocked,
      'updatedAt', v_moderation.updated_at,
      'updatedByRole', v_moderation.updated_by_role,
      'updatedByIdentity', v_moderation.updated_by_identity
    )
  );
end;
$$;

alter function public.set_live_session_pinned_text(
  uuid, text, text, integer, text, text
) set search_path = pg_catalog, public, pg_temp;
alter function public.set_live_customer_moderation(
  uuid, uuid, text, text, boolean, integer, text, text
) set search_path = pg_catalog, public, pg_temp;

revoke all on function public.set_live_session_pinned_text(
  uuid, text, text, integer, text, text
) from public, anon, authenticated;
revoke all on function public.set_live_customer_moderation(
  uuid, uuid, text, text, boolean, integer, text, text
) from public, anon, authenticated;
grant execute on function public.set_live_session_pinned_text(
  uuid, text, text, integer, text, text
) to service_role;
grant execute on function public.set_live_customer_moderation(
  uuid, uuid, text, text, boolean, integer, text, text
) to service_role;

notify pgrst, 'reload schema';

commit;
