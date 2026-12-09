begin;

alter table public.push_notification_deliveries
  add column notification_number smallint not null default 0
    constraint push_notification_deliveries_notification_number_check
    check (notification_number between 0 and 2);

alter table public.push_notification_deliveries
  drop constraint push_notification_deliveries_session_id_endpoint_sha256_key;

alter table public.push_notification_deliveries
  add constraint push_notification_deliveries_session_endpoint_notification_key
    unique (session_id, endpoint_sha256, notification_number);

alter table public.push_notification_deliveries
  drop constraint push_notification_deliveries_status_check;

alter table public.push_notification_deliveries
  add constraint push_notification_deliveries_status_check
  check (status in (
    'pending',
    'processing',
    'delivered',
    'retryable_failure',
    'permanently_failed',
    'expired',
    'cancelled',
    'scheduled'
  ));

create index push_notification_deliveries_scheduled_idx
  on public.push_notification_deliveries (next_retry_at, created_at, id)
  where status = 'scheduled';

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
      status
    )
    select
      p_session_id,
      subscription.id,
      subscription.endpoint_sha256,
      reminder.notification_number,
      case when reminder.notification_number = 0 then 'pending' else 'scheduled' end
    from public.push_subscriptions as subscription
    cross join (values
      (0::smallint),
      (1::smallint),
      (2::smallint)
    ) as reminder(notification_number)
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
begin
  if old.notification_number = 0
    and old.status = 'processing'
    and new.status = 'delivered' then
    update public.push_notification_deliveries as reminder
    set next_retry_at = now() + case reminder.notification_number
          when 1 then interval '30 minutes'
          when 2 then interval '90 minutes'
        end,
        updated_at = now()
    where reminder.session_id = new.session_id
      and reminder.endpoint_sha256 = new.endpoint_sha256
      and reminder.notification_number in (1, 2)
      and reminder.status = 'scheduled';
  elsif old.notification_number = 0
    and new.status in ('permanently_failed', 'expired') then
    update public.push_notification_deliveries as reminder
    set status = 'cancelled',
        completed_at = now(),
        lease_token = null,
        lease_expires_at = null,
        last_failure_code = null,
        updated_at = now()
    where reminder.session_id = new.session_id
      and reminder.endpoint_sha256 = new.endpoint_sha256
      and reminder.notification_number in (1, 2)
      and reminder.status = 'scheduled';
  end if;
  return new;
end;
$$;

drop trigger if exists push_notification_reminders_schedule
  on public.push_notification_deliveries;
create trigger push_notification_reminders_schedule
  after update of status on public.push_notification_deliveries
  for each row
  execute function public.schedule_push_notification_reminders();

create or replace function public.claim_push_notification_deliveries_with_reminders(
  p_session_id uuid default null,
  p_limit integer default 25,
  p_lease_seconds integer default 90
)
returns table (
  delivery_id uuid,
  session_id uuid,
  video_id text,
  subscription_id uuid,
  endpoint_sha256 text,
  encrypted_subscription text,
  attempt_count integer,
  lease_token uuid,
  notification_number smallint
)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.push_notification_deliveries as delivery
  set status = 'cancelled',
      completed_at = now(),
      lease_token = null,
      lease_expires_at = null,
      last_failure_code = null,
      updated_at = now()
  where delivery.status = 'scheduled'
    and (p_session_id is null or delivery.session_id = p_session_id)
    and exists (
      select 1
      from public.live_session_history as session
      where session.id = delivery.session_id
        and session.ended_at is not null
    );

  update public.push_notification_deliveries as delivery
  set status = 'pending',
      updated_at = now()
  where delivery.status = 'scheduled'
    and delivery.next_retry_at <= now()
    and (p_session_id is null or delivery.session_id = p_session_id)
    and exists (
      select 1
      from public.live_session_history as session
      where session.id = delivery.session_id
        and session.ended_at is null
    )
    and exists (
      select 1
      from public.push_notification_deliveries as initial_delivery
      where initial_delivery.session_id = delivery.session_id
        and initial_delivery.endpoint_sha256 = delivery.endpoint_sha256
        and initial_delivery.notification_number = 0
        and initial_delivery.status = 'delivered'
    );

  return query
  select
    claimed.delivery_id,
    claimed.session_id,
    claimed.video_id,
    claimed.subscription_id,
    claimed.endpoint_sha256,
    claimed.encrypted_subscription,
    claimed.attempt_count,
    claimed.lease_token,
    delivery.notification_number
  from public.claim_push_notification_deliveries(
    p_session_id,
    p_limit,
    p_lease_seconds
  ) as claimed
  join public.push_notification_deliveries as delivery
    on delivery.id = claimed.delivery_id;
end;
$$;

create or replace function public.cancel_push_notification_run(
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_cancelled_deliveries integer := 0;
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
      completed_at = now(),
      lease_token = null,
      lease_expires_at = null,
      last_failure_code = null,
      updated_at = now()
  where delivery.session_id = p_session_id
    and delivery.status in (
      'pending',
      'processing',
      'retryable_failure',
      'scheduled'
    );
  get diagnostics v_cancelled_deliveries = row_count;

  update public.push_notification_runs as run
  set status = 'completed',
      completed_at = coalesce(run.completed_at, now()),
      updated_at = now()
  where run.session_id = p_session_id
    and run.status in ('pending', 'processing')
    and not exists (
      select 1
      from public.push_notification_deliveries as delivery
      where delivery.session_id = run.session_id
        and delivery.status in (
          'pending',
          'processing',
          'retryable_failure',
          'scheduled'
        )
    );

  return jsonb_build_object(
    'sessionId', p_session_id,
    'cancelledDeliveries', v_cancelled_deliveries
  );
end;
$$;

create or replace function public.get_push_notification_delivery_summary()
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select jsonb_build_object(
    'pendingDeliveries',
      (select count(*) from public.push_notification_deliveries
        where status in ('pending', 'scheduled')),
    'processingDeliveries',
      (select count(*) from public.push_notification_deliveries
        where status = 'processing'),
    'deliveredNotifications',
      (select count(*) from public.push_notification_deliveries
        where status = 'delivered'),
    'failedDeliveries',
      (select count(*) from public.push_notification_deliveries
        where status = 'permanently_failed'),
    'retryableFailures',
      (select count(*) from public.push_notification_deliveries
        where status = 'retryable_failure'),
    'expiredSubscriptions',
      (select count(*) from public.push_subscriptions
        where expired_at is not null),
    'lastSuccessfulDelivery',
      (select max(delivered_at) from public.push_notification_deliveries
        where status = 'delivered')
  );
$$;

revoke all on function public.enqueue_push_notification_run(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.schedule_push_notification_reminders()
  from public, anon, authenticated, service_role;
revoke all on function public.claim_push_notification_deliveries_with_reminders(
  uuid, integer, integer
) from public, anon, authenticated, service_role;
revoke all on function public.cancel_push_notification_run(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.get_push_notification_delivery_summary()
  from public, anon, authenticated, service_role;

grant execute on function public.enqueue_push_notification_run(uuid)
  to service_role;
grant execute on function public.schedule_push_notification_reminders()
  to service_role;
grant execute on function public.claim_push_notification_deliveries_with_reminders(
  uuid, integer, integer
) to service_role;
grant execute on function public.cancel_push_notification_run(uuid)
  to service_role;
grant execute on function public.get_push_notification_delivery_summary()
  to service_role;

notify pgrst, 'reload schema';

commit;
