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
  SharedLiveSessionContext,
  DEFAULT_STREAM_APPEARANCE,
  isSessionSnapshotAtLeastAsCurrent,
  type LiveSessionMutation,
  type SharedLiveSession,
} from "./sharedLiveSessionContext";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import {
  createBackoffPoller,
  isRetryableHttpStatus,
  parseRetryAfterMs,
} from "../../shared/retryPolicy.js";
import { refreshOnForeground } from "../../shared/refreshOnForeground.js";

const sessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
type LiveSessionRefreshResult = {
  success: boolean;
  retryable: boolean;
  retryAfterMs?: number | null;
};
type BackoffPoller = {
  start: () => void;
  stop: () => void;
};

export function SharedLiveSessionProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [session, setSession] = useState<SharedLiveSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<SharedLiveSession | null>(null);
  const [readGuard] = useState(() => new SharedConnectionReadGuard());
  const refreshPromiseRef = useRef<Promise<LiveSessionRefreshResult> | null>(
    null,
  );
  const eventStreamFailedRef = useRef(false);
  const fallbackPollTerminalRef = useRef(false);
  const fallbackPollRef = useRef<BackoffPoller | null>(null);
  const customerWaitingRef = useRef(false);
  const lastSessionUpdateAtRef = useRef<number | null>(null);

  const acceptSession = useCallback((nextSession: SharedLiveSession) => {
    if (
      sessionRef.current &&
      !isSessionSnapshotAtLeastAsCurrent(nextSession, sessionRef.current)
    ) {
      return false;
    }
    sessionRef.current = nextSession;
    setSession(nextSession);
    setError(null);
    return true;
  }, []);

  const setCustomerWaitingForLive = useCallback((waiting: boolean) => {
    customerWaitingRef.current = waiting;
    if (!waiting) {
      fallbackPollRef.current?.stop();
      return;
    }
    if (eventStreamFailedRef.current) {
      if (!fallbackPollTerminalRef.current) {
        fallbackPollRef.current?.start();
      }
    }
  }, []);

  const refreshWithOutcome = useCallback(async (): Promise<LiveSessionRefreshResult> => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    const read = readGuard.beginRead();
    const request = (async (): Promise<LiveSessionRefreshResult> => {
      let status: number | null = null;
      let retryAfterMs: number | null = null;
      try {
        const response = await fetchWithTimeout("/api/live-room/session", {
          cache: "no-store",
        });
        status = response.status;
        retryAfterMs = parseRetryAfterMs(
          response.headers.get("Retry-After"),
        );
        if (!response.ok) {
          throw new Error(
            `Could not read the Premium Collections status (status ${response.status}).`,
          );
        }
        const nextSession = parseSessionPayload(await response.json());
        if (!readGuard.isCurrentRead(read)) {
          return { success: true, retryable: true };
        }
        if (acceptSession(nextSession)) {
          lastSessionUpdateAtRef.current = Date.now();
        }
        return { success: true, retryable: true };
      } catch (requestError) {
        if (!readGuard.isCurrentRead(read)) {
          return { success: true, retryable: true };
        }
        setError(
          normalizeUserFacingError(
            requestError,
            "The Premium Collections status could not be read.",
          ),
        );
        return {
          success: false,
          retryable: isRetryableHttpStatus(status),
          retryAfterMs,
        };
      } finally {
        if (readGuard.isLatestRead(read)) {
          setIsLoading(false);
        }
      }
    })();

    refreshPromiseRef.current = request;
    try {
      return await request;
    } finally {
      if (refreshPromiseRef.current === request) {
        refreshPromiseRef.current = null;
      }
    }
  }, [acceptSession, readGuard]);
  const refresh = useCallback(async () => {
    await refreshWithOutcome();
  }, [refreshWithOutcome]);

  const mutateSession = useCallback(
    async (
      action: "start" | "end",
      token: string | null,
      expectedSessionId: string | null = null,
    ): Promise<LiveSessionMutation> => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }
      if (action === "end" && !expectedSessionId) {
        throw new Error(
          "The current Premium Collections session could not be identified. Refresh before ending it.",
        );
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
            body: JSON.stringify(
              action === "end" ? { sessionId: expectedSessionId } : {},
            ),
          },
        );
      } catch {
        throw new Error(
          "The live-session service is unavailable. Check the backend and try again.",
        );
      }

      const payload = await readResponsePayload(response);
      if (!response.ok) {
        if (
          action === "end" &&
          response.status === 409 &&
          isRecord(payload) &&
          "session" in payload
        ) {
          const currentSession = parseSessionPayload(payload);
          readGuard.noteConnectionUpdate();
          acceptSession(currentSession);
          setIsLoading(false);
        }
        throw new Error(readApiError(payload, response.status));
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
      if (acceptSession(nextSession)) {
        lastSessionUpdateAtRef.current = Date.now();
      }
      const responseObject: Record<string, unknown> = isRecord(payload)
        ? payload
        : {};
      const youtubeBroadcastEnd = responseObject.youtubeBroadcastEnd;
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
        youtubeBroadcastEnd:
          action === "end" &&
          isRecord(youtubeBroadcastEnd) &&
          typeof youtubeBroadcastEnd.status === "string"
            ? {
                status: youtubeBroadcastEnd.status,
                ...(typeof youtubeBroadcastEnd.error === "string"
                  ? { error: youtubeBroadcastEnd.error }
                  : {}),
              }
            : undefined,
      };
    },
    [acceptSession, readGuard],
  );

  const startSession = useCallback(
    (token: string | null) => mutateSession("start", token),
    [mutateSession],
  );
  const endSession = useCallback(
    (token: string | null, expectedSessionId: string | null) =>
      mutateSession("end", token, expectedSessionId),
    [mutateSession],
  );
  const updateAppearance = useCallback(
    async (
      appearance: { saturation: number; clarity: number },
      token: string | null,
    ): Promise<LiveSessionMutation> => {
      if (!token) {
        throw new Error("Your dashboard session is missing. Sign in again.");
      }
      const response = await fetchWithTimeout("/api/live-room/appearance", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(appearance),
      });
      const payload = await readResponsePayload(response);
      if (!response.ok) {
        throw new Error(readApiError(payload, response.status));
      }
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("changed" in payload) ||
        typeof payload.changed !== "boolean"
      ) {
        throw new Error("The stream-appearance service returned an invalid response.");
      }
      const nextSession = parseSessionPayload(payload);
      readGuard.noteConnectionUpdate();
      if (acceptSession(nextSession)) {
        lastSessionUpdateAtRef.current = Date.now();
      }
      return { session: nextSession, changed: payload.changed };
    },
    [acceptSession, readGuard],
  );
  useEffect(() => {
    lastSessionUpdateAtRef.current = Date.now();
    void refreshWithOutcome();
    const fallbackPoll = createBackoffPoller(refreshWithOutcome, {
      baseDelayMs: 30_000,
      maxDelayMs: 60_000,
      onTerminal: () => {
        fallbackPollTerminalRef.current = true;
      },
      onError: (pollError) => {
        setError(
          normalizeUserFacingError(
            pollError,
            "The Premium Collections status could not be read.",
          ),
        );
      },
    });
    fallbackPollRef.current = fallbackPoll;
    const updates = new EventSource("/api/live-room/session/events");
    updates.addEventListener("session", (event) => {
      try {
        const nextSession = parseSessionPayload(
          JSON.parse((event as MessageEvent<string>).data),
        );
        if (!acceptSession(nextSession)) {
          return;
        }
        readGuard.noteConnectionUpdate();
        eventStreamFailedRef.current = false;
        fallbackPollTerminalRef.current = false;
        fallbackPoll.stop();
        lastSessionUpdateAtRef.current = Date.now();
        setIsLoading(false);
      } catch (eventError) {
        setError(
          normalizeUserFacingError(
            eventError,
            "A Premium Collections status update could not be read.",
          ),
        );
      }
    });
    updates.onerror = () => {
      eventStreamFailedRef.current = true;
      if (!fallbackPollTerminalRef.current) {
        fallbackPoll.start();
      }
    };
    const stopForegroundRefresh = refreshOnForeground(refreshWithOutcome);
    const handleOnline = () => {
      void refreshWithOutcome();
    };
    window.addEventListener("online", handleOnline);
    const updateWatchdog = window.setInterval(() => {
      if (
        customerWaitingRef.current &&
        !fallbackPollTerminalRef.current &&
        lastSessionUpdateAtRef.current !== null &&
        Date.now() - lastSessionUpdateAtRef.current >= 30_000
      ) {
        fallbackPoll.start();
      }
    }, 5_000);

    if (eventStreamFailedRef.current && !fallbackPollTerminalRef.current) {
      fallbackPoll.start();
    }

    return () => {
      updates.close();
      fallbackPoll.stop();
      window.clearInterval(updateWatchdog);
      window.removeEventListener("online", handleOnline);
      fallbackPollRef.current = null;
      stopForegroundRefresh();
    };
  }, [acceptSession, readGuard, refreshWithOutcome]);

  const value = useMemo(
    () => ({
      session,
      isLoading,
      error,
      setCustomerWaitingForLive,
      refresh,
      startSession,
      endSession,
      updateAppearance,
    }),
    [
      endSession,
      error,
      isLoading,
      refresh,
      session,
      setCustomerWaitingForLive,
      startSession,
      updateAppearance,
    ],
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
    typeof session.readinessEpoch !== "number" ||
    !Number.isSafeInteger(session.readinessEpoch) ||
    session.readinessEpoch < 1 ||
    (session.entryVerification !== undefined &&
      session.entryVerification !== null &&
      session.entryVerification !== "youtube-confirmed") ||
    (session.playbackStatus !== undefined &&
      session.playbackStatus !== "unknown" &&
      session.playbackStatus !== "checking" &&
      session.playbackStatus !== "ready" &&
      session.playbackStatus !== "playing" &&
      session.playbackStatus !== "paused" &&
      session.playbackStatus !== "buffering" &&
      session.playbackStatus !== "ended" &&
      session.playbackStatus !== "unavailable" &&
      session.playbackStatus !== "error") ||
    (session.playbackReady !== undefined &&
      typeof session.playbackReady !== "boolean") ||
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
    readinessEpoch: session.readinessEpoch,
    entryVerification:
      session.entryVerification === "youtube-confirmed"
        ? session.entryVerification
        : null,
    playbackStatus:
      session.playbackStatus === "checking" ||
      session.playbackStatus === "ready" ||
      session.playbackStatus === "playing" ||
      session.playbackStatus === "paused" ||
      session.playbackStatus === "buffering" ||
      session.playbackStatus === "ended" ||
      session.playbackStatus === "unavailable" ||
      session.playbackStatus === "error"
        ? session.playbackStatus
        : "unknown",
    playbackReady: session.playbackReady === true,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    updatedAt: session.updatedAt,
    updatedBy: session.updatedBy,
    appearance: parseAppearance(session.appearance),
  };
}

function parseAppearance(value: unknown) {
  if (typeof value !== "object" || value === null) {
    return { ...DEFAULT_STREAM_APPEARANCE };
  }
  const appearance = value as Record<string, unknown>;
  if (
    !Number.isInteger(appearance.saturation) ||
    !Number.isInteger(appearance.clarity) ||
    (appearance.saturation as number) < 50 ||
    (appearance.saturation as number) > 200 ||
    (appearance.clarity as number) < 50 ||
    (appearance.clarity as number) > 150
  ) {
    return { ...DEFAULT_STREAM_APPEARANCE };
  }
  return {
    saturation: appearance.saturation as number,
    clarity: appearance.clarity as number,
    updatedAt:
      typeof appearance.updatedAt === "string"
        ? appearance.updatedAt
        : null,
    updatedBy:
      appearance.updatedBy === "business-owner" ||
      appearance.updatedBy === "developer"
        ? appearance.updatedBy as "business-owner" | "developer"
        : null,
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

function readApiError(payload: unknown, status: number) {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return normalizeUserFacingError(
      { message: payload.error, status },
      "The live-session action could not be completed.",
    );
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
