create table if not exists public.customer_identities (
  id uuid primary key default gen_random_uuid(),
  tiktok_name text not null check (
    char_length(btrim(tiktok_name)) between 1 and 80
  ),
  registered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  device_token_hash text not null unique,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists customer_identities_last_seen_at_idx
  on public.customer_identities (last_seen_at desc);

alter table public.customer_identities enable row level security;

revoke all on table public.customer_identities from anon, authenticated;
grant all on table public.customer_identities to service_role;
