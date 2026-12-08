export const pushCancellationFixtureSql = `
update public.push_subscriptions
set expired_at = coalesce(expired_at, now())
where expired_at is null;

insert into public.live_session_history (
  id, video_id, started_at, ended_at, started_by, started_by_identity
) values
  (
    '00000000-0000-4000-8000-000000000001',
    'abcdefghijk',
    now() - interval '1 hour',
    now(),
    'business-owner',
    'push-cancellation-test'
  ),
  (
    '00000000-0000-4000-8000-000000000002',
    'abcdefghijk',
    now() - interval '1 hour',
    null,
    'business-owner',
    'push-cancellation-test'
  );

insert into public.push_session_notifications (session_id)
values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002')
on conflict (session_id) do nothing;

insert into public.push_notification_runs (
  session_id, status, total_deliveries, completed_at
)
values
  ('00000000-0000-4000-8000-000000000001', 'processing', 6, null),
  ('00000000-0000-4000-8000-000000000002', 'processing', 6, null)
on conflict (session_id) do update
set status = excluded.status,
    total_deliveries = excluded.total_deliveries,
    completed_at = excluded.completed_at,
    updated_at = now();

insert into public.push_notification_deliveries (
  id, session_id, endpoint_sha256, status, attempt_count, next_retry_at,
  lease_token, lease_expires_at, delivered_at, completed_at,
  last_failure_code
) values
  (
    '00000000-0000-4000-8000-000000000011',
    '00000000-0000-4000-8000-000000000001',
    repeat('a', 64), 'pending', 0, now(), null, null, null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000000012',
    '00000000-0000-4000-8000-000000000001',
    repeat('b', 64), 'processing', 1, now(),
    '00000000-0000-4000-8000-000000000099',
    now() + interval '1 minute', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000000013',
    '00000000-0000-4000-8000-000000000001',
    repeat('c', 64), 'retryable_failure', 1, now() + interval '1 minute',
    null, null, null, null, 'network_error'
  ),
  (
    '00000000-0000-4000-8000-000000000014',
    '00000000-0000-4000-8000-000000000001',
    repeat('d', 64), 'expired', 5, now(), null, null, null,
    '2026-12-01T00:00:00Z', 'subscription_expired'
  ),
  (
    '00000000-0000-4000-8000-000000000015',
    '00000000-0000-4000-8000-000000000001',
    repeat('e', 64), 'delivered', 1, now(), null, null,
    '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', null
  ),
  (
    '00000000-0000-4000-8000-000000000016',
    '00000000-0000-4000-8000-000000000001',
    repeat('f', 64), 'permanently_failed', 5, now(), null, null, null,
    '2026-12-01T00:00:00Z', 'provider_rejected'
  ),
  (
    '00000000-0000-4000-8000-000000000021',
    '00000000-0000-4000-8000-000000000002',
    repeat('7', 64), 'pending', 0, now(), null, null, null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000000022',
    '00000000-0000-4000-8000-000000000002',
    repeat('8', 64), 'processing', 1, now(),
    '00000000-0000-4000-8000-000000000098',
    now() + interval '1 minute', null, null, null
  ),
  (
    '00000000-0000-4000-8000-000000000023',
    '00000000-0000-4000-8000-000000000002',
    repeat('9', 64), 'retryable_failure', 1, now() + interval '1 minute',
    null, null, null, null, 'network_error'
  ),
  (
    '00000000-0000-4000-8000-000000000024',
    '00000000-0000-4000-8000-000000000002',
    repeat('0', 64), 'expired', 5, now(), null, null, null,
    '2026-12-01T00:00:00Z', 'subscription_expired'
  ),
  (
    '00000000-0000-4000-8000-000000000025',
    '00000000-0000-4000-8000-000000000002',
    repeat('1', 64), 'delivered', 1, now(), null, null,
    '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', null
  ),
  (
    '00000000-0000-4000-8000-000000000026',
    '00000000-0000-4000-8000-000000000002',
    repeat('2', 64), 'permanently_failed', 5, now(), null, null, null,
    '2026-12-01T00:00:00Z', 'provider_rejected'
  );

insert into public.audit_logs (
  actor_role, actor_identity, action, resource_type, resource_id, details
) values
  (
    'system',
    'push-cancellation-test',
    'push.notification.queued',
    'push-notification-run',
    '00000000-0000-4000-8000-000000000001',
    '{"source":"migration-regression-test"}'::jsonb
  ),
  (
    'system',
    'push-cancellation-test',
    'push.notification.queued',
    'push-notification-run',
    '00000000-0000-4000-8000-000000000002',
    '{"source":"migration-regression-test"}'::jsonb
  );
`;

export const pushCancellationAssertionsSql = `
do $$
declare
  v_session_id uuid;
  v_status text;
  v_cancelled_count integer;
begin
  update public.live_session_history
  set ended_at = now()
  where id = '00000000-0000-4000-8000-000000000002'
    and ended_at is null;
  if not found then
    raise exception 'Could not end the live fixture session';
  end if;

  foreach v_session_id in array array[
    '00000000-0000-4000-8000-000000000001'::uuid,
    '00000000-0000-4000-8000-000000000002'::uuid
  ]
  loop
    if not exists (
      select 1
      from public.push_session_notifications
      where session_id = v_session_id
    ) then
      raise exception 'Cancellation deleted notification marker for %', v_session_id;
    end if;

    if (select count(*) from public.push_notification_deliveries
        where session_id = v_session_id) <> 6 then
      raise exception 'Cancellation did not preserve all delivery rows for %', v_session_id;
    end if;

    if (select status from public.push_notification_runs
        where session_id = v_session_id) <> 'completed'
      or (select completed_at from public.push_notification_runs
          where session_id = v_session_id) is null then
      raise exception 'Cancellation did not complete the run for %', v_session_id;
    end if;

    if (select count(*) from public.push_notification_deliveries
        where session_id = v_session_id and status = 'cancelled') <> 3 then
      raise exception 'Pending, processing, and retryable deliveries were not cancelled for %',
        v_session_id;
    end if;

    if exists (
      select 1
      from public.push_notification_deliveries
      where session_id = v_session_id
        and status = 'cancelled'
        and (
          completed_at is null
          or lease_token is not null
          or lease_expires_at is not null
        )
    ) then
      raise exception 'Cancelled deliveries violate completion or lease invariants for %',
        v_session_id;
    end if;

    if (select status from public.push_notification_deliveries
        where id = case
          when v_session_id = '00000000-0000-4000-8000-000000000001'
            then '00000000-0000-4000-8000-000000000014'::uuid
          else '00000000-0000-4000-8000-000000000024'::uuid
        end) <> 'expired' then
      raise exception 'The expired status was not preserved for %', v_session_id;
    end if;

    if (select status from public.push_notification_deliveries
        where id = case
          when v_session_id = '00000000-0000-4000-8000-000000000001'
            then '00000000-0000-4000-8000-000000000015'::uuid
          else '00000000-0000-4000-8000-000000000025'::uuid
        end) <> 'delivered'
      or (select delivered_at from public.push_notification_deliveries
          where id = case
            when v_session_id = '00000000-0000-4000-8000-000000000001'
              then '00000000-0000-4000-8000-000000000015'::uuid
            else '00000000-0000-4000-8000-000000000025'::uuid
          end) <> '2026-12-01T00:00:00Z'::timestamptz then
      raise exception 'Delivered notification history changed for %', v_session_id;
    end if;

    if (select status from public.push_notification_deliveries
        where id = case
          when v_session_id = '00000000-0000-4000-8000-000000000001'
            then '00000000-0000-4000-8000-000000000016'::uuid
          else '00000000-0000-4000-8000-000000000026'::uuid
        end) <> 'permanently_failed' then
      raise exception 'Permanently-failed delivery history changed for %', v_session_id;
    end if;

    if not exists (
      select 1 from public.audit_logs
      where resource_id = v_session_id::text
        and action = 'push.notification.queued'
    ) then
      raise exception 'Historical audit record was removed for %', v_session_id;
    end if;
  end loop;

  if to_regprocedure('public.cancel_push_notification_run(uuid)') is null
    or not has_function_privilege(
      'service_role',
      'public.cancel_push_notification_run(uuid)',
      'EXECUTE'
    )
    or has_function_privilege(
      'anon',
      'public.cancel_push_notification_run(uuid)',
      'EXECUTE'
    )
    or has_function_privilege(
      'authenticated',
      'public.cancel_push_notification_run(uuid)',
      'EXECUTE'
    ) then
    raise exception 'Cancellation RPC signature or execute grants are incorrect';
  end if;

  if (
    select count(*)
    from pg_catalog.pg_constraint
    where conrelid = 'public.push_notification_runs'::regclass
      and confrelid = 'public.push_session_notifications'::regclass
      and contype = 'f'
      and confdeltype = 'c'
  ) <> 1
    or (
      select count(*)
      from pg_catalog.pg_constraint
      where conrelid = 'public.push_notification_deliveries'::regclass
        and confrelid = 'public.push_notification_runs'::regclass
        and contype = 'f'
        and confdeltype = 'c'
    ) <> 1 then
    raise exception 'Retention cascade relationships unexpectedly changed';
  end if;

  begin
    update public.push_notification_deliveries
    set completed_at = null
    where id = '00000000-0000-4000-8000-000000000011';
    raise exception 'Expected cancelled completion consistency check to reject NULL';
  exception when check_violation then
    null;
  end;

  begin
    update public.push_notification_deliveries
    set status = 'expired',
        completed_at = null
    where id = '00000000-0000-4000-8000-000000000014';
    raise exception 'Expected expired completion consistency check to reject NULL';
  exception when check_violation then
    null;
  end;

  select (public.cancel_push_notification_run(
    '00000000-0000-4000-8000-000000000001'
  )->>'cancelledDeliveries')::integer into v_cancelled_count;
  if v_cancelled_count <> 0 then
    raise exception 'Cancellation was not idempotent for an already processed session';
  end if;
end;
$$;
`;

export const pushNotificationWorkflowAssertionsSql = `
do $$
declare
  v_result jsonb;
  v_claim record;
begin
  update public.push_subscriptions
  set expired_at = now()
  where id = '00000000-0000-4000-8000-000000000291';

  insert into public.push_subscriptions (
    id, endpoint_sha256, encrypted_subscription
  ) values (
    '00000000-0000-4000-8000-000000000201',
    repeat('1', 64),
    'fixture-encrypted-push-subscription'
  );

  insert into public.live_session_history (
    id, video_id, started_at, started_by, started_by_identity
  ) values (
    '00000000-0000-4000-8000-000000000211',
    'abcdefghijk',
    now(),
    'business-owner',
    'push-workflow-test'
  );

  if not exists (
    select 1
    from public.push_notification_runs
    where session_id = '00000000-0000-4000-8000-000000000211'
      and status = 'pending'
      and total_deliveries = 1
      and completed_at is null
  ) or (
    select count(*)
    from public.push_notification_deliveries
    where session_id = '00000000-0000-4000-8000-000000000211'
      and status = 'pending'
  ) <> 1 then
    raise exception 'Session-start trigger did not enqueue one pending delivery';
  end if;

  v_result := public.enqueue_push_notification_run(
    '00000000-0000-4000-8000-000000000211'
  );
  if v_result->>'duplicate' <> 'true' then
    raise exception 'Enqueue was not idempotent for an existing session';
  end if;

  select * into v_claim
  from public.claim_push_notification_deliveries(
    '00000000-0000-4000-8000-000000000211',
    10,
    30
  );
  if not found or v_claim.attempt_count <> 1
    or v_claim.encrypted_subscription <>
      'fixture-encrypted-push-subscription' then
    raise exception 'A pending delivery could not be claimed';
  end if;

  v_result := public.complete_push_notification_delivery(
    v_claim.delivery_id,
    v_claim.lease_token,
    'delivered',
    null,
    15
  );
  if v_result->>'applied' <> 'true'
    or v_result->>'status' <> 'delivered' then
    raise exception 'A claimed delivery could not be completed';
  end if;

  v_result := public.complete_push_notification_delivery(
    v_claim.delivery_id,
    v_claim.lease_token,
    'delivered',
    null,
    15
  );
  if v_result->>'applied' <> 'false' then
    raise exception 'A stale completion lease was accepted';
  end if;

  if not exists (
    select 1
    from public.push_notification_deliveries
    where id = v_claim.delivery_id
      and status = 'delivered'
      and delivered_at is not null
      and completed_at is not null
      and lease_token is null
      and lease_expires_at is null
  ) or not exists (
    select 1
    from public.push_notification_runs
    where session_id = '00000000-0000-4000-8000-000000000211'
      and status = 'completed'
      and completed_at is not null
  ) then
    raise exception 'Successful delivery or run completion was not persisted';
  end if;

  update public.push_subscriptions
  set expired_at = now()
  where id = '00000000-0000-4000-8000-000000000201';

  insert into public.push_subscriptions (
    id, endpoint_sha256, encrypted_subscription
  ) values (
    '00000000-0000-4000-8000-000000000202',
    repeat('2', 64),
    'fixture-encrypted-push-subscription-retry'
  );

  insert into public.live_session_history (
    id, video_id, started_at, started_by, started_by_identity
  ) values (
    '00000000-0000-4000-8000-000000000212',
    'abcdefghijk',
    now(),
    'business-owner',
    'push-workflow-test'
  );

  select * into v_claim
  from public.claim_push_notification_deliveries(
    '00000000-0000-4000-8000-000000000212',
    10,
    30
  );
  if not found then
    raise exception 'A retryable-workflow delivery could not be claimed';
  end if;

  v_result := public.complete_push_notification_delivery(
    v_claim.delivery_id,
    v_claim.lease_token,
    'retryable_failure',
    'network_error',
    60
  );
  if v_result->>'applied' <> 'true'
    or v_result->>'status' <> 'retryable_failure' then
    raise exception 'A retryable failure was not recorded';
  end if;

  if not exists (
    select 1
    from public.push_notification_deliveries
    where id = v_claim.delivery_id
      and status = 'retryable_failure'
      and next_retry_at > now()
      and completed_at is null
      and lease_token is null
      and lease_expires_at is null
  ) or not exists (
    select 1
    from public.push_notification_runs
    where session_id = '00000000-0000-4000-8000-000000000212'
      and status = 'processing'
      and completed_at is null
  ) then
    raise exception 'Retry scheduling or lease cleanup is incorrect';
  end if;

  update public.push_subscriptions
  set expired_at = now()
  where id = '00000000-0000-4000-8000-000000000202';

  insert into public.push_subscriptions (
    id, endpoint_sha256, encrypted_subscription
  ) values (
    '00000000-0000-4000-8000-000000000203',
    repeat('3', 64),
    'fixture-encrypted-push-subscription-expired'
  );

  insert into public.live_session_history (
    id, video_id, started_at, started_by, started_by_identity
  ) values (
    '00000000-0000-4000-8000-000000000213',
    'abcdefghijk',
    now(),
    'business-owner',
    'push-workflow-test'
  );

  select * into v_claim
  from public.claim_push_notification_deliveries(
    '00000000-0000-4000-8000-000000000213',
    10,
    30
  );
  if not found then
    raise exception 'An expiring-workflow delivery could not be claimed';
  end if;

  v_result := public.complete_push_notification_delivery(
    v_claim.delivery_id,
    v_claim.lease_token,
    'expired',
    'subscription_expired',
    15
  );
  if v_result->>'applied' <> 'true'
    or v_result->>'status' <> 'expired' then
    raise exception 'Expired notification delivery was not recorded';
  end if;

  if not exists (
    select 1
    from public.push_notification_deliveries
    where id = v_claim.delivery_id
      and status = 'expired'
      and completed_at is not null
      and lease_token is null
      and lease_expires_at is null
  ) or not exists (
    select 1
    from public.push_subscriptions
    where id = '00000000-0000-4000-8000-000000000203'
      and expired_at is not null
  ) then
    raise exception 'Expired delivery did not preserve its completion state';
  end if;

  if public.get_push_notification_delivery_summary()->>'deliveredNotifications'
    is null then
    raise exception 'Delivery summary did not return its documented metrics';
  end if;
end;
$$;
`;

export const pushBaselineExistingTablesSql = `
create table public.push_subscriptions (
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

create index push_subscriptions_customer_idx
  on public.push_subscriptions (customer_id)
  where customer_id is not null;

create index push_subscriptions_expired_idx
  on public.push_subscriptions (expired_at)
  where expired_at is not null;

create table public.push_session_notifications (
  session_id uuid primary key
    references public.live_session_history (id) on delete restrict,
  claimed_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
alter table public.push_session_notifications enable row level security;

revoke all on table
  public.push_subscriptions,
  public.push_session_notifications
from public, anon, authenticated, service_role;

grant select, insert, update, delete on table
  public.push_subscriptions,
  public.push_session_notifications
to service_role;

insert into public.push_subscriptions (
  id, endpoint_sha256, encrypted_subscription
) values (
  '00000000-0000-4000-8000-000000000291',
  repeat('9', 64),
  'production-shaped-encrypted-subscription'
);
`;

export const pushBaselineExistingSeedSql = `
insert into public.live_session_history (
  id, video_id, started_at, started_by, started_by_identity
) values (
  '00000000-0000-4000-8000-000000000299',
  'abcdefghijk',
  now(),
  'business-owner',
  'baseline-adoption-test'
);
`;

export const pushBaselinePreservationAssertionsSql = `
do $$
begin
  if not exists (
    select 1 from public.push_subscriptions
    where id = '00000000-0000-4000-8000-000000000291'
      and endpoint_sha256 = repeat('9', 64)
      and encrypted_subscription =
        'production-shaped-encrypted-subscription'
  ) then
    raise exception 'Baseline changed the existing push subscription row';
  end if;

  if not exists (
    select 1 from public.push_session_notifications
    where session_id = '00000000-0000-4000-8000-000000000299'
  ) or not exists (
    select 1 from public.push_notification_runs
    where session_id = '00000000-0000-4000-8000-000000000299'
      and status = 'pending'
      and total_deliveries = 1
      and completed_at is null
  ) or (
    select count(*) from public.push_notification_deliveries
    where session_id = '00000000-0000-4000-8000-000000000299'
      and endpoint_sha256 = repeat('9', 64)
      and status = 'pending'
  ) <> 1 then
    raise exception 'Baseline failed to preserve existing notification history';
  end if;
end;
$$;
`;
