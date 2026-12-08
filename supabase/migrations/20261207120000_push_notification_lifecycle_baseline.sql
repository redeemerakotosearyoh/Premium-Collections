begin;

do $$
declare
  expected record;
  actual_oid oid;
  actual_count integer;
  actual_source text;
  actual_security_definer boolean;
  actual_config text[];
  existing_trigger record;
begin
  if to_regclass('public.customer_identities') is null
    or to_regclass('public.live_session_history') is null then
    raise exception
      'Customer identities and live session history must exist before the push baseline';
  end if;

  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon')
    or not exists (
      select 1 from pg_catalog.pg_roles where rolname = 'authenticated'
    )
    or not exists (
      select 1 from pg_catalog.pg_roles where rolname = 'service_role'
    ) then
    raise exception 'Required Supabase API roles are missing';
  end if;

  for expected in
    select *
    from (values
      (
        'enqueue_push_notification_run',
        'uuid',
        'b68c3169bd5d72c8f49bc1037f34762d'
      ),
      (
        'enqueue_push_notification_run_on_session_start',
        '',
        '3649c0723aa75bc3dffe055be7df7582'
      ),
      (
        'claim_push_notification_deliveries',
        'uuid, integer, integer',
        '7e54ca8970d4a4e5840927e5a52230d0'
      ),
      (
        'complete_push_notification_delivery',
        'uuid, uuid, text, text, integer',
        '3e905fb629feaa7c2818e1e74b0f3624'
      ),
      (
        'get_push_notification_delivery_summary',
        '',
        '1707b48c76a0fda2174d3f2e511843af'
      )
    ) as definitions(function_name, argument_types, expected_md5)
  loop
    select count(*)::integer
    into actual_count
    from pg_catalog.pg_proc as routine
    join pg_catalog.pg_namespace as namespace
      on namespace.oid = routine.pronamespace
    where namespace.nspname = 'public'
      and routine.proname = expected.function_name;

    if actual_count > 1 then
      raise exception 'Unexpected overloaded push RPC: public.%',
        expected.function_name;
    end if;

    actual_oid := to_regprocedure(format(
      'public.%I(%s)',
      expected.function_name,
      expected.argument_types
    ));

    if actual_count = 1 and actual_oid is null then
      raise exception 'Push RPC has an unexpected signature: public.%',
        expected.function_name;
    end if;

    if actual_oid is not null then
      select routine.prosrc, routine.prosecdef, routine.proconfig
      into actual_source, actual_security_definer, actual_config
      from pg_catalog.pg_proc as routine
      where routine.oid = actual_oid;

      if md5(actual_source) <> expected.expected_md5 then
        raise exception
          'Existing push RPC body differs from the reviewed definition: public.%',
          expected.function_name;
      end if;

      if not actual_security_definer then
        raise exception
          'Existing push RPC is not SECURITY DEFINER: public.%',
          expected.function_name;
      end if;

      if actual_config is not null
        and actual_config not in (
          array['search_path=public, pg_temp']::text[],
          array['search_path=pg_catalog, public, pg_temp']::text[]
        ) then
        raise exception
          'Existing push RPC has an unexpected function setting: public.%',
          expected.function_name;
      end if;
    end if;
  end loop;

  if to_regclass('public.push_subscriptions') is not null
    and (
      select relkind
      from pg_catalog.pg_class
      where oid = to_regclass('public.push_subscriptions')
    ) <> 'r' then
    raise exception 'public.push_subscriptions exists but is not a table';
  end if;

  if to_regclass('public.push_session_notifications') is not null
    and (
      select relkind
      from pg_catalog.pg_class
      where oid = to_regclass('public.push_session_notifications')
    ) <> 'r' then
    raise exception 'public.push_session_notifications exists but is not a table';
  end if;

  if to_regclass('public.push_notification_runs') is not null
    and (
      select relkind
      from pg_catalog.pg_class
      where oid = to_regclass('public.push_notification_runs')
    ) <> 'r' then
    raise exception 'public.push_notification_runs exists but is not a table';
  end if;

  if to_regclass('public.push_notification_deliveries') is not null
    and (
      select relkind
      from pg_catalog.pg_class
      where oid = to_regclass('public.push_notification_deliveries')
    ) <> 'r' then
    raise exception 'public.push_notification_deliveries exists but is not a table';
  end if;

  select
    trigger.tgfoid,
    trigger.tgtype,
    trigger.tgenabled,
    trigger.tgqual,
    trigger.tgnargs,
    trigger.tgconstraint,
    trigger.tgdeferrable,
    trigger.tginitdeferred
  into existing_trigger
  from pg_catalog.pg_trigger as trigger
  where trigger.tgrelid = 'public.live_session_history'::regclass
    and trigger.tgname = 'live_session_push_notification_enqueue'
    and not trigger.tgisinternal;

  if found and (
    existing_trigger.tgfoid <>
      to_regprocedure(
        'public.enqueue_push_notification_run_on_session_start()'
      )
    or existing_trigger.tgtype <> 5
    or existing_trigger.tgenabled <> 'O'
    or existing_trigger.tgqual is not null
    or existing_trigger.tgnargs <> 0
    or existing_trigger.tgconstraint <> 0
    or existing_trigger.tgdeferrable
    or existing_trigger.tginitdeferred
  ) then
    raise exception
      'Existing live-session push trigger differs from the reviewed definition';
  end if;
end;
$$;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customer_identities (id) on delete set null,
  endpoint_sha256 text not null unique
    check (endpoint_sha256 ~ '^[0-9a-f]{64}$'),
  encrypted_subscription text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_success_at timestamptz,
  expired_at timestamptz,
  last_failure_code text check (
    last_failure_code is null or char_length(last_failure_code) <= 80
  )
);

create index if not exists push_subscriptions_customer_idx
  on public.push_subscriptions (customer_id)
  where customer_id is not null;

create index if not exists push_subscriptions_expired_idx
  on public.push_subscriptions (expired_at)
  where expired_at is not null;

create table if not exists public.push_session_notifications (
  session_id uuid primary key
    references public.live_session_history (id) on delete restrict,
  claimed_at timestamptz not null default now()
);

create table if not exists public.push_notification_runs (
  session_id uuid primary key
    references public.push_session_notifications (session_id) on delete cascade,
  status text not null default 'pending'
    constraint push_notification_runs_status_check
    check (status in ('pending', 'processing', 'completed')),
  total_deliveries integer not null default 0
    constraint push_notification_runs_total_deliveries_check
    check (total_deliveries >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint push_notification_runs_check check (
    (status = 'completed' and completed_at is not null)
    or (status <> 'completed' and completed_at is null)
  )
);

create table if not exists public.push_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.push_notification_runs (session_id) on delete cascade,
  subscription_id uuid
    references public.push_subscriptions (id) on delete set null,
  endpoint_sha256 text not null
    constraint push_notification_deliveries_endpoint_sha256_check
    check (endpoint_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending'
    constraint push_notification_deliveries_status_check
    check (status in (
      'pending',
      'processing',
      'delivered',
      'retryable_failure',
      'permanently_failed',
      'expired'
    )),
  attempt_count integer not null default 0
    constraint push_notification_deliveries_attempt_count_check
    check (attempt_count between 0 and 5),
  max_attempts integer not null default 5
    constraint push_notification_deliveries_max_attempts_check
    check (max_attempts between 1 and 5),
  last_attempt_at timestamptz,
  next_retry_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  last_failure_code text
    constraint push_notification_deliveries_last_failure_code_check
    check (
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
  constraint push_notification_deliveries_session_id_endpoint_sha256_key
    unique (session_id, endpoint_sha256),
  constraint push_notification_deliveries_check
    check (attempt_count <= max_attempts),
  constraint push_notification_deliveries_check1 check (
    (status = 'processing'
      and lease_token is not null
      and lease_expires_at is not null)
    or (status <> 'processing'
      and lease_token is null
      and lease_expires_at is null)
  ),
  constraint push_notification_deliveries_check2
    check ((status = 'delivered') = (delivered_at is not null)),
  constraint push_notification_deliveries_check3 check (
    (status in ('delivered', 'permanently_failed', 'expired'))
      = (completed_at is not null)
  )
);

create index if not exists push_notification_deliveries_ready_idx
  on public.push_notification_deliveries (next_retry_at, created_at, id)
  where status in ('pending', 'retryable_failure');

create index if not exists push_notification_deliveries_processing_idx
  on public.push_notification_deliveries (lease_expires_at)
  where status = 'processing';

create index if not exists push_notification_deliveries_session_status_idx
  on public.push_notification_deliveries (session_id, status);

create index if not exists push_notification_runs_status_idx
  on public.push_notification_runs (status, updated_at);

alter table public.push_subscriptions enable row level security;
alter table public.push_session_notifications enable row level security;
alter table public.push_notification_runs enable row level security;
alter table public.push_notification_deliveries enable row level security;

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
set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform public.enqueue_push_notification_run(new.id);
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger as trigger
    where trigger.tgrelid = 'public.live_session_history'::regclass
      and trigger.tgname = 'live_session_push_notification_enqueue'
      and not trigger.tgisinternal
  ) then
    create trigger live_session_push_notification_enqueue
    after insert on public.live_session_history
    for each row
    execute function public.enqueue_push_notification_run_on_session_start();
  end if;
end;
$$;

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
set search_path = pg_catalog, public, pg_temp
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
set search_path = pg_catalog, public, pg_temp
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
set search_path = pg_catalog, public, pg_temp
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

revoke all on table
  public.push_subscriptions,
  public.push_session_notifications,
  public.push_notification_runs,
  public.push_notification_deliveries
from public, anon, authenticated, service_role;

grant select, insert, update, delete on table
  public.push_subscriptions,
  public.push_session_notifications,
  public.push_notification_runs,
  public.push_notification_deliveries
to service_role;

revoke all on function public.enqueue_push_notification_run(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.enqueue_push_notification_run_on_session_start()
  from public, anon, authenticated, service_role;
revoke all on function public.claim_push_notification_deliveries(uuid, integer, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.complete_push_notification_delivery(uuid, uuid, text, text, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.get_push_notification_delivery_summary()
  from public, anon, authenticated, service_role;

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

do $$
declare
  expected record;
  actual_columns text;
  actual_constraint_count integer;
  actual_index_definition text;
  actual_index_predicate text;
  missing_constraints text;
begin
  for expected in
    select *
    from (values
      (
        'push_subscriptions',
        'id:uuid:true,customer_id:uuid:false,endpoint_sha256:text:true,encrypted_subscription:text:true,created_at:timestamp with time zone:true,updated_at:timestamp with time zone:true,last_success_at:timestamp with time zone:false,expired_at:timestamp with time zone:false,last_failure_code:text:false'
      ),
      (
        'push_session_notifications',
        'session_id:uuid:true,claimed_at:timestamp with time zone:true'
      ),
      (
        'push_notification_runs',
        'session_id:uuid:true,status:text:true,total_deliveries:integer:true,created_at:timestamp with time zone:true,updated_at:timestamp with time zone:true,completed_at:timestamp with time zone:false'
      ),
      (
        'push_notification_deliveries',
        'id:uuid:true,session_id:uuid:true,subscription_id:uuid:false,endpoint_sha256:text:true,status:text:true,attempt_count:integer:true,max_attempts:integer:true,last_attempt_at:timestamp with time zone:false,next_retry_at:timestamp with time zone:true,lease_token:uuid:false,lease_expires_at:timestamp with time zone:false,delivered_at:timestamp with time zone:false,completed_at:timestamp with time zone:false,last_failure_code:text:false,created_at:timestamp with time zone:true,updated_at:timestamp with time zone:true'
      )
    ) as definitions(table_name, expected_columns)
  loop
    select string_agg(
      attribute.attname || ':' ||
      format_type(attribute.atttypid, attribute.atttypmod) || ':' ||
      attribute.attnotnull::text,
      ',' order by attribute.attnum
    )
    into actual_columns
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid =
      format('public.%I', expected.table_name)::regclass
      and attribute.attnum > 0
      and not attribute.attisdropped;

    if actual_columns is distinct from expected.expected_columns then
      raise exception
        'Push table public.% has an unexpected column shape',
        expected.table_name;
    end if;
  end loop;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.push_notification_deliveries'::regclass
      and conname = 'push_notification_deliveries_status_check'
      and pg_get_constraintdef(oid) like '%expired%'
      and pg_get_constraintdef(oid) not like '%cancelled%'
  ) or not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.push_notification_deliveries'::regclass
      and conname = 'push_notification_deliveries_check3'
      and pg_get_constraintdef(oid) like '%completed_at%'
      and pg_get_constraintdef(oid) like '%expired%'
  ) then
    raise exception 'Push delivery status or completion constraints differ';
  end if;

  select count(*)::integer
  into actual_constraint_count
  from pg_catalog.pg_constraint
  where conrelid in (
    'public.push_subscriptions'::regclass,
    'public.push_session_notifications'::regclass,
    'public.push_notification_runs'::regclass,
    'public.push_notification_deliveries'::regclass
  )
    and contype in ('p', 'f', 'u', 'c');

  select string_agg(expected_constraint.constraint_name, ',')
  into missing_constraints
  from unnest(array[
    'push_subscriptions_pkey',
    'push_subscriptions_customer_id_fkey',
    'push_subscriptions_endpoint_sha256_key',
    'push_subscriptions_endpoint_sha256_check',
    'push_subscriptions_last_failure_code_check',
    'push_session_notifications_pkey',
    'push_session_notifications_session_id_fkey',
    'push_notification_runs_pkey',
    'push_notification_runs_session_id_fkey',
    'push_notification_runs_status_check',
    'push_notification_runs_total_deliveries_check',
    'push_notification_runs_check',
    'push_notification_deliveries_pkey',
    'push_notification_deliveries_session_id_fkey',
    'push_notification_deliveries_subscription_id_fkey',
    'push_notification_deliveries_endpoint_sha256_check',
    'push_notification_deliveries_status_check',
    'push_notification_deliveries_attempt_count_check',
    'push_notification_deliveries_max_attempts_check',
    'push_notification_deliveries_last_failure_code_check',
    'push_notification_deliveries_session_id_endpoint_sha256_key',
    'push_notification_deliveries_check',
    'push_notification_deliveries_check1',
    'push_notification_deliveries_check2',
    'push_notification_deliveries_check3'
  ]) as expected_constraint(constraint_name)
  where not exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = expected_constraint.constraint_name
      and constraint_row.conrelid in (
        'public.push_subscriptions'::regclass,
        'public.push_session_notifications'::regclass,
        'public.push_notification_runs'::regclass,
        'public.push_notification_deliveries'::regclass
      )
  );

  if actual_constraint_count <> 25 or missing_constraints is not null then
    raise exception 'Push tables have missing or unexpected constraints (count %, missing %)',
      actual_constraint_count,
      missing_constraints;
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.push_subscriptions'::regclass
      and confrelid = 'public.customer_identities'::regclass
      and contype = 'f'
      and confdeltype = 'n'
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.push_session_notifications'::regclass
      and confrelid = 'public.live_session_history'::regclass
      and contype = 'f'
      and confdeltype = 'r'
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.push_notification_runs'::regclass
      and confrelid = 'public.push_session_notifications'::regclass
      and contype = 'f'
      and confdeltype = 'c'
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.push_notification_deliveries'::regclass
      and confrelid = 'public.push_notification_runs'::regclass
      and contype = 'f'
      and confdeltype = 'c'
  ) or not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.push_notification_deliveries'::regclass
      and confrelid = 'public.push_subscriptions'::regclass
      and contype = 'f'
      and confdeltype = 'n'
  ) then
    raise exception 'Push history foreign-key actions differ from the reviewed schema';
  end if;

  if (
    select count(*)
    from pg_catalog.pg_index as index
    join pg_catalog.pg_class as table_relation
      on table_relation.oid = index.indrelid
    join pg_catalog.pg_namespace as namespace
      on namespace.oid = table_relation.relnamespace
    where namespace.nspname = 'public'
      and table_relation.relname in (
        'push_subscriptions',
        'push_session_notifications',
        'push_notification_runs',
        'push_notification_deliveries'
      )
  ) <> 12 or exists (
    select 1
    from unnest(array[
      'push_subscriptions_pkey',
      'push_subscriptions_endpoint_sha256_key',
      'push_subscriptions_customer_idx',
      'push_subscriptions_expired_idx',
      'push_session_notifications_pkey',
      'push_notification_runs_pkey',
      'push_notification_runs_status_idx',
      'push_notification_deliveries_pkey',
      'push_notification_deliveries_session_id_endpoint_sha256_key',
      'push_notification_deliveries_ready_idx',
      'push_notification_deliveries_processing_idx',
      'push_notification_deliveries_session_status_idx'
    ]) as expected_index(index_name)
    where not exists (
      select 1
      from pg_catalog.pg_class as index_relation
      join pg_catalog.pg_namespace as namespace
        on namespace.oid = index_relation.relnamespace
      where namespace.nspname = 'public'
        and index_relation.relname = expected_index.index_name
        and index_relation.relkind = 'i'
    )
  ) then
    raise exception 'Push table index set is incomplete or contains extras';
  end if;

  for expected in
    select *
    from (values
      (
        'push_subscriptions',
        'push_subscriptions_pkey',
        '(id)',
        null::text,
        null::text
      ),
      (
        'push_subscriptions',
        'push_subscriptions_endpoint_sha256_key',
        '(endpoint_sha256)',
        null::text,
        null::text
      ),
      (
        'push_subscriptions',
        'push_subscriptions_customer_idx',
        '(customer_id)',
        'customer_id IS NOT NULL',
        null::text
      ),
      (
        'push_subscriptions',
        'push_subscriptions_expired_idx',
        '(expired_at)',
        'expired_at IS NOT NULL',
        null::text
      ),
      (
        'push_session_notifications',
        'push_session_notifications_pkey',
        '(session_id)',
        null::text,
        null::text
      ),
      (
        'push_notification_runs',
        'push_notification_runs_pkey',
        '(session_id)',
        null::text,
        null::text
      ),
      (
        'push_notification_runs',
        'push_notification_runs_status_idx',
        '(status, updated_at)',
        null::text,
        null::text
      ),
      (
        'push_notification_deliveries',
        'push_notification_deliveries_pkey',
        '(id)',
        null::text,
        null::text
      ),
      (
        'push_notification_deliveries',
        'push_notification_deliveries_session_id_endpoint_sha256_key',
        '(session_id, endpoint_sha256)',
        null::text,
        null::text
      ),
      (
        'push_notification_deliveries',
        'push_notification_deliveries_ready_idx',
        '(next_retry_at, created_at, id)',
        'pending',
        'retryable_failure'
      ),
      (
        'push_notification_deliveries',
        'push_notification_deliveries_processing_idx',
        '(lease_expires_at)',
        'processing',
        null::text
      ),
      (
        'push_notification_deliveries',
        'push_notification_deliveries_session_status_idx',
        '(session_id, status)',
        null::text,
        null::text
      )
    ) as definitions(
      table_name,
      index_name,
      key_fragment,
      predicate_fragment,
      second_predicate_fragment
    )
  loop
    select
      pg_catalog.pg_get_indexdef(index_row.indexrelid),
      pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid)
    into actual_index_definition, actual_index_predicate
    from pg_catalog.pg_index as index_row
    join pg_catalog.pg_class as index_relation
      on index_relation.oid = index_row.indexrelid
    join pg_catalog.pg_class as table_relation
      on table_relation.oid = index_row.indrelid
    join pg_catalog.pg_namespace as namespace
      on namespace.oid = table_relation.relnamespace
    where namespace.nspname = 'public'
      and table_relation.relname = expected.table_name
      and index_relation.relname = expected.index_name;

    if not found
      or actual_index_definition not like
        '%' || expected.key_fragment || '%'
      or (
        expected.predicate_fragment is null
        and actual_index_predicate is not null
      )
      or (
        expected.predicate_fragment is not null
        and actual_index_predicate not like
          '%' || expected.predicate_fragment || '%'
      )
      or (
        expected.second_predicate_fragment is not null
        and actual_index_predicate not like
          '%' || expected.second_predicate_fragment || '%'
      ) then
      raise exception
        'Push index definition differs from the reviewed schema: public.%',
        expected.index_name;
    end if;
  end loop;

  if exists (
    select 1
    from pg_catalog.pg_class as relation
    join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'public'
      and relation.relname in (
        'push_subscriptions',
        'push_session_notifications',
        'push_notification_runs',
        'push_notification_deliveries'
      )
      and (
        not relation.relrowsecurity
        or relation.relforcerowsecurity
      )
  ) or exists (
    select 1
    from pg_catalog.pg_policy as policy
    where policy.polrelid in (
      'public.push_subscriptions'::regclass,
      'public.push_session_notifications'::regclass,
      'public.push_notification_runs'::regclass,
      'public.push_notification_deliveries'::regclass
    )
  ) then
    raise exception 'Push table RLS configuration differs from the reviewed schema';
  end if;

  for expected in
    select *
    from (values
      ('enqueue_push_notification_run', 'uuid'),
      ('enqueue_push_notification_run_on_session_start', ''),
      ('claim_push_notification_deliveries', 'uuid, integer, integer'),
      ('complete_push_notification_delivery', 'uuid, uuid, text, text, integer'),
      ('get_push_notification_delivery_summary', '')
    ) as definitions(function_name, argument_types)
  loop
    if not exists (
      select 1
      from pg_catalog.pg_proc as routine
      where routine.oid = to_regprocedure(format(
        'public.%I(%s)',
        expected.function_name,
        expected.argument_types
      ))
        and routine.prosecdef
        and routine.proconfig @>
          array['search_path=pg_catalog, public, pg_temp']::text[]
        and has_function_privilege(
          'service_role',
          routine.oid,
          'EXECUTE'
        )
        and not has_function_privilege('anon', routine.oid, 'EXECUTE')
        and not has_function_privilege(
          'authenticated',
          routine.oid,
          'EXECUTE'
        )
    ) then
      raise exception
        'Push RPC security contract is not satisfied: public.%(%)',
        expected.function_name,
        expected.argument_types;
    end if;
  end loop;

  if exists (
    select 1
    from unnest(array[
      'push_subscriptions',
      'push_session_notifications',
      'push_notification_runs',
      'push_notification_deliveries'
    ]) as table_name
    where not has_table_privilege(
      'service_role',
      format('public.%s', table_name),
      'SELECT,INSERT,UPDATE,DELETE'
    )
      or has_table_privilege(
        'anon',
        format('public.%s', table_name),
        'SELECT,INSERT,UPDATE,DELETE'
      )
      or has_table_privilege(
        'authenticated',
        format('public.%s', table_name),
        'SELECT,INSERT,UPDATE,DELETE'
      )
  ) then
    raise exception 'Push table grants are not restricted to service_role';
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
