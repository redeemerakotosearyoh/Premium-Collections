import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const sessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validRoles = new Set(["business-owner", "developer"]);

export class LiveRoomStore {
  #filePath;
  #writeQueue = Promise.resolve();

  constructor(filePath) {
    this.#filePath = resolve(
      filePath ?? resolve(currentDirectory, "../data/live-room.json"),
    );
  }

  async getYouTubeConnection() {
    const state = await this.#readState();
    return state.connection ? publicConnection(state.connection) : null;
  }

  async getLiveSession() {
    const state = await this.#readState();
    return publicSession(state.session);
  }

  async setLiveSessionPaused(isPaused, updatedBy, updatedByIdentity = updatedBy) {
    if (
      typeof isPaused !== "boolean" ||
      !validRoles.has(updatedBy) ||
      !isValidActorIdentity(updatedByIdentity)
    ) {
      throw new Error("The shared live-session pause update is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const current = state.session;
      if (current.status !== "live") {
        throw new Error(
          "Start the Premium Collections live before changing its pause state.",
        );
      }
      if (current.isPaused === isPaused) {
        return { session: publicSession(current), changed: false };
      }

      const now = new Date().toISOString();
      const session = {
        ...current,
        isPaused,
        updatedAt: now,
        updatedBy,
        updatedByIdentity,
      };
      state.session = session;
      state.sessionAudit.push({
        status: isPaused ? "paused" : "resumed",
        sessionId: session.sessionId,
        updatedAt: now,
        updatedBy,
        updatedByIdentity,
      });
      state.sessionAudit = state.sessionAudit.slice(-500);
      await this.#writeRecord(state);
      return { session: publicSession(session), changed: true };
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async getHistory() {
    const state = await this.#readState();
    return [...state.history].reverse();
  }

  async getAuditHistory() {
    const state = await this.#readState();
    return [
      ...state.sessionAudit.map((entry) => ({
        id: `${entry.sessionId}:${entry.status}:${entry.updatedAt}`,
        actorRole: entry.updatedBy,
        actorIdentity: entry.updatedByIdentity ?? entry.updatedBy,
        action:
          entry.status === "paused"
            ? "live-session.paused"
            : entry.status === "resumed"
              ? "live-session.resumed"
            : entry.status === "live"
              ? "live-session.started"
              : "live-session.ended",
        resourceType: "live-session",
        resourceId: entry.sessionId,
        details: {},
        createdAt: entry.updatedAt,
      })),
      ...state.audit.map((entry, index) => ({
        id: `youtube:${entry.updatedAt}:${index}`,
        actorRole: entry.updatedBy,
        actorIdentity: entry.updatedByIdentity ?? entry.updatedBy,
        action: entry.action ?? "youtube.connection.updated",
        resourceType: "live-room",
        resourceId: null,
        details: { videoId: entry.videoId },
        createdAt: entry.updatedAt,
      })),
    ]
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .slice(0, 200);
  }

  async setLiveSession(isLive, updatedBy, videoId, updatedByIdentity = updatedBy) {
    if (
      typeof isLive !== "boolean" ||
      !validRoles.has(updatedBy) ||
      !isValidActorIdentity(updatedByIdentity) ||
      (isLive && !videoIdPattern.test(videoId ?? ""))
    ) {
      throw new Error("The shared live-session update is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const current = state.session;
      if (isLive && current.status === "live") {
        return { session: publicSession(current), changed: false };
      }
      if (!isLive && current.status === "offline") {
        return { session: publicSession(current), changed: false };
      }

      const now = new Date().toISOString();
      const session = isLive
        ? {
            sessionId: randomUUID(),
            videoId,
            status: "live",
            isPaused: false,
            startedAt: now,
            endedAt: null,
            updatedAt: now,
            updatedBy,
            updatedByIdentity,
          }
        : {
            ...current,
            status: "offline",
            isPaused: false,
            endedAt: now,
            updatedAt: now,
            updatedBy,
            updatedByIdentity,
          };
      state.session = session;
      if (isLive) {
        state.history.push({
          id: session.sessionId,
          videoId: session.videoId,
          startedAt: session.startedAt,
          endedAt: null,
          startedBy: updatedBy,
          startedByIdentity: updatedByIdentity,
          endedBy: null,
          endedByIdentity: null,
        });
        state.history = state.history.slice(-100);
      } else {
        const history = state.history.find(
          (entry) => entry.id === session.sessionId,
        );
        if (history) {
          history.endedAt = session.endedAt;
          history.endedBy = updatedBy;
          history.endedByIdentity = updatedByIdentity;
        }
      }
      state.sessionAudit.push({
        status: session.status,
        sessionId: session.sessionId,
        updatedAt: now,
        updatedBy,
        updatedByIdentity,
      });
      state.sessionAudit = state.sessionAudit.slice(-500);
      await this.#writeRecord(state);
      return { session: publicSession(session), changed: true };
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async #readState() {
    let serialized;
    try {
      serialized = await readFile(this.#filePath, "utf8");
    } catch (error) {
      if (error && typeof error === "object" && error.code === "ENOENT") {
        return {
          connection: null,
          audit: [],
          session: createOfflineSession(),
          sessionAudit: [],
          history: [],
        };
      }
      throw error;
    }

    let record;
    try {
      record = JSON.parse(serialized);
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error("The shared live-room configuration is unreadable.");
      }
      throw error;
    }

    if (isValidConnectionRecord(record)) {
      return {
        connection: record,
        audit: [record],
        session: createOfflineSession(),
        sessionAudit: [],
        history: [],
      };
    }

    if (
      typeof record !== "object" ||
      record === null ||
      !("connection" in record) ||
      !Array.isArray(record.audit) ||
      (record.connection !== null && !isValidConnectionRecord(record.connection)) ||
      !record.audit.every(isValidConnectionRecord) ||
      (record.session !== undefined && !isValidSessionRecord(record.session)) ||
      (record.sessionAudit !== undefined &&
        (!Array.isArray(record.sessionAudit) ||
          !record.sessionAudit.every(isValidSessionAuditRecord))) ||
      (record.history !== undefined &&
        (!Array.isArray(record.history) ||
          !record.history.every(isValidHistoryRecord)))
    ) {
      throw new Error("The shared live-room configuration is invalid.");
    }

    return {
      connection: record.connection,
      audit: record.audit,
      session: record.session ?? createOfflineSession(),
      sessionAudit: record.sessionAudit ?? [],
      history: record.history ?? [],
    };
  }

  async setYouTubeConnection(
    videoId,
    updatedBy,
    updatedByIdentity = updatedBy,
    status = "unverified",
  ) {
    if (
      !videoIdPattern.test(videoId) ||
      !validRoles.has(updatedBy) ||
      !isValidActorIdentity(updatedByIdentity) ||
      !["unverified", "live", "not_live", "upcoming", "unavailable"].includes(
        status,
      )
    ) {
      throw new Error("The shared live-room connection update is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const now = new Date().toISOString();
      const connection = {
        videoId,
        status,
        verifiedAt: status === "live" ? now : null,
        ...(status === "live" || status === "not_live" || status === "upcoming"
          ? { verificationSource: "youtube-data-api" }
          : {}),
        updatedAt: now,
        updatedBy,
        updatedByIdentity,
        action: "youtube.connection.updated",
      };
      const state = await this.#readState();
      state.connection = connection;
      state.audit.push(connection);
      state.audit = state.audit.slice(-500);
      await this.#writeRecord(state);
      return publicConnection(connection);
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async setYouTubeConnectionVerification(
    videoId,
    updatedBy,
    updatedByIdentity = updatedBy,
    status,
  ) {
    if (
      !videoIdPattern.test(videoId) ||
      !validRoles.has(updatedBy) ||
      !isValidActorIdentity(updatedByIdentity) ||
      ![
        "unverified",
        "live",
        "not_live",
        "upcoming",
        "ended",
        "unavailable",
      ].includes(status)
    ) {
      throw new Error("The shared YouTube verification update is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      if (!state.connection || state.connection.videoId !== videoId) {
        throw new Error("The YouTube connection changed during verification.");
      }

      const now = new Date().toISOString();
      const connection = {
        ...state.connection,
        status,
        verifiedAt: status === "live" ? now : null,
        ...(status === "ended"
          ? {}
          : { verificationSource: "youtube-data-api" }),
        updatedAt: now,
        updatedBy,
        updatedByIdentity,
        action: `youtube.connection.${status}`,
      };
      state.connection = connection;
      state.audit.push(connection);
      state.audit = state.audit.slice(-500);
      await this.#writeRecord(state);
      return publicConnection(connection);
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async endYouTubeConnection(updatedBy, updatedByIdentity = updatedBy) {
    if (!validRoles.has(updatedBy) || !isValidActorIdentity(updatedByIdentity)) {
      throw new Error("The shared YouTube connection status update is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      if (!state.connection || state.connection.status === "ended") {
        return state.connection ? publicConnection(state.connection) : null;
      }
      const connection = {
        ...state.connection,
        status: "ended",
        verifiedAt: null,
        updatedAt: new Date().toISOString(),
        updatedBy,
        updatedByIdentity,
        action: "youtube.connection.ended",
      };
      state.connection = connection;
      state.audit.push(connection);
      state.audit = state.audit.slice(-500);
      await this.#writeRecord(state);
      return publicConnection(connection);
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async clearYouTubeConnection(updatedBy, updatedByIdentity = updatedBy) {
    if (!validRoles.has(updatedBy) || !isValidActorIdentity(updatedByIdentity)) {
      throw new Error("The shared YouTube disconnection is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const previous = state.connection;
      if (previous) {
        state.audit.push({
          ...previous,
          status: "ended",
          updatedAt: new Date().toISOString(),
          updatedBy,
          updatedByIdentity,
          action: "youtube.connection.disconnected",
        });
        state.audit = state.audit.slice(-500);
      }
      state.connection = null;
      await this.#writeRecord(state);
      return null;
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async #writeRecord(record) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    const temporaryPath = resolve(
      dirname(this.#filePath),
      `.${basename(this.#filePath)}.${randomUUID()}.tmp`,
    );

    try {
      await writeFile(temporaryPath, JSON.stringify(record), { mode: 0o600 });
      await rename(temporaryPath, this.#filePath);
    } finally {
      try {
        await unlink(temporaryPath);
      } catch (error) {
        if (!(error && typeof error === "object" && error.code === "ENOENT")) {
          throw error;
        }
      }
    }
  }
}

function isValidConnectionRecord(record) {
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.videoId === "string" &&
    videoIdPattern.test(record.videoId) &&
    validRoles.has(record.updatedBy) &&
    typeof record.updatedAt === "string" &&
    !Number.isNaN(Date.parse(record.updatedAt)) &&
    (record.status === undefined ||
      [
        "live",
        "ended",
        "not_live",
        "upcoming",
        "unverified",
        "unavailable",
        "reconnecting",
      ].includes(record.status)) &&
    (record.verifiedAt === undefined ||
      record.verifiedAt === null ||
      (typeof record.verifiedAt === "string" &&
        !Number.isNaN(Date.parse(record.verifiedAt)))) &&
    (record.status !== "live" ||
      (typeof record.verifiedAt === "string" &&
        !Number.isNaN(Date.parse(record.verifiedAt)))) &&
    (record.action === undefined || typeof record.action === "string") &&
    (record.updatedByIdentity === undefined ||
      isValidActorIdentity(record.updatedByIdentity))
  );
}

function createOfflineSession() {
  return {
    sessionId: null,
    videoId: null,
    status: "offline",
    isPaused: false,
    startedAt: null,
    endedAt: null,
    updatedAt: null,
    updatedBy: null,
  };
}

function isValidSessionRecord(record) {
  if (
    typeof record !== "object" ||
    record === null ||
    (record.status !== "live" && record.status !== "offline") ||
    (record.isPaused !== undefined && typeof record.isPaused !== "boolean")
  ) {
    return false;
  }

  if (record.sessionId === null) {
    return (
      record.status === "offline" &&
      record.videoId === null &&
      record.startedAt === null &&
      record.endedAt === null &&
      record.updatedAt === null &&
      record.updatedBy === null
    );
  }

  return (
    typeof record.sessionId === "string" &&
    sessionIdPattern.test(record.sessionId) &&
    typeof record.videoId === "string" &&
    videoIdPattern.test(record.videoId) &&
    typeof record.startedAt === "string" &&
    !Number.isNaN(Date.parse(record.startedAt)) &&
    (record.endedAt === null ||
      (typeof record.endedAt === "string" &&
        !Number.isNaN(Date.parse(record.endedAt)))) &&
    typeof record.updatedAt === "string" &&
    !Number.isNaN(Date.parse(record.updatedAt)) &&
    validRoles.has(record.updatedBy) &&
    (record.updatedByIdentity === undefined ||
      isValidActorIdentity(record.updatedByIdentity)) &&
    (record.status === "live" ? record.endedAt === null : record.endedAt !== null)
  );
}

function isValidSessionAuditRecord(record) {
  return (
    typeof record === "object" &&
    record !== null &&
    (record.status === "live" ||
      record.status === "offline" ||
      record.status === "paused" ||
      record.status === "resumed") &&
    typeof record.sessionId === "string" &&
    sessionIdPattern.test(record.sessionId) &&
    typeof record.updatedAt === "string" &&
    !Number.isNaN(Date.parse(record.updatedAt)) &&
    validRoles.has(record.updatedBy) &&
    (record.updatedByIdentity === undefined ||
      isValidActorIdentity(record.updatedByIdentity))
  );
}

function isValidHistoryRecord(record) {
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.id === "string" &&
    sessionIdPattern.test(record.id) &&
    typeof record.videoId === "string" &&
    videoIdPattern.test(record.videoId) &&
    typeof record.startedAt === "string" &&
    !Number.isNaN(Date.parse(record.startedAt)) &&
    (record.endedAt === null ||
      (typeof record.endedAt === "string" &&
        !Number.isNaN(Date.parse(record.endedAt)))) &&
    validRoles.has(record.startedBy) &&
    (record.startedByIdentity === undefined ||
      isValidActorIdentity(record.startedByIdentity)) &&
    (record.endedBy === null || validRoles.has(record.endedBy)) &&
    (record.endedByIdentity === undefined ||
      record.endedByIdentity === null ||
      isValidActorIdentity(record.endedByIdentity))
  );
}

function publicConnection(connection) {
  const publicValue = { ...connection };
  const verifiedLive =
    connection.status === "live" &&
    connection.verificationSource === "youtube-data-api" &&
    typeof connection.verifiedAt === "string" &&
    !Number.isNaN(Date.parse(connection.verifiedAt));
  delete publicValue.verificationSource;
  delete publicValue.updatedByIdentity;
  delete publicValue.action;
  return {
    ...publicValue,
    status:
      connection.status === "live" && !verifiedLive
        ? "unverified"
        : connection.status ?? "unverified",
    verifiedAt: verifiedLive ? connection.verifiedAt : null,
  };
}

function publicSession(session) {
  const { updatedByIdentity, ...publicValue } = session;
  return publicValue;
}

function isValidActorIdentity(value) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= 120 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}
