begin;

alter table public.youtube_oauth_broadcast_accounts
  add column if not exists youtube_channel_id text,
  add column if not exists youtube_channel_title text;

commit;
