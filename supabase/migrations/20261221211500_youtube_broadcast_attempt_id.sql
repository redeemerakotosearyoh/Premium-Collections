begin;

alter table public.youtube_oauth_broadcast_accounts
  add column if not exists attempt_id uuid;

revoke all on table public.youtube_oauth_broadcast_accounts
  from public, anon, authenticated;
grant select, insert, update, delete
  on table public.youtube_oauth_broadcast_accounts
  to service_role;

commit;
