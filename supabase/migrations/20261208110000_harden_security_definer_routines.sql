begin;

do $$
declare
  routine record;
  allowed_names text[] := array[
    'set_live_room_youtube',
    'set_live_room_youtube_verification',
    'set_live_room_youtube_status',
    'clear_live_room_youtube',
    'set_live_room_session',
    'report_live_room_youtube_readiness',
    'get_live_room_youtube_readiness',
    'invalidate_live_room_youtube_readiness',
    'create_live_message',
    'create_live_reaction',
    'remove_live_message',
    'update_live_claim',
    'save_live_announcement',
    'save_business_announcement',
    'delete_live_announcement',
    'save_business_settings',
    'save_live_session_overlay',
    'set_live_session_pinned_text',
    'set_live_customer_moderation',
    'heartbeat_live_room_viewer',
    'leave_live_room_viewer',
    'get_live_room_viewer_count',
    'get_live_room_viewers',
    'get_daavi_follow_state',
    'set_daavi_customer_follow',
    'record_dashboard_auth_event',
    'page_live_messages'
  ];
begin
  for routine in
    select
      n.nspname,
      p.proname,
      pg_get_function_identity_arguments(p.oid) as identity_arguments
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n
      on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.prokind = 'f'
      and p.proname = any(allowed_names)
  loop
    execute format(
      'alter function %I.%I(%s) set search_path to pg_catalog, public, pg_temp',
      routine.nspname,
      routine.proname,
      routine.identity_arguments
    );
    execute format(
      'revoke all on function %I.%I(%s) from public, anon, authenticated',
      routine.nspname,
      routine.proname,
      routine.identity_arguments
    );
    execute format(
      'grant execute on function %I.%I(%s) to service_role',
      routine.nspname,
      routine.proname,
      routine.identity_arguments
    );
  end loop;
end;
$$;

commit;
