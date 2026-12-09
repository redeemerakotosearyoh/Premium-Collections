begin;

do $$
begin
  if to_regclass('public.live_session_history') is null
    or to_regclass('public.live_messages') is null
    or to_regclass('public.live_claims') is null
    or to_regclass('public.audit_logs') is null then
    raise exception
      'Live-session history, comments, claims, and audit logs must exist before comment clearing is installed';
  end if;
end;
$$;

create or replace function public.clear_live_session_comments_on_end()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_cleared_comments integer;
begin
  if new.ended_by is null
    or new.ended_by not in ('business-owner', 'developer')
    or new.ended_by_identity is null
    or char_length(btrim(new.ended_by_identity)) not between 1 and 120
    or new.ended_by_identity ~ '[[:cntrl:]]' then
    raise exception 'A valid dashboard actor is required to end a live session';
  end if;

  update public.live_messages
  set removed_at = now(),
      removed_by = new.ended_by
  where session_id = new.id
    and removed_at is null;
  get diagnostics v_cleared_comments = row_count;

  if v_cleared_comments > 0 then
    insert into public.audit_logs (
      actor_role,
      actor_identity,
      action,
      resource_type,
      resource_id,
      details
    )
    values (
      new.ended_by,
      btrim(new.ended_by_identity),
      'live-session.comments-cleared',
      'live-session',
      new.id::text,
      jsonb_build_object('clearedComments', v_cleared_comments)
    );
  end if;

  return new;
end;
$$;

drop trigger if exists live_session_clear_comments_on_end
  on public.live_session_history;
create trigger live_session_clear_comments_on_end
  after update of ended_at on public.live_session_history
  for each row
  when (old.ended_at is null and new.ended_at is not null)
  execute function public.clear_live_session_comments_on_end();

revoke all on function public.clear_live_session_comments_on_end()
  from public, anon, authenticated, service_role;
grant execute on function public.clear_live_session_comments_on_end()
  to service_role;

notify pgrst, 'reload schema';

commit;
