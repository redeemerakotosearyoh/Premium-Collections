begin;

drop function if exists public.set_live_room_session_paused(boolean, text, text);
drop trigger if exists live_room_state_reset_pause on public.live_room_state;
drop function if exists public.reset_live_room_pause_state();

alter table public.live_room_state
  drop column if exists session_paused;

commit;
