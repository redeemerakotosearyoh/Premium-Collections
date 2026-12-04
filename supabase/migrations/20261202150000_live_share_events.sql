begin;

create table if not exists public.live_share_events (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.live_session_history (id) on delete cascade,
  customer_id uuid
    references public.customer_identities (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists live_share_events_session_created_idx
  on public.live_share_events (session_id, created_at desc);

alter table public.live_share_events enable row level security;
revoke all on table public.live_share_events
  from public, anon, authenticated;
grant select, insert on table public.live_share_events to service_role;

commit;
