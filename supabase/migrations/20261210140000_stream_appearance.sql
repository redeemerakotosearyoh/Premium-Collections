alter table public.live_room_state
  add column if not exists stream_saturation integer not null default 100
    check (stream_saturation between 50 and 200),
  add column if not exists stream_clarity integer not null default 100
    check (stream_clarity between 50 and 150),
  add column if not exists stream_appearance_updated_at timestamptz,
  add column if not exists stream_appearance_updated_by text
    check (stream_appearance_updated_by in ('business-owner', 'developer'));

create or replace function public.set_live_room_stream_appearance(
  p_saturation integer,
  p_clarity integer,
  p_actor_role text,
  p_actor_identity text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_previous_saturation integer;
  v_previous_clarity integer;
  v_changed boolean;
begin
  if p_saturation not between 50 and 200 then
    raise exception 'Invalid stream saturation';
  end if;
  if p_clarity not between 50 and 150 then
    raise exception 'Invalid stream clarity';
  end if;
  if p_actor_role not in ('business-owner', 'developer') then
    raise exception 'Invalid stream appearance actor';
  end if;

  select stream_saturation, stream_clarity
    into v_previous_saturation, v_previous_clarity
    from public.live_room_state
   where room_key = 'daavi'
   for update;

  v_changed :=
    v_previous_saturation is distinct from p_saturation or
    v_previous_clarity is distinct from p_clarity;

  update public.live_room_state
     set stream_saturation = p_saturation,
         stream_clarity = p_clarity,
         stream_appearance_updated_at = now(),
         stream_appearance_updated_by = p_actor_role,
         updated_at = now()
   where room_key = 'daavi';

  return jsonb_build_object(
    'changed', v_changed,
    'appearance', jsonb_build_object(
      'saturation', p_saturation,
      'clarity', p_clarity,
      'updatedAt', now(),
      'updatedBy', p_actor_role
    )
  );
end;
$$;

revoke all on function public.set_live_room_stream_appearance(integer, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.set_live_room_stream_appearance(integer, integer, text, text)
  to service_role;
