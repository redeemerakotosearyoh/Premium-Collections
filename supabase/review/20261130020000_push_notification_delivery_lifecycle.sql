begin;

-- Session inserts enqueue the delivery run in the same transaction. Provider
-- acceptance followed by a process crash is still at-least-once, not exactly-once.
do $$
begin
  if to_regclass('public.push_subscriptions') is null
    or to_regclass('public.push_session_notifications') is null then
    raise exception
      'Apply the reviewed phase-2 follow-up schema before the push delivery lifecycle migration';
  end if;
end;
$$;

create table public.push_notification_runs (
  session_id uuid primary key
    references public.push_session_notifications (session_id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'completed')),
  total_deliveries integer not null default 0
    check (total_deliveries >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  check (
    (status = 'completed' and completed_at is not null)
    or (status <> 'completed' and completed_at is null)
  )
);

create table public.push_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.push_notification_runs (session_id) on delete cascade,
  subscription_id uuid
    references public.push_subscriptions (id) on delete set null,
  endpoint_sha256 text not null
    check (endpoint_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending'
    check (status in (
      'pending',
      'processing',
      'delivered',
      'retryable_failure',
      'permanently_failed',
      'expired'
    )),
  attempt_count integer not null default 0
    check (attempt_count between 0 and 5),
  max_attempts integer not null default 5
    check (max_attempts between 1 and 5),
  last_attempt_at timestamptz,
  next_retry_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  last_failure_code text check (
    last_failure_code is null or last_failure_code in (
      'network_error',
      'delivery_timeout',
      'provider_rate_limited',
      'provider_unavailable',
      'provider_rejected',
      'invalid_subscription',
      'subscription_expired',
      'unknown'
    )
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, endpoint_sha256),
  check (attempt_count <= max_attempts),
  check (
    (status = 'processing'
      and lease_token is not null
      and lease_expires_at is not null)
    or (status <> 'processing'
      and lease_token is null
      and lease_expires_at is null)
  ),
  check ((status = 'delivered') = (delivered_at is not null)),
  check (
    (status in ('delivered', 'permanently_failed', 'expired'))
    = (completed_at is not null)
  )
);

create index push_notification_deliveries_ready_idx
  on public.push_notification_deliveries (next_retry_at, created_at, id)
  where status in ('pending', 'retryable_failure');

create index push_notification_deliveries_processing_idx
  on public.push_notification_deliveries (lease_expires_at)
  where status = 'processing';

create index push_notification_deliveries_session_status_idx
  on public.push_notification_deliveries (session_id, status);

create index push_notification_runs_status_idx
  on public.push_notification_runs (status, updated_at);

alter table public.push_notification_runs enable row level security;
alter table public.push_notification_deliveries enable row level security;

revoke all on public.push_notification_runs from public, anon, authenticated;
revoke all on public.push_notification_deliveries from public, anon, authenticated;
grant select, insert, update, delete on public.push_notification_runs to service_role;
grant select, insert, update, delete on public.push_notification_deliveries to service_role;

create or replace function public.enqueue_push_notification_run(
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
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
      endpoint_sha256
    )
    select
      p_session_id,
      subscription.id,
      subscription.endpoint_sha256
    from public.push_subscriptions as subscription
    where subscription.expired_at is null
    on conflict (session_id, endpoint_sha256) do nothing;

    select count(*) into v_total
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

create or replace function public.enqueue_push_notification_run_on_session_start()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.enqueue_push_notification_run(new.id);
  return new;
end;
$$;

drop trigger if exists live_session_push_notification_enqueue
  on public.live_session_history;
create trigger live_session_push_notification_enqueue
after insert on public.live_session_history
for each row
execute function public.enqueue_push_notification_run_on_session_start();

create or replace function public.claim_push_notification_deliveries(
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
  lease_token uuid
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid push delivery batch size';
  end if;
  if p_lease_seconds is null
    or p_lease_seconds < 15
    or p_lease_seconds > 300 then
    raise exception 'Invalid push delivery lease duration';
  end if;

  update public.push_notification_deliveries as delivery
  set status = 'expired',
      last_failure_code = 'subscription_expired',
      completed_at = now(),
      lease_token = null,
      lease_expires_at = null,
      updated_at = now()
  where (p_session_id is null or delivery.session_id = p_session_id)
    and (
      delivery.status in ('pending', 'retryable_failure')
      or (
        delivery.status = 'processing'
        and delivery.lease_expires_at <= now()
      )
    )
    and not exists (
      select 1
      from public.push_subscriptions as subscription
      where subscription.id = delivery.subscription_id
        and subscription.expired_at is null
    );

  update public.push_notification_deliveries as delivery
  set status = 'permanently_failed',
      last_failure_code = 'unknown',
      completed_at = now(),
      lease_token = null,
      lease_expires_at = null,
      updated_at = now()
  where (p_session_id is null or delivery.session_id = p_session_id)
    and delivery.status = 'processing'
    and delivery.lease_expires_at <= now()
    and delivery.attempt_count >= delivery.max_attempts;

  update public.push_notification_runs as run
  set status = case
        when exists (
          select 1
          from public.push_notification_deliveries as delivery
          where delivery.session_id = run.session_id
            and delivery.status in (
              'pending', 'processing', 'retryable_failure'
            )
        ) then 'processing'
        else 'completed'
      end,
      completed_at = case
        when exists (
          select 1
          from public.push_notification_deliveries as delivery
          where delivery.session_id = run.session_id
            and delivery.status in (
              'pending', 'processing', 'retryable_failure'
            )
        ) then null
        else coalesce(run.completed_at, now())
      end,
      updated_at = now()
  where p_session_id is null or run.session_id = p_session_id;

  return query
  with candidates as (
    select delivery.id
    from public.push_notification_deliveries as delivery
    join public.push_subscriptions as subscription
      on subscription.id = delivery.subscription_id
    where subscription.expired_at is null
      and (p_session_id is null or delivery.session_id = p_session_id)
      and delivery.attempt_count < delivery.max_attempts
      and (
        delivery.status = 'pending'
        or (
          delivery.status = 'retryable_failure'
          and delivery.next_retry_at <= now()
        )
        or (
          delivery.status = 'processing'
          and delivery.lease_expires_at <= now()
        )
      )
    order by delivery.next_retry_at, delivery.created_at, delivery.id
    for update of delivery skip locked
    limit p_limit
  ),
  claimed as (
    update public.push_notification_deliveries as delivery
    set status = 'processing',
        attempt_count = delivery.attempt_count + 1,
        last_attempt_at = now(),
        next_retry_at = now(),
        lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => p_lease_seconds),
        completed_at = null,
        updated_at = now()
    from candidates
    where delivery.id = candidates.id
    returning
      delivery.id as delivery_id,
      delivery.session_id,
      delivery.subscription_id,
      delivery.endpoint_sha256,
      delivery.attempt_count,
      delivery.lease_token
  )
  select
    claimed.delivery_id,
    claimed.session_id,
    session.video_id,
    claimed.subscription_id,
    claimed.endpoint_sha256,
    subscription.encrypted_subscription,
    claimed.attempt_count,
    claimed.lease_token
  from claimed
  join public.live_session_history as session
    on session.id = claimed.session_id
  join public.push_subscriptions as subscription
    on subscription.id = claimed.subscription_id
  where subscription.expired_at is null;

  update public.push_notification_runs as run
  set status = 'processing',
      completed_at = null,
      updated_at = now()
  where (p_session_id is null or run.session_id = p_session_id)
    and exists (
      select 1
      from public.push_notification_deliveries as delivery
      where delivery.session_id = run.session_id
        and delivery.status = 'processing'
    );
end;
$$;

create or replace function public.complete_push_notification_delivery(
  p_delivery_id uuid,
  p_lease_token uuid,
  p_outcome text,
  p_failure_code text default null,
  p_retry_delay_seconds integer default 15
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_delivery public.push_notification_deliveries%rowtype;
  v_status text;
  v_completed_at timestamptz;
  v_next_retry_at timestamptz;
begin
  if p_outcome is null or p_outcome not in (
    'delivered', 'retryable_failure', 'permanently_failed', 'expired'
  ) then
    raise exception 'Invalid push delivery outcome';
  end if;
  if p_failure_code is not null and p_failure_code not in (
    'network_error',
    'delivery_timeout',
    'provider_rate_limited',
    'provider_unavailable',
    'provider_rejected',
    'invalid_subscription',
    'subscription_expired',
    'unknown'
  ) then
    raise exception 'Invalid push delivery failure code';
  end if;
  if p_retry_delay_seconds is null
    or p_retry_delay_seconds < 1
    or p_retry_delay_seconds > 3600 then
    raise exception 'Invalid push delivery retry delay';
  end if;

  select delivery.* into v_delivery
  from public.push_notification_deliveries as delivery
  where delivery.id = p_delivery_id
  for update;

  if not found
    or v_delivery.status <> 'processing'
    or v_delivery.lease_token <> p_lease_token then
    return jsonb_build_object('applied', false);
  end if;

  v_status := case
    when p_outcome = 'retryable_failure'
      and v_delivery.attempt_count >= v_delivery.max_attempts
      then 'permanently_failed'
    else p_outcome
  end;
  v_completed_at := case
    when v_status in ('delivered', 'permanently_failed', 'expired')
      then now()
    else null
  end;
  v_next_retry_at := case
    when v_status = 'retryable_failure'
      then now() + make_interval(secs => p_retry_delay_seconds)
    else now()
  end;

  update public.push_notification_deliveries as delivery
  set status = v_status,
      last_failure_code = case when v_status = 'delivered'
        then null else coalesce(p_failure_code, 'unknown') end,
      next_retry_at = v_next_retry_at,
      delivered_at = case when v_status = 'delivered' then now() else null end,
      completed_at = v_completed_at,
      lease_token = null,
      lease_expires_at = null,
      updated_at = now()
  where delivery.id = p_delivery_id;

  if v_delivery.subscription_id is not null then
    update public.push_subscriptions as subscription
    set last_success_at = case when v_status = 'delivered'
          then now() else subscription.last_success_at end,
        expired_at = case
          when v_status = 'expired'
            or (
              v_status = 'permanently_failed'
              and p_failure_code = 'invalid_subscription'
            )
          then coalesce(subscription.expired_at, now())
          else subscription.expired_at end,
        last_failure_code = case
          when v_status = 'delivered' then null
          else coalesce(p_failure_code, 'unknown')
        end,
        updated_at = now()
    where subscription.id = v_delivery.subscription_id;
  end if;

  perform 1
  from public.push_notification_runs as run
  where run.session_id = v_delivery.session_id
  for update;

  update public.push_notification_runs as run
  set status = case
        when exists (
          select 1
          from public.push_notification_deliveries as delivery
          where delivery.session_id = run.session_id
            and delivery.status in (
              'pending', 'processing', 'retryable_failure'
            )
        ) then 'processing'
        else 'completed'
      end,
      completed_at = case
        when exists (
          select 1
          from public.push_notification_deliveries as delivery
          where delivery.session_id = run.session_id
            and delivery.status in (
              'pending', 'processing', 'retryable_failure'
            )
        ) then null
        else now()
      end,
      updated_at = now()
  where run.session_id = v_delivery.session_id;

  return jsonb_build_object(
    'applied', true,
    'status', v_status,
    'attemptCount', v_delivery.attempt_count,
    'nextRetryAt', v_next_retry_at,
    'completedAt', v_completed_at
  );
end;
$$;

create or replace function public.get_push_notification_delivery_summary()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'pendingDeliveries',
      (select count(*) from public.push_notification_deliveries
        where status = 'pending'),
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
  from public, anon, authenticated;
revoke all on function public.enqueue_push_notification_run_on_session_start()
  from public, anon, authenticated;
revoke all on function public.claim_push_notification_deliveries(uuid, integer, integer)
  from public, anon, authenticated;
revoke all on function public.complete_push_notification_delivery(uuid, uuid, text, text, integer)
  from public, anon, authenticated;
revoke all on function public.get_push_notification_delivery_summary()
  from public, anon, authenticated;

grant execute on function public.enqueue_push_notification_run(uuid)
  to service_role;
grant execute on function public.enqueue_push_notification_run_on_session_start()
  to service_role;
grant execute on function public.claim_push_notification_deliveries(uuid, integer, integer)
  to service_role;
grant execute on function public.complete_push_notification_delivery(uuid, uuid, text, text, integer)
  to service_role;
grant execute on function public.get_push_notification_delivery_summary()
  to service_role;

commit;
