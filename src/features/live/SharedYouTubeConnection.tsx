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
      setConnection(nextConnection);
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
    async (videoId: string, token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }

      const response = await fetch("/api/live/youtube", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ videoId }),
      });

      if (response.status === 401) {
        throw new Error("Your dashboard session has expired. Sign in again.");
      }
      if (response.status === 403) {
        throw new Error("Your account is not permitted to connect this stream.");
      }
      if (response.status === 400) {
        const payload: unknown = await response.json();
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
      readGuard.noteConnectionUpdate();
      setConnection(nextConnection);
      setError(null);
      return nextConnection;
    },
    [readGuard],
  );

  const disconnect = useCallback(
    async (token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }
      const response = await fetch("/api/live/youtube", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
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
    [readGuard],
  );

  const markEnded = useCallback(
    async (token: string | null) => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }
      const response = await fetch("/api/live/youtube", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "ended" }),
      });
      if (!response.ok) {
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
      setConnection(nextConnection);
      setError(null);
      return nextConnection;
    },
    [readGuard],
  );

  useEffect(() => {
    const initialLoad = window.setTimeout(() => {
      void refresh();
    }, 0);
    const updates = new EventSource("/api/live/youtube/events");
    const handleUpdate = (event: Event) => {
      try {
        const payload: unknown = JSON.parse(
          (event as MessageEvent<string>).data,
        );
        const nextConnection = parseConnectionPayload(payload);
        readGuard.noteConnectionUpdate();
        setConnection(nextConnection);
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
    };
    const fallbackPoll = window.setInterval(() => {
      void refresh();
    }, 10_000);

    return () => {
      window.clearTimeout(initialLoad);
      updates.close();
      window.clearInterval(fallbackPoll);
    };
  }, [readGuard, refresh]);

  const value = useMemo(
    () => ({
      connection,
      isLoading,
      error,
      refresh,
      updateConnection,
      disconnect,
      markEnded,
    }),
    [
      connection,
      error,
      isLoading,
      refresh,
      updateConnection,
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
      status !== "ended" &&
      status !== "unverified" &&
      status !== "unavailable" &&
      status !== "reconnecting") ||
    (verifiedAt !== null && typeof verifiedAt !== "string") ||
    (status === "live" &&
      (typeof verifiedAt !== "string" ||
        Number.isNaN(Date.parse(verifiedAt))))
  ) {
    throw new Error("The shared stream service returned an invalid connection status.");
  }

  return {
    videoId: connection.videoId,
    status,
    verifiedAt,
    updatedAt: connection.updatedAt,
    updatedBy: connection.updatedBy,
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
