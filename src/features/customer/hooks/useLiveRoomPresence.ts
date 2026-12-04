import { useCallback, useEffect, useRef, useState } from "react";

const presenceIntervalMs = 15_000;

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
  }, []);

  useEffect(() => {
    if (!enabled || !customerId || !sessionId) {
      return;
    }

    const key = `${customerId}:${sessionId}`;
    const clientId = crypto.randomUUID();
    activePresence.current = { key, sessionId, clientId };
    let active = true;
    const heartbeat = async () => {
      if (activePresence.current?.key !== key) return;
      try {
        const response = await fetch("/api/live-room/viewer/heartbeat", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, clientId }),
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) {
          throw new Error(await readPresenceError(response));
        }
        if (active) {
          setPresenceStatus({ key, error: null });
        }
      } catch (requestError) {
        if (active) {
          setPresenceStatus({
            key,
            error:
              requestError instanceof Error
                ? requestError.message
                : "Viewer presence could not be updated.",
          });
        }
      }
    };

    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), presenceIntervalMs);

    return () => {
      active = false;
      window.clearInterval(timer);
      if (activePresence.current?.key === key) {
        activePresence.current = null;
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

async function readPresenceError(response: Response) {
  try {
    const payload: unknown = await response.json();
    if (
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
    ) {
      return payload.error;
    }
  } catch {
    return `Viewer presence could not be updated (HTTP ${response.status}).`;
  }
  return `Viewer presence could not be updated (HTTP ${response.status}).`;
}
