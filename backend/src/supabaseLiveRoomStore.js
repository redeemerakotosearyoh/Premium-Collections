import { SupabaseRestClient } from "./supabaseRestClient.js";

const baseStateColumns =
  "youtube_video_id,youtube_connection_generation,youtube_readiness_epoch,youtube_status,youtube_verified_at,youtube_updated_at,youtube_updated_by,youtube_updated_by_identity,session_id,session_video_id,session_status,session_started_at,session_ended_at,session_updated_at,session_updated_by,session_updated_by_identity";
const appearanceStateColumns =
  `${baseStateColumns},stream_saturation,stream_clarity,stream_appearance_updated_at,stream_appearance_updated_by`;

export class SupabaseLiveRoomStore {
  #client;
  #liveSessionReadInFlight = null;
  #youtubeConnectionReadInFlight = null;

  constructor(options = {}) {
    this.#client = new SupabaseRestClient(options);
  }

  get isConfigured() {
    return this.#client.isConfigured;
  }

  get persistenceMode() {
    return "supabase";
  }

  async getYouTubeConnection() {
    let pending = this.#youtubeConnectionReadInFlight;
    if (!pending) {
      pending = this.#readYouTubeConnection();
      this.#youtubeConnectionReadInFlight = pending;
    }
    try {
      const connection = await pending;
      return connection?.videoId ? { ...connection } : null;
    } finally {
      if (this.#youtubeConnectionReadInFlight === pending) {
        this.#youtubeConnectionReadInFlight = null;
      }
    }
  }

  async #readYouTubeConnection() {
    const state = await this.#readState();
    return state.youtube_video_id
      ? publicConnection({
          videoId: state.youtube_video_id,
          status: state.youtube_status ?? "unverified",
          connectionGeneration:
            Number.isSafeInteger(state.youtube_connection_generation)
              ? state.youtube_connection_generation
              : 1,
          verifiedAt: state.youtube_verified_at,
          updatedAt: state.youtube_updated_at,
          updatedBy: state.youtube_updated_by,
        },
        state.session_status === "live" &&
          state.session_video_id === state.youtube_video_id,
      )
      : null;
  }

  async getLiveSession() {
    let pending = this.#liveSessionReadInFlight;
    if (!pending) {
      pending = this.#readLiveSession();
      this.#liveSessionReadInFlight = pending;
    }
    try {
      return { ...(await pending) };
    } finally {
      if (this.#liveSessionReadInFlight === pending) {
        this.#liveSessionReadInFlight = null;
      }
    }
  }

  async #readLiveSession() {
    const state = await this.#readState();
    if (
      !Number.isSafeInteger(state.youtube_readiness_epoch) ||
      state.youtube_readiness_epoch < 1
    ) {
      throw new Error("Supabase returned an invalid YouTube readiness epoch.");
    }
    return {
      sessionId: state.session_id,
      videoId: state.session_video_id,
      status: state.session_status,
      readinessEpoch: state.youtube_readiness_epoch,
      startedAt: state.session_started_at,
      endedAt: state.session_ended_at,
      updatedAt: state.session_updated_at,
      updatedBy: state.session_updated_by,
      appearance: readStreamAppearanceFromState(state),
    };
  }

  async getStreamAppearance() {
    const state = await this.#readState();
    return readStreamAppearanceFromState(state);
  }

  async setStreamAppearance(
    saturation,
    clarity,
    updatedBy,
    updatedByIdentity,
  ) {
    if (
      !Number.isInteger(saturation) ||
      saturation < 50 ||
      saturation > 200 ||
      !Number.isInteger(clarity) ||
      clarity < 50 ||
      clarity > 150 ||
      !["business-owner", "developer"].includes(updatedBy) ||
      typeof updatedByIdentity !== "string" ||
      !updatedByIdentity.trim()
    ) {
      throw new Error("The stream appearance settings are invalid.");
    }
    const result = await this.#client.request(
      "POST",
      "rpc/set_live_room_stream_appearance",
      {
        body: {
          p_saturation: saturation,
          p_clarity: clarity,
          p_actor_role: updatedBy,
          p_actor_identity: updatedByIdentity,
        },
      },
    );
    const normalized =
      Array.isArray(result) ? result[0] : result;
    if (!normalized || normalized.changed === undefined) {
      throw new Error("Supabase returned an invalid stream-appearance result.");
    }
    return {
      session: await this.getLiveSession(),
      appearance: readStreamAppearance(
        normalized.appearance ?? {
          saturation,
          clarity,
          updatedAt: null,
          updatedBy,
        },
      ),
      changed: normalized.changed === true,
    };
  }

  async setYouTubeConnection(
    videoId,
    updatedBy,
    updatedByIdentity = updatedBy,
    status = "unverified",
  ) {
    if (
      !["unverified", "live", "not_live", "upcoming", "unavailable"].includes(
        status,
      )
    ) {
      throw new Error("The YouTube verification status is invalid.");
    }
    const savedResult = await this.#client.request(
      "POST",
      "rpc/set_live_room_youtube",
      {
        body: {
          p_video_id: videoId,
          p_actor_role: updatedBy,
          p_actor_identity: updatedByIdentity,
        },
      },
    );
    const savedConnection = readConnection(savedResult?.connection);
    if (status === "unverified") {
      if (savedConnection.status !== "unverified") {
        throw new Error(
          "Supabase did not preserve the unverified YouTube status.",
        );
      }
      return publicConnection(savedConnection);
    }
    return this.setYouTubeConnectionVerification(
      videoId,
      updatedBy,
      updatedByIdentity,
      status,
    );
  }

  async setYouTubeConnectionVerification(
    videoId,
    updatedBy,
    updatedByIdentity = updatedBy,
    status,
  ) {
    if (
      ![
        "unverified",
        "live",
        "not_live",
        "upcoming",
        "ended",
        "unavailable",
      ].includes(status)
    ) {
      throw new Error("The YouTube verification status is invalid.");
    }
    const verifiedResult = await this.#client.request(
      "POST",
      "rpc/set_live_room_youtube_verification",
      {
        body: {
          p_video_id: videoId,
          p_status: status,
          p_actor_role: updatedBy,
          p_actor_identity: updatedByIdentity,
        },
      },
    );
    return publicConnection(readConnection(verifiedResult?.connection));
  }

  async endYouTubeConnection(updatedBy, updatedByIdentity = updatedBy) {
    const result = await this.#client.request(
      "POST",
      "rpc/set_live_room_youtube_status",
      {
        body: {
          p_status: "ended",
          p_actor_role: updatedBy,
          p_actor_identity: updatedByIdentity,
        },
      },
    );
    return result?.connection
      ? publicConnection(readConnection(result.connection))
      : null;
  }

  async clearYouTubeConnection(updatedBy, updatedByIdentity = updatedBy) {
    const result = await this.#client.request(
      "POST",
      "rpc/clear_live_room_youtube",
      {
        body: {
          p_actor_role: updatedBy,
          p_actor_identity: updatedByIdentity,
        },
      },
    );
    if (result?.connection !== null) {
      throw new Error("Supabase did not clear the YouTube connection.");
    }
    return null;
  }

  async setLiveSession(
    isLive,
    updatedBy,
    videoId,
    updatedByIdentity = updatedBy,
    connectionGeneration = null,
    expectedSessionId = null,
  ) {
    if (connectionGeneration === null && typeof videoId === "string") {
      const connection = await this.getYouTubeConnection();
      connectionGeneration = connection?.connectionGeneration ?? 1;
    }
    if (
      typeof isLive !== "boolean" ||
      !["business-owner", "developer"].includes(updatedBy) ||
      typeof updatedByIdentity !== "string" ||
      !updatedByIdentity.trim() ||
      !Number.isSafeInteger(connectionGeneration) ||
      connectionGeneration < 1 ||
      (expectedSessionId !== null &&
        (isLive ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            expectedSessionId,
          ))) ||
      (isLive &&
        (!/^[A-Za-z0-9_-]{11}$/.test(videoId ?? "")))
    ) {
      throw new Error("The shared live-session update is invalid.");
    }
    const result = await this.#client.request(
      "POST",
      expectedSessionId
        ? "rpc/end_live_room_session_if_current"
        : "rpc/set_live_room_session",
      {
        body: expectedSessionId
          ? {
              p_expected_session_id: expectedSessionId,
              p_actor_role: updatedBy,
              p_actor_identity: updatedByIdentity,
              p_connection_generation: connectionGeneration,
            }
          : {
              p_is_live: isLive,
              p_actor_role: updatedBy,
              p_video_id: videoId,
              p_actor_identity: updatedByIdentity,
              p_connection_generation: connectionGeneration,
            },
      },
    );
    return {
      session: publicSession(readSession(result?.session)),
      changed: result?.changed === true,
      stale: result?.stale === true,
    };
  }

  async reportYouTubeReadiness({
    videoId,
    connectionGeneration,
    reporterIdentity,
    playerInstanceId,
    readinessEpoch,
    sequence,
    status,
  }) {
    if (
      !/^[A-Za-z0-9_-]{11}$/.test(videoId ?? "") ||
      !Number.isSafeInteger(connectionGeneration) ||
      connectionGeneration < 1 ||
      typeof playerInstanceId !== "string" ||
      typeof reporterIdentity !== "string" ||
      !reporterIdentity.trim() ||
      !Number.isSafeInteger(readinessEpoch) ||
      readinessEpoch < 1 ||
      !Number.isSafeInteger(sequence) ||
      sequence < 1 ||
      ![
        "checking","ready","playing","paused","buffering","ended","unavailable","error"
      ].includes(status)
    ) {
      throw new Error("The YouTube readiness report is invalid.");
    }
    const result = await this.#client.request(
      "POST",
      "rpc/report_live_room_youtube_readiness",
      {
        body: {
          p_video_id: videoId,
          p_connection_generation: connectionGeneration,
          p_reporter_identity: reporterIdentity,
          p_player_instance_id: playerInstanceId,
          p_readiness_epoch: readinessEpoch,
          p_report_sequence: sequence,
          p_playback_status: status,
        },
      },
    );
    const normalized =
      Array.isArray(result) ? result[0] : result;
    return normalized ?? { accepted: false };
  }

  async getYouTubeReadinessStatus(
    videoId,
    connectionGeneration,
    sessionId = null,
  ) {
    if (
      !/^[A-Za-z0-9_-]{11}$/.test(videoId ?? "") ||
      !Number.isSafeInteger(connectionGeneration) ||
      connectionGeneration < 1
    ) {
      throw new Error("The YouTube readiness lookup is invalid.");
    }
    const result = await this.#client.request(
      "POST",
      "rpc/get_live_room_youtube_readiness",
      {
        body: {
          p_video_id: videoId,
          p_connection_generation: connectionGeneration,
          p_session_id: sessionId,
        },
      },
    );
    const normalized =
      Array.isArray(result) ? result[0] : result;
    return typeof normalized?.status === "string"
      ? normalized.status
      : "unknown";
  }

  async invalidateYouTubeReadiness(
    videoId,
    connectionGeneration,
  ) {
    if (
      !/^[A-Za-z0-9_-]{11}$/.test(videoId ?? "") ||
      !Number.isSafeInteger(connectionGeneration) ||
      connectionGeneration < 1
    ) {
      throw new Error("The YouTube readiness invalidation is invalid.");
    }
    await this.#client.request(
      "POST",
      "rpc/invalidate_live_room_youtube_readiness",
      {
        body: {
          p_video_id: videoId,
          p_connection_generation: connectionGeneration,
        },
      },
    );
  }

  async getHistory() {
    const rows = await this.#client.request("GET", "live_session_history", {
      query: {
        select:
          "id,video_id,started_at,ended_at,started_by,started_by_identity,ended_by,ended_by_identity",
        order: "started_at.desc",
        limit: "100",
      },
    });
    if (!Array.isArray(rows)) {
      throw new Error("Supabase returned invalid live-session history.");
    }
    return rows.map(readHistoryEntry);
  }

  async getAuditHistory() {
    const rows = await this.#client.request("GET", "audit_logs", {
      query: {
        select:
          "id,actor_role,actor_identity,action,resource_type,resource_id,details,created_at",
        order: "created_at.desc",
        limit: "200",
      },
    });
    if (!Array.isArray(rows)) {
      throw new Error("Supabase returned invalid audit records.");
    }
    return rows.map(readAuditEntry);
  }

  async checkDatabase() {
    await this.#readState();
    return true;
  }

  async #readState() {
    let rows;
    try {
      rows = await this.#client.request("GET", "live_room_state", {
        query: {
          room_key: "eq.daavi",
          select: appearanceStateColumns,
          limit: "1",
        },
      });
    } catch (error) {
      if (error?.supabaseCode !== "42703") {
        throw error;
      }
      rows = await this.#client.request("GET", "live_room_state", {
        query: {
          room_key: "eq.daavi",
          select: baseStateColumns,
          limit: "1",
        },
      });
    }
    if (!Array.isArray(rows) || rows.length !== 1) {
      throw new Error("Supabase returned invalid live-room state.");
    }
    return rows[0];
  }
}

function readConnection(value) {
  if (
    !value ||
    typeof value.videoId !== "string" ||
    typeof value.updatedAt !== "string" ||
    typeof value.updatedByIdentity !== "string" ||
    (value.status !== "live" &&
      value.status !== "not_live" &&
      value.status !== "upcoming" &&
      value.status !== "ended" &&
      value.status !== "unverified" &&
      value.status !== "unavailable") ||
    (value.verifiedAt !== null && typeof value.verifiedAt !== "string") ||
    (value.updatedBy !== "business-owner" && value.updatedBy !== "developer")
    ||
    (value.connectionGeneration !== undefined &&
      (!Number.isSafeInteger(value.connectionGeneration) ||
        value.connectionGeneration < 1))
  ) {
    throw new Error("Supabase returned an invalid YouTube connection.");
  }
  return value;
}

function readStreamAppearance(value) {
  if (
    !value ||
    !Number.isInteger(value.saturation) ||
    value.saturation < 50 ||
    value.saturation > 200 ||
    !Number.isInteger(value.clarity) ||
    value.clarity < 50 ||
    value.clarity > 150
  ) {
    return {
      saturation: 100,
      clarity: 100,
      updatedAt: null,
      updatedBy: null,
    };
  }
  return {
    saturation: value.saturation,
    clarity: value.clarity,
    updatedAt:
      typeof value.updatedAt === "string" ? value.updatedAt : null,
    updatedBy:
      value.updatedBy === "business-owner" ||
      value.updatedBy === "developer"
        ? value.updatedBy
        : null,
  };
}

function readStreamAppearanceFromState(state) {
  return readStreamAppearance({
    saturation:
      Number.isInteger(state.stream_saturation)
        ? state.stream_saturation
        : 100,
    clarity:
      Number.isInteger(state.stream_clarity)
        ? state.stream_clarity
        : 100,
    updatedAt: state.stream_appearance_updated_at ?? null,
    updatedBy: state.stream_appearance_updated_by ?? null,
  });
}

function readSession(value) {
  if (
    !value ||
    (value.status !== "live" && value.status !== "offline") ||
    (value.sessionId !== null && typeof value.sessionId !== "string") ||
    (value.videoId !== null && typeof value.videoId !== "string") ||
    (value.updatedBy !== null &&
      value.updatedBy !== "business-owner" &&
      value.updatedBy !== "developer") ||
    (value.updatedByIdentity !== null &&
      typeof value.updatedByIdentity !== "string") ||
    !Number.isSafeInteger(value.readinessEpoch) ||
    value.readinessEpoch < 1
  ) {
    throw new Error("Supabase returned an invalid live-session state.");
  }
  return {
    ...value,
    appearance: readStreamAppearance(value.appearance),
  };
}

function readHistoryEntry(row) {
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.video_id !== "string" ||
    typeof row.started_at !== "string" ||
    typeof row.started_by_identity !== "string" ||
    (row.ended_by_identity !== null &&
      typeof row.ended_by_identity !== "string")
  ) {
    throw new Error("Supabase returned an invalid live-session history entry.");
  }
  return {
    id: row.id,
    videoId: row.video_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    startedBy: row.started_by,
    startedByIdentity: row.started_by_identity,
    endedBy: row.ended_by,
    endedByIdentity: row.ended_by_identity,
  };
}

function readAuditEntry(row) {
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.actor_role !== "string" ||
    typeof row.actor_identity !== "string" ||
    typeof row.action !== "string" ||
    typeof row.resource_type !== "string" ||
    typeof row.created_at !== "string"
  ) {
    throw new Error("Supabase returned an invalid audit record.");
  }
  return {
    id: row.id,
    actorRole: row.actor_role,
    actorIdentity: row.actor_identity,
    actorIdentity: row.actor_identity,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    details: row.details,
    createdAt: row.created_at,
  };
}

function publicConnection(connection, belongsToActiveSession = false) {
  if (!connection) {
    return null;
  }
  const { updatedByIdentity, ...publicValue } = connection;
  const verifiedLive =
    connection.status === "live" &&
    typeof connection.verifiedAt === "string" &&
    !Number.isNaN(Date.parse(connection.verifiedAt)) &&
    (belongsToActiveSession ||
      Date.parse(connection.verifiedAt) >= Date.now() - 5 * 60_000);
  return {
    ...publicValue,
    status: connection.status === "live" && !verifiedLive
      ? "unverified"
      : connection.status,
    verifiedAt: verifiedLive ? connection.verifiedAt : null,
  };
}

function publicSession(session) {
  const publicValue = { ...session };
  delete publicValue.isPaused;
  delete publicValue.updatedByIdentity;
  return publicValue;
}
