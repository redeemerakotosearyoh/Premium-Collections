import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { SharedConnectionReadGuard } from "./sharedConnectionReadGuard";
import {
  SharedYouTubeConnectionContext,
  type LiveRoomConnection,
  type YouTubeVerificationResult,
} from "./sharedYouTubeConnectionContext";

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

  const refresh = useCallback(async () => {
    const read = readGuard.beginRead();
    try {
      const response = await fetch("/api/live/youtube");
      if (!response.ok) {
        throw new Error(
          `Could not read the shared stream connection (status ${response.status}).`,
        );
      }
      const payload: unknown = await response.json();
      const nextConnection = parseConnectionPayload(payload);
      if (!readGuard.isCurrentRead(read)) {
        return null;
      }
      setConnection((current) =>
        retainVerificationReason(current, nextConnection),
      );
      setError(null);
      return nextConnection;
    } catch (requestError) {
      if (!readGuard.isCurrentRead(read)) {
        return null;
      }
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The shared stream connection could not be read.",
      );
      return null;
    } finally {
      if (readGuard.isLatestRead(read)) {
        setIsLoading(false);
      }
    }
  }, [readGuard]);

  const updateConnection = useCallback(
    async (youtubeUrl: string, token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }

      const expectedConnection = getConnectionSnapshot(connection);
      const response = await fetch("/api/live/youtube", {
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
      if ([400, 409, 422].includes(response.status)) {
        const payload: unknown = await response.json();
        if (response.status === 409) {
          await refresh();
        }
        throw new Error(readApiError(payload));
      }
      if (!response.ok) {
        throw new Error(
          `Could not update the shared stream connection (status ${response.status}).`,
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
    [connection, readGuard, refresh],
  );

  const verifyConnection = useCallback(
    async (token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }

      const response = await fetch("/api/live/youtube/verify", {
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
          throw new Error(readApiError(payload));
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
      const response = await fetch("/api/live/youtube", {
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
          throw new Error(readApiError(payload));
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
      const response = await fetch("/api/live/youtube", {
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
          throw new Error(readApiError(payload));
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
    let fallbackPoll: number | null = null;
    const startFallbackPoll = () => {
      if (fallbackPoll === null) {
        fallbackPoll = window.setInterval(() => void refresh(), 10_000);
      }
    };
    const stopFallbackPoll = () => {
      if (fallbackPoll !== null) {
        window.clearInterval(fallbackPoll);
        fallbackPoll = null;
      }
    };
    const updates = new EventSource("/api/live/youtube/events");
    const handleUpdate = (event: Event) => {
      try {
        const payload: unknown = JSON.parse(
          (event as MessageEvent<string>).data,
        );
        const nextConnection = parseConnectionPayload(payload);
        readGuard.noteConnectionUpdate();
        stopFallbackPoll();
        setConnection((current) =>
          retainVerificationReason(current, nextConnection),
        );
        setError(null);
        setIsLoading(false);
      } catch (eventError) {
        setError(
          eventError instanceof Error
            ? eventError.message
            : "A shared stream update could not be read.",
        );
      }
    };
    updates.addEventListener("youtube:update", handleUpdate);
    updates.addEventListener("connection", handleUpdate);
    updates.onerror = () => {
      setError("The shared YouTube connection is reconnecting.");
      void refresh();
      startFallbackPoll();
    };

    return () => {
      updates.close();
      stopFallbackPoll();
    };
  }, [readGuard, refresh]);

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

function readApiError(value: unknown) {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }
  return "The YouTube URL was rejected.";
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
