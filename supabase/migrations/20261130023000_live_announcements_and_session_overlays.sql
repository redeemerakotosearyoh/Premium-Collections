begin;

alter table public.business_announcements
  add column if not exists overlay_enabled boolean not null default false,
  add column if not exists overlay_position text not null default 'top-center';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.business_announcements'::regclass
      and conname = 'business_announcements_overlay_position_check'
  ) then
    alter table public.business_announcements
      add constraint business_announcements_overlay_position_check
      check (overlay_position in ('top-center', 'bottom-center'));
  end if;
end;
$$;

alter table public.business_settings
  add column if not exists payment_instructions text not null default '';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.business_settings'::regclass
      and conname = 'business_settings_payment_instructions_length_check'
  ) then
    alter table public.business_settings
      add constraint business_settings_payment_instructions_length_check
      check (char_length(payment_instructions) <= 500);
  end if;
end;
$$;

create table if not exists public.live_session_overlays (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.live_session_history (id) on delete restrict,
  title text not null default '' check (char_length(btrim(title)) <= 100),
  message text not null check (char_length(btrim(message)) between 1 and 280),
  position text not null check (position in ('top-center', 'bottom-center')),
  is_active boolean not null default true,
  is_pinned boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by_role text not null check (
    created_by_role in ('business-owner', 'developer')
  ),
  created_by_identity text not null check (
    char_length(btrim(created_by_identity)) between 1 and 120
  ),
  updated_by_role text not null check (
    updated_by_role in ('business-owner', 'developer', 'system')
  ),
  updated_by_identity text not null check (
    char_length(btrim(updated_by_identity)) between 1 and 120
  )
);

create index if not exists live_session_overlays_visibility_idx
  on public.live_session_overlays
    (session_id, is_active, is_pinned, updated_at desc);

create index if not exists live_session_overlays_expiry_idx
  on public.live_session_overlays (expires_at)
  where is_active and expires_at is not null;

alter table public.live_session_overlays enable row level security;

revoke all on table public.live_session_overlays from public, anon, authenticated;
grant select, insert, update on table public.live_session_overlays to service_role;

create or replace function public.save_business_announcement(
  p_announcement_id uuid,
  p_kind text,
  p_title text,
  p_message text,
  p_is_active boolean,
  p_is_pinned boolean,
  p_overlay_enabled boolean,
  p_overlay_position text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_announcement public.business_announcements%rowtype;
  v_action text;
begin
  if p_kind is null
    or p_kind not in (
      'general', 'mobile-money', 'whatsapp', 'delivery', 'shopping-instructions'
    )
    or p_title is null
    or char_length(btrim(p_title)) not between 1 and 100
    or p_message is null
    or char_length(btrim(p_message)) not between 1 and 1000
    or p_is_active is null
    or p_is_pinned is null
    or p_overlay_enabled is null
    or p_overlay_position is null
    or p_overlay_position not in ('top-center', 'bottom-center')
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid business announcement';
  end if;

  if p_announcement_id is null then
    insert into public.business_announcements (
      kind, title, message, is_active, is_pinned, overlay_enabled,
      overlay_position, created_by, updated_by
    )
    values (
      p_kind, btrim(p_title), btrim(p_message), p_is_active, p_is_pinned,
      p_overlay_enabled, p_overlay_position, p_actor_role, p_actor_role
    )
    returning * into v_announcement;
    v_action := 'announcement.created';
  else
    update public.business_announcements
    set kind = p_kind,
        title = btrim(p_title),
        message = btrim(p_message),
        is_active = p_is_active,
        is_pinned = p_is_pinned,
        overlay_enabled = p_overlay_enabled,
        overlay_position = p_overlay_position,
        updated_at = now(),
        updated_by = p_actor_role
    where id = p_announcement_id
    returning * into v_announcement;
    if not found then
      raise exception 'The announcement could not be found';
    end if;
    v_action := 'announcement.updated';
  end if;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    v_action,
    'announcement',
    v_announcement.id::text,
    jsonb_build_object(
      'overlayEnabled', v_announcement.overlay_enabled,
      'overlayPosition', v_announcement.overlay_position
    )
  );

  return jsonb_build_object(
    'id', v_announcement.id,
    'kind', v_announcement.kind,
    'title', v_announcement.title,
    'message', v_announcement.message,
    'isActive', v_announcement.is_active,
    'isPinned', v_announcement.is_pinned,
    'overlayEnabled', v_announcement.overlay_enabled,
    'overlayPosition', v_announcement.overlay_position,
    'createdAt', v_announcement.created_at,
    'updatedAt', v_announcement.updated_at,
    'createdBy', v_announcement.created_by,
    'updatedBy', v_announcement.updated_by
  );
end;
$$;

create or replace function public.save_business_settings_with_payment_instructions(
  p_mobile_money_number text,
  p_mobile_money_account_name text,
  p_whatsapp_number text,
  p_delivery_information text,
  p_shopping_instructions text,
  p_payment_instructions text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_settings public.business_settings%rowtype;
begin
  if p_mobile_money_number is null
    or char_length(p_mobile_money_number) > 40
    or p_mobile_money_account_name is null
    or char_length(p_mobile_money_account_name) > 100
    or p_whatsapp_number is null
    or char_length(p_whatsapp_number) > 40
    or p_delivery_information is null
    or char_length(p_delivery_information) > 500
    or p_shopping_instructions is null
    or char_length(p_shopping_instructions) > 500
    or p_payment_instructions is null
    or char_length(p_payment_instructions) > 500
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid business information';
  end if;

  insert into public.business_settings (
    room_key, mobile_money_number, mobile_money_account_name, whatsapp_number,
    delivery_information, shopping_instructions, payment_instructions,
    updated_at, updated_by
  )
  values (
    'daavi', btrim(p_mobile_money_number), btrim(p_mobile_money_account_name),
    btrim(p_whatsapp_number), btrim(p_delivery_information),
    btrim(p_shopping_instructions), btrim(p_payment_instructions),
    now(), p_actor_role
  )
  on conflict (room_key) do update
  set mobile_money_number = excluded.mobile_money_number,
      mobile_money_account_name = excluded.mobile_money_account_name,
      whatsapp_number = excluded.whatsapp_number,
      delivery_information = excluded.delivery_information,
      shopping_instructions = excluded.shopping_instructions,
      payment_instructions = excluded.payment_instructions,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by
  returning * into v_settings;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'business-settings.updated',
    'business-settings',
    jsonb_build_object('paymentInstructionsConfigured',
      char_length(v_settings.payment_instructions) > 0)
  );

  return jsonb_build_object(
    'mobileMoneyNumber', v_settings.mobile_money_number,
    'mobileMoneyAccountName', v_settings.mobile_money_account_name,
    'whatsAppNumber', v_settings.whatsapp_number,
    'deliveryInformation', v_settings.delivery_information,
    'shoppingInstructions', v_settings.shopping_instructions,
    'paymentInstructions', v_settings.payment_instructions,
    'updatedAt', v_settings.updated_at,
    'updatedBy', v_settings.updated_by
  );
end;
$$;

create or replace function public.save_live_session_overlay(
  p_overlay_id uuid,
  p_session_id uuid,
  p_title text,
  p_message text,
  p_position text,
  p_is_active boolean,
  p_is_pinned boolean,
  p_expires_at timestamptz,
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
  v_action text;
begin
  if p_session_id is null
    or p_title is null
    or char_length(btrim(p_title)) > 100
    or p_message is null
    or char_length(btrim(p_message)) not between 1 and 280
    or p_position is null
    or p_position not in ('top-center', 'bottom-center')
    or p_is_active is null
    or p_is_pinned is null
    or p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or (p_is_active and p_expires_at is not null and p_expires_at <= now()) then
    raise exception 'Invalid live-session overlay';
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

  if p_overlay_id is null then
    insert into public.live_session_overlays (
      session_id, title, message, position, is_active, is_pinned,
      expires_at, created_by_role, created_by_identity, updated_by_role,
      updated_by_identity
    )
    values (
      p_session_id, btrim(p_title), btrim(p_message), p_position, p_is_active,
      p_is_pinned, p_expires_at, p_actor_role, btrim(p_actor_identity),
      p_actor_role, btrim(p_actor_identity)
    )
    returning * into v_overlay;
    v_action := 'session-overlay.created';
  else
    update public.live_session_overlays
    set title = btrim(p_title),
        message = btrim(p_message),
        position = p_position,
        is_active = p_is_active,
        is_pinned = p_is_pinned,
        expires_at = p_expires_at,
        updated_at = now(),
        updated_by_role = p_actor_role,
        updated_by_identity = btrim(p_actor_identity)
    where id = p_overlay_id
      and session_id = p_session_id
    returning * into v_overlay;
    if not found then
      raise exception 'The session overlay could not be found';
    end if;
    v_action := case
      when p_is_active then 'session-overlay.updated'
      else 'session-overlay.deactivated'
    end;
  end if;

  insert into public.audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    v_action,
    'session-overlay',
    v_overlay.id::text
  );

  return jsonb_build_object(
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
  );
end;
$$;

create or replace function public.deactivate_live_session_overlays()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_deactivated integer;
begin
  if old.session_status = 'live'
    and new.session_status = 'offline'
    and old.session_id is not null then
    update public.live_session_overlays
    set is_active = false,
        is_pinned = false,
        updated_at = coalesce(new.session_ended_at, now()),
        updated_by_role = 'system',
        updated_by_identity = 'session-lifecycle'
    where session_id = old.session_id
      and (is_active or is_pinned);

    get diagnostics v_deactivated = row_count;
    if v_deactivated > 0 then
      insert into public.audit_logs (
        actor_role, actor_identity, action, resource_type, resource_id, details
      )
      values (
        'system',
        'session-lifecycle',
        'session-overlays.deactivated',
        'live-session',
        old.session_id::text,
        jsonb_build_object('count', v_deactivated)
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists live_session_overlays_deactivate_on_end
  on public.live_room_state;

create trigger live_session_overlays_deactivate_on_end
after update of session_status on public.live_room_state
for each row
execute function public.deactivate_live_session_overlays();

revoke all on function public.save_business_announcement(
  uuid, text, text, text, boolean, boolean, boolean, text, text, text
) from public, anon, authenticated;
revoke all on function public.save_business_settings_with_payment_instructions(
  text, text, text, text, text, text, text, text
) from public, anon, authenticated;
revoke all on function public.save_live_session_overlay(
  uuid, uuid, text, text, text, boolean, boolean, timestamptz, text, text
) from public, anon, authenticated;
revoke all on function public.deactivate_live_session_overlays()
  from public, anon, authenticated;

grant execute on function public.save_business_announcement(
  uuid, text, text, text, boolean, boolean, boolean, text, text, text
) to service_role;
grant execute on function public.save_business_settings_with_payment_instructions(
  text, text, text, text, text, text, text, text
) to service_role;
grant execute on function public.save_live_session_overlay(
  uuid, uuid, text, text, text, boolean, boolean, timestamptz, text, text
) to service_role;

commit;
