import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeUserFacingError } from "../../../shared/userFacingError.js";

const presenceIntervalMs = 30_000;
const presenceIntervalJitterMs = 10_000;

export function useLiveRoomPresence({
  customerId,
  sessionId,
  enabled,
}: {
  customerId: string | null;
  sessionId: string | null;
  enabled: boolean;
}) {
  const activePresence = useRef<{
    key: string;
    sessionId: string;
    clientId: string;
  } | null>(null);
  const [presenceStatus, setPresenceStatus] = useState<{
    key: string;
    error: string | null;
  } | null>(null);
  const presenceKey =
    enabled && customerId && sessionId
      ? `${customerId}:${sessionId}`
      : null;

  const leave = useCallback(async () => {
    const current = activePresence.current;
    if (!current) return;
    activePresence.current = null;
    await sendPresenceLeave(current);
  }, []);

  useEffect(() => {
    if (!enabled || !customerId || !sessionId) {
      return;
    }

    const key = `${customerId}:${sessionId}`;
    const clientId = crypto.randomUUID();
    activePresence.current = { key, sessionId, clientId };
    let active = true;
    let heartbeatInFlight = false;
    const heartbeat = async () => {
      if (
        !active ||
        activePresence.current?.key !== key ||
        heartbeatInFlight
      ) {
        return;
      }
      heartbeatInFlight = true;
      try {
        const response = await fetch("/api/live-room/viewer/heartbeat", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, clientId }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) {
          throw new Error(await readPresenceError(response));
        }
        if (active) {
          setPresenceStatus((current) =>
            current?.key === key && current.error === null
              ? current
              : { key, error: null },
          );
        }
      } catch (requestError) {
        if (active) {
          const error = normalizeUserFacingError(
            requestError,
            "Viewer count could not be updated. Please try again.",
          );
          setPresenceStatus((current) =>
            current?.key === key && current.error === error
              ? current
              : { key, error },
          );
        }
      } finally {
        heartbeatInFlight = false;
      }
    };

    void heartbeat();
    const timer = window.setInterval(
      () => void heartbeat(),
      presenceIntervalMs + Math.floor(Math.random() * presenceIntervalJitterMs),
    );
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void heartbeat();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      const current = activePresence.current;
      if (current?.key === key) {
        activePresence.current = null;
        void sendPresenceLeave(current).catch(() => undefined);
      }
    };
  }, [customerId, enabled, sessionId]);

  return {
    leave,
    error:
      presenceKey && presenceStatus?.key === presenceKey
        ? presenceStatus.error
        : null,
  };
}

async function sendPresenceLeave(current: {
  sessionId: string;
  clientId: string;
}) {
  const response = await fetch("/api/live-room/viewer/leave", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: current.sessionId,
      clientId: current.clientId,
    }),
    keepalive: true,
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) {
    throw new Error(await readPresenceError(response));
  }
}

async function readPresenceError(response: Response) {
  try {
    const payload: unknown = await response.json();
    if (
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
    ) {
      return mapPresenceError(payload.error);
    }
  } catch {
    return "Viewer count could not be updated. Please try again.";
  }
  return "Viewer count could not be updated. Please try again.";
}

function mapPresenceError(error: string): string {
  const normalized = error.toLowerCase();
  if (
    normalized.includes("network") ||
    normalized.includes("timeout") ||
    normalized.includes("connection")
  ) {
    return "Check your internet connection and try again.";
  }
  return "Viewer count could not be updated. Please try again.";
}
