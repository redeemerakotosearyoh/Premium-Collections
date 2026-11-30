import { SupabaseRestClient } from "./supabaseRestClient.js";

const stateColumns =
  "youtube_video_id,youtube_status,youtube_verified_at,youtube_updated_at,youtube_updated_by,youtube_updated_by_identity,session_id,session_video_id,session_status,session_started_at,session_ended_at,session_updated_at,session_updated_by,session_updated_by_identity";

export class SupabaseLiveRoomStore {
  #client;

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
    const state = await this.#readState();
    return state.youtube_video_id
      ? {
          videoId: state.youtube_video_id,
          status: state.youtube_status ?? "unverified",
          verifiedAt: state.youtube_verified_at,
          updatedAt: state.youtube_updated_at,
          updatedBy: state.youtube_updated_by,
        }
      : null;
  }

  async getLiveSession() {
    const state = await this.#readState();
    return {
      sessionId: state.session_id,
      videoId: state.session_video_id,
      status: state.session_status,
      startedAt: state.session_started_at,
      endedAt: state.session_ended_at,
      updatedAt: state.session_updated_at,
      updatedBy: state.session_updated_by,
    };
  }

  async setYouTubeConnection(videoId, updatedBy, updatedByIdentity = updatedBy) {
    const result = await this.#client.request("POST", "rpc/set_live_room_youtube", {
      body: {
        p_video_id: videoId,
        p_actor_role: updatedBy,
        p_actor_identity: updatedByIdentity,
      },
    });
    return publicConnection(readConnection(result?.connection));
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

  async setLiveSession(isLive, updatedBy, videoId, updatedByIdentity = updatedBy) {
    const result = await this.#client.request("POST", "rpc/set_live_room_session", {
      body: {
        p_is_live: isLive,
        p_actor_role: updatedBy,
        p_video_id: videoId,
        p_actor_identity: updatedByIdentity,
      },
    });
    return {
      session: publicSession(readSession(result?.session)),
      changed: result?.changed === true,
    };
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
    const rows = await this.#client.request("GET", "live_room_state", {
      query: {
        room_key: "eq.daavi",
        select: stateColumns,
        limit: "1",
      },
    });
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
      value.status !== "ended" &&
      value.status !== "unverified") ||
    (value.verifiedAt !== null && typeof value.verifiedAt !== "string") ||
    (value.status === "live" &&
      (typeof value.verifiedAt !== "string" ||
        Number.isNaN(Date.parse(value.verifiedAt)))) ||
    (value.updatedBy !== "business-owner" && value.updatedBy !== "developer")
  ) {
    throw new Error("Supabase returned an invalid YouTube connection.");
  }
  return value;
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
      typeof value.updatedByIdentity !== "string")
  ) {
    throw new Error("Supabase returned an invalid live-session state.");
  }
  return value;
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

function publicConnection(connection) {
  if (!connection) {
    return null;
  }
  const { updatedByIdentity, ...publicValue } = connection;
  return publicValue;
}

function publicSession(session) {
  const { updatedByIdentity, ...publicValue } = session;
  return publicValue;
}
