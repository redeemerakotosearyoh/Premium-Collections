import { useCallback, useEffect, useRef, useState } from "react";
import { beginPwaUpdateDeferral } from "../pwa/pwaUpdateDeferral.js";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import {
  createBackoffPoller,
  getBackoffDelayMs,
  isRetryableHttpStatus,
  parseRetryAfterMs,
} from "../../shared/retryPolicy.js";
import { refreshOnForeground } from "../../shared/refreshOnForeground.js";
import { createCoalescedTaskScheduler } from "../../shared/coalescedTaskScheduler.js";
import { markOwnLikeActivityEvents } from "./sharedLiveActivity.ts";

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

export type SharedLiveActivityEvent = {
  id: string;
  sessionId: string;
  type: "like" | "join";
  displayName: string;
  createdAt: string;
  requestId?: string;
  isOwn?: boolean;
};

export type SharedLiveClaim = {
  id: string;
  messageId: string | null;
  sessionId: string;
  customerId: string | null;
  tiktokName: string;
  status: "new" | "noted" | "labelled" | "completed" | "cancelled";
  garmentLabel: string;
  size: string;
  colour: string;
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
  position:
    | "top-left"
    | "top-center"
    | "top-right"
    | "center-left"
    | "center"
    | "center-right"
    | "bottom-left"
    | "bottom-center"
    | "bottom-right";
  textSize: number;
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

export type SharedCustomerModeration = {
  sessionId: string;
  customerId: string;
  customerName: string;
  isMuted: boolean;
  mutedUntil: string | null;
  isBlocked: boolean;
  updatedAt: string | null;
  updatedByRole: "business-owner" | "developer" | null;
  updatedByIdentity: string | null;
};

export type ViewerModeration = {
  isMuted: boolean;
  isBlocked: boolean;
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
  activityEvents: SharedLiveActivityEvent[];
  likeCount: number | null;
  likeAggregationAvailable: boolean;
  roseCount: number | null;
  viewerCount: number | null;
  followerCount: number | null;
  viewers: SharedLiveViewer[];
  claims: SharedLiveClaim[];
  claimStatusHistoryAvailable?: boolean;
  announcements: SharedAnnouncement[];
  sessionOverlays: SharedLiveSessionOverlay[];
  customerModeration: SharedCustomerModeration[];
  viewerModeration: ViewerModeration | null;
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

export type SharedLiveViewer = {
  rank: number;
  actorRole: "customer" | "business-owner" | "developer";
  displayName: string;
  likeCount: number;
  joinedAt: string;
  lastSeenAt: string;
  customerId?: string;
};

type UseSharedLiveOperationsOptions = {
  token?: string | null;
  enabled?: boolean;
};
type LiveOperationsRefreshResult = {
  success: boolean;
  retryable: boolean;
  retryAfterMs?: number | null;
};

export function useSharedLiveOperations({
  token = null,
  enabled = true,
}: UseSharedLiveOperationsOptions = {}) {
  const [snapshot, setSnapshot] =
    useState<SharedLiveOperationsSnapshot | null>(null);
  const snapshotRef = useRef<SharedLiveOperationsSnapshot | null>(null);
  const pendingReactionCounts = useRef<
    Record<string, Partial<Record<"❤️" | "🌹", number>>>
  >({});
  const pendingLikeBatches = useRef<Array<{
    requestId: string;
    sessionId: string;
    count: number;
  }>>([]);
  const ownLikeRequestIds = useRef(new Set<string>());
  const likeRetryAttempts = useRef<Record<string, number>>({});
  const likeFlushInFlight = useRef(false);
  const likeInFlightRequestId = useRef<string | null>(null);
  const likeFlushTimer = useRef<number | null>(null);
  const flushLikeBatchRef = useRef<(() => Promise<void>) | null>(null);
  const [pendingLikeCount, setPendingLikeCount] = useState(0);
  const [isLoading, setIsLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const latestRead = useRef(0);
  const olderRequest = useRef(false);
  const olderHistoryLoaded = useRef(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [olderMessagesError, setOlderMessagesError] = useState<string | null>(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const refreshPromiseRef =
    useRef<Promise<LiveOperationsRefreshResult> | null>(null);

  const performRefreshWithOutcome = useCallback(async (): Promise<LiveOperationsRefreshResult> => {
    if (!enabled) {
      return { success: true, retryable: true } as const;
    }
    const readId = ++latestRead.current;
    let status: number | null = null;
    let retryAfterMs: number | null = null;
    try {
      const response = await request("/api/live-room/operations", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      status = response.status;
      retryAfterMs = parseRetryAfterMs(
        response.headers.get("Retry-After"),
      );
      if (!response.ok) {
        throw new Error(await readApiError(response));
      }
      const parsedSnapshot = parseSnapshot(await readJson(response));
      if (latestRead.current !== readId) {
        return { success: true, retryable: true } as const;
      }
      const current = snapshotRef.current;
      const sessionChanged =
        !current ||
        current.session.sessionId !== parsedSnapshot.session.sessionId;
      if (sessionChanged) {
        ownLikeRequestIds.current.clear();
      }
      const nextSnapshot = {
        ...parsedSnapshot,
        activityEvents: markOwnLikeActivityEvents(
          parsedSnapshot.activityEvents,
          ownLikeRequestIds.current,
        ),
      };
      pendingLikeBatches.current = pendingLikeBatches.current.filter(
        (batch) =>
          batch.sessionId === nextSnapshot.session.sessionId &&
          !nextSnapshot.activityEvents.some(
            (event) => event.requestId === batch.requestId,
          ),
      );
      const activeLikeRequestIds = new Set(
        pendingLikeBatches.current.map((batch) => batch.requestId),
      );
      for (const requestId of Object.keys(likeRetryAttempts.current)) {
        if (!activeLikeRequestIds.has(requestId)) {
          delete likeRetryAttempts.current[requestId];
        }
      }
      setPendingLikeCount(
        pendingLikeBatches.current.reduce(
          (total, batch) =>
            batch.sessionId === nextSnapshot.session.sessionId
              ? total + batch.count
              : total,
          0,
        ),
      );
      const mergedSnapshot =
        !sessionChanged && current
          ? {
              ...nextSnapshot,
              messages: mergeMessages(
                current.messages.filter(
                  (message) =>
                    message.sessionId === nextSnapshot.session.sessionId,
                ),
                nextSnapshot.messages,
                nextSnapshot.session.sessionId,
              ),
            }
          : {
              ...nextSnapshot,
              messages: nextSnapshot.messages.filter(
                (message) =>
                  message.sessionId === nextSnapshot.session.sessionId,
              ),
            };
      const pendingForSession =
        pendingReactionCounts.current[nextSnapshot.session.sessionId ?? ""] ??
        {};
      mergedSnapshot.roseCount =
        (mergedSnapshot.roseCount ?? 0) + (pendingForSession["🌹"] ?? 0);
      snapshotRef.current = mergedSnapshot;
      setSnapshot(mergedSnapshot);
      if (sessionChanged) {
        olderHistoryLoaded.current = false;
        setHasOlderMessages(nextSnapshot.hasOlderMessages);
      } else if (!olderHistoryLoaded.current) {
        setHasOlderMessages(nextSnapshot.hasOlderMessages);
      }
      setError(null);
      return { success: true, retryable: true } as const;
    } catch (requestError) {
      if (latestRead.current !== readId) {
        return { success: true, retryable: true } as const;
      }
      setError(
        normalizeUserFacingError(
          requestError,
          "Shared live-room data could not be loaded.",
        ),
      );
      return {
        success: false,
        retryable: isRetryableHttpStatus(status),
        retryAfterMs,
      } as const;
    } finally {
      if (latestRead.current === readId) {
        setIsLoading(false);
      }
    }
  }, [enabled, token]);
  const refreshWithOutcome = useCallback(async (): Promise<LiveOperationsRefreshResult> => {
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
    await refreshWithOutcome();
  }, [refreshWithOutcome]);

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
        throw new Error(readError(payload, response.status));
      }
      const page = parseMessagePage(payload);
      const latest = snapshotRef.current;
      if (latest?.session.sessionId === current.session.sessionId) {
        const mergedSnapshot = {
          ...latest,
          messages: mergeMessages(
            latest.messages.filter(
              (message) =>
                message.sessionId === latest.session.sessionId,
            ),
            page.messages,
            latest.session.sessionId,
          ),
        };
        snapshotRef.current = mergedSnapshot;
        setSnapshot(mergedSnapshot);
        olderHistoryLoaded.current = true;
        setHasOlderMessages(page.hasMore);
      }
    } catch (requestError) {
      setOlderMessagesError(
        normalizeUserFacingError(
          requestError,
          "Older comments could not be loaded.",
        ),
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
      const releaseUpdateDeferral = beginPwaUpdateDeferral("live-operation");
      try {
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
          throw new Error(readError(payload, response.status));
        }
        return payload as T;
      } finally {
        releaseUpdateDeferral();
      }
    },
    [token],
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    void refreshWithOutcome();
    const scheduler = createCoalescedTaskScheduler(() => refresh());
    let receivedInitialUpdate = false;
    let fallbackPollTerminal = false;
    const fallbackPoll = createBackoffPoller(refreshWithOutcome, {
      baseDelayMs: 2_000,
      maxDelayMs: 15_000,
      onTerminal: () => {
        fallbackPollTerminal = true;
      },
      onError: (pollError) => {
        setError(
          normalizeUserFacingError(
            pollError,
            "Shared live-room data could not be loaded.",
          ),
        );
      },
    });
    const updates = new EventSource("/api/live-room/operations/events");
    updates.addEventListener("operations", () => {
      receivedInitialUpdate = true;
      fallbackPollTerminal = false;
      fallbackPoll.stop();
      scheduler.schedule();
    });
    updates.onerror = () => {
      if (!receivedInitialUpdate) {
        receivedInitialUpdate = true;
      }
      if (!fallbackPollTerminal) {
        fallbackPoll.start();
      }
    };
    const stopForegroundRefresh = refreshOnForeground(refreshWithOutcome);

    return () => {
      scheduler.dispose();
      updates.close();
      fallbackPoll.stop();
      stopForegroundRefresh();
    };
  }, [enabled, refresh, refreshWithOutcome]);

  const sendMessage = useCallback(
    (
      message: string,
      authorName?: string,
      requestId: string = crypto.randomUUID(),
    ) =>
      mutate("/api/live-room/messages", "POST", {
        message,
        authorName,
        requestId,
      }),
    [mutate],
  );
  const flushLikeBatch = useCallback(async () => {
    const batch = pendingLikeBatches.current[0];
    if (!batch || likeFlushInFlight.current) {
      return;
    }
    likeFlushInFlight.current = true;
    likeInFlightRequestId.current = batch.requestId;
    const releaseUpdateDeferral = beginPwaUpdateDeferral("live-like");
    let retryAfterMs: number | null = null;
    let retryable = true;
    try {
      const response = await request("/api/live-room/likes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          sessionId: batch.sessionId,
          requestId: batch.requestId,
          count: batch.count,
        }),
      });
      retryAfterMs = parseRetryAfterMs(
        response.headers.get("Retry-After"),
      );
      retryable = isRetryableHttpStatus(response.status);
      const payload = await readJson(response);
      if (!response.ok) {
        throw new Error(readError(payload, response.status));
      }
      const result = parseLiveLikeResult(
        payload,
        batch.sessionId,
        batch.requestId,
      );
      const latest = snapshotRef.current;
      if (latest?.session.sessionId === batch.sessionId) {
        const updated = {
          ...latest,
          likeCount: Math.max(latest.likeCount ?? 0, result.likeCount),
          activityEvents: mergeActivityEvents(
            latest.activityEvents,
            { ...result.activityEvent, isOwn: true },
          ),
        };
        snapshotRef.current = updated;
        setSnapshot(updated);
      }
      pendingLikeBatches.current = pendingLikeBatches.current.filter(
        (pending) => pending.requestId !== batch.requestId,
      );
      delete likeRetryAttempts.current[batch.requestId];
      setPendingLikeCount(
        pendingLikeBatches.current.reduce(
          (total, pending) =>
            pending.sessionId === snapshotRef.current?.session.sessionId
              ? total + pending.count
              : total,
          0,
        ),
      );
    } catch (requestError) {
      const latest = snapshotRef.current;
      if (latest?.session.sessionId === batch.sessionId) {
        setError(
          normalizeUserFacingError(
            requestError,
            "Your likes could not be sent yet. Please wait while we retry.",
          ),
        );
        if (!retryable) {
          pendingLikeBatches.current = pendingLikeBatches.current.filter(
            (pending) => pending.requestId !== batch.requestId,
          );
          delete likeRetryAttempts.current[batch.requestId];
        }
        setPendingLikeCount(
          pendingLikeBatches.current
            .filter((pending) => pending.sessionId === batch.sessionId)
            .reduce((total, pending) => total + pending.count, 0),
        );
        if (
          retryable &&
          pendingLikeBatches.current.some(
            (pending) => pending.requestId === batch.requestId,
          ) &&
          likeFlushTimer.current === null
        ) {
          const attempt =
            (likeRetryAttempts.current[batch.requestId] ?? 0) + 1;
          likeRetryAttempts.current[batch.requestId] = attempt;
          likeFlushTimer.current = window.setTimeout(() => {
            likeFlushTimer.current = null;
            void flushLikeBatchRef.current?.();
          }, getBackoffDelayMs(attempt, { retryAfterMs }));
        }
      } else {
        pendingLikeBatches.current = pendingLikeBatches.current.filter(
          (pending) => pending.sessionId === latest?.session.sessionId,
        );
        delete likeRetryAttempts.current[batch.requestId];
        setPendingLikeCount(
          pendingLikeBatches.current.reduce(
            (total, pending) =>
              pending.sessionId === latest?.session.sessionId
                ? total + pending.count
                : total,
            0,
          ),
        );
      }
    } finally {
      likeFlushInFlight.current = false;
      likeInFlightRequestId.current = null;
      releaseUpdateDeferral();
      if (
        pendingLikeBatches.current.length > 0 &&
        likeFlushTimer.current === null
      ) {
        likeFlushTimer.current = window.setTimeout(() => {
          likeFlushTimer.current = null;
          void flushLikeBatchRef.current?.();
        }, 500);
      }
    }
  }, [token]);
  useEffect(() => {
    flushLikeBatchRef.current = flushLikeBatch;
  }, [flushLikeBatch]);
  const sendLike = useCallback(async () => {
    const current = snapshotRef.current;
    const sessionId =
      current?.session.status === "live"
        ? current.session.sessionId
        : null;
    if (!sessionId) {
      throw new Error("Premium Collections is currently offline.");
    }

    const lastPendingBatch =
      pendingLikeBatches.current[pendingLikeBatches.current.length - 1];
    if (
      lastPendingBatch &&
      lastPendingBatch.sessionId === sessionId &&
      lastPendingBatch.requestId !== likeInFlightRequestId.current &&
      lastPendingBatch.count < 50
    ) {
      lastPendingBatch.count += 1;
      ownLikeRequestIds.current.add(lastPendingBatch.requestId);
    } else {
      const requestId = crypto.randomUUID();
      pendingLikeBatches.current.push({
        requestId,
        sessionId,
        count: 1,
      });
      ownLikeRequestIds.current.add(requestId);
    }
    while (ownLikeRequestIds.current.size > 500) {
      const oldest = ownLikeRequestIds.current.values().next().value;
      if (oldest === undefined) break;
      ownLikeRequestIds.current.delete(oldest);
    }

    setPendingLikeCount(
      pendingLikeBatches.current
        .filter((batch) => batch.sessionId === sessionId)
        .reduce((total, batch) => total + batch.count, 0),
    );

    if (likeFlushTimer.current !== null) {
      window.clearTimeout(likeFlushTimer.current);
    }
    likeFlushTimer.current = window.setTimeout(() => {
      likeFlushTimer.current = null;
      void flushLikeBatchRef.current?.();
    }, 500);
  }, []);
  const sendReaction = useCallback(
    async (emoji: string, authorName?: string) => {
      const releaseUpdateDeferral = beginPwaUpdateDeferral("live-reaction");
      const reactionSessionId =
        snapshotRef.current?.session.sessionId ?? null;
      if (emoji === "🌹") {
        const current = snapshotRef.current;
        if (reactionSessionId) {
          const currentPending =
            pendingReactionCounts.current[reactionSessionId] ?? {};
          pendingReactionCounts.current[reactionSessionId] = {
            ...currentPending,
            [emoji]: (currentPending[emoji] ?? 0) + 1,
          };
        }
        if (current) {
          const optimistic = {
            ...current,
            roseCount: (current.roseCount ?? 0) + 1,
          };
          snapshotRef.current = optimistic;
          setSnapshot(optimistic);
        }
      }

      const finishPending = () => {
        if (emoji === "🌹") {
          const pendingForSession = reactionSessionId
            ? pendingReactionCounts.current[reactionSessionId]
            : undefined;
          if (pendingForSession) {
            const nextPendingCount = Math.max(
              0,
              (pendingForSession[emoji] ?? 1) - 1,
            );
            if (
              reactionSessionId &&
              nextPendingCount === 0
            ) {
              delete pendingReactionCounts.current[reactionSessionId];
            } else if (reactionSessionId) {
              pendingReactionCounts.current[reactionSessionId] = {
                ...pendingForSession,
                [emoji]: nextPendingCount,
              };
            }
          }
        }
      };
      try {
        const response = await request("/api/live-room/reactions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ emoji, authorName }),
        });
        const payload = await readJson(response);
        if (!response.ok) {
          throw new Error(readError(payload, response.status));
        }
        finishPending();
        return payload;
      } catch (error) {
        finishPending();
        await refresh();
        throw error;
      } finally {
        releaseUpdateDeferral();
      }
    },
    [refresh, token],
  );
  const removeMessage = useCallback(
    (messageId: string) =>
      mutate(`/api/live-room/messages/${messageId}`, "DELETE"),
    [mutate],
  );
  const updateClaim = useCallback(
    (
      claimId: string,
      update: Pick<
        SharedLiveClaim,
        "status" | "garmentLabel" | "size" | "colour" | "notes"
      >,
    ) =>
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
  const setPinnedText = useCallback(
    (
      message: string | null,
      position: SharedLiveSessionOverlay["position"] = "top-center",
      textSize = 20,
    ) =>
      mutate("/api/live-room/pinned-text", "POST", {
        message,
        position,
        textSize,
      }),
    [mutate],
  );
  const setCustomerModeration = useCallback(
    (
      customerId: string,
      customerName: string,
      action: "mute" | "block",
      enabled: boolean,
      muteDurationMinutes: number | null = null,
    ) =>
      mutate("/api/live-room/customer-moderation", "POST", {
        customerId,
        customerName,
        action,
        enabled,
        muteDurationMinutes,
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
    likeCount:
      snapshot?.likeCount === null || !snapshot
        ? null
        : snapshot.likeCount + pendingLikeCount,
    isLoading,
    error,
    hasOlderMessages,
    isLoadingOlderMessages,
    olderMessagesError,
    loadOlderMessages,
    refresh,
    sendMessage,
    sendLike,
    sendReaction,
    removeMessage,
    updateClaim,
    saveAnnouncement,
    deleteAnnouncement,
    saveSessionOverlay,
    setPinnedText,
    setCustomerModeration,
    saveBusinessSettings,
  };
}

function parseSnapshot(value: unknown): SharedLiveOperationsSnapshot {
  if (
    !isRecord(value) ||
    !isRecord(value.session) ||
    (value.persistenceMode !== "supabase" && value.persistenceMode !== "local-json") ||
    (value.session.status !== "live" && value.session.status !== "offline") ||
    !(value.session.sessionId === null || typeof value.session.sessionId === "string") ||
    !(
      value.viewerModeration === null ||
      (isRecord(value.viewerModeration) &&
        typeof value.viewerModeration.isMuted === "boolean" &&
        typeof value.viewerModeration.isBlocked === "boolean")
    ) ||
    (value.likeCount !== undefined &&
      value.likeCount !== null &&
      (typeof value.likeCount !== "number" ||
        !Number.isSafeInteger(value.likeCount) ||
        value.likeCount < 0))
    || (value.likeAggregationAvailable !== undefined &&
      typeof value.likeAggregationAvailable !== "boolean")
    || (value.roseCount !== undefined &&
      value.roseCount !== null &&
      (typeof value.roseCount !== "number" ||
        !Number.isSafeInteger(value.roseCount) ||
        value.roseCount < 0))
    || (value.viewerCount !== undefined &&
      value.viewerCount !== null &&
      (typeof value.viewerCount !== "number" ||
        !Number.isSafeInteger(value.viewerCount) ||
        value.viewerCount < 0))
    || (value.followerCount !== undefined &&
      value.followerCount !== null &&
      (typeof value.followerCount !== "number" ||
        !Number.isSafeInteger(value.followerCount) ||
        value.followerCount < 0))
  ) {
    throw new Error("Shared live-room data returned an invalid session.");
  }
  const arrayKeys = [
    "messages",
    "reactions",
    "claims",
    "announcements",
    "sessionOverlays",
    "customerModeration",
    "sessionHistory",
    "auditLogs",
    "viewers",
  ] as const;
  if (
    arrayKeys.some((key) => !Array.isArray(value[key])) ||
    (value.activityEvents !== undefined &&
      !Array.isArray(value.activityEvents)) ||
    !isRecord(value.businessSettings)
    || typeof value.hasOlderMessages !== "boolean"
  ) {
    throw new Error("Shared live-room data returned an invalid snapshot.");
  }
  return {
    ...value,
    activityEvents: ((value.activityEvents as unknown[] | undefined) ?? []).map(
      parseLiveActivityEvent,
    ),
    likeCount: value.likeCount ?? null,
    likeAggregationAvailable: value.likeAggregationAvailable !== false,
    roseCount: value.roseCount ?? null,
    viewerCount: value.viewerCount ?? null,
    followerCount: value.followerCount ?? null,
    viewers: (value.viewers as unknown[]).map(parseLiveViewer),
  } as unknown as SharedLiveOperationsSnapshot;
}

function parseLiveActivityEvent(value: unknown): SharedLiveActivityEvent {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.id,
    ) ||
    typeof value.sessionId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.sessionId,
    ) ||
    (value.type !== "like" && value.type !== "join") ||
    typeof value.displayName !== "string" ||
    value.displayName.trim().length < 1 ||
    value.displayName.length > 80 ||
    typeof value.createdAt !== "string" ||
    Number.isNaN(Date.parse(value.createdAt)) ||
    (value.requestId !== undefined &&
      (typeof value.requestId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          value.requestId,
        ))) ||
    (value.type === "like" && typeof value.requestId !== "string")
  ) {
    throw new Error("Shared live-room activity data is invalid.");
  }
  return {
    id: value.id,
    sessionId: value.sessionId,
    type: value.type,
    displayName: value.displayName.trim(),
    createdAt: value.createdAt,
    ...(typeof value.requestId === "string"
      ? { requestId: value.requestId }
      : {}),
  };
}

function parseLiveLikeResult(
  value: unknown,
  sessionId: string,
  requestId: string,
): { likeCount: number; activityEvent: SharedLiveActivityEvent } {
  if (
    !isRecord(value) ||
    typeof value.likeCount !== "number" ||
    !Number.isSafeInteger(value.likeCount) ||
    value.likeCount < 1
  ) {
    throw new Error("The live-like service returned an invalid response.");
  }
  const activityEvent = parseLiveActivityEvent(value.activityEvent);
  if (
    activityEvent.type !== "like" ||
    activityEvent.sessionId !== sessionId ||
    activityEvent.requestId !== requestId
  ) {
    throw new Error("The live-like service returned an invalid activity event.");
  }
  return { likeCount: value.likeCount, activityEvent };
}

function mergeActivityEvents(
  current: SharedLiveActivityEvent[],
  activityEvent: SharedLiveActivityEvent,
) {
  const events = new Map(current.map((event) => [event.id, event]));
  events.set(activityEvent.id, activityEvent);
  return [...events.values()].slice(-100);
}

function parseLiveViewer(value: unknown): SharedLiveViewer {
  if (
    !isRecord(value) ||
    typeof value.rank !== "number" ||
    !Number.isSafeInteger(value.rank) ||
    value.rank < 1 ||
    (value.actorRole !== undefined &&
      value.actorRole !== "customer" &&
      value.actorRole !== "business-owner" &&
      value.actorRole !== "developer") ||
    typeof value.displayName !== "string" ||
    value.displayName.trim().length < 1 ||
    value.displayName.length > 80 ||
    (value.likeCount !== undefined &&
      (typeof value.likeCount !== "number" ||
        !Number.isSafeInteger(value.likeCount) ||
        value.likeCount < 0)) ||
    typeof value.joinedAt !== "string" ||
    typeof value.lastSeenAt !== "string" ||
    Number.isNaN(Date.parse(value.joinedAt)) ||
    Number.isNaN(Date.parse(value.lastSeenAt)) ||
    (value.customerId !== undefined &&
      (typeof value.customerId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          value.customerId,
        )))
  ) {
    throw new Error("Shared live-room viewer data is invalid.");
  }
  return {
    rank: value.rank,
    actorRole:
      value.actorRole === "business-owner" || value.actorRole === "developer"
        ? value.actorRole
        : "customer",
    displayName: value.displayName.trim(),
    likeCount:
      typeof value.likeCount === "number" ? value.likeCount : 0,
    joinedAt: value.joinedAt,
    lastSeenAt: value.lastSeenAt,
    ...(typeof value.customerId === "string"
      ? { customerId: value.customerId }
      : {}),
  };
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
  sessionId: string | null,
): SharedLiveMessage[] {
  if (!sessionId) return [];
  const byId = new Map(
    current
      .filter((message) => message.sessionId === sessionId)
      .map((message) => [message.id, message]),
  );
  for (const message of incoming) {
    if (message.sessionId === sessionId) {
      byId.set(message.id, message);
    }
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
    return readError(await readJson(response), response.status);
  } catch (error) {
    return normalizeUserFacingError(error, "The request could not be completed.");
  }
}

function readError(value: unknown, status: number): string {
  const message = isRecord(value) && typeof value.error === "string"
    ? value.error
    : "The shared live-room action could not be completed.";
  return normalizeUserFacingError(
    { message, status },
    "The shared live-room action could not be completed.",
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
