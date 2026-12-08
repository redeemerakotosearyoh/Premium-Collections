begin;

alter table public.live_messages
  add column if not exists client_request_id uuid;

create unique index if not exists live_messages_customer_request_key_idx
  on public.live_messages (session_id, customer_id, client_request_id)
  where client_request_id is not null;

drop function if exists public.create_live_message(
  uuid, uuid, text, text, text, text
);

create or replace function public.create_live_message(
  p_session_id uuid,
  p_customer_id uuid,
  p_author_name text,
  p_actor_role text,
  p_actor_identity text,
  p_message text,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_message public.live_messages%rowtype;
  v_claim public.live_claims%rowtype;
begin
  if p_session_id is null
    or p_actor_role is null
    or p_actor_role not in ('customer', 'business-owner', 'developer')
    or p_author_name is null
    or p_message is null
    or (p_actor_role <> 'customer' and (
      p_actor_identity is null
      or char_length(btrim(p_actor_identity)) not between 1 and 120
      or p_actor_identity ~ '[[:cntrl:]]'
    ))
    or char_length(btrim(p_author_name)) not between 1 and 80
    or char_length(btrim(p_message)) not between 1 and 280
    or (p_actor_role = 'customer' and (
      p_customer_id is null or p_request_id is null
    )) then
    raise exception 'Invalid live comment';
  end if;

  if p_actor_role = 'customer' then
    select *
      into v_message
    from public.live_messages
    where session_id = p_session_id
      and customer_id = p_customer_id
      and client_request_id = p_request_id;

    if found then
      select * into v_claim
      from public.live_claims
      where message_id = v_message.id;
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
    end if;
  end if;

  perform 1
  from public.live_room_state
  where room_key = 'daavi'
    and session_status = 'live'
    and session_id = p_session_id
  for share;
  if not found then
    raise exception 'The Daavi''s Live session is not active';
  end if;

  insert into public.live_messages (
    session_id, customer_id, client_request_id, author_name, actor_role, message
  )
  values (
    p_session_id,
    p_customer_id,
    case when p_actor_role = 'customer' then p_request_id else null end,
    btrim(p_author_name),
    p_actor_role,
    btrim(p_message)
  )
  on conflict (session_id, customer_id, client_request_id)
    where client_request_id is not null
  do nothing
  returning * into v_message;

  if not found then
    select * into v_message
    from public.live_messages
    where session_id = p_session_id
      and customer_id = p_customer_id
      and client_request_id = p_request_id;
    if not found then
      raise exception 'The repeated comment request could not be retrieved';
    end if;

    select * into v_claim
    from public.live_claims
    where message_id = v_message.id;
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
  end if;

  if p_actor_role = 'customer' and upper(btrim(p_message)) = 'W' then
    insert into public.live_claims (
      message_id, session_id, customer_id, tiktok_name, updated_by
    )
    values (
      v_message.id, p_session_id, p_customer_id, btrim(p_author_name), 'customer'
    )
    returning * into v_claim;
  end if;

  if p_actor_role in ('business-owner', 'developer') then
    insert into public.audit_logs (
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

revoke all on function public.create_live_message(
  uuid, uuid, text, text, text, text, uuid
) from public, anon, authenticated;
grant execute on function public.create_live_message(
  uuid, uuid, text, text, text, text, uuid
) to service_role;

commit;
