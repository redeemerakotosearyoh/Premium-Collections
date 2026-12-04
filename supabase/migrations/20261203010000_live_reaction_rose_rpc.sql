begin;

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
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_reaction public.live_reactions%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('customer', 'business-owner', 'developer')
    or (p_actor_role <> 'customer' and (
      p_actor_identity is null
      or char_length(btrim(p_actor_identity)) not between 1 and 120
      or p_actor_identity ~ '[[:cntrl:]]'
    ))
    or char_length(btrim(p_author_name)) not between 1 and 80
    or p_emoji is null
    or p_emoji not in ('❤️', '👏', '🔥', '😍', '🌹') then
    raise exception 'Invalid live reaction';
  end if;
  if not exists (
    select 1
    from public.live_room_state
    where room_key = 'daavi'
      and session_status = 'live'
      and session_id = p_session_id
  ) then
    raise exception 'The Daavi''s Live session is not active';
  end if;

  insert into public.live_reactions (
    session_id, customer_id, author_name, actor_role, emoji
  )
  values (
    p_session_id, p_customer_id, btrim(p_author_name), p_actor_role, p_emoji
  )
  returning * into v_reaction;

  if p_actor_role in ('business-owner', 'developer') then
    insert into public.audit_logs (
      actor_role, actor_identity, action, resource_type, resource_id
    )
    values (
      p_actor_role, btrim(p_actor_identity), 'live-reaction.sent',
      'live-reaction', v_reaction.id::text
    );
  end if;

  return pg_catalog.jsonb_build_object(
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

revoke all on function public.create_live_reaction(
  uuid, uuid, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.create_live_reaction(
  uuid, uuid, text, text, text, text
) to service_role;

notify pgrst, 'reload schema';

commit;
