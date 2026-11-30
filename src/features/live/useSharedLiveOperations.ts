import { useCallback, useEffect, useRef, useState } from "react";

export type SharedLiveMessage = {
  id: string;
  sessionId: string;
  customerId: string | null;
  authorName: string;
  actorRole: "customer" | "business-owner" | "developer";
  message: string;
  createdAt: string;
  removedAt: string | null;
  removedBy: "business-owner" | "developer" | null;
};

export type SharedLiveReaction = {
  id: string;
  sessionId: string;
  customerId: string | null;
  authorName: string;
  actorRole: "customer" | "business-owner" | "developer";
  emoji: string;
  createdAt: string;
};

export type SharedLiveClaim = {
  id: string;
  messageId: string | null;
  sessionId: string;
  customerId: string | null;
  tiktokName: string;
  status: "new" | "noted" | "labelled" | "completed" | "cancelled";
  garmentLabel: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: "customer" | "business-owner" | "developer";
  statusHistory: {
    id: string;
    fromStatus: SharedLiveClaim["status"] | null;
    toStatus: SharedLiveClaim["status"];
    actorRole: "customer" | "business-owner" | "developer" | "system";
    actorIdentity: string;
    changedAt: string;
  }[];
};

export type SharedAnnouncement = {
  id: string;
  kind:
    | "general"
    | "mobile-money"
    | "whatsapp"
    | "delivery"
    | "shopping-instructions";
  title: string;
  message: string;
  isActive: boolean;
  isPinned: boolean;
  overlayEnabled: boolean;
  overlayPosition: "top-center" | "bottom-center";
  createdAt: string;
  updatedAt: string;
  createdBy: "business-owner" | "developer";
  updatedBy: "business-owner" | "developer";
};

export type SharedLiveSessionOverlay = {
  id: string;
  sessionId: string;
  title: string;
  message: string;
  position: "top-center" | "bottom-center";
  isActive: boolean;
  isPinned: boolean;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdByRole?: "business-owner" | "developer";
  createdByIdentity?: string;
  updatedByRole?: "business-owner" | "developer" | "system";
  updatedByIdentity?: string;
};

export type SharedBusinessSettings = {
  mobileMoneyNumber: string;
  mobileMoneyAccountName: string;
  whatsAppNumber: string;
  deliveryInformation: string;
  shoppingInstructions: string;
  paymentInstructions: string;
  updatedAt: string | null;
  updatedBy: "business-owner" | "developer" | null;
};

export type SharedLiveOperationsSnapshot = {
  persistenceMode: "supabase" | "local-json";
  session: {
    sessionId: string | null;
    status: "live" | "offline";
  };
  messages: SharedLiveMessage[];
  hasOlderMessages: boolean;
  reactions: SharedLiveReaction[];
  claims: SharedLiveClaim[];
  claimStatusHistoryAvailable?: boolean;
  announcements: SharedAnnouncement[];
  sessionOverlays: SharedLiveSessionOverlay[];
  businessSettings: SharedBusinessSettings;
  sessionHistory: {
    id: string;
    videoId: string;
    startedAt: string;
    endedAt: string | null;
    startedBy: "business-owner" | "developer";
    startedByIdentity?: string;
    endedBy: "business-owner" | "developer" | null;
    endedByIdentity?: string | null;
  }[];
  auditLogs: {
    id: string;
    actorRole: "business-owner" | "developer" | "system";
    actorIdentity?: string;
    action: string;
    resourceType: string;
    resourceId: string | null;
    details: Record<string, unknown>;
    createdAt: string;
  }[];
};

type UseSharedLiveOperationsOptions = {
  token?: string | null;
  enabled?: boolean;
};

export function useSharedLiveOperations({
  token = null,
  enabled = true,
}: UseSharedLiveOperationsOptions = {}) {
  const [snapshot, setSnapshot] =
    useState<SharedLiveOperationsSnapshot | null>(null);
  const snapshotRef = useRef<SharedLiveOperationsSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const latestRead = useRef(0);
  const olderRequest = useRef(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [olderMessagesError, setOlderMessagesError] = useState<string | null>(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) {
      return;
    }
    const readId = ++latestRead.current;
    try {
      const response = await request("/api/live-room/operations", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      const nextSnapshot = parseSnapshot(await readJson(response));
      if (latestRead.current !== readId) {
        return;
      }
      const current = snapshotRef.current;
      const mergedSnapshot =
        current?.session.sessionId === nextSnapshot.session.sessionId
          ? {
              ...nextSnapshot,
              messages: mergeMessages(current.messages, nextSnapshot.messages),
            }
          : nextSnapshot;
      snapshotRef.current = mergedSnapshot;
      setSnapshot(mergedSnapshot);
      if (!current || current.session.sessionId !== nextSnapshot.session.sessionId) {
        setHasOlderMessages(nextSnapshot.hasOlderMessages);
      }
      setError(null);
    } catch (requestError) {
      if (latestRead.current !== readId) {
        return;
      }
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Shared live-room data could not be loaded.",
      );
    } finally {
      if (latestRead.current === readId) {
        setIsLoading(false);
      }
    }
  }, [enabled, token]);

  const loadOlderMessages = useCallback(async () => {
    const current = snapshotRef.current;
    const oldest = current?.messages[0];
    if (
      !enabled ||
      !current?.session.sessionId ||
      !oldest ||
      !hasOlderMessages ||
      olderRequest.current
    ) {
      return;
    }
    olderRequest.current = true;
    setIsLoadingOlderMessages(true);
    setOlderMessagesError(null);
    const query = new URLSearchParams({
      sessionId: current.session.sessionId,
      beforeCreatedAt: oldest.createdAt,
      beforeId: oldest.id,
      limit: "50",
    });
    try {
      const response = await request(`/api/live-room/messages?${query}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(readError(payload));
      }
      const page = parseMessagePage(payload);
      const latest = snapshotRef.current;
      if (latest?.session.sessionId === current.session.sessionId) {
        const mergedSnapshot = {
          ...latest,
          messages: mergeMessages(latest.messages, page.messages),
        };
        snapshotRef.current = mergedSnapshot;
        setSnapshot(mergedSnapshot);
      }
      setHasOlderMessages(page.hasMore);
    } catch (requestError) {
      setOlderMessagesError(
        requestError instanceof Error
          ? requestError.message
          : "Older comments could not be loaded.",
      );
    } finally {
      olderRequest.current = false;
      setIsLoadingOlderMessages(false);
    }
  }, [enabled, hasOlderMessages, token]);

  const mutate = useCallback(
    async <T,>(
      path: string,
      method: "POST" | "PATCH" | "PUT" | "DELETE",
      body?: unknown,
    ): Promise<T> => {
      const headers: Record<string, string> = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      const response = await request(path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(readError(payload));
      }
      await refresh();
      return payload as T;
    },
    [refresh, token],
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const timer = window.setTimeout(() => void refresh(), 0);
    const updates = new EventSource("/api/live-room/operations/events");
    updates.addEventListener("operations", () => void refresh());
    const fallbackPoll = window.setInterval(() => void refresh(), 8_000);
    return () => {
      window.clearTimeout(timer);
      updates.close();
      window.clearInterval(fallbackPoll);
    };
  }, [enabled, refresh]);

  const sendMessage = useCallback(
    (message: string, authorName?: string) =>
      mutate("/api/live-room/messages", "POST", { message, authorName }),
    [mutate],
  );
  const sendReaction = useCallback(
    (emoji: string, authorName?: string) =>
      mutate("/api/live-room/reactions", "POST", { emoji, authorName }),
    [mutate],
  );
  const removeMessage = useCallback(
    (messageId: string) =>
      mutate(`/api/live-room/messages/${messageId}`, "DELETE"),
    [mutate],
  );
  const updateClaim = useCallback(
    (claimId: string, update: Pick<SharedLiveClaim, "status" | "garmentLabel" | "notes">) =>
      mutate(`/api/live-room/claims/${claimId}`, "PATCH", update),
    [mutate],
  );
  const saveAnnouncement = useCallback(
    (announcement: Partial<SharedAnnouncement> & Pick<SharedAnnouncement, "kind" | "title" | "message">) =>
      mutate("/api/live-room/announcements", "POST", {
        id: announcement.id ?? null,
        kind: announcement.kind,
        title: announcement.title,
        message: announcement.message,
        isActive: announcement.isActive ?? true,
        isPinned: announcement.isPinned ?? false,
        overlayEnabled: announcement.overlayEnabled ?? false,
        overlayPosition: announcement.overlayPosition ?? "top-center",
      }),
    [mutate],
  );
  const saveSessionOverlay = useCallback(
    (
      overlay: Omit<SharedLiveSessionOverlay, "id" | "createdAt" | "updatedAt" | "createdByRole" | "createdByIdentity" | "updatedByRole" | "updatedByIdentity"> &
        { id?: string | null },
    ) => mutate("/api/live-room/overlays", "POST", {
      ...overlay,
      id: overlay.id ?? null,
    }),
    [mutate],
  );
  const deleteAnnouncement = useCallback(
    (announcementId: string) =>
      mutate(`/api/live-room/announcements/${announcementId}`, "DELETE"),
    [mutate],
  );
  const saveBusinessSettings = useCallback(
    (settings: Omit<SharedBusinessSettings, "updatedAt" | "updatedBy">) =>
      mutate("/api/live-room/settings", "PUT", settings),
    [mutate],
  );
  return {
    snapshot,
    isLoading,
    error,
    hasOlderMessages,
    isLoadingOlderMessages,
    olderMessagesError,
    loadOlderMessages,
    refresh,
    sendMessage,
    sendReaction,
    removeMessage,
    updateClaim,
    saveAnnouncement,
    deleteAnnouncement,
    saveSessionOverlay,
    saveBusinessSettings,
  };
}

function parseSnapshot(value: unknown): SharedLiveOperationsSnapshot {
  if (
    !isRecord(value) ||
    !isRecord(value.session) ||
    (value.persistenceMode !== "supabase" && value.persistenceMode !== "local-json") ||
    (value.session.status !== "live" && value.session.status !== "offline") ||
    !(value.session.sessionId === null || typeof value.session.sessionId === "string")
  ) {
    throw new Error("Shared live-room data returned an invalid session.");
  }
  const arrayKeys = [
    "messages",
    "reactions",
    "claims",
    "announcements",
    "sessionOverlays",
    "sessionHistory",
    "auditLogs",
  ] as const;
  if (
    arrayKeys.some((key) => !Array.isArray(value[key])) ||
    !isRecord(value.businessSettings)
    || typeof value.hasOlderMessages !== "boolean"
  ) {
    throw new Error("Shared live-room data returned an invalid snapshot.");
  }
  return value as unknown as SharedLiveOperationsSnapshot;
}

function parseMessagePage(
  value: unknown,
): { messages: SharedLiveMessage[]; hasMore: boolean } {
  if (
    !isRecord(value) ||
    !Array.isArray(value.messages) ||
    typeof value.hasMore !== "boolean"
  ) {
    throw new Error("The live-comment service returned an invalid page.");
  }
  return {
    messages: value.messages as SharedLiveMessage[],
    hasMore: value.hasMore,
  };
}

export function compareLiveMessageOrder(
  left: Pick<SharedLiveMessage, "createdAt" | "id">,
  right: Pick<SharedLiveMessage, "createdAt" | "id">,
): number {
  const timestampDifference =
    Date.parse(left.createdAt) - Date.parse(right.createdAt);
  if (Number.isFinite(timestampDifference) && timestampDifference !== 0) {
    return timestampDifference;
  }
  const fractionalDifference =
    microsecondRemainder(left.createdAt) - microsecondRemainder(right.createdAt);
  return (
    fractionalDifference ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

function microsecondRemainder(timestamp: string): number {
  const fractionalSeconds = timestamp.match(
    /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i,
  )?.[1];
  return Number((fractionalSeconds ?? "").slice(3, 6).padEnd(3, "0"));
}

function mergeMessages(
  current: SharedLiveMessage[],
  incoming: SharedLiveMessage[],
): SharedLiveMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    byId.set(message.id, message);
  }
  return [...byId.values()].sort(compareLiveMessageOrder);
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8_000);
  try {
    return await fetch(path, {
      ...init,
      credentials: "same-origin",
      signal: controller.signal,
    });
  } catch {
    throw new Error("The shared live-room service is unavailable.");
  } finally {
    window.clearTimeout(timeout);
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    throw new Error("The shared live-room service returned an empty response.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("The shared live-room service returned an invalid response.");
  }
}

async function readApiError(response: Response): Promise<string> {
  try {
    return readError(await readJson(response));
  } catch (error) {
    return error instanceof Error ? error.message : "The request failed.";
  }
}

function readError(value: unknown): string {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : "The shared live-room action could not be completed.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
