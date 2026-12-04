import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { SharedConnectionReadGuard } from "./sharedConnectionReadGuard";
import {
  SharedLiveSessionContext,
  type LiveSessionMutation,
  type SharedLiveSession,
} from "./sharedLiveSessionContext";

const sessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;

export function SharedLiveSessionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [session, setSession] = useState<SharedLiveSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [readGuard] = useState(() => new SharedConnectionReadGuard());

  const refresh = useCallback(async () => {
    const read = readGuard.beginRead();
    try {
      const response = await fetchWithTimeout("/api/live-room/session");
      if (!response.ok) {
        throw new Error(
          `Could not read the Premium Collections status (status ${response.status}).`,
        );
      }
      const nextSession = parseSessionPayload(await response.json());
      if (!readGuard.isCurrentRead(read)) {
        return;
      }
      setSession(nextSession);
      setError(null);
    } catch (requestError) {
      if (!readGuard.isCurrentRead(read)) {
        return;
      }
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The Premium Collections status could not be read.",
      );
    } finally {
      if (readGuard.isLatestRead(read)) {
        setIsLoading(false);
      }
    }
  }, [readGuard]);

  const mutateSession = useCallback(
    async (
      action: "start" | "end" | "pause" | "resume",
      token: string | null,
      operatorConfirmation?: {
        operatorConfirmed: true;
        playerReady: true;
        playerStatus: "playing";
      },
    ): Promise<LiveSessionMutation> => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }

      let response: Response;
      try {
        response = await fetchWithTimeout(
          `/api/live-room/session/${action}`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(operatorConfirmation ?? {}),
          },
        );
      } catch {
        throw new Error(
          "The live-session service is unavailable. Check the backend and try again.",
        );
      }

      const payload = await readResponsePayload(response);
      if (!response.ok) {
        throw new Error(readApiError(payload));
      }

      const nextSession = parseSessionPayload(payload);
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("changed" in payload) ||
        typeof payload.changed !== "boolean"
      ) {
        throw new Error("The live-session service returned an invalid response.");
      }

      readGuard.noteConnectionUpdate();
      setSession(nextSession);
      setError(null);
      return {
        session: nextSession,
        changed: payload.changed,
        notifications:
          "notifications" in payload &&
          typeof payload.notifications === "object" &&
          payload.notifications !== null &&
          "status" in payload.notifications &&
          typeof payload.notifications.status === "string"
            ? {
                status: payload.notifications.status,
                ...readNotificationCounts(payload.notifications),
              }
            : undefined,
      };
    },
    [readGuard],
  );

  const startSession = useCallback(
    (token: string | null, operatorConfirmation?: Parameters<typeof mutateSession>[2]) =>
      mutateSession("start", token, operatorConfirmation),
    [mutateSession],
  );
  const endSession = useCallback(
    (token: string | null) => mutateSession("end", token),
    [mutateSession],
  );
  const pauseSession = useCallback(
    (token: string | null) => mutateSession("pause", token),
    [mutateSession],
  );
  const resumeSession = useCallback(
    (token: string | null) => mutateSession("resume", token),
    [mutateSession],
  );

  useEffect(() => {
    let receivedInitialUpdate = false;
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
    const updates = new EventSource("/api/live-room/session/events");
    updates.addEventListener("session", (event) => {
      try {
        const nextSession = parseSessionPayload(
          JSON.parse((event as MessageEvent<string>).data),
        );
        readGuard.noteConnectionUpdate();
        receivedInitialUpdate = true;
        stopFallbackPoll();
        setSession(nextSession);
        setError(null);
        setIsLoading(false);
      } catch (eventError) {
        setError(
          eventError instanceof Error
            ? eventError.message
            : "A Premium Collections status update could not be read.",
        );
      }
    });
    updates.onerror = () => {
      if (!receivedInitialUpdate) {
        receivedInitialUpdate = true;
        void refresh();
      }
      startFallbackPoll();
    };

    return () => {
      updates.close();
      stopFallbackPoll();
    };
  }, [readGuard, refresh]);

  const value = useMemo(
    () => ({
      session,
      isLoading,
      error,
      refresh,
      startSession,
      pauseSession,
      resumeSession,
      endSession,
    }),
    [endSession, error, isLoading, pauseSession, refresh, resumeSession, session, startSession],
  );

  return (
    <SharedLiveSessionContext.Provider value={value}>
      {children}
    </SharedLiveSessionContext.Provider>
  );
}

function parseSessionPayload(value: unknown): SharedLiveSession {
  if (!isRecord(value) || !("session" in value) || !isRecord(value.session)) {
    throw new Error("The live-session service returned an invalid response.");
  }

  const session = value.session;
  if (
    (session.status !== "live" && session.status !== "offline") ||
    (session.isPaused !== undefined && typeof session.isPaused !== "boolean") ||
    (session.sessionId !== null &&
      (typeof session.sessionId !== "string" ||
        !sessionIdPattern.test(session.sessionId))) ||
    (session.videoId !== null &&
      (typeof session.videoId !== "string" ||
        !videoIdPattern.test(session.videoId))) ||
    !isNullableDate(session.startedAt) ||
    !isNullableDate(session.endedAt) ||
    !isNullableDate(session.updatedAt) ||
    (session.updatedBy !== null &&
      session.updatedBy !== "business-owner" &&
      session.updatedBy !== "developer")
  ) {
    throw new Error("The live-session service returned an invalid status.");
  }

  return {
    sessionId: session.sessionId,
    videoId: session.videoId,
    status: session.status,
    isPaused: session.isPaused === true,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    updatedAt: session.updatedAt,
    updatedBy: session.updatedBy,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableDate(value: unknown): value is string | null {
  return (
    value === null ||
    (typeof value === "string" && !Number.isNaN(Date.parse(value)))
  );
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

async function readResponsePayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    throw new Error("The live-session service returned an empty response.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("The live-session service returned an invalid response.");
  }
}

function readApiError(payload: unknown) {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }
  return "The live-session action could not be completed.";
}

function readNotificationCounts(
  value: object,
): Pick<
  NonNullable<LiveSessionMutation["notifications"]>,
  "sent" | "failed" | "removedExpired" | "subscribed" | "duplicate"
> {
  if (!("sent" in value)) {
    return {};
  }

  const result: Pick<
    NonNullable<LiveSessionMutation["notifications"]>,
    "sent" | "failed" | "removedExpired" | "subscribed" | "duplicate"
  > = {};
  if ("sent" in value && typeof value.sent === "number") {
    result.sent = value.sent;
  }
  if ("failed" in value && typeof value.failed === "number") {
    result.failed = value.failed;
  }
  if ("removedExpired" in value && typeof value.removedExpired === "number") {
    result.removedExpired = value.removedExpired;
  }
  if ("subscribed" in value && typeof value.subscribed === "number") {
    result.subscribed = value.subscribed;
  }
  if ("duplicate" in value && typeof value.duplicate === "boolean") {
    result.duplicate = value.duplicate;
  }
  return result;
}
