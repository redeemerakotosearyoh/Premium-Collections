import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SharedConnectionReadGuard } from "./sharedConnectionReadGuard";
import {
  SharedYouTubeConnectionContext,
  type LiveRoomConnection,
  type YouTubeVerificationResult,
} from "./sharedYouTubeConnectionContext";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import {
  createBackoffPoller,
  isRetryableHttpStatus,
  parseRetryAfterMs,
} from "../../shared/retryPolicy.js";
import { refreshOnForeground } from "../../shared/refreshOnForeground.js";

const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;

export function SharedYouTubeConnectionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [connection, setConnection] = useState<LiveRoomConnection | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [readGuard] = useState(() => new SharedConnectionReadGuard());
  const refreshPromiseRef = useRef<
    Promise<{
      success: boolean;
      retryable: boolean;
      retryAfterMs?: number | null;
      connection: LiveRoomConnection | null;
    }>
  >(null);

  const performRefreshWithOutcome = useCallback(async () => {
    const read = readGuard.beginRead();
    let status: number | null = null;
    let retryAfterMs: number | null = null;
    try {
      const response = await fetchWithTimeout("/api/live/youtube");
      status = response.status;
      retryAfterMs = parseRetryAfterMs(
        response.headers.get("Retry-After"),
      );
      if (!response.ok) {
        throw new Error(
          `Could not read the shared stream connection (status ${response.status}).`,
        );
      }
      const payload: unknown = await response.json();
      const nextConnection = parseConnectionPayload(payload);
      if (!readGuard.isCurrentRead(read)) {
        return {
          success: true,
          retryable: true,
          connection: null,
        } as const;
      }
      setConnection((current) =>
        retainVerificationReason(current, nextConnection),
      );
      setError(null);
      return {
        success: true,
        retryable: true,
        connection: nextConnection,
      } as const;
    } catch (requestError) {
      if (!readGuard.isCurrentRead(read)) {
        return {
          success: true,
          retryable: true,
          connection: null,
        } as const;
      }
      setError(
        normalizeUserFacingError(
          requestError,
          "The shared stream connection could not be read.",
        ),
      );
      return {
        success: false,
        retryable: isRetryableHttpStatus(status),
        retryAfterMs,
        connection: null,
      } as const;
    } finally {
      if (readGuard.isLatestRead(read)) {
        setIsLoading(false);
      }
    }
  }, [readGuard]);
  const refreshWithOutcome = useCallback(async () => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }
    const request = performRefreshWithOutcome();
    refreshPromiseRef.current = request;
    try {
      return await request;
    } finally {
      if (refreshPromiseRef.current === request) {
        refreshPromiseRef.current = null;
      }
    }
  }, [performRefreshWithOutcome]);
  const refresh = useCallback(async () => {
    const result = await refreshWithOutcome();
    return result.connection;
  }, [refreshWithOutcome]);

  const updateConnection = useCallback(
    async (youtubeUrl: string, token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }

      let latestConnection = connection;
      let payload: unknown = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const expectedConnection = getConnectionSnapshot(latestConnection);
        const response = await fetchWithTimeout("/api/live/youtube", {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ youtubeUrl, expectedConnection }),
        });

        if (response.status === 401) {
          throw new Error("Your dashboard session has expired. Sign in again.");
        }
        if (response.status === 403) {
          throw new Error("Your account is not permitted to connect this stream.");
        }
        payload = await response.json();
        if (response.status === 409 && attempt === 0) {
          const recovered = await refresh();
          latestConnection = recovered ?? latestConnection;
          if (
            typeof payload === "object" &&
            payload !== null &&
            "connection" in payload &&
            typeof payload.connection === "object" &&
            payload.connection !== null
          ) {
            const conflictConnection = parseConnectionPayload(payload);
            if (conflictConnection) latestConnection = conflictConnection;
          }
          continue;
        }
        if ([400, 409, 422].includes(response.status)) {
          throw new Error(readApiError(payload, response.status));
        }
        if (!response.ok) {
          throw new Error(
            `Could not update the shared stream connection (status ${response.status}).`,
          );
        }
        break;
      }
      const nextConnection = parseConnectionPayload(payload);
      if (!nextConnection) {
        throw new Error("The shared stream service returned no connection.");
      }
      const verification = parseVerificationPayload(payload);
      const verifiedConnection = {
        ...nextConnection,
        verificationReason: verification.reason,
      };
      readGuard.noteConnectionUpdate();
      setConnection(verifiedConnection);
      setError(null);
      return { connection: verifiedConnection, verification };
    },
    [connection, readGuard, refresh],
  );

  const verifyConnection = useCallback(
    async (token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }

      const response = await fetchWithTimeout("/api/live/youtube/verify", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        if (response.status === 401) {
          throw new Error("Your dashboard session has expired. Sign in again.");
        }
        if (response.status === 403) {
          throw new Error("Your account is not permitted to verify this stream.");
        }
        if (response.status === 409) {
          const payload: unknown = await response.json();
          throw new Error(readApiError(payload, response.status));
        }
        throw new Error(
          `Could not verify the shared stream connection (status ${response.status}).`,
        );
      }

      const payload: unknown = await response.json();
      const nextConnection = parseConnectionPayload(payload);
      if (!nextConnection) {
        throw new Error("The shared stream service returned no connection.");
      }
      const verification = parseVerificationPayload(payload);
      const verifiedConnection = {
        ...nextConnection,
        verificationReason: verification.reason,
      };
      readGuard.noteConnectionUpdate();
      setConnection(verifiedConnection);
      setError(null);
      return { connection: verifiedConnection, verification };
    },
    [readGuard],
  );

  const disconnect = useCallback(
    async (token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }
      const expectedConnection = getConnectionSnapshot(connection);
      const response = await fetchWithTimeout("/api/live/youtube", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ expectedConnection }),
      });
      if (!response.ok) {
        if (response.status === 409) {
          const payload: unknown = await response.json();
          await refresh();
          throw new Error(readApiError(payload, response.status));
        }
        throw new Error(
          response.status === 401
            ? "Your dashboard session has expired. Sign in again."
            : `Could not disconnect the shared stream (status ${response.status}).`,
        );
      }
      const payload: unknown = await response.json();
      const nextConnection = parseConnectionPayload(payload);
      if (nextConnection !== null) {
        throw new Error("The shared stream service did not disconnect the video.");
      }
      readGuard.noteConnectionUpdate();
      setConnection(null);
      setError(null);
    },
    [connection, readGuard, refresh],
  );

  const markEnded = useCallback(
    async (token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }
      const expectedConnection = getConnectionSnapshot(connection);
      const response = await fetchWithTimeout("/api/live/youtube", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "ended", expectedConnection }),
      });
      if (!response.ok) {
        if (response.status === 409) {
          const payload: unknown = await response.json();
          await refresh();
          throw new Error(readApiError(payload, response.status));
        }
        throw new Error(
          response.status === 401
            ? "Your dashboard session has expired. Sign in again."
            : `Could not update the broadcast status (status ${response.status}).`,
        );
      }
      const payload: unknown = await response.json();
      const nextConnection = parseConnectionPayload(payload);
      if (!nextConnection || nextConnection.status !== "ended") {
        throw new Error("The shared stream service returned an invalid end status.");
      }
      readGuard.noteConnectionUpdate();
      setConnection((current) =>
        retainVerificationReason(current, nextConnection),
      );
      setError(null);
      return nextConnection;
    },
    [connection, readGuard, refresh],
  );

  useEffect(() => {
    void refreshWithOutcome();
    let fallbackPollTerminal = false;
    const fallbackPoll = createBackoffPoller(refreshWithOutcome, {
      baseDelayMs: 10_000,
      onTerminal: () => {
        fallbackPollTerminal = true;
      },
      onError: (pollError) => {
        setError(
          normalizeUserFacingError(
            pollError,
            "The shared stream connection could not be read.",
          ),
        );
      },
    });
    const isAdminRoute =
      /^\/(?:live\/(?:connect|room)|business(?:\/|$)|developer(?:\/|$))/i.test(
        window.location.pathname,
      );
    const updates = isAdminRoute
      ? new EventSource("/api/live/youtube/events")
      : null;
    if (!updates) {
      const stopForegroundRefresh = refreshOnForeground(refreshWithOutcome);
      return () => {
        fallbackPoll.stop();
        stopForegroundRefresh();
      };
    }
    const handleUpdate = (event: Event) => {
      try {
        const payload: unknown = JSON.parse(
          (event as MessageEvent<string>).data,
        );
        const nextConnection = parseConnectionPayload(payload);
        readGuard.noteConnectionUpdate();
        fallbackPollTerminal = false;
        fallbackPoll.stop();
        setConnection((current) =>
          retainVerificationReason(current, nextConnection),
        );
        setError(null);
        setIsLoading(false);
      } catch (eventError) {
        setError(
          normalizeUserFacingError(
            eventError,
            "A shared stream update could not be read.",
          ),
        );
      }
    };
    updates.addEventListener("youtube:update", handleUpdate);
    updates.addEventListener("connection", handleUpdate);
    updates.onerror = () => {
      if (!fallbackPollTerminal) {
        fallbackPoll.start();
      }
    };
    const stopForegroundRefresh = refreshOnForeground(refreshWithOutcome);

    return () => {
      updates.close();
      fallbackPoll.stop();
      stopForegroundRefresh();
    };
  }, [readGuard, refreshWithOutcome]);

  const value = useMemo(
    () => ({
      connection,
      isLoading,
      error,
      refresh,
      updateConnection,
      verifyConnection,
      disconnect,
      markEnded,
    }),
    [
      connection,
      error,
      isLoading,
      refresh,
      updateConnection,
      verifyConnection,
      disconnect,
      markEnded,
    ],
  );

  return (
    <SharedYouTubeConnectionContext.Provider value={value}>
      {children}
    </SharedYouTubeConnectionContext.Provider>
  );
}

function parseConnectionPayload(value: unknown): LiveRoomConnection | null {
  if (typeof value !== "object" || value === null || !("connection" in value)) {
    throw new Error("The shared stream service returned an invalid response.");
  }

  const connection = value.connection;
  if (connection === null) {
    return null;
  }
  if (
    typeof connection !== "object" ||
    connection === null ||
    !("videoId" in connection) ||
    typeof connection.videoId !== "string" ||
    !videoIdPattern.test(connection.videoId) ||
    !("updatedAt" in connection) ||
    typeof connection.updatedAt !== "string" ||
    !("updatedBy" in connection) ||
    (connection.updatedBy !== "business-owner" &&
      connection.updatedBy !== "developer")
  ) {
    throw new Error("The shared stream service returned an invalid connection.");
  }

  const status =
    "status" in connection
      ? connection.status
      : "unverified";
  const verifiedAt =
    "verifiedAt" in connection
      ? connection.verifiedAt
      : null;
  if (
    (status !== "live" &&
    status !== "not_live" &&
      status !== "upcoming" &&
      status !== "ended" &&
      status !== "unverified" &&
      status !== "unavailable" &&
      status !== "reconnecting") ||
    (verifiedAt !== null &&
      (typeof verifiedAt !== "string" ||
        Number.isNaN(Date.parse(verifiedAt))))
  ) {
    throw new Error("The shared stream service returned an invalid connection status.");
  }

  const isVerifiedLive =
    status === "live" &&
    typeof verifiedAt === "string" &&
    !Number.isNaN(Date.parse(verifiedAt));
  return {
    videoId: connection.videoId,
    connectionGeneration:
      "connectionGeneration" in connection &&
      Number.isSafeInteger(connection.connectionGeneration) &&
      Number(connection.connectionGeneration) >= 1
        ? Number(connection.connectionGeneration)
        : 1,
    status: status === "live" && !isVerifiedLive ? "unverified" : status,
    verifiedAt: isVerifiedLive ? verifiedAt : null,
    updatedAt: connection.updatedAt,
    updatedBy: connection.updatedBy,
  };
}

function parseVerificationPayload(
  value: unknown,
): YouTubeVerificationResult {
  if (
    typeof value !== "object" ||
    value === null ||
    !("verification" in value) ||
    typeof value.verification !== "object" ||
    value.verification === null ||
    !("status" in value.verification) ||
    (value.verification.status !== "live" &&
      value.verification.status !== "not_live" &&
      value.verification.status !== "upcoming" &&
      value.verification.status !== "ended" &&
      value.verification.status !== "unavailable") ||
    !("reason" in value.verification) ||
    (value.verification.reason !== null &&
      typeof value.verification.reason !== "string")
  ) {
    throw new Error("The shared stream service returned invalid verification details.");
  }

  return {
    status: value.verification.status,
    reason: value.verification.reason,
  };
}

function readApiError(value: unknown, status: number) {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return normalizeUserFacingError(
      { message: value.error, status },
      "The YouTube connection could not be updated. Please try again.",
    );
  }
  return "The YouTube URL was rejected.";
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5_000);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeout);
  }
}

function getConnectionSnapshot(
  connection: LiveRoomConnection | null,
): Pick<LiveRoomConnection, "videoId" | "updatedAt"> | null {
  return connection
    ? { videoId: connection.videoId, updatedAt: connection.updatedAt }
    : null;
}

function retainVerificationReason(
  current: LiveRoomConnection | null,
  next: LiveRoomConnection | null,
): LiveRoomConnection | null {
  if (
    current &&
    next &&
    current.videoId === next.videoId &&
    current.updatedAt === next.updatedAt
  ) {
    return {
      ...next,
      verificationReason: current.verificationReason ?? null,
    };
  }
  return next;
}
