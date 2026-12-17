import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renameWithRetry } from "./fileStoreUtils.js";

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
    return state.connection
      ? publicConnection(
          state.connection,
          state.session.status === "live" &&
            state.session.videoId === state.connection.videoId,
        )
      : null;
  }

  async getLiveSession() {
    const state = await this.#readState();
    return publicSession(state.session);
  }

  async getStreamAppearance() {
    const state = await this.#readState();
    return readStreamAppearance(state.streamAppearance);
  }

  async setStreamAppearance(saturation, clarity, updatedBy, updatedByIdentity) {
    if (
      !Number.isInteger(saturation) ||
      saturation < 50 ||
      saturation > 200 ||
      !Number.isInteger(clarity) ||
      clarity < 50 ||
      clarity > 150 ||
      !validRoles.has(updatedBy) ||
      !isValidActorIdentity(updatedByIdentity)
    ) {
      throw new Error("The stream appearance settings are invalid.");
    }
    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const now = new Date().toISOString();
      const previous = readStreamAppearance(state.streamAppearance);
      if (
        previous.saturation === saturation &&
        previous.clarity === clarity
      ) {
        return {
          session: publicSession(state.session),
          appearance: previous,
          changed: false,
        };
      }
      state.streamAppearance = {
        saturation,
        clarity,
        updatedAt: now,
        updatedBy,
      };
      state.session = {
        ...state.session,
        appearance: state.streamAppearance,
      };
      await this.#writeRecord(state);
      return {
        session: publicSession(state.session),
        appearance: readStreamAppearance(state.streamAppearance),
        changed: true,
      };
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

  async setLiveSession(
    isLive,
    updatedBy,
    videoId,
    updatedByIdentity = updatedBy,
    connectionGeneration = null,
    expectedSessionId = null,
  ) {
    if (
      typeof isLive !== "boolean" ||
      !validRoles.has(updatedBy) ||
      !isValidActorIdentity(updatedByIdentity) ||
      (isLive && !videoIdPattern.test(videoId ?? "")) ||
      (expectedSessionId !== null &&
        (isLive || !sessionIdPattern.test(expectedSessionId)))
    ) {
      throw new Error("The shared live-session update is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const current = state.session;
      if (
        expectedSessionId !== null &&
        current.sessionId !== expectedSessionId
      ) {
        return {
          session: publicSession(current),
          changed: false,
          stale: true,
        };
      }
      let readiness = null;
      if (isLive) {
        if (
          !state.connection ||
          state.connection.videoId !== videoId ||
          state.connection.status !== "live" ||
          typeof state.connection.verifiedAt !== "string" ||
          Date.parse(state.connection.verifiedAt) <
            Date.now() - 5 * 60_000
        ) {
          throw new Error("The YouTube connection is not provider-verified.");
        }
        const generation =
          state.connection.connectionGeneration ??
          1;
        if (
          connectionGeneration !== null &&
          connectionGeneration !== generation
        ) {
          throw new Error("The YouTube connection generation changed.");
        }
        readiness = getReadinessRecords(state)
          .filter(
            (report) =>
              report.videoId === videoId &&
              report.connectionGeneration === generation &&
              report.status === "playing" &&
              report.readinessEpoch === current.readinessEpoch &&
              Date.parse(report.expiresAt) > Date.now() &&
              (current.status === "live"
                ? report.sessionId === current.sessionId
                : report.sessionId === null),
          )
          .sort(
            (left, right) =>
              Date.parse(right.serverReportedAt) -
              Date.parse(left.serverReportedAt),
          )[0] ?? null;
        if (!readiness) {
          throw new Error("The YouTube player is not currently playing.");
        }
      }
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
            readinessEpoch: current.readinessEpoch,
            appearance: readStreamAppearance(state.streamAppearance),
            startedAt: now,
            endedAt: null,
            updatedAt: now,
            updatedBy,
            updatedByIdentity,
          }
        : {
            ...current,
            status: "offline",
            readinessEpoch: current.readinessEpoch + 1,
            endedAt: now,
            updatedAt: now,
            updatedBy,
            updatedByIdentity,
          };
      if (isLive && readiness) {
        setReadinessRecords(
          state,
          getReadinessRecords(state).map((report) =>
            report.playerInstanceId === readiness.playerInstanceId
              ? { ...report, sessionId: session.sessionId, updatedAt: now }
              : report,
          ),
        );
      }
      state.session = session;
      if (!isLive) {
        clearReadiness(state);
      }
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
          readiness: null,
          readinessRecords: [],
          streamAppearance: defaultStreamAppearance(),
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
        streamAppearance: defaultStreamAppearance(),
        sessionAudit: [],
        history: [],
        readiness:
          record.readiness?.readinessEpoch === undefined
            ? null
            : record.readiness,
        readinessRecords:
          record.readiness?.readinessEpoch === undefined
            ? []
            : [record.readiness],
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
          !record.history.every(isValidHistoryRecord))) ||
      (record.readinessRecords !== undefined &&
        (!Array.isArray(record.readinessRecords) ||
          !record.readinessRecords.every(isValidReadinessRecord))) ||
      (record.readiness !== undefined &&
        record.readiness !== null &&
        !isValidReadinessRecord(record.readiness)) ||
      (record.streamAppearance !== undefined &&
        !isValidStreamAppearance(record.streamAppearance))
    ) {
      throw new Error("The shared live-room configuration is invalid.");
    }

    const session = record.session
      ? {
          ...record.session,
          readinessEpoch: record.session.readinessEpoch ?? 1,
        }
      : createOfflineSession();
    return {
      connection: record.connection,
      audit: record.audit,
      session,
      streamAppearance: readStreamAppearance(record.streamAppearance),
      sessionAudit: record.sessionAudit ?? [],
      history: record.history ?? [],
      readiness: record.readiness ?? null,
      readinessRecords:
        record.readinessRecords ??
        (record.readiness?.readinessEpoch === undefined
          ? []
          : [record.readiness]),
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
      const state = await this.#readState();
      const previousGeneration =
        state.connection?.connectionGeneration ??
        1;
      const connectionGeneration =
        previousGeneration + 1;
      const connection = {
        videoId,
        status,
        connectionGeneration,
        verifiedAt: status === "live" ? now : null,
        ...(status === "live" || status === "not_live" || status === "upcoming"
          ? { verificationSource: "youtube-data-api" }
          : {}),
        updatedAt: now,
        updatedBy,
        updatedByIdentity,
        action: "youtube.connection.updated",
      };
      state.connection = connection;
      clearReadiness(state);
      state.session = {
        ...state.session,
        readinessEpoch: state.session.readinessEpoch + 1,
      };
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
      if (status !== "live") {
        state.session = {
          ...state.session,
          readinessEpoch: state.session.readinessEpoch + 1,
        };
        clearReadiness(state);
      }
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
      clearReadiness(state);
      state.session = {
        ...state.session,
        readinessEpoch: state.session.readinessEpoch + 1,
      };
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
      clearReadiness(state);
      state.session = {
        ...state.session,
        readinessEpoch: state.session.readinessEpoch + 1,
      };
      await this.#writeRecord(state);
      return null;
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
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
      !videoIdPattern.test(videoId ?? "") ||
      !Number.isSafeInteger(connectionGeneration) ||
      connectionGeneration < 1 ||
      typeof playerInstanceId !== "string" ||
      !sessionIdPattern.test(playerInstanceId) ||
      !Number.isSafeInteger(readinessEpoch) ||
      readinessEpoch < 1 ||
      !Number.isSafeInteger(sequence) ||
      sequence < 1 ||
      ![
        "checking",
        "ready",
        "playing",
        "paused",
        "buffering",
        "ended",
        "unavailable",
        "error",
      ].includes(status)
    ) {
      throw new Error("The YouTube readiness report is invalid.");
    }

    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      if (state.session.readinessEpoch !== readinessEpoch) {
        return { accepted: false, status: "unknown" };
      }
      const reportsActiveSession =
        state.session.status === "live" &&
        state.session.videoId === videoId &&
        state.session.readinessEpoch === readinessEpoch;
      if (
        !state.connection ||
        state.connection.videoId !== videoId ||
        (state.connection.connectionGeneration ?? 1) !==
          connectionGeneration ||
        state.connection.status !== "live" ||
        typeof state.connection.verifiedAt !== "string" ||
        (!reportsActiveSession &&
          Date.parse(state.connection.verifiedAt) <
            Date.now() - 5 * 60_000)
      ) {
        throw new Error("The YouTube connection changed.");
      }
      const previous = state.readiness;
      if (
        previous &&
        previous.videoId === videoId &&
        previous.connectionGeneration === connectionGeneration &&
        previous.readinessEpoch === readinessEpoch &&
        previous.playerInstanceId === playerInstanceId &&
        previous.sequence >= sequence
      ) {
        return { accepted: false, status: previous.status };
      }
      if (
        previous &&
        previous.playerInstanceId !== playerInstanceId &&
        Date.parse(previous.expiresAt) > Date.now()
      ) {
        return { accepted: false, status: "unknown" };
      }
      const now = new Date();
      state.readiness = {
        videoId,
        connectionGeneration,
        readinessEpoch,
        sessionId:
          state.session.status === "live" ? state.session.sessionId : null,
        reporterIdentity,
        playerInstanceId,
        sequence,
        status,
        serverReportedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 45_000).toISOString(),
      };
      await this.#writeRecord(state);
      return {
        accepted: true,
        status,
        expiresAt: state.readiness.expiresAt,
      };
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async getYouTubeReadinessStatus(
    videoId,
    connectionGeneration,
    sessionId = null,
  ) {
    const state = await this.#readState();
    const readiness = state.readiness;
    const connection = state.connection;
    const belongsToActiveSession =
      state.session.status === "live" &&
      state.session.videoId === videoId;
    if (
      !readiness ||
      !connection ||
      connection.status !== "live" ||
      typeof connection.verifiedAt !== "string" ||
      (!belongsToActiveSession &&
        Date.parse(connection.verifiedAt) < Date.now() - 5 * 60_000) ||
      readiness.videoId !== videoId ||
      readiness.connectionGeneration !== connectionGeneration ||
      readiness.readinessEpoch !== state.session.readinessEpoch ||
      Date.parse(readiness.expiresAt) <= Date.now() ||
      (state.session.status === "live"
        ? !sessionId ||
          sessionId !== state.session.sessionId ||
          readiness.sessionId !== state.session.sessionId
        : sessionId !== null || readiness.sessionId !== null)
    ) {
      return "unknown";
    }
    return readiness.status;
  }

  async invalidateYouTubeReadiness(
    videoId,
    connectionGeneration,
  ) {
    if (
      !videoIdPattern.test(videoId ?? "") ||
      !Number.isSafeInteger(connectionGeneration) ||
      connectionGeneration < 1
    ) {
      throw new Error("The YouTube readiness invalidation is invalid.");
    }
    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const currentConnectionMatches =
        state.connection?.videoId === videoId &&
        (state.connection.connectionGeneration ?? 1) === connectionGeneration;
      const readinessMatches =
        state.readiness?.videoId === videoId &&
        state.readiness.connectionGeneration === connectionGeneration;
      if (currentConnectionMatches || readinessMatches) {
        if (currentConnectionMatches) {
          state.session = {
            ...state.session,
            readinessEpoch: state.session.readinessEpoch + 1,
          };
        }
        state.readiness = null;
        await this.#writeRecord(state);
      }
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
      await renameWithRetry(temporaryPath, this.#filePath);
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
    (record.connectionGeneration === undefined ||
      (Number.isSafeInteger(record.connectionGeneration) &&
        record.connectionGeneration >= 1)) &&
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

function getReadinessRecords(state) {
  if (Array.isArray(state.readinessRecords) && state.readinessRecords.length > 0) {
    return state.readinessRecords;
  }
  return state.readiness ? [state.readiness] : [];
}

function setReadinessRecords(state, records) {
  state.readinessRecords = Array.isArray(records) ? records : [];
  state.readiness =
    state.readinessRecords.length > 0
      ? state.readinessRecords[state.readinessRecords.length - 1]
      : null;
}

function clearReadiness(state) {
  state.readiness = null;
  state.readinessRecords = [];
}

function createOfflineSession() {
  return {
    sessionId: null,
    videoId: null,
    status: "offline",
    readinessEpoch: 1,
    startedAt: null,
    endedAt: null,
    updatedAt: null,
    updatedBy: null,
    appearance: defaultStreamAppearance(),
  };
}

function isValidSessionRecord(record) {
  if (
    typeof record !== "object" ||
    record === null ||
    (record.status !== "live" && record.status !== "offline") ||
    (record.isPaused !== undefined && typeof record.isPaused !== "boolean") ||
    (record.readinessEpoch !== undefined &&
      (!Number.isSafeInteger(record.readinessEpoch) ||
        record.readinessEpoch < 1)) ||
    (record.appearance !== undefined &&
      (!isValidStreamAppearance(record.appearance)))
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
    (record.readinessEpoch === undefined ||
      (Number.isSafeInteger(record.readinessEpoch) &&
        record.readinessEpoch >= 1)) &&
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

function isValidReadinessRecord(record) {
  return (
    typeof record === "object" &&
    record !== null &&
    typeof record.videoId === "string" &&
    videoIdPattern.test(record.videoId) &&
    Number.isSafeInteger(record.connectionGeneration) &&
    record.connectionGeneration >= 1 &&
    (record.readinessEpoch === undefined ||
      (Number.isSafeInteger(record.readinessEpoch) &&
        record.readinessEpoch >= 1)) &&
    (record.sessionId === null ||
      (typeof record.sessionId === "string" &&
        sessionIdPattern.test(record.sessionId))) &&
    typeof record.playerInstanceId === "string" &&
    sessionIdPattern.test(record.playerInstanceId) &&
    Number.isSafeInteger(record.sequence) &&
    record.sequence >= 1 &&
    [
      "checking",
      "ready",
      "playing",
      "paused",
      "buffering",
      "ended",
      "unavailable",
      "error",
    ].includes(record.status) &&
    typeof record.serverReportedAt === "string" &&
    !Number.isNaN(Date.parse(record.serverReportedAt)) &&
    typeof record.expiresAt === "string" &&
    !Number.isNaN(Date.parse(record.expiresAt))
  );
}

function publicConnection(connection, belongsToActiveSession = false) {
  const publicValue = { ...connection };
  const verifiedLive =
    connection.status === "live" &&
    connection.verificationSource === "youtube-data-api" &&
    typeof connection.verifiedAt === "string" &&
    !Number.isNaN(Date.parse(connection.verifiedAt)) &&
    (belongsToActiveSession ||
      Date.parse(connection.verifiedAt) >= Date.now() - 5 * 60_000);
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

function defaultStreamAppearance() {
  return {
    saturation: 100,
    clarity: 100,
    updatedAt: null,
    updatedBy: null,
  };
}

function isValidStreamAppearance(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    Number.isInteger(value.saturation) &&
    value.saturation >= 50 &&
    value.saturation <= 200 &&
    Number.isInteger(value.clarity) &&
    value.clarity >= 50 &&
    value.clarity <= 150
  );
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
    return defaultStreamAppearance();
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

function publicSession(session) {
  const publicValue = { ...session };
  delete publicValue.isPaused;
  delete publicValue.updatedByIdentity;
  publicValue.appearance = readStreamAppearance(
    session.appearance ?? defaultStreamAppearance(),
  );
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
