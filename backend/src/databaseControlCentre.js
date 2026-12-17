import { SupabaseRestClient } from "./supabaseRestClient.js";

const liveRoomStateReadinessColumns =
  "room_key,youtube_connection_generation,youtube_readiness_epoch,youtube_readiness_player_instance,session_id,session_video_id,session_status";
const youtubePlaybackReadinessColumns =
  "room_key,video_id,connection_generation,readiness_epoch,session_id,reporter_identity,player_instance_id,report_sequence,playback_status,server_reported_at,expires_at,updated_at";
const readinessProbeVideoId = "abcdefghijk";

const requiredTables = [
  ["customer_identities", "id"],
  ["live_room_state", liveRoomStateReadinessColumns],
  ["youtube_playback_readiness", youtubePlaybackReadinessColumns],
  ["live_session_history", "id"],
  ["live_messages", "id,session_id,customer_id,client_request_id"],
  ["live_reactions", "id"],
  ["live_claims", "id"],
  ["business_announcements", "id,overlay_enabled,overlay_position"],
  ["business_settings", "room_key,payment_instructions"],
  ["live_session_overlays", "id"],
  ["live_room_viewer_presence", "session_id,customer_id,client_id,first_seen_at,last_seen_at"],
  ["live_room_viewer_customers", "session_id,customer_id,joined_at,last_seen_at"],
  [
    "live_room_dashboard_viewer_presence",
    "session_id,actor_role,actor_identity,client_id,display_name,joined_at,last_seen_at",
  ],
  [
    "live_room_viewer_likes",
    "session_id,actor_role,actor_identity,customer_id,display_name,like_count,last_liked_at",
  ],
  [
    "live_room_viewer_like_batches",
    "session_id,request_id,actor_role,actor_identity,count,accepted_at",
  ],
  ["business_follows", "customer_id,business_key,created_at"],
  [
    "live_customer_moderation",
    "session_id,customer_id,customer_name,is_muted,is_blocked,updated_at,updated_by_role,updated_by_identity",
  ],
  ["audit_logs", "id"],
  ["live_claim_status_history", "id"],
  ["live_data_retention_settings", "singleton"],
  ["push_subscriptions", "id"],
  ["push_session_notifications", "session_id"],
  ["push_notification_runs", "session_id"],
  ["push_notification_deliveries", "id"],
  ["database_cleanup_runs", "id"],
];

const requiredRpcs = [
  "set_live_room_youtube",
  "set_live_room_youtube_verification",
  "set_live_room_youtube_status",
  "clear_live_room_youtube",
  "set_live_room_session",
  "end_live_room_session_if_current",
  "report_live_room_youtube_readiness",
  "get_live_room_youtube_readiness",
  "invalidate_live_room_youtube_readiness",
  "create_live_message",
  "create_live_reaction",
  "remove_live_message",
  "update_live_claim",
  "save_live_announcement",
  "save_business_announcement",
  "delete_live_announcement",
  "save_business_settings",
  "save_business_settings_with_payment_instructions",
  "save_live_session_overlay",
  "set_live_session_pinned_text",
  "set_live_customer_moderation",
  "heartbeat_live_room_viewer",
  "leave_live_room_viewer",
  "heartbeat_live_room_dashboard_viewer",
  "leave_live_room_dashboard_viewer",
  "get_live_room_viewer_count",
  "get_live_room_viewers",
  "get_live_room_summary",
  "record_live_room_viewer_likes",
  "get_daavi_follow_state",
  "set_daavi_customer_follow",
  "record_live_room_audit",
  "page_live_messages",
  "record_dashboard_auth_event",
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

const executableHealthRpcs = [
  "page_live_messages",
  "get_live_room_summary",
  "get_live_room_youtube_readiness",
  "preview_live_data_cleanup",
  "get_daavi_database_overview",
  "get_daavi_database_diagnostics",
  "get_push_notification_delivery_summary",
];

const zeroSessionId = "00000000-0000-4000-8000-000000000000";

export class DatabaseControlCentre {
  #client;

  constructor(options = {}) {
    this.#client = new SupabaseRestClient(options);
  }

  get isConfigured() {
    return this.#client.isConfigured;
  }

  async checkReadiness() {
    if (!this.#client.isConfigured) {
      return false;
    }

    try {
      const [stateRows, readinessRows, readinessResult] = await Promise.all([
        this.#client.request("GET", "live_room_state", {
          query: { select: liveRoomStateReadinessColumns, limit: "0" },
          requestTimeoutMs: 2_000,
        }),
        this.#client.request("GET", "youtube_playback_readiness", {
          query: { select: youtubePlaybackReadinessColumns, limit: "0" },
          requestTimeoutMs: 2_000,
        }),
        this.#client.request(
          "POST",
          "rpc/get_live_room_youtube_readiness",
          {
            body: {
              p_video_id: readinessProbeVideoId,
              p_connection_generation: 1,
              p_session_id: null,
            },
            requestTimeoutMs: 2_000,
          },
        ),
      ]);
      return (
        Array.isArray(stateRows) &&
        Array.isArray(readinessRows) &&
        isReadinessLookupResult(readinessResult)
      );
    } catch {
      return false;
    }
  }

  async inspect() {
    const checkedAt = new Date().toISOString();
    const result = {
      checkedAt,
      configured: this.#client.isConfigured,
      apiReachable: false,
      requiredTablesAvailable: false,
      requiredRpcsAvailable: false,
      requiredRpcsExecutable: false,
      rpcExecutionProbeScope: [...executableHealthRpcs],
      requiredRpcsNotExecuted: [...requiredRpcs],
      databaseOperational: false,
      tables: {},
      rpcs: {},
      recordCounts: null,
      retention: null,
      cleanupPreview: null,
      cleanupHistory: [],
      diagnostics: null,
      pushNotificationDelivery: null,
      paginationRpcOperational: false,
      errors: [],
    };
    if (!this.#client.isConfigured) {
      result.errors.push("Database URL or server credential is not configured.");
      return result;
    }

    let paths = [];
    try {
      const api = await this.#client.probeApi();
      result.apiReachable = true;
      paths = api.paths;
    } catch (error) {
      result.errors.push(formatSafeError(error));
      return result;
    }

    const tableResults = await Promise.all(
      requiredTables.map(async ([table, column]) => {
        try {
          await this.#client.request("GET", table, {
            query: { select: column, limit: "0" },
          });
          return [table, { available: true, error: null }];
        } catch (error) {
          return [table, { available: false, error: formatSafeError(error) }];
        }
      }),
    );
    result.tables = Object.fromEntries(tableResults);
    result.requiredTablesAvailable = tableResults.every(
      ([, state]) => state.available,
    );

    result.rpcs = Object.fromEntries(
      requiredRpcs.map((name) => [
        name,
        {
          advertised: paths.includes(`/rpc/${name}`),
          executable: null,
        },
      ]),
    );
    result.requiredRpcsAvailable = requiredRpcs.every(
      (name) => result.rpcs[name].advertised,
    );

    const [
      overviewResult,
      diagnosticsResult,
      cleanupPreviewResult,
      retentionResult,
      cleanupHistoryResult,
      paginationResult,
      youtubeReadinessResult,
      liveRoomSummaryResult,
      pushDeliverySummaryResult,
    ] = await Promise.allSettled([
      this.#client.request("POST", "rpc/get_daavi_database_overview", {
        body: {},
      }),
      this.#client.request("POST", "rpc/get_daavi_database_diagnostics", {
        body: {},
      }),
      this.#client.request("POST", "rpc/preview_live_data_cleanup", {
        body: {},
      }),
      this.readRetentionSettings(),
      this.readCleanupHistory(),
      this.#client.request("POST", "rpc/page_live_messages", {
        body: {
          p_session_id: zeroSessionId,
          p_before_created_at: null,
          p_before_id: null,
          p_limit: 1,
          p_include_removed: false,
        },
      }),
      this.#client.request(
        "POST",
        "rpc/get_live_room_youtube_readiness",
        {
          body: {
            p_video_id: readinessProbeVideoId,
            p_connection_generation: 1,
            p_session_id: null,
          },
        },
      ),
      this.#client.request("POST", "rpc/get_live_room_summary", {
        body: { p_session_id: zeroSessionId },
      }),
      this.#client.request(
        "POST",
        "rpc/get_push_notification_delivery_summary",
        { body: {} },
      ),
    ]);

    if (overviewResult.status === "fulfilled") {
      const overview = overviewResult.value;
      if (isRecord(overview) && isRecord(overview.recordCounts)) {
        result.recordCounts = overview.recordCounts;
        result.rpcs.get_daavi_database_overview.executable = true;
      } else {
        result.rpcs.get_daavi_database_overview.executable = false;
        result.errors.push("Database overview returned an invalid shape.");
      }
    } else {
      result.rpcs.get_daavi_database_overview.executable = false;
      result.errors.push(`Database overview: ${formatSafeError(overviewResult.reason)}`);
    }
    if (
      diagnosticsResult.status === "fulfilled" &&
      isRecord(diagnosticsResult.value)
    ) {
      result.diagnostics = diagnosticsResult.value;
      result.rpcs.get_daavi_database_diagnostics.executable = true;
    } else {
      result.rpcs.get_daavi_database_diagnostics.executable = false;
      result.errors.push(
        diagnosticsResult.status === "rejected"
          ? `Database diagnostics: ${formatSafeError(diagnosticsResult.reason)}`
          : "Database diagnostics returned an invalid shape.",
      );
    }
    if (
      cleanupPreviewResult.status === "fulfilled" &&
      isRecord(cleanupPreviewResult.value)
    ) {
      result.cleanupPreview = cleanupPreviewResult.value;
      result.rpcs.preview_live_data_cleanup.executable = true;
    } else {
      result.rpcs.preview_live_data_cleanup.executable = false;
      result.errors.push(
        cleanupPreviewResult.status === "rejected"
          ? `Cleanup preview: ${formatSafeError(cleanupPreviewResult.reason)}`
          : "Cleanup preview returned an invalid shape.",
      );
    }
    if (retentionResult.status === "fulfilled") {
      result.retention = retentionResult.value;
    } else {
      result.errors.push(
        `Retention settings: ${formatSafeError(retentionResult.reason)}`,
      );
    }
    if (cleanupHistoryResult.status === "fulfilled") {
      result.cleanupHistory = cleanupHistoryResult.value;
    } else {
      result.errors.push(
        `Cleanup history: ${formatSafeError(cleanupHistoryResult.reason)}`,
      );
    }
    if (paginationResult.status === "rejected") {
      result.rpcs.page_live_messages.executable = false;
      result.errors.push(
        `Comment pagination RPC: ${formatSafeError(paginationResult.reason)}`,
      );
    } else if (!Array.isArray(paginationResult.value)) {
      result.rpcs.page_live_messages.executable = false;
      result.errors.push("Comment pagination RPC returned an invalid response.");
    } else {
      result.rpcs.page_live_messages.executable = true;
      result.paginationRpcOperational = true;
    }
    if (
      youtubeReadinessResult.status === "fulfilled" &&
      isReadinessLookupResult(youtubeReadinessResult.value)
    ) {
      result.rpcs.get_live_room_youtube_readiness.executable = true;
    } else {
      result.rpcs.get_live_room_youtube_readiness.executable = false;
      result.errors.push(
        youtubeReadinessResult.status === "rejected"
          ? `YouTube readiness RPC: ${formatSafeError(youtubeReadinessResult.reason)}`
          : "YouTube readiness RPC returned an invalid response.",
      );
    }
    if (
      liveRoomSummaryResult.status === "fulfilled" &&
      isLiveRoomSummary(liveRoomSummaryResult.value)
    ) {
      result.rpcs.get_live_room_summary.executable = true;
    } else {
      result.rpcs.get_live_room_summary.executable = false;
      result.errors.push(
        liveRoomSummaryResult.status === "rejected"
          ? `Live-room summary RPC: ${formatSafeError(liveRoomSummaryResult.reason)}`
          : "Live-room summary RPC returned an invalid response.",
      );
    }
    if (
      pushDeliverySummaryResult.status === "fulfilled" &&
      isPushDeliverySummary(pushDeliverySummaryResult.value)
    ) {
      result.pushNotificationDelivery = pushDeliverySummaryResult.value;
      result.rpcs.get_push_notification_delivery_summary.executable = true;
    } else {
      result.rpcs.get_push_notification_delivery_summary.executable = false;
      result.errors.push(
        pushDeliverySummaryResult.status === "rejected"
          ? `Push delivery diagnostics: ${formatSafeError(pushDeliverySummaryResult.reason)}`
          : "Push delivery diagnostics returned an invalid shape.",
      );
    }

    result.requiredRpcsExecutable = executableHealthRpcs.every(
      (name) => result.rpcs[name].executable === true,
    );
    result.requiredRpcsNotExecuted = requiredRpcs.filter(
      (name) => result.rpcs[name].executable === null,
    );
    result.databaseOperational =
      result.apiReachable &&
      result.requiredTablesAvailable &&
      result.requiredRpcsAvailable &&
      result.requiredRpcsExecutable &&
      result.recordCounts !== null &&
      result.retention !== null &&
      result.cleanupPreview !== null &&
      result.diagnostics !== null &&
      result.pushNotificationDelivery !== null;
    return result;
  }

  async readRetentionSettings() {
    const rows = await this.#client.request(
      "GET",
      "live_data_retention_settings",
      {
        query: {
          singleton: "eq.true",
          select:
            "comments_after_session_days,reactions_after_session_days,resolved_claims_after_update_days,expired_push_after_days,push_notification_markers_after_session_days,updated_at,updated_by_role,updated_by_identity",
          limit: "1",
        },
      },
    );
    if (!Array.isArray(rows) || rows.length !== 1) {
      throw new Error("Retention settings are unavailable.");
    }
    const row = rows[0];
    return {
      commentsAfterSessionDays: row.comments_after_session_days,
      reactionsAfterSessionDays: row.reactions_after_session_days,
      resolvedClaimsAfterUpdateDays: row.resolved_claims_after_update_days,
      expiredPushAfterDays: row.expired_push_after_days,
      pushNotificationMarkersAfterSessionDays:
        row.push_notification_markers_after_session_days,
      updatedAt: row.updated_at,
      updatedByRole: row.updated_by_role,
      updatedByIdentity: row.updated_by_identity,
    };
  }

  async readCleanupHistory() {
    const rows = await this.#client.request("GET", "database_cleanup_runs", {
      query: {
        select:
          "id,actor_role,actor_identity,status,deleted_counts,error_code,started_at,finished_at",
        order: "started_at.desc",
        limit: "50",
      },
    });
    if (!Array.isArray(rows)) {
      throw new Error("Cleanup history is unavailable.");
    }
    return rows.map((row) => ({
      id: row.id,
      actorRole: row.actor_role,
      actorIdentity: row.actor_identity,
      status: row.status,
      deletedCounts: row.deleted_counts,
      errorCode: row.error_code,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    }));
  }

  async saveRetentionSettings(settings, actorIdentity) {
    const result = await this.#client.request(
      "POST",
      "rpc/set_live_data_retention_settings",
      {
        body: {
          p_comments_after_session_days: settings.commentsAfterSessionDays,
          p_reactions_after_session_days: settings.reactionsAfterSessionDays,
          p_resolved_claims_after_update_days:
            settings.resolvedClaimsAfterUpdateDays,
          p_expired_push_after_days: settings.expiredPushAfterDays,
          p_push_notification_markers_after_session_days:
            settings.pushNotificationMarkersAfterSessionDays,
          p_actor_role: "developer",
          p_actor_identity: actorIdentity,
        },
      },
    );
    if (!isRecord(result)) {
      throw new Error("Retention settings update returned an invalid response.");
    }
    return result;
  }

  async previewCleanup() {
    const result = await this.#client.request(
      "POST",
      "rpc/preview_live_data_cleanup",
      { body: {} },
    );
    if (!isRecord(result)) {
      throw new Error("Cleanup preview returned an invalid response.");
    }
    return result;
  }

  async runCleanup(actorIdentity) {
    const result = await this.#client.request(
      "POST",
      "rpc/run_live_data_cleanup",
      {
        body: {
          p_actor_role: "developer",
          p_actor_identity: actorIdentity,
          p_confirm: true,
        },
      },
    );
    if (!isRecord(result) || typeof result.ok !== "boolean") {
      throw new Error("Cleanup returned an invalid response.");
    }
    return result;
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReadinessLookupResult(value) {
  if (value === null || (Array.isArray(value) && value.length === 0)) {
    return true;
  }
  const hasReadinessStatus = (entry) =>
    isRecord(entry) &&
    (entry.status === null || typeof entry.status === "string");
  if (Array.isArray(value)) {
    return value.length === 1 && hasReadinessStatus(value[0]);
  }
  return hasReadinessStatus(value);
}

function isLiveRoomSummary(value) {
  return Boolean(
    isRecord(value) &&
      Number.isSafeInteger(value.viewerCount) &&
      value.viewerCount >= 0 &&
      Number.isSafeInteger(value.likeCount) &&
      value.likeCount >= 0,
  );
}

function isPushDeliverySummary(value) {
  return (
    isRecord(value) &&
    [
      "pendingDeliveries",
      "processingDeliveries",
      "deliveredNotifications",
      "failedDeliveries",
      "retryableFailures",
      "expiredSubscriptions",
    ].every(
      (key) => Number.isSafeInteger(value[key]) && value[key] >= 0,
    ) &&
    (value.lastSuccessfulDelivery === null ||
      typeof value.lastSuccessfulDelivery === "string")
  );
}

function formatSafeError(error) {
  if (
    error &&
    typeof error === "object" &&
    Number.isInteger(error.status)
  ) {
    return `HTTP ${error.status}`;
  }
  return "unavailable";
}
