create table if not exists public.live_room_state (
  room_key text primary key default 'daavi' check (room_key = 'daavi'),
  youtube_video_id text check (
    youtube_video_id is null or youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'
  ),
  youtube_updated_at timestamptz,
  youtube_updated_by text check (
    youtube_updated_by is null or youtube_updated_by in ('business-owner', 'developer')
  ),
  youtube_updated_by_identity text,
  session_id uuid,
  session_video_id text check (
    session_video_id is null or session_video_id ~ '^[A-Za-z0-9_-]{11}$'
  ),
  session_status text not null default 'offline' check (
    session_status in ('live', 'offline')
  ),
  session_started_at timestamptz,
  session_ended_at timestamptz,
  session_updated_at timestamptz,
  session_updated_by text check (
    session_updated_by is null or session_updated_by in ('business-owner', 'developer')
  ),
  session_updated_by_identity text,
  updated_at timestamptz not null default now()
);

insert into public.live_room_state (room_key)
values ('daavi')
on conflict (room_key) do nothing;

create table if not exists public.live_session_history (
  id uuid primary key,
  video_id text not null check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  started_at timestamptz not null,
  ended_at timestamptz,
  started_by text not null check (started_by in ('business-owner', 'developer')),
  started_by_identity text not null,
  ended_by text check (ended_by is null or ended_by in ('business-owner', 'developer')),
  ended_by_identity text,
  created_at timestamptz not null default now()
);

create index if not exists live_session_history_started_at_idx
  on public.live_session_history (started_at desc);

create table if not exists public.live_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  customer_id uuid references public.customer_identities (id) on delete set null,
  author_name text not null check (char_length(btrim(author_name)) between 1 and 80),
  actor_role text not null check (actor_role in ('customer', 'business-owner', 'developer')),
  message text not null check (char_length(btrim(message)) between 1 and 280),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by text check (removed_by is null or removed_by in ('business-owner', 'developer'))
);

create index if not exists live_messages_session_created_idx
  on public.live_messages (session_id, created_at desc);

create table if not exists public.live_reactions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  customer_id uuid references public.customer_identities (id) on delete set null,
  author_name text not null check (char_length(btrim(author_name)) between 1 and 80),
  actor_role text not null check (actor_role in ('customer', 'business-owner', 'developer')),
  emoji text not null check (emoji in ('❤️', '👏', '🔥', '😍')),
  created_at timestamptz not null default now()
);

create index if not exists live_reactions_session_created_idx
  on public.live_reactions (session_id, created_at desc);

create table if not exists public.live_claims (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.live_messages (id) on delete cascade,
  session_id uuid not null references public.live_session_history (id) on delete cascade,
  customer_id uuid references public.customer_identities (id) on delete set null,
  tiktok_name text not null check (char_length(btrim(tiktok_name)) between 1 and 80),
  status text not null default 'new' check (
    status in ('new', 'noted', 'labelled', 'completed', 'cancelled')
  ),
  garment_label text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null check (updated_by in ('customer', 'business-owner', 'developer'))
);

create index if not exists live_claims_session_created_idx
  on public.live_claims (session_id, created_at desc);

create table if not exists public.business_announcements (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'general' check (
    kind in ('general', 'mobile-money', 'whatsapp', 'delivery', 'shopping-instructions')
  ),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  message text not null check (char_length(btrim(message)) between 1 and 1000),
  is_active boolean not null default true,
  is_pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text not null check (created_by in ('business-owner', 'developer')),
  updated_by text not null check (updated_by in ('business-owner', 'developer'))
);

create index if not exists business_announcements_visible_idx
  on public.business_announcements (is_active, is_pinned desc, updated_at desc);

create table if not exists public.business_settings (
  room_key text primary key default 'daavi' check (room_key = 'daavi'),
  mobile_money_number text not null default '',
  mobile_money_account_name text not null default '',
  whatsapp_number text not null default '',
  delivery_information text not null default '',
  shopping_instructions text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'developer' check (
    updated_by in ('business-owner', 'developer')
  )
);

insert into public.business_settings (room_key)
values ('daavi')
on conflict (room_key) do nothing;

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_role text not null check (actor_role in ('business-owner', 'developer', 'system')),
  actor_identity text not null check (char_length(btrim(actor_identity)) between 1 and 120),
  action text not null check (char_length(btrim(action)) between 1 and 100),
  resource_type text not null check (char_length(btrim(resource_type)) between 1 and 80),
  resource_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_created_at_idx
  on public.audit_logs (created_at desc);

alter table public.live_room_state enable row level security;
alter table public.live_session_history enable row level security;
alter table public.live_messages enable row level security;
alter table public.live_reactions enable row level security;
alter table public.live_claims enable row level security;
alter table public.business_announcements enable row level security;
alter table public.business_settings enable row level security;
alter table public.audit_logs enable row level security;

revoke all on table
  public.live_room_state,
  public.live_session_history,
  public.live_messages,
  public.live_reactions,
  public.live_claims,
  public.business_announcements,
  public.business_settings,
  public.audit_logs
from anon, authenticated;

grant all on table
  public.live_room_state,
  public.live_session_history,
  public.live_messages,
  public.live_reactions,
  public.live_claims,
  public.business_announcements,
  public.business_settings,
  public.audit_logs
to service_role;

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
      youtube_updated_at = now(),
      youtube_updated_by = p_actor_role,
      youtube_updated_by_identity = btrim(p_actor_identity),
      updated_at = now()
  where room_key = 'daavi';

  select jsonb_build_object(
    'videoId', youtube_video_id,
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

create or replace function public.set_live_room_session(
  p_is_live boolean,
  p_actor_role text,
  p_video_id text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state live_room_state%rowtype;
  v_session_id uuid;
  v_now timestamptz := now();
  v_session jsonb;
  v_changed boolean := false;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid session actor';
  end if;

  select *
  into v_state
  from live_room_state
  where room_key = 'daavi'
  for update;

  if p_is_live and v_state.session_status = 'live' then
    v_session_id := v_state.session_id;
  elsif p_is_live then
    if p_video_id is null or p_video_id !~ '^[A-Za-z0-9_-]{11}$' then
      raise exception 'Connect a YouTube video before starting the live session';
    end if;
    v_session_id := gen_random_uuid();
    insert into live_session_history (
      id, video_id, started_at, started_by, started_by_identity
    )
    values (
      v_session_id, p_video_id, v_now, p_actor_role, btrim(p_actor_identity)
    );
    update live_room_state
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
  elsif v_state.session_status = 'live' then
    v_session_id := v_state.session_id;
    update live_session_history
    set ended_at = v_now,
        ended_by = p_actor_role,
        ended_by_identity = btrim(p_actor_identity)
    where id = v_session_id;
    update live_room_state
    set session_status = 'offline',
        session_ended_at = v_now,
        session_updated_at = v_now,
        session_updated_by = p_actor_role,
        session_updated_by_identity = btrim(p_actor_identity),
        updated_at = v_now
    where room_key = 'daavi';
    v_changed := true;
  else
    v_session_id := v_state.session_id;
  end if;

  if v_changed then
    insert into audit_logs (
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
    'startedAt', session_started_at,
    'endedAt', session_ended_at,
    'updatedAt', session_updated_at,
    'updatedBy', session_updated_by,
    'updatedByIdentity', session_updated_by_identity
  )
  into v_session
  from live_room_state
  where room_key = 'daavi';

  return jsonb_build_object('session', v_session, 'changed', v_changed);
end;
$$;

create or replace function public.create_live_message(
  p_session_id uuid,
  p_customer_id uuid,
  p_author_name text,
  p_actor_role text,
  p_actor_identity text,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_message live_messages%rowtype;
  v_claim live_claims%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('customer', 'business-owner', 'developer')
    or (p_actor_role <> 'customer' and (
      p_actor_identity is null
      or char_length(btrim(p_actor_identity)) not between 1 and 120
      or p_actor_identity ~ '[[:cntrl:]]'
    ))
    or char_length(btrim(p_author_name)) not between 1 and 80
    or char_length(btrim(p_message)) not between 1 and 280 then
    raise exception 'Invalid live comment';
  end if;
  if not exists (
    select 1 from live_room_state
    where room_key = 'daavi'
      and session_status = 'live'
      and session_id = p_session_id
  ) then
    raise exception 'The Daavi''s Live session is not active';
  end if;

  insert into live_messages (
    session_id, customer_id, author_name, actor_role, message
  )
  values (
    p_session_id, p_customer_id, btrim(p_author_name), p_actor_role, btrim(p_message)
  )
  returning * into v_message;

  if p_actor_role = 'customer' and upper(btrim(p_message)) = 'W' then
    insert into live_claims (
      message_id, session_id, customer_id, tiktok_name, updated_by
    )
    values (
      v_message.id, p_session_id, p_customer_id, btrim(p_author_name), 'customer'
    )
    returning * into v_claim;
  end if;
  if p_actor_role in ('business-owner', 'developer') then
    insert into audit_logs (
      actor_role, actor_identity, action, resource_type, resource_id
    )
    values (
      p_actor_role, btrim(p_actor_identity), 'live-message.sent',
      'live-message', v_message.id::text
    );
  end if;

  return jsonb_build_object(
    'message', jsonb_build_object(
      'id', v_message.id,
      'sessionId', v_message.session_id,
      'customerId', v_message.customer_id,
      'authorName', v_message.author_name,
      'actorRole', v_message.actor_role,
      'message', v_message.message,
      'createdAt', v_message.created_at,
      'removedAt', v_message.removed_at
    ),
    'claim', case when v_claim.id is null then null else jsonb_build_object(
      'id', v_claim.id,
      'messageId', v_claim.message_id,
      'sessionId', v_claim.session_id,
      'customerId', v_claim.customer_id,
      'tiktokName', v_claim.tiktok_name,
      'status', v_claim.status,
      'garmentLabel', v_claim.garment_label,
      'notes', v_claim.notes,
      'createdAt', v_claim.created_at,
      'updatedAt', v_claim.updated_at,
      'updatedBy', v_claim.updated_by
    ) end
  );
end;
$$;

create or replace function public.create_live_reaction(
  p_session_id uuid,
  p_customer_id uuid,
  p_author_name text,
  p_actor_role text,
  p_actor_identity text,
  p_emoji text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reaction live_reactions%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('customer', 'business-owner', 'developer')
    or (p_actor_role <> 'customer' and (
      p_actor_identity is null
      or char_length(btrim(p_actor_identity)) not between 1 and 120
      or p_actor_identity ~ '[[:cntrl:]]'
    ))
    or char_length(btrim(p_author_name)) not between 1 and 80
    or p_emoji not in ('❤️', '👏', '🔥', '😍') then
    raise exception 'Invalid live reaction';
  end if;
  if not exists (
    select 1 from live_room_state
    where room_key = 'daavi'
      and session_status = 'live'
      and session_id = p_session_id
  ) then
    raise exception 'The Daavi''s Live session is not active';
  end if;

  insert into live_reactions (
    session_id, customer_id, author_name, actor_role, emoji
  )
  values (
    p_session_id, p_customer_id, btrim(p_author_name), p_actor_role, p_emoji
  )
  returning * into v_reaction;
  if p_actor_role in ('business-owner', 'developer') then
    insert into audit_logs (
      actor_role, actor_identity, action, resource_type, resource_id
    )
    values (
      p_actor_role, btrim(p_actor_identity), 'live-reaction.sent',
      'live-reaction', v_reaction.id::text
    );
  end if;

  return jsonb_build_object(
    'id', v_reaction.id,
    'sessionId', v_reaction.session_id,
    'customerId', v_reaction.customer_id,
    'authorName', v_reaction.author_name,
    'actorRole', v_reaction.actor_role,
    'emoji', v_reaction.emoji,
    'createdAt', v_reaction.created_at
  );
end;
$$;

create or replace function public.remove_live_message(
  p_message_id uuid,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_message live_messages%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid moderation actor';
  end if;
  update live_messages
  set removed_at = now(),
      removed_by = p_actor_role
  where id = p_message_id
    and removed_at is null
  returning * into v_message;
  if not found then
    raise exception 'The live comment is unavailable or already removed';
  end if;

  insert into audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id
  )
  values (
    p_actor_role, btrim(p_actor_identity), 'live-message.removed',
    'live-message', p_message_id::text
  );

  return jsonb_build_object(
    'id', v_message.id,
    'removedAt', v_message.removed_at,
    'removedBy', v_message.removed_by
  );
end;
$$;

create or replace function public.update_live_claim(
  p_claim_id uuid,
  p_status text,
  p_garment_label text,
  p_notes text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim live_claims%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_status not in ('new', 'noted', 'labelled', 'completed', 'cancelled')
    or char_length(p_garment_label) > 120
    or char_length(p_notes) > 500 then
    raise exception 'Invalid claim update';
  end if;

  update live_claims
  set status = p_status,
      garment_label = btrim(p_garment_label),
      notes = btrim(p_notes),
      updated_at = now(),
      updated_by = p_actor_role
  where id = p_claim_id
  returning * into v_claim;
  if not found then
    raise exception 'The garment claim could not be found';
  end if;

  insert into audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    'live-claim.updated',
    'live-claim',
    p_claim_id::text,
    jsonb_build_object('status', v_claim.status)
  );

  return jsonb_build_object(
    'id', v_claim.id,
    'messageId', v_claim.message_id,
    'sessionId', v_claim.session_id,
    'customerId', v_claim.customer_id,
    'tiktokName', v_claim.tiktok_name,
    'status', v_claim.status,
    'garmentLabel', v_claim.garment_label,
    'notes', v_claim.notes,
    'createdAt', v_claim.created_at,
    'updatedAt', v_claim.updated_at,
    'updatedBy', v_claim.updated_by
  );
end;
$$;

create or replace function public.save_live_announcement(
  p_announcement_id uuid,
  p_kind text,
  p_title text,
  p_message text,
  p_is_active boolean,
  p_is_pinned boolean,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_announcement business_announcements%rowtype;
  v_action text;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_kind not in ('general', 'mobile-money', 'whatsapp', 'delivery', 'shopping-instructions')
    or char_length(btrim(p_title)) not between 1 and 100
    or char_length(btrim(p_message)) not between 1 and 1000 then
    raise exception 'Invalid business announcement';
  end if;

  if p_announcement_id is null then
    insert into business_announcements (
      kind, title, message, is_active, is_pinned, created_by, updated_by
    )
    values (
      p_kind, btrim(p_title), btrim(p_message), p_is_active, p_is_pinned,
      p_actor_role, p_actor_role
    )
    returning * into v_announcement;
    v_action := 'announcement.created';
  else
    update business_announcements
    set kind = p_kind,
        title = btrim(p_title),
        message = btrim(p_message),
        is_active = p_is_active,
        is_pinned = p_is_pinned,
        updated_at = now(),
        updated_by = p_actor_role
    where id = p_announcement_id
    returning * into v_announcement;
    if not found then
      raise exception 'The announcement could not be found';
    end if;
    v_action := 'announcement.updated';
  end if;

  insert into audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id
  )
  values (
    p_actor_role, btrim(p_actor_identity), v_action, 'announcement',
    v_announcement.id::text
  );

  return jsonb_build_object(
    'id', v_announcement.id,
    'kind', v_announcement.kind,
    'title', v_announcement.title,
    'message', v_announcement.message,
    'isActive', v_announcement.is_active,
    'isPinned', v_announcement.is_pinned,
    'createdAt', v_announcement.created_at,
    'updatedAt', v_announcement.updated_at,
    'createdBy', v_announcement.created_by,
    'updatedBy', v_announcement.updated_by
  );
end;
$$;

create or replace function public.delete_live_announcement(
  p_announcement_id uuid,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]' then
    raise exception 'Invalid announcement actor';
  end if;
  delete from business_announcements where id = p_announcement_id;
  if not found then
    raise exception 'The announcement could not be found';
  end if;
  insert into audit_logs (
    actor_role, actor_identity, action, resource_type, resource_id
  )
  values (
    p_actor_role, btrim(p_actor_identity), 'announcement.deleted',
    'announcement', p_announcement_id::text
  );
  return jsonb_build_object('deleted', true, 'id', p_announcement_id);
end;
$$;

create or replace function public.save_business_settings(
  p_mobile_money_number text,
  p_mobile_money_account_name text,
  p_whatsapp_number text,
  p_delivery_information text,
  p_shopping_instructions text,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings business_settings%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or char_length(p_mobile_money_number) > 40
    or char_length(p_mobile_money_account_name) > 100
    or char_length(p_whatsapp_number) > 40
    or char_length(p_delivery_information) > 500
    or char_length(p_shopping_instructions) > 500 then
    raise exception 'Invalid business settings';
  end if;

  update business_settings
  set mobile_money_number = btrim(p_mobile_money_number),
      mobile_money_account_name = btrim(p_mobile_money_account_name),
      whatsapp_number = btrim(p_whatsapp_number),
      delivery_information = btrim(p_delivery_information),
      shopping_instructions = btrim(p_shopping_instructions),
      updated_at = now(),
      updated_by = p_actor_role
  where room_key = 'daavi'
  returning * into v_settings;

  insert into audit_logs (actor_role, actor_identity, action, resource_type)
  values (
    p_actor_role, btrim(p_actor_identity), 'business-settings.updated',
    'business-settings'
  );

  return jsonb_build_object(
    'mobileMoneyNumber', v_settings.mobile_money_number,
    'mobileMoneyAccountName', v_settings.mobile_money_account_name,
    'whatsAppNumber', v_settings.whatsapp_number,
    'deliveryInformation', v_settings.delivery_information,
    'shoppingInstructions', v_settings.shopping_instructions,
    'updatedAt', v_settings.updated_at,
    'updatedBy', v_settings.updated_by
  );
end;
$$;

create or replace function public.record_live_room_audit(
  p_actor_role text,
  p_actor_identity text,
  p_action text,
  p_resource_type text,
  p_details jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record audit_logs%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_action is null
    or char_length(btrim(p_action)) not between 1 and 100
    or p_resource_type is null
    or char_length(btrim(p_resource_type)) not between 1 and 80
    or p_details is null
    or jsonb_typeof(p_details) <> 'object' then
    raise exception 'Invalid audit record';
  end if;

  insert into audit_logs (
    actor_role, actor_identity, action, resource_type, details
  )
  values (
    p_actor_role,
    btrim(p_actor_identity),
    btrim(p_action),
    btrim(p_resource_type),
    p_details
  )
  returning * into v_record;

  return jsonb_build_object(
    'id', v_record.id,
    'actorRole', v_record.actor_role,
    'actorIdentity', v_record.actor_identity,
    'action', v_record.action,
    'resourceType', v_record.resource_type,
    'resourceId', v_record.resource_id,
    'details', v_record.details,
    'createdAt', v_record.created_at
  );
end;
$$;

revoke all on function public.set_live_room_youtube(text, text, text) from public, anon, authenticated;
revoke all on function public.set_live_room_session(boolean, text, text, text) from public, anon, authenticated;
revoke all on function public.create_live_message(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.create_live_reaction(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.remove_live_message(uuid, text, text) from public, anon, authenticated;
revoke all on function public.update_live_claim(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.save_live_announcement(uuid, text, text, text, boolean, boolean, text, text) from public, anon, authenticated;
revoke all on function public.delete_live_announcement(uuid, text, text) from public, anon, authenticated;
revoke all on function public.save_business_settings(text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.record_live_room_audit(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.set_live_room_youtube(text, text, text) to service_role;
grant execute on function public.set_live_room_session(boolean, text, text, text) to service_role;
grant execute on function public.create_live_message(uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.create_live_reaction(uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.remove_live_message(uuid, text, text) to service_role;
grant execute on function public.update_live_claim(uuid, text, text, text, text, text) to service_role;
grant execute on function public.save_live_announcement(uuid, text, text, text, boolean, boolean, text, text) to service_role;
grant execute on function public.delete_live_announcement(uuid, text, text) to service_role;
grant execute on function public.save_business_settings(text, text, text, text, text, text, text) to service_role;
grant execute on function public.record_live_room_audit(text, text, text, text, jsonb) to service_role;
