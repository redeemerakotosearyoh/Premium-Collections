begin;

create or replace function public.page_live_messages(
  p_session_id uuid,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50,
  p_include_removed boolean default false
)
returns setof public.live_messages
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_session_id is null
    or p_limit is null
    or p_limit not between 1 and 100
    or p_include_removed is null
    or ((p_before_created_at is null) <> (p_before_id is null)) then
    raise exception 'Invalid live-message page request';
  end if;

  return query
  select page_row.*
  from (
    select message.*
    from public.live_messages as message
    where message.session_id = p_session_id
      and (p_include_removed or message.removed_at is null)
      and (
        p_before_created_at is null
        or (message.created_at, message.id)
          < (p_before_created_at, p_before_id)
      )
    order by message.created_at desc, message.id desc
    limit p_limit
  ) as page_row
  order by page_row.created_at asc, page_row.id asc;
end;
$$;

revoke all on function public.page_live_messages(
  uuid, timestamptz, uuid, integer, boolean
) from public, anon, authenticated;
grant execute on function public.page_live_messages(
  uuid, timestamptz, uuid, integer, boolean
) to service_role;

commit;
