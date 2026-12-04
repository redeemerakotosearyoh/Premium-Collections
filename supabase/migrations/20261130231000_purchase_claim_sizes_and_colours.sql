alter table public.live_claims
  add column size text not null default ''
    check (char_length(btrim(size)) <= 40),
  add column colour text not null default ''
    check (char_length(btrim(colour)) <= 60);

drop function if exists public.update_live_claim(
  uuid, text, text, text, text, text
);

create function public.update_live_claim(
  p_claim_id uuid,
  p_status text,
  p_garment_label text,
  p_notes text,
  p_actor_role text,
  p_actor_identity text,
  p_size text default null,
  p_colour text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_claim public.live_claims%rowtype;
begin
  if p_actor_role is null
    or p_actor_role not in ('business-owner', 'developer')
    or p_actor_identity is null
    or char_length(btrim(p_actor_identity)) not between 1 and 120
    or p_actor_identity ~ '[[:cntrl:]]'
    or p_status is null
    or p_status not in ('new', 'noted', 'labelled', 'completed', 'cancelled')
    or p_garment_label is null
    or char_length(btrim(p_garment_label)) > 120
    or p_notes is null
    or char_length(btrim(p_notes)) > 500
    or (p_size is not null and char_length(btrim(p_size)) > 40)
    or (p_colour is not null and char_length(btrim(p_colour)) > 60) then
    raise exception 'Invalid claim update';
  end if;

  update public.live_claims
  set status = p_status,
      garment_label = btrim(p_garment_label),
      size = coalesce(btrim(p_size), size),
      colour = coalesce(btrim(p_colour), colour),
      notes = btrim(p_notes),
      updated_at = now(),
      updated_by = p_actor_role,
      updated_by_identity = btrim(p_actor_identity)
  where id = p_claim_id
  returning * into v_claim;

  if not found then
    raise exception 'The garment claim could not be found';
  end if;

  insert into public.audit_logs (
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
    'size', v_claim.size,
    'colour', v_claim.colour,
    'notes', v_claim.notes,
    'createdAt', v_claim.created_at,
    'updatedAt', v_claim.updated_at,
    'updatedBy', v_claim.updated_by
  );
end;
$$;

revoke all on function public.update_live_claim(
  uuid, text, text, text, text, text, text, text
) from public, anon, authenticated;

grant execute on function public.update_live_claim(
  uuid, text, text, text, text, text, text, text
) to service_role;
