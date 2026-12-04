begin;

alter table public.push_notification_deliveries
  drop constraint if exists push_notification_deliveries_status_check;

alter table public.push_notification_deliveries
  add constraint push_notification_deliveries_status_check
  check (status in (
    'pending',
    'processing',
    'delivered',
    'retryable_failure',
    'permanently_failed',
    'expired',
    'cancelled'
  ));

create or replace function public.cancel_push_notification_run(
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cancelled integer;
begin
  if p_session_id is null or not exists (
    select 1
    from public.live_session_history as session
    where session.id = p_session_id
      and session.ended_at is not null
  ) then
    raise exception 'An ended live-session ID is required';
  end if;

  update public.push_notification_deliveries as delivery
  set status = 'cancelled',
      last_failure_code = null,
      completed_at = now(),
      delivered_at = null,
      lease_token = null,
      lease_expires_at = null,
      updated_at = now()
  where delivery.session_id = p_session_id
    and delivery.status in ('pending', 'processing', 'retryable_failure');
  get diagnostics v_cancelled = row_count;

  update public.push_notification_runs as run
  set status = 'completed',
      completed_at = coalesce(run.completed_at, now()),
      updated_at = now()
  where run.session_id = p_session_id
    and not exists (
      select 1
      from public.push_notification_deliveries as delivery
      where delivery.session_id = run.session_id
        and delivery.status in (
          'pending', 'processing', 'retryable_failure'
        )
    );

  return jsonb_build_object(
    'sessionId', p_session_id,
    'cancelledDeliveries', v_cancelled
  );
end;
$$;

create or replace function public.cancel_push_notification_run_on_session_end()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.ended_at is null and new.ended_at is not null then
    perform public.cancel_push_notification_run(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists live_session_push_notification_cancel
  on public.live_session_history;
create trigger live_session_push_notification_cancel
after update of ended_at on public.live_session_history
for each row
execute function public.cancel_push_notification_run_on_session_end();

do $$
declare
  v_session_id uuid;
begin
  for v_session_id in
    select session.id
    from public.live_session_history as session
    where session.ended_at is not null
      and exists (
        select 1
        from public.push_notification_deliveries as delivery
        where delivery.session_id = session.id
          and delivery.status in (
            'pending', 'processing', 'retryable_failure'
          )
      )
  loop
    perform public.cancel_push_notification_run(v_session_id);
  end loop;
end;
$$;

revoke all on function public.cancel_push_notification_run(uuid)
  from public, anon, authenticated;
revoke all on function public.cancel_push_notification_run_on_session_end()
  from public, anon, authenticated;
grant execute on function public.cancel_push_notification_run(uuid)
  to service_role;
grant execute on function public.cancel_push_notification_run_on_session_end()
  to service_role;

commit;
