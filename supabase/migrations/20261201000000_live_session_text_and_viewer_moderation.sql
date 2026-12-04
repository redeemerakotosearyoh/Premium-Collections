begin;

create table if not exists public.live_customer_moderation (
  session_id uuid not null
    references public.live_session_history (id) on delete restrict,
  customer_id uuid not null
    references public.customer_identities (id) on delete restrict,
  customer_name text not null check (
    char_length(btrim(customer_name)) between 1 and 60
  ),
  is_muted boolean not null default false,
  is_blocked boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by_role text not null check (
    updated_by_role in ('business-owner', 'developer')
  ),
  updated_by_identity text not null check (
    char_length(btrim(updated_by_identity)) between 1 and 120
  ),
  primary key (session_id, customer_id)
);

create index if not exists live_customer_moderation_session_updated_idx
  on public.live_customer_moderation (session_id, updated_at desc);

alter table public.live_customer_moderation enable row level security;
revoke all on table public.live_customer_moderation
  from public, anon, authenticated;
grant select, insert, update on table public.live_customer_moderation
  to service_role;

create or replace function public.set_live_session_pinned_text(
  p_session_id uuid,
  p_message text,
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
      p_session_id, '', btrim(p_message), 'top-center', true, true, null,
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
      jsonb_build_object('sessionId', p_session_id)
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

create or replace function public.set_live_customer_moderation(
  p_session_id uuid,
  p_customer_id uuid,
  p_customer_name text,
  p_action text,
  p_enabled boolean,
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
    session_id, customer_id, customer_name, is_muted, is_blocked,
    updated_at, updated_by_role, updated_by_identity
  )
  values (
    p_session_id,
    p_customer_id,
    btrim(p_customer_name),
    p_action = 'mute' and p_enabled,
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
      'enabled', p_enabled
    )
  );

  return jsonb_build_object(
    'moderation',
    jsonb_build_object(
      'sessionId', v_moderation.session_id,
      'customerId', v_moderation.customer_id,
      'customerName', v_moderation.customer_name,
      'isMuted', v_moderation.is_muted,
      'isBlocked', v_moderation.is_blocked,
      'updatedAt', v_moderation.updated_at,
      'updatedByRole', v_moderation.updated_by_role,
      'updatedByIdentity', v_moderation.updated_by_identity
    )
  );
end;
$$;

alter function public.set_live_session_pinned_text(uuid, text, text, text)
  set search_path = pg_catalog, public, pg_temp;
alter function public.set_live_customer_moderation(
  uuid, uuid, text, text, boolean, text, text
) set search_path = pg_catalog, public, pg_temp;

revoke all on function public.set_live_session_pinned_text(
  uuid, text, text, text
) from public, anon, authenticated;
revoke all on function public.set_live_customer_moderation(
  uuid, uuid, text, text, boolean, text, text
) from public, anon, authenticated;
grant execute on function public.set_live_session_pinned_text(
  uuid, text, text, text
) to service_role;
grant execute on function public.set_live_customer_moderation(
  uuid, uuid, text, text, boolean, text, text
) to service_role;

commit;
