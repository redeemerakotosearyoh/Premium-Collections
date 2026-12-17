begin;

create table if not exists public.youtube_oauth_broadcast_accounts (
  id uuid primary key default gen_random_uuid(),
  account_subject text not null unique
    constraint youtube_oauth_account_subject_check
    check (char_length(btrim(account_subject)) between 1 and 120),
  encrypted_access_token text,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  authorized_at timestamptz,
  youtube_channel_id text,
  youtube_channel_title text,
  broadcast_id text,
  stream_id text,
  encrypted_ingestion_address text,
  encrypted_stream_name text,
  broadcast_status text,
  privacy_status text,
  scheduled_start_time timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.youtube_oauth_broadcast_accounts
  add column if not exists youtube_channel_id text,
  add column if not exists youtube_channel_title text;

alter table public.youtube_oauth_broadcast_accounts enable row level security;

revoke all on table public.youtube_oauth_broadcast_accounts
  from public, anon, authenticated;
grant select, insert, update, delete
  on table public.youtube_oauth_broadcast_accounts
  to service_role;

create index if not exists youtube_oauth_broadcast_accounts_broadcast_idx
  on public.youtube_oauth_broadcast_accounts (broadcast_id);

create or replace function public.touch_youtube_oauth_broadcast_metadata()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists youtube_oauth_broadcast_metadata_touch
  on public.youtube_oauth_broadcast_accounts;
create trigger youtube_oauth_broadcast_metadata_touch
before update on public.youtube_oauth_broadcast_accounts
for each row execute function public.touch_youtube_oauth_broadcast_metadata();

revoke all on function public.touch_youtube_oauth_broadcast_metadata()
  from public, anon, authenticated;
grant execute on function public.touch_youtube_oauth_broadcast_metadata()
  to service_role;

commit;
