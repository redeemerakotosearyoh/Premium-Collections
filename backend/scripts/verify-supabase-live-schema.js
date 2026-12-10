import dotenv from "dotenv";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
);
dotenv.config({ path: resolve(currentDirectory, "../.env"), quiet: true });

const baseUrl = process.env.SUPABASE_URL?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

if (!baseUrl || !serviceRoleKey) {
  console.log(
    JSON.stringify({
      status: "not_configured",
      verified: false,
      tables: {},
      rpcs: {},
    }),
  );
  process.exit(0);
}

const tables = [
  "live_room_state",
  "youtube_playback_readiness",
  "live_session_history",
  "live_messages",
  "live_reactions",
  "live_claims",
  "live_room_viewer_presence",
  "live_room_viewer_customers",
  "live_room_dashboard_viewer_presence",
  "live_room_viewer_likes",
  "live_room_viewer_like_batches",
  "live_customer_moderation",
  "live_session_overlays",
  "push_subscriptions",
  "push_session_notifications",
  "push_notification_runs",
  "push_notification_deliveries",
  "live_data_retention_settings",
  "database_cleanup_runs",
];

const rpcs = [
  "set_live_room_stream_appearance",
  "set_live_room_session",
  "report_live_room_youtube_readiness",
  "get_live_room_youtube_readiness",
  "invalidate_live_room_youtube_readiness",
  "heartbeat_live_room_viewer",
  "leave_live_room_viewer",
  "heartbeat_live_room_dashboard_viewer",
  "leave_live_room_dashboard_viewer",
  "get_live_room_viewer_count",
  "get_live_room_viewers",
  "get_live_room_summary",
  "record_live_room_viewer_likes",
  "create_live_message",
  "page_live_messages",
  "set_live_customer_moderation",
  "set_live_session_pinned_text",
  "record_live_room_audit",
  "set_live_data_retention_settings",
  "preview_live_data_cleanup",
  "run_live_data_cleanup",
  "get_daavi_database_overview",
  "get_daavi_database_diagnostics",
  "get_push_notification_delivery_summary",
  "enqueue_push_notification_run",
  "claim_push_notification_deliveries",
  "claim_push_notification_deliveries_with_reminders",
  "complete_push_notification_delivery",
  "cancel_push_notification_run",
];

try {
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
  };
  const openApiResponse = await fetch(`${baseUrl.replace(/\/+$/, "")}/rest/v1/`, {
    headers,
  });
  if (!openApiResponse.ok) {
    throw new Error(`OpenAPI status ${openApiResponse.status}`);
  }
  const openApi = await openApiResponse.json();
  const paths =
    openApi && typeof openApi === "object" && openApi.paths
      ? openApi.paths
      : {};

  const tableStatus = Object.fromEntries(
    tables.map((table) => [
      table,
      typeof paths[`/` + table] === "object",
    ]),
  );
  const rpcStatus = Object.fromEntries(
    rpcs.map((rpc) => [rpc, typeof paths[`/rpc/` + rpc] === "object"]),
  );
  const missingTables = Object.entries(tableStatus)
    .filter(([, exists]) => !exists)
    .map(([table]) => table);
  const missingRpcs = Object.entries(rpcStatus)
    .filter(([, exists]) => !exists)
    .map(([rpc]) => rpc);

  const stateUrl = new URL(`${baseUrl.replace(/\/+$/, "")}/rest/v1/live_room_state`);
  stateUrl.searchParams.set("room_key", "eq.daavi");
  stateUrl.searchParams.set(
    "select",
    "room_key,youtube_connection_generation,youtube_readiness_epoch,youtube_readiness_player_instance,session_id,session_status,stream_saturation,stream_clarity",
  );
  stateUrl.searchParams.set("limit", "1");

  let stateStatus = "untested";
  let state = null;
  const stateResponse = await fetch(stateUrl, { headers });
  if (stateResponse.ok) {
    const rows = await stateResponse.json();
    if (Array.isArray(rows) && rows.length === 1) {
      stateStatus = "verified";
      state = rows[0];
    } else {
      stateStatus = "unexpected_shape";
    }
  } else if (stateResponse.status === 400) {
    stateStatus = "missing_column_or_rpc_dependency";
  } else {
    stateStatus = `http_${stateResponse.status}`;
  }

  const verified =
    stateStatus === "verified" &&
    missingTables.length === 0 &&
    missingRpcs.length === 0;
  console.log(
    JSON.stringify(
      {
        status: verified ? "verified_read_only" : "incomplete",
        verified,
        stateStatus,
        state,
        tables: tableStatus,
        rpcs: rpcStatus,
        missingTables,
        missingRpcs,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.log(
    JSON.stringify({
      status: "verification_failed",
      verified: false,
      error:
        error instanceof Error
          ? error.message
          : "Unknown read-only verification error",
    }),
  );
  process.exitCode = 1;
}
