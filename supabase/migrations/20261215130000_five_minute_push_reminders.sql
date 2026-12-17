begin;

alter table public.push_notification_deliveries
  drop constraint if exists push_notification_deliveries_notification_number_check;

alter table public.push_notification_deliveries
  add constraint push_notification_deliveries_notification_number_check
  check (notification_number >= 0);

create or replace function public.enqueue_push_notification_run(
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_inserted integer;
  v_total integer;
  v_status text;
  v_completed_at timestamptz;
begin
  insert into public.push_session_notifications (session_id)
  values (p_session_id)
  on conflict (session_id) do nothing;

  insert into public.push_notification_runs (session_id)
  values (p_session_id)
  on conflict (session_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 1 then
    insert into public.push_notification_deliveries (
      session_id,
      subscription_id,
      endpoint_sha256,
      notification_number,
      status,
      next_retry_at
    )
    select
      p_session_id,
      subscription.id,
      subscription.endpoint_sha256,
      0,
      'pending',
      now()
    from public.push_subscriptions as subscription
    where subscription.expired_at is null
    on conflict (
      session_id,
      endpoint_sha256,
      notification_number
    ) do nothing;

    select count(distinct delivery.endpoint_sha256)::integer
    into v_total
    from public.push_notification_deliveries as delivery
    where delivery.session_id = p_session_id;

    update public.push_notification_runs as run
    set total_deliveries = v_total,
        status = case when v_total = 0 then 'completed' else 'pending' end,
        completed_at = case when v_total = 0 then now() else null end,
        updated_at = now()
    where run.session_id = p_session_id;
  end if;

  select run.total_deliveries, run.status, run.completed_at
  into v_total, v_status, v_completed_at
  from public.push_notification_runs as run
  where run.session_id = p_session_id;

  return jsonb_build_object(
    'sessionId', p_session_id,
    'duplicate', v_inserted = 0,
    'totalDeliveries', v_total,
    'status', v_status,
    'completedAt', v_completed_at
  );
end;
$$;

create or replace function public.schedule_push_notification_reminders()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_next_number smallint;
begin
  if old.status = 'processing' and new.status = 'delivered' then
    v_next_number := old.notification_number + 1;
    insert into public.push_notification_deliveries (
      session_id,
      subscription_id,
      endpoint_sha256,
      notification_number,
      status,
      next_retry_at
    )
    select
      new.session_id,
      new.subscription_id,
      new.endpoint_sha256,
      v_next_number,
      'scheduled',
      now() + interval '5 minutes'
    where not exists (
      select 1
      from public.live_session_history as session
      where session.id = new.session_id
        and session.ended_at is not null
    )
    on conflict (
      session_id,
      endpoint_sha256,
      notification_number
    ) do nothing;
  elsif new.status in ('permanently_failed', 'expired') then
    update public.push_notification_deliveries as reminder
    set status = 'cancelled',
        completed_at = now(),
        lease_token = null,
        lease_expires_at = null,
        last_failure_code = null,
        updated_at = now()
    where reminder.session_id = new.session_id
      and reminder.endpoint_sha256 = new.endpoint_sha256
      and reminder.id <> new.id
      and reminder.status in ('pending', 'scheduled', 'retryable_failure');
  end if;
  return new;
end;
$$;

revoke all on function public.enqueue_push_notification_run(uuid)
  from public, anon, authenticated;
grant execute on function public.enqueue_push_notification_run(uuid)
  to service_role;

revoke all on function public.schedule_push_notification_reminders()
  from public, anon, authenticated;
grant execute on function public.schedule_push_notification_reminders()
  to service_role;

commit;
