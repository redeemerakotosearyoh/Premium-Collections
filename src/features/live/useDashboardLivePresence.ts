import { useEffect, useState } from "react";

const presenceIntervalMs = 15_000;

type UseDashboardLivePresenceOptions = {
  sessionId: string | null;
  token: string | null;
  enabled: boolean;
};

export function useDashboardLivePresence({
  sessionId,
  token,
  enabled,
}: UseDashboardLivePresenceOptions) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !sessionId || !token) {
      queueMicrotask(() => setError(null));
      return;
    }

    const clientId = crypto.randomUUID();
    const controller = new AbortController();
    let active = true;
    let heartbeatInFlight = false;

    async function heartbeat() {
      if (heartbeatInFlight) return;
      heartbeatInFlight = true;
      try {
        const response = await fetch(
          "/api/live-room/dashboard-viewer/heartbeat",
          {
            method: "POST",
            credentials: "same-origin",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ sessionId, clientId }),
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          throw new Error(await readPresenceError(response));
        }
        if (active) setError(null);
      } catch (requestError) {
        if (active && !controller.signal.aborted) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : "Dashboard viewer presence could not be updated.",
          );
        }
      } finally {
        heartbeatInFlight = false;
      }
    }

    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), presenceIntervalMs);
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
      controller.abort();
      void fetch("/api/live-room/dashboard-viewer/leave", {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sessionId, clientId }),
      }).catch(() => undefined);
    };
  }, [enabled, sessionId, token]);

  return error;
}

async function readPresenceError(response: Response) {
  try {
    const payload: unknown = await response.json();
    if (
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string" &&
      payload.error.trim()
    ) {
      return payload.error;
    }
  } catch {
    return "Dashboard viewer presence could not be updated.";
  }
  return "Dashboard viewer presence could not be updated.";
}
