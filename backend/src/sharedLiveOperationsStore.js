import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SupabaseRestClient,
  SupabaseRestError,
} from "./supabaseRestClient.js";
import { renameWithRetry } from "./fileStoreUtils.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const validRoles = new Set(["customer", "business-owner", "developer"]);
const adminRoles = new Set(["business-owner", "developer"]);
const liveActivityRetentionMs = 15_000;
const maxRecentLiveActivityEvents = 100;
const viewerPresenceTtlMs = 45_000;
const liveLikeRequestRetentionMs = 5 * 60_000;
const maxRecentLiveLikeRequests = 10_000;
const liveLikeSnapshotTtlMs = 1_000;
const unavailableLiveLikeSnapshotTtlMs = 5_000;
const liveLikeStorageWarningCooldownMs = 30_000;
const localFileOperationQueues = new Map();

export class LiveLikeAggregationUnavailableError extends Error {
  constructor() {
    super("Live likes are temporarily unavailable. Please try again.");
    this.name = "LiveLikeAggregationUnavailableError";
    this.status = 503;
    this.code = "LIVE_LIKES_UNAVAILABLE";
  }
}

export class SharedLiveOperationsStore {
  #client;
  #filePath;
  #liveActivityEvents = new Map();
  #viewerPresence = new Map();
  #dashboardViewerPresence = new Map();
  #viewerLikeScores = new Map();
  #viewerLikeBatches = new Map();
  #snapshotReadsInFlight = new Map();
  #liveLikeSnapshotCache = new Map();
  #liveLikeSnapshotReadsInFlight = new Map();
  #lastLiveLikeStorageWarningAt = 0;

  constructor({
    supabaseUrl,
    serviceRoleKey,
    fetchImpl,
    filePath,
  } = {}) {
    this.#client = new SupabaseRestClient({
      supabaseUrl,
      serviceRoleKey,
      fetchImpl,
    });
    this.#filePath = resolve(
      filePath ??
        resolve(currentDirectory, "../data/shared-live-operations.json"),
    );
  }


  get isConfigured() {
    return this.#client.isConfigured;
  }

  get persistenceMode() {
    return this.isConfigured ? "supabase" : "local-json";
  }

  async recordLiveLike(
    sessionId,
    requestId,
    displayName,
    count = 1,
    {
      actorRole = "customer",
      actorIdentity = displayName,
      customerId = null,
    } = {},
  ) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertUuid(requestId, "A valid live-like request ID is required.");
    assertDisplayName(displayName);
    assertValidRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (customerId !== null) {
      assertUuid(customerId, "A valid live-like customer ID is required.");
    }
    if (!Number.isSafeInteger(count) || count < 1 || count > 50) {
      throw new Error("The live-like batch count is invalid.");
    }

    const identity = actorIdentity.trim();
    if (this.isConfigured) {
      return this.#recordSupabaseLiveLike({
        sessionId,
        requestId,
        actorRole,
        actorIdentity: identity,
        customerId,
        displayName,
        count,
      });
    }

    this.#pruneLiveLikeBatches();
    const batchKey = JSON.stringify([sessionId, requestId]);
    const existing = this.#viewerLikeBatches.get(batchKey);
    if (existing) {
      if (
        existing.actorRole !== actorRole ||
        existing.actorIdentity !== identity ||
        existing.count !== count
      ) {
        throw new Error("The live-like request ID was already used.");
      }
      return {
        likeCount: getViewerLikeTotal(
          [...(this.#viewerLikeScores.get(sessionId)?.values() ?? [])],
          sessionId,
        ),
        activityEvent: existing.activityEvent,
      };
    }

    let scores = this.#viewerLikeScores.get(sessionId);
    if (!scores) {
      scores = new Map();
      this.#viewerLikeScores.set(sessionId, scores);
    }
    const currentTotal = getViewerLikeTotal([...scores.values()], sessionId);
    if (!Number.isSafeInteger(currentTotal + count)) {
      throw new Error("The live-like count exceeded the supported range.");
    }
    const scoreKey = JSON.stringify([actorRole, identity]);
    const now = new Date().toISOString();
    const score = scores.get(scoreKey);
    if (score) {
      score.displayName = displayName.trim();
      score.customerId = customerId;
      score.likeCount += count;
      score.lastLikedAt = now;
    } else {
      scores.set(scoreKey, {
        sessionId,
        actorRole,
        actorIdentity: identity,
        customerId,
        displayName: displayName.trim(),
        likeCount: count,
        lastLikedAt: now,
      });
    }

    const activityEvent = this.#appendLiveActivityEvent({
      sessionId,
      type: "like",
      displayName,
      requestId,
      id: requestId,
    });
    this.#viewerLikeBatches.set(batchKey, {
      actorRole,
      actorIdentity: identity,
      count,
      createdAt: Date.now(),
      activityEvent,
    });
    const total = getViewerLikeTotal([...scores.values()], sessionId);
    if (!Number.isSafeInteger(total)) {
      throw new Error("The live-like count exceeded the supported range.");
    }
    this.#pruneLiveLikeBatches();
    return { likeCount: total, activityEvent };
  }

  async #recordSupabaseLiveLike({
    sessionId,
    requestId,
    actorRole,
    actorIdentity,
    customerId,
    displayName,
    count,
  }) {
    let result;
    try {
      result = await this.#client.request(
        "POST",
        "rpc/record_live_room_viewer_likes",
        {
          body: {
            p_session_id: sessionId,
            p_request_id: requestId,
            p_actor_role: actorRole,
            p_actor_identity: actorIdentity,
            p_customer_id: customerId,
            p_display_name: displayName.trim(),
            p_count: count,
          },
        },
      );
    } catch (error) {
      this.#reportLiveLikeStorageFailure(error);
      throw new LiveLikeAggregationUnavailableError();
    }

    const normalized = Array.isArray(result) ? result[0] : result;
    let activityEvent;
    try {
      if (
        !normalized ||
        !Number.isSafeInteger(normalized.likeCount) ||
        normalized.likeCount < 1 ||
        !Number.isSafeInteger(normalized.actorLikeCount) ||
        normalized.actorLikeCount < 1
      ) {
        throw new Error("Supabase returned an invalid live-like result.");
      }
      activityEvent = readPersistentLiveLikeActivity(
        normalized.activityEvent,
        sessionId,
        requestId,
      );
    } catch (error) {
      this.#reportLiveLikeStorageFailure(error);
      throw new LiveLikeAggregationUnavailableError();
    }

    this.#liveLikeSnapshotCache.delete(sessionId);
    this.#cacheLiveActivityEvent(activityEvent);
    return {
      likeCount: normalized.likeCount,
      actorLikeCount: normalized.actorLikeCount,
      activityEvent,
    };
  }

  #reportLiveLikeStorageFailure(error) {
    const now = Date.now();
    if (now - this.#lastLiveLikeStorageWarningAt < liveLikeStorageWarningCooldownMs) {
      return;
    }
    this.#lastLiveLikeStorageWarningAt = now;
    const details =
      error instanceof SupabaseRestError
        ? error.getDiagnosticMetadata()
        : {
            name: error instanceof Error ? error.name : "UnknownError",
          };
    console.error("Persistent live-like aggregation is unavailable.", details);
  }

  #pruneLiveLikeBatches(now = Date.now()) {
    for (const [key, batch] of this.#viewerLikeBatches) {
      if (now - batch.createdAt >= liveLikeRequestRetentionMs) {
        this.#viewerLikeBatches.delete(key);
      }
    }
    while (this.#viewerLikeBatches.size > maxRecentLiveLikeRequests) {
      this.#viewerLikeBatches.delete(
        this.#viewerLikeBatches.keys().next().value,
      );
    }
  }

  recordViewerJoin(sessionId, displayName) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertDisplayName(displayName);
    return this.#appendLiveActivityEvent({
      sessionId,
      type: "join",
      displayName,
    });
  }

  async clearLiveActivity() {
    this.#liveActivityEvents.clear();
    this.#viewerPresence.clear();
    this.#dashboardViewerPresence.clear();
    this.#viewerLikeScores.clear();
    this.#viewerLikeBatches.clear();
    this.#liveLikeSnapshotCache.clear();
  }

  #appendLiveActivityEvent({
    sessionId,
    type,
    displayName,
    requestId,
    id = randomUUID(),
  }) {
    const event = {
      id,
      sessionId,
      type,
      displayName: displayName.trim(),
      createdAt: new Date().toISOString(),
      ...(requestId ? { requestId } : {}),
    };
    const events = this.#readLiveActivityEvents(sessionId);
    events.push(event);
    this.#liveActivityEvents.set(
      sessionId,
      events.slice(-maxRecentLiveActivityEvents),
    );
    return event;
  }

  #cacheLiveActivityEvent(event) {
    const events = this.#readLiveActivityEvents(event.sessionId);
    events.push(event);
    this.#liveActivityEvents.set(
      event.sessionId,
      events.slice(-maxRecentLiveActivityEvents),
    );
  }

  #readLiveActivityEvents(sessionId) {
    if (typeof sessionId !== "string") {
      return [];
    }
    const events = this.#liveActivityEvents.get(sessionId) ?? [];
    const activeEvents = events.filter(
      (event) => Date.now() - Date.parse(event.createdAt) < liveActivityRetentionMs,
    );
    if (activeEvents.length === 0) {
      this.#liveActivityEvents.delete(sessionId);
    } else {
      this.#liveActivityEvents.set(sessionId, activeEvents);
    }
    return activeEvents;
  }

  #getActivePresence(presenceMap, sessionId) {
    const now = Date.now();
    const active = [];
    for (const [key, presence] of presenceMap) {
      if (now - Date.parse(presence.lastSeenAt) >= viewerPresenceTtlMs) {
        presenceMap.delete(key);
      } else if (presence.sessionId === sessionId) {
        active.push(presence);
      }
    }
    return active;
  }

  #getViewerCount(sessionId) {
    return countCurrentViewers(
      this.#getActivePresence(this.#viewerPresence, sessionId),
      sessionId,
      this.#getActivePresence(this.#dashboardViewerPresence, sessionId),
    );
  }

  #hasDashboardViewer(sessionId, actorRole, actorIdentity) {
    return this.#getActivePresence(
      this.#dashboardViewerPresence,
      sessionId,
    ).some(
      (presence) =>
        presence.actorRole === actorRole &&
        presence.actorIdentity === actorIdentity,
    );
  }

  #getTemporaryViewerSnapshot(sessionId, isAdmin) {
    const presence = this.#getActivePresence(this.#viewerPresence, sessionId);
    const dashboardPresence = this.#getActivePresence(
      this.#dashboardViewerPresence,
      sessionId,
    );
    const viewerLikeScores = [
      ...(this.#viewerLikeScores.get(sessionId)?.values() ?? []),
    ];
    return {
      viewerCount: countCurrentViewers(
        presence,
        sessionId,
        dashboardPresence,
      ),
      viewers: getCurrentViewerList(
        presence,
        viewerLikeScores,
        sessionId,
        isAdmin,
        dashboardPresence,
      ),
      likeCount: getViewerLikeTotal(viewerLikeScores, sessionId),
    };
  }

  async getSnapshot(sessionId, { isAdmin = false } = {}) {
    if (this.isConfigured) {
      return this.#getCoalescedSupabaseSnapshot(sessionId, isAdmin);
    }

    const state = await this.#readState();
    const messages = state.messages.filter(
      (message) =>
        message.sessionId === sessionId &&
        (isAdmin || message.removedAt === null),
    ).sort(compareMessages);
    const reactions = state.reactions.filter(
      (reaction) => reaction.sessionId === sessionId,
    );
    const temporarySnapshot = this.#getTemporaryViewerSnapshot(
      sessionId,
      isAdmin,
    );
    return {
      persistenceMode: this.persistenceMode,
      messages: messages.slice(-100),
      hasOlderMessages: messages.length > 100,
      reactions: reactions.slice(-100),
      likeCount: temporarySnapshot.likeCount,
      likeAggregationAvailable: true,
      roseCount: reactions.filter((reaction) => reaction.emoji === "🌹").length,
      activityEvents: this.#readLiveActivityEvents(sessionId),
      viewerCount: temporarySnapshot.viewerCount,
      viewers: temporarySnapshot.viewers,
      followerCount: null,
      claims: isAdmin
        ? state.claims
            .slice(-200)
            .reverse()
            .map((claim) => ({
              ...claim,
              statusHistory: state.claimStatusHistory.filter(
                (entry) => entry.claimId === claim.id,
              ),
            }))
        : [],
      announcements: state.announcements
        .filter((announcement) => isAdmin || announcement.isActive)
        .sort(sortAnnouncements),
      customerModeration: isAdmin
        ? state.customerModeration
            .filter((record) => record.sessionId === sessionId)
            .slice()
            .reverse()
        : [],
      sessionOverlays: state.sessionOverlays
        .filter(
          (overlay) =>
            overlay.sessionId === sessionId &&
            (isAdmin ||
              (overlay.isActive &&
                overlay.isPinned &&
                (!overlay.expiresAt ||
                  Date.parse(overlay.expiresAt) > Date.now()))),
        )
        .map(readSessionOverlay)
        .sort(sortAnnouncements),
      businessSettings: state.businessSettings,
      sessionHistory: isAdmin ? state.sessionHistory.slice(-100).reverse() : [],
      auditLogs: isAdmin ? state.auditLogs.slice(-200).reverse() : [],
    };
  }

  async heartbeatViewer(sessionId, customerId, clientId, customerName) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertUuid(customerId, "A recognized customer is required.");
    assertUuid(clientId, "A valid live-room client ID is required.");
    assertDisplayName(customerName);
    const before = this.#getViewerCount(sessionId);
    const persistentResult = this.isConfigured
      ? readPresenceRpcResult(
          await this.#client.request(
            "POST",
            "rpc/heartbeat_live_room_viewer",
            {
              body: {
                p_session_id: sessionId,
                p_customer_id: customerId,
                p_client_id: clientId,
              },
            },
          ),
        )
      : null;
    const now = new Date().toISOString();
    const presenceKey = JSON.stringify([sessionId, customerId, clientId]);
    const existing = this.#viewerPresence.get(presenceKey);
    this.#viewerPresence.set(presenceKey, {
      sessionId,
      customerId,
      clientId,
      customerName: customerName.trim(),
      firstSeenAt: existing?.firstSeenAt ?? now,
      lastSeenAt: now,
    });
    return {
      changed:
        persistentResult?.changed ??
        (this.#getViewerCount(sessionId) !== before),
    };
  }

  async hasActiveViewerPresence(sessionId, customerId, clientId) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertUuid(customerId, "A recognized customer is required.");
    assertUuid(clientId, "A valid live-room client ID is required.");
    const presenceKey = JSON.stringify([sessionId, customerId, clientId]);
    const presence = this.#viewerPresence.get(presenceKey);
    if (!presence) {
      return false;
    }
    if (Date.now() - Date.parse(presence.lastSeenAt) >= viewerPresenceTtlMs) {
      this.#viewerPresence.delete(presenceKey);
      return false;
    }
    return true;
  }

  async leaveViewer(sessionId, customerId, clientId) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertUuid(customerId, "A recognized customer is required.");
    assertUuid(clientId, "A valid live-room client ID is required.");
    const before = this.#getViewerCount(sessionId);
    const persistentResult = this.isConfigured
      ? readPresenceRpcResult(
          await this.#client.request(
            "POST",
            "rpc/leave_live_room_viewer",
            {
              body: {
                p_session_id: sessionId,
                p_customer_id: customerId,
                p_client_id: clientId,
              },
            },
          ),
        )
      : null;
    this.#viewerPresence.delete(
      JSON.stringify([sessionId, customerId, clientId]),
    );
    return {
      changed:
        persistentResult?.changed ??
        (this.#getViewerCount(sessionId) !== before),
    };
  }

  async heartbeatDashboardViewer(
    sessionId,
    actorRole,
    actorIdentity,
    clientId,
    displayName,
  ) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    assertUuid(clientId, "A valid live-room client ID is required.");
    assertDisplayName(displayName);
    const identity = actorIdentity.trim();
    const before = this.#hasDashboardViewer(sessionId, actorRole, identity);
    const persistentResult = this.isConfigured
      ? readPresenceRpcResult(
          await this.#client.request(
            "POST",
            "rpc/heartbeat_live_room_dashboard_viewer",
            {
              body: {
                p_session_id: sessionId,
                p_actor_role: actorRole,
                p_actor_identity: identity,
                p_client_id: clientId,
                p_display_name: displayName.trim(),
              },
            },
          ),
        )
      : null;
    const now = new Date().toISOString();
    const presenceKey = JSON.stringify([
      sessionId,
      actorRole,
      identity,
      clientId,
    ]);
    const existing = this.#dashboardViewerPresence.get(presenceKey);
    this.#dashboardViewerPresence.set(presenceKey, {
      sessionId,
      actorRole,
      actorIdentity: identity,
      clientId,
      displayName: displayName.trim(),
      joinedAt: existing?.joinedAt ?? now,
      lastSeenAt: now,
    });
    return {
      changed:
        persistentResult?.changed ??
        (this.#hasDashboardViewer(sessionId, actorRole, identity) !== before),
    };
  }

  async leaveDashboardViewer(
    sessionId,
    actorRole,
    actorIdentity,
    clientId,
  ) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    assertUuid(clientId, "A valid live-room client ID is required.");
    const identity = actorIdentity.trim();
    const before = this.#hasDashboardViewer(sessionId, actorRole, identity);
    const persistentResult = this.isConfigured
      ? readPresenceRpcResult(
          await this.#client.request(
            "POST",
            "rpc/leave_live_room_dashboard_viewer",
            {
              body: {
                p_session_id: sessionId,
                p_actor_role: actorRole,
                p_actor_identity: identity,
                p_client_id: clientId,
              },
            },
          ),
        )
      : null;
    this.#dashboardViewerPresence.delete(
      JSON.stringify([sessionId, actorRole, identity, clientId]),
    );
    return {
      changed:
        persistentResult?.changed ??
        (this.#hasDashboardViewer(sessionId, actorRole, identity) !== before),
    };
  }

  async getMessagePage(
    sessionId,
    {
      beforeCreatedAt = null,
      beforeId = null,
      limit = 50,
      includeRemoved = false,
    } = {},
  ) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      typeof includeRemoved !== "boolean" ||
      ((beforeCreatedAt === null) !== (beforeId === null)) ||
      (beforeCreatedAt !== null &&
        (typeof beforeCreatedAt !== "string" ||
          Number.isNaN(Date.parse(beforeCreatedAt))))
    ) {
      throw new Error("The live-comment page request is invalid.");
    }
    if (beforeId !== null) {
      assertUuid(beforeId, "The live-comment cursor is invalid.");
    }

    if (this.isConfigured) {
      const requestLimit = Math.min(limit + 1, 100);
      const requestBody = {
        p_session_id: sessionId,
        p_before_created_at: beforeCreatedAt,
        p_before_id: beforeId,
        p_limit: requestLimit,
        p_include_removed: includeRemoved,
      };
      const rows = await this.#client.request("POST", "rpc/page_live_messages", {
        body: requestBody,
      });
      if (!Array.isArray(rows)) {
        throw new Error("Supabase returned an invalid live-comment page.");
      }
      const messages = rows.map(readDbMessage);
      let hasMore = messages.length > limit;
      if (limit === 100 && messages.length === 100) {
        const olderRows = await this.#client.request(
          "POST",
          "rpc/page_live_messages",
          {
            body: {
              ...requestBody,
              p_before_created_at: messages[0].createdAt,
              p_before_id: messages[0].id,
              p_limit: 1,
            },
          },
        );
        if (!Array.isArray(olderRows)) {
          throw new Error("Supabase returned an invalid live-comment cursor probe.");
        }
        hasMore = olderRows.length > 0;
      }
      return {
        messages: messages.slice(0, limit),
        hasMore,
      };
    }

    const state = await this.#readState();
    const eligible = state.messages
      .filter(
        (message) =>
          message.sessionId === sessionId &&
          (includeRemoved || message.removedAt === null) &&
          (!beforeCreatedAt ||
            compareMessageCursor(message, beforeCreatedAt, beforeId) < 0),
      )
      .sort(compareMessages);
    const hasMore = eligible.length > limit;
    return {
      messages: eligible.slice(-limit),
      hasMore,
    };
  }

  async hasMessageRequest(sessionId, customerId, requestId) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertUuid(customerId, "A recognized customer is required.");
    assertUuid(requestId, "A valid comment request ID is required.");
    if (this.isConfigured) {
      const rows = await this.#client.request("GET", "live_messages", {
        query: {
          session_id: `eq.${sessionId}`,
          customer_id: `eq.${customerId}`,
          client_request_id: `eq.${requestId}`,
          select: "id",
          limit: "1",
        },
      });
      if (!Array.isArray(rows)) {
        throw new Error("Supabase returned an invalid comment request lookup.");
      }
      return rows.length > 0;
    }

    const state = await this.#readState();
    return state.messageRequests.some(
      (entry) =>
        entry.sessionId === sessionId &&
        entry.customerId === customerId &&
        entry.requestId === requestId,
    );
  }

  async createMessage(message) {
    assertValidRole(message.actorRole);
    if (message.actorRole !== "customer") {
      assertActorIdentity(message.actorIdentity);
    }
    const requestKey = getMessageRequestKey(message);
    if (this.isConfigured) {
      const result = await this.#client.request("POST", "rpc/create_live_message", {
        body: {
          p_session_id: message.sessionId,
          p_customer_id: message.customerId,
          p_author_name: message.authorName,
          p_actor_role: message.actorRole,
          p_actor_identity: message.actorIdentity,
          p_message: message.message,
          p_request_id: message.requestId ?? null,
        },
      });
      const created = {
        message: readMessage(result?.message),
        claim: result?.claim ? readClaim(result.claim) : null,
      };
      return created;
    }

    const createdResult = await this.#mutate((state) => {
      if (requestKey) {
        const requestRecord = state.messageRequests.find(
          (entry) =>
            entry.sessionId === message.sessionId &&
            entry.customerId === message.customerId &&
            entry.requestId === message.requestId,
        );
        if (requestRecord) {
          const previousMessage = state.messages.find(
            (entry) => entry.id === requestRecord.messageId,
          );
          if (previousMessage) {
            return {
              message: previousMessage,
              claim:
                state.claims.find(
                  (entry) => entry.messageId === previousMessage.id,
                ) ?? null,
            };
          }
        }
      }

      const created = {
        id: randomUUID(),
        sessionId: message.sessionId,
        customerId: message.customerId,
        authorName: message.authorName,
        actorRole: message.actorRole,
        message: message.message,
        createdAt: new Date().toISOString(),
        removedAt: null,
        removedBy: null,
      };
      state.messages.push(created);
      if (requestKey) {
        state.messageRequests.push({
          sessionId: message.sessionId,
          customerId: message.customerId,
          requestId: message.requestId,
          messageId: created.id,
        });
        state.messageRequests = state.messageRequests.slice(-5000);
      }
      if (message.actorRole !== "customer") {
        addAudit(
          state,
          message.actorRole,
          message.actorIdentity,
          "live-message.sent",
          "live-message",
          created.id,
        );
      }
      let claim = null;
      if (message.actorRole === "customer" && message.message.trim().toUpperCase() === "W") {
        claim = {
          id: randomUUID(),
          messageId: created.id,
          sessionId: message.sessionId,
          customerId: message.customerId,
          tiktokName: message.authorName,
          status: "new",
          garmentLabel: "",
          size: "",
          colour: "",
          notes: "",
          createdAt: created.createdAt,
          updatedAt: created.createdAt,
          updatedBy: "customer",
        };
        state.claims.push(claim);
        state.claimStatusHistory.push(
          createClaimStatusHistory(
            claim,
            null,
            claim.status,
            "customer",
            message.authorName,
          ),
        );
      }
      return { message: created, claim };
    });
    return createdResult;
  }

  async createReaction(reaction) {
    assertValidRole(reaction.actorRole);
    if (reaction.actorRole !== "customer") {
      assertActorIdentity(reaction.actorIdentity);
    }
    if (this.isConfigured) {
      const result = await this.#client.request(
        "POST",
        "rpc/create_live_reaction",
        {
          body: {
            p_session_id: reaction.sessionId,
            p_customer_id: reaction.customerId,
            p_author_name: reaction.authorName,
            p_actor_role: reaction.actorRole,
            p_actor_identity: reaction.actorIdentity,
            p_emoji: reaction.emoji,
          },
        },
      );
      return readReaction(result);
    }

    return this.#mutate((state) => {
      const created = {
        id: randomUUID(),
        sessionId: reaction.sessionId,
        customerId: reaction.customerId,
        authorName: reaction.authorName,
        actorRole: reaction.actorRole,
        emoji: reaction.emoji,
        createdAt: new Date().toISOString(),
      };
      state.reactions.push(created);
      if (reaction.actorRole !== "customer") {
        addAudit(
          state,
          reaction.actorRole,
          reaction.actorIdentity,
          "live-reaction.sent",
          "live-reaction",
          created.id,
        );
      }
      return created;
    });
  }

  async removeMessage(messageId, actorRole, actorIdentity) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (this.isConfigured) {
      return this.#client.request("POST", "rpc/remove_live_message", {
        body: {
          p_message_id: messageId,
          p_actor_role: actorRole,
          p_actor_identity: actorIdentity,
        },
      });
    }
    return this.#mutate((state) => {
      const message = state.messages.find(
        (item) => item.id === messageId && item.removedAt === null,
      );
      if (!message) {
        throw new Error("The live comment is unavailable or already removed.");
      }
      message.removedAt = new Date().toISOString();
      message.removedBy = actorRole;
      addAudit(
        state,
        actorRole,
        actorIdentity,
        "live-message.removed",
        "live-message",
        messageId,
      );
      return { id: message.id, removedAt: message.removedAt, removedBy: actorRole };
    });
  }

  async clearSessionComments(sessionId, actorRole, actorIdentity) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    assertUuid(sessionId, "A valid live-session ID is required.");
    if (this.isConfigured) {
      throw new Error(
        "Session comments are cleared by the database when a live session ends.",
      );
    }

    return this.#mutate((state) => {
      const timestamp = new Date().toISOString();
      let clearedMessages = 0;
      for (const message of state.messages) {
        if (message.sessionId === sessionId && message.removedAt === null) {
          message.removedAt = timestamp;
          message.removedBy = actorRole;
          clearedMessages += 1;
        }
      }
      if (clearedMessages > 0) {
        addAudit(
          state,
          actorRole,
          actorIdentity,
          "live-session.comments-cleared",
          "live-session",
          sessionId,
          { clearedMessages },
        );
      }
      return { sessionId, clearedMessages };
    });
  }

  async updateClaim(claimId, update) {
    assertAdminRole(update.actorRole);
    assertActorIdentity(update.actorIdentity);
    if (this.isConfigured) {
      const result = await this.#client.request("POST", "rpc/update_live_claim", {
        body: {
          p_claim_id: claimId,
          p_status: update.status,
          p_garment_label: update.garmentLabel,
          p_size: update.size ?? null,
          p_colour: update.colour ?? null,
          p_notes: update.notes,
          p_actor_role: update.actorRole,
          p_actor_identity: update.actorIdentity,
        },
      });
      return readClaim(result);
    }
    return this.#mutate((state) => {
      const claim = state.claims.find((item) => item.id === claimId);
      if (!claim) {
        throw new Error("The garment claim could not be found.");
      }
      const previousStatus = claim.status;
      Object.assign(claim, {
        status: update.status,
        garmentLabel: update.garmentLabel,
        notes: update.notes,
        updatedAt: new Date().toISOString(),
        updatedBy: update.actorRole,
      });
      if (update.size !== undefined && update.size !== null) {
        claim.size = update.size;
      }
      if (update.colour !== undefined && update.colour !== null) {
        claim.colour = update.colour;
      }
      if (claim.status !== previousStatus) {
        state.claimStatusHistory.push(
          createClaimStatusHistory(
            claim,
            previousStatus,
            claim.status,
            update.actorRole,
            update.actorIdentity,
          ),
        );
      }
      addAudit(
        state,
        update.actorRole,
        update.actorIdentity,
        "live-claim.updated",
        "live-claim",
        claimId,
        { status: claim.status },
      );
      return claim;
    });
  }

  async saveAnnouncement(announcement, actorRole, actorIdentity) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (this.isConfigured) {
      const result = await this.#client.request(
        "POST",
        "rpc/save_business_announcement",
        {
          body: {
            p_announcement_id: announcement.id,
            p_kind: announcement.kind,
            p_title: announcement.title,
            p_message: announcement.message,
            p_is_active: announcement.isActive,
            p_is_pinned: announcement.isPinned,
            p_overlay_enabled: announcement.overlayEnabled,
            p_overlay_position: announcement.overlayPosition,
            p_actor_role: actorRole,
            p_actor_identity: actorIdentity,
          },
        },
      );
      return readAnnouncement(result);
    }
    return this.#mutate((state) => {
      const now = new Date().toISOString();
      const existing = announcement.id
        ? state.announcements.find((item) => item.id === announcement.id)
        : null;
      if (announcement.id && !existing) {
        throw new Error("The announcement could not be found.");
      }
      const saved = existing
        ? Object.assign(existing, {
            ...announcement,
            updatedAt: now,
            updatedBy: actorRole,
          })
        : {
            ...announcement,
            id: randomUUID(),
            createdAt: now,
            updatedAt: now,
            createdBy: actorRole,
            updatedBy: actorRole,
          };
      if (!existing) {
        state.announcements.push(saved);
      }
      addAudit(
        state,
        actorRole,
        actorIdentity,
        existing ? "announcement.updated" : "announcement.created",
        "announcement",
        saved.id,
      );
      return saved;
    });
  }

  async deleteAnnouncement(announcementId, actorRole, actorIdentity) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (this.isConfigured) {
      return this.#client.request("POST", "rpc/delete_live_announcement", {
        body: {
          p_announcement_id: announcementId,
          p_actor_role: actorRole,
          p_actor_identity: actorIdentity,
        },
      });
    }
    return this.#mutate((state) => {
      const index = state.announcements.findIndex(
        (item) => item.id === announcementId,
      );
      if (index < 0) {
        throw new Error("The announcement could not be found.");
      }
      state.announcements.splice(index, 1);
      addAudit(
        state,
        actorRole,
        actorIdentity,
        "announcement.deleted",
        "announcement",
        announcementId,
      );
      return { deleted: true, id: announcementId };
    });
  }

  async saveBusinessSettings(settings, actorRole, actorIdentity) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (this.isConfigured) {
      const result = await this.#client.request(
        "POST",
        "rpc/save_business_settings_with_payment_instructions",
        {
          body: {
            p_mobile_money_number: settings.mobileMoneyNumber,
            p_mobile_money_account_name: settings.mobileMoneyAccountName,
            p_whatsapp_number: settings.whatsAppNumber,
            p_delivery_information: settings.deliveryInformation,
            p_shopping_instructions: settings.shoppingInstructions,
            p_payment_instructions: settings.paymentInstructions,
            p_actor_role: actorRole,
            p_actor_identity: actorIdentity,
          },
        },
      );
      return readBusinessSettings(result);
    }
    return this.#mutate((state) => {
      state.businessSettings = {
        ...settings,
        updatedAt: new Date().toISOString(),
        updatedBy: actorRole,
      };
      addAudit(
        state,
        actorRole,
        actorIdentity,
        "business-settings.updated",
        "business-settings",
      );
      return state.businessSettings;
    });
  }

  async saveSessionOverlay(overlay, actorRole, actorIdentity) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (this.isConfigured) {
      const result = await this.#client.request(
        "POST",
        "rpc/save_live_session_overlay",
        {
          body: {
            p_overlay_id: overlay.id,
            p_session_id: overlay.sessionId,
            p_title: overlay.title,
            p_message: overlay.message,
            p_position: overlay.position,
            p_is_active: overlay.isActive,
            p_is_pinned: overlay.isPinned,
            p_expires_at: overlay.expiresAt,
            p_actor_role: actorRole,
            p_actor_identity: actorIdentity,
          },
        },
      );
      return readSessionOverlay(result);
    }

    return this.#mutate((state) => {
      const now = new Date().toISOString();
      const existing = overlay.id
        ? state.sessionOverlays.find((item) => item.id === overlay.id)
        : null;
      if (overlay.id && (!existing || existing.sessionId !== overlay.sessionId)) {
        throw new Error("The session overlay could not be found.");
      }
      const saved = existing
        ? Object.assign(existing, {
            ...overlay,
            textSize: overlay.textSize ?? 20,
            updatedAt: now,
            updatedByRole: actorRole,
            updatedByIdentity: actorIdentity,
          })
        : {
            ...overlay,
            textSize: overlay.textSize ?? 20,
            id: randomUUID(),
            createdAt: now,
            updatedAt: now,
            createdByRole: actorRole,
            createdByIdentity: actorIdentity,
            updatedByRole: actorRole,
            updatedByIdentity: actorIdentity,
          };
      if (!existing) {
        state.sessionOverlays.push(saved);
      }
      addAudit(
        state,
        actorRole,
        actorIdentity,
        existing
          ? saved.isActive
            ? "session-overlay.updated"
            : "session-overlay.deactivated"
          : "session-overlay.created",
        "session-overlay",
        saved.id,
      );
      return saved;
    });
  }

  async setPinnedText(
    sessionId,
    message,
    actorRole,
    actorIdentity,
    position = "top-center",
    textSize = 20,
  ) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    assertUuid(sessionId, "A valid live-session ID is required.");
    if (
      ![
        "top-left",
        "top-center",
        "top-right",
        "center-left",
        "center",
        "center-right",
        "bottom-left",
        "bottom-center",
        "bottom-right",
      ].includes(position)
    ) {
      throw new Error("Pinned text position is invalid.");
    }
    if (!Number.isInteger(textSize) || textSize < 14 || textSize > 32) {
      throw new Error("Pinned text size must be between 14 and 32 pixels.");
    }
    if (
      message !== null &&
      (typeof message !== "string" ||
        message.trim().length === 0 ||
        message.length > 280 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(message))
    ) {
      throw new Error("Pinned text must be between 1 and 280 safe characters.");
    }

    if (this.isConfigured) {
      const result = await this.#client.request(
        "POST",
        "rpc/set_live_session_pinned_text",
        {
          body: {
            p_session_id: sessionId,
            p_message: message?.trim() ?? null,
            p_position: position,
            p_text_size: textSize,
            p_actor_role: actorRole,
            p_actor_identity: actorIdentity,
          },
        },
      );
      return result?.overlay ? readSessionOverlay(result.overlay) : null;
    }

    return this.#mutate((state) => {
      const now = new Date().toISOString();
      const current = state.sessionOverlays.filter(
        (overlay) =>
          overlay.sessionId === sessionId &&
          (overlay.isActive || overlay.isPinned),
      );
      for (const overlay of current) {
        overlay.isActive = false;
        overlay.isPinned = false;
        overlay.updatedAt = now;
        overlay.updatedByRole = actorRole;
        overlay.updatedByIdentity = actorIdentity;
      }

      if (!message) {
        if (current.length > 0) {
          addAudit(
            state,
            actorRole,
            actorIdentity,
            "session-overlay.pinned-text-cleared",
            "live-session",
            sessionId,
          );
        }
        return null;
      }

      const overlay = {
        id: randomUUID(),
        sessionId,
        title: "",
        message: message.trim(),
        position,
        textSize,
        isActive: true,
        isPinned: true,
        expiresAt: null,
        createdAt: now,
        updatedAt: now,
        createdByRole: actorRole,
        createdByIdentity: actorIdentity,
        updatedByRole: actorRole,
        updatedByIdentity: actorIdentity,
      };
      state.sessionOverlays.push(overlay);
      addAudit(
        state,
        actorRole,
        actorIdentity,
        "session-overlay.pinned-text-set",
        "live-session",
        sessionId,
      );
      return overlay;
    });
  }

  async getCustomerModeration(sessionId, customerId) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertUuid(customerId, "A valid customer ID is required.");
    if (this.isConfigured) {
      const rows = await this.#client.request(
        "GET",
        "live_customer_moderation",
        {
          query: {
            session_id: `eq.${sessionId}`,
            customer_id: `eq.${customerId}`,
            select:
              "session_id,customer_id,customer_name,is_muted,muted_until,is_blocked,updated_at,updated_by_role,updated_by_identity",
            limit: "1",
          },
        },
      );
      const result = assertRows(rows, "customer moderation");
      if (result.length > 1) {
        throw new Error("Supabase returned duplicate customer moderation records.");
      }
      return result.length === 0
        ? emptyCustomerModeration(sessionId, customerId)
        : readDbCustomerModeration(result[0]);
    }

    const state = await this.#readState();
    return (
      state.customerModeration.find(
        (record) =>
          record.sessionId === sessionId && record.customerId === customerId,
      ) ?? emptyCustomerModeration(sessionId, customerId)
    );
  }

  async setCustomerModeration({
    sessionId,
    customerId,
    customerName,
    action,
    enabled,
    muteDurationMinutes = null,
    actorRole,
    actorIdentity,
  }) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    assertUuid(sessionId, "A valid live-session ID is required.");
    assertUuid(customerId, "A valid customer ID is required.");
    if (
      typeof customerName !== "string" ||
      customerName.trim().length === 0 ||
      customerName.trim().length > 60 ||
      /[\u0000-\u001f\u007f]/.test(customerName) ||
      !["mute", "block"].includes(action) ||
      typeof enabled !== "boolean" ||
      (muteDurationMinutes !== null &&
        (!Number.isInteger(muteDurationMinutes) ||
          ![5, 15, 30, 60].includes(muteDurationMinutes))) ||
      (action === "mute" && enabled && muteDurationMinutes === null) ||
      (action !== "mute" && muteDurationMinutes !== null)
    ) {
      throw new Error("The customer moderation action is invalid.");
    }

    if (this.isConfigured) {
      const result = await this.#client.request(
        "POST",
        "rpc/set_live_customer_moderation",
        {
          body: {
            p_session_id: sessionId,
            p_customer_id: customerId,
            p_customer_name: customerName.trim(),
            p_action: action,
            p_enabled: enabled,
            p_mute_duration_minutes: muteDurationMinutes,
            p_actor_role: actorRole,
            p_actor_identity: actorIdentity,
          },
        },
      );
      return readCustomerModeration(result?.moderation);
    }

    return this.#mutate((state) => {
      const now = new Date().toISOString();
      let record = state.customerModeration.find(
        (item) =>
          item.sessionId === sessionId && item.customerId === customerId,
      );
      if (!record) {
        record = emptyCustomerModeration(sessionId, customerId, customerName.trim());
        state.customerModeration.push(record);
      } else {
        record.customerName = customerName.trim();
      }
      if (action === "mute") {
        record.isMuted = enabled;
        record.mutedUntil =
          enabled && muteDurationMinutes !== null
            ? new Date(Date.now() + muteDurationMinutes * 60_000).toISOString()
            : null;
      } else {
        record.isBlocked = enabled;
      }
      record.updatedAt = now;
      record.updatedByRole = actorRole;
      record.updatedByIdentity = actorIdentity;
      addAudit(
        state,
        actorRole,
        actorIdentity,
        `live-customer.${action}.${enabled ? "enabled" : "disabled"}`,
        "live-customer",
        customerId,
        { sessionId, muteDurationMinutes },
      );
      return record;
    });
  }

  async deactivateSessionOverlays(sessionId, actorRole, actorIdentity) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (this.isConfigured) {
      return;
    }
    return this.#mutate((state) => {
      const now = new Date().toISOString();
      let deactivated = 0;
      for (const overlay of state.sessionOverlays) {
        if (
          overlay.sessionId === sessionId &&
          (overlay.isActive || overlay.isPinned)
        ) {
          overlay.isActive = false;
          overlay.isPinned = false;
          overlay.updatedAt = now;
          overlay.updatedByRole = actorRole;
          overlay.updatedByIdentity = actorIdentity;
          deactivated += 1;
        }
      }
      if (deactivated > 0) {
        addAudit(
          state,
          actorRole,
          actorIdentity,
          "session-overlays.deactivated",
          "live-session",
          sessionId,
          { count: deactivated },
        );
      }
      return deactivated;
    });
  }

  async checkDatabase() {
    if (!this.isConfigured) {
      return false;
    }
    await this.#client.request("GET", "business_settings", {
      query: { room_key: "eq.daavi", select: "room_key", limit: "1" },
    });
    return true;
  }

  async recordAudit(actorRole, actorIdentity, action, resourceType, details = {}) {
    assertAdminRole(actorRole);
    assertActorIdentity(actorIdentity);
    if (this.isConfigured) {
      return this.#client.request("POST", "rpc/record_live_room_audit", {
        body: {
          p_actor_role: actorRole,
          p_actor_identity: actorIdentity,
          p_action: action,
          p_resource_type: resourceType,
          p_details: details,
        },
      });
    }
    return this.#mutate((state) => {
      addAudit(state, actorRole, actorIdentity, action, resourceType, null, details);
      return true;
    });
  }

  async hasLiveSessionPreviewConfirmation(sessionId, videoId) {
    assertUuid(sessionId, "A valid live-session ID is required.");
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      throw new Error("A valid YouTube video ID is required.");
    }

    if (this.isConfigured) {
      const rows = await this.#client.request("GET", "audit_logs", {
        query: {
          select: "actor_role,action,resource_type,details",
          action: "eq.live-session.preview-confirmed",
          resource_type: "eq.live-session",
          "details->>sessionId": `eq.${sessionId}`,
          "details->>videoId": `eq.${videoId}`,
          "details->>confirmationType": "eq.playing-preview",
          limit: "1",
        },
      });
      if (!Array.isArray(rows)) {
        throw new Error("The live-session confirmation query was invalid.");
      }
      return rows.some((row) =>
        isSessionPreviewConfirmation(row, sessionId, videoId),
      );
    }

    const state = await this.#readState();
    return state.auditLogs.some((entry) =>
      isSessionPreviewConfirmation(entry, sessionId, videoId),
    );
  }

  async isDashboardSessionRevoked(sessionId, issuedAt) {
    assertUuid(sessionId, "The dashboard session ID is invalid.");
    const issuedAtIso =
      Number.isSafeInteger(issuedAt) &&
      issuedAt > 0 &&
      issuedAt <= 8_640_000_000_000
        ? new Date(issuedAt * 1000).toISOString()
        : null;

    if (this.isConfigured) {
      const query = {
        select: "id",
        action: "eq.auth.logout",
        resource_type: "eq.dashboard-auth",
        "details->>sessionId": `eq.${sessionId}`,
        limit: "1",
      };
      if (issuedAtIso) {
        query.created_at = `gte.${issuedAtIso}`;
      }
      const rows = await this.#client.request("GET", "audit_logs", { query });
      if (!Array.isArray(rows)) {
        throw new Error("The dashboard session revocation query was invalid.");
      }
      return rows.length > 0;
    }

    const state = await this.#readState();
    const issuedAtMs = issuedAtIso ? Date.parse(issuedAtIso) : null;
    return state.auditLogs.some(
      (entry) =>
        entry.action === "auth.logout" &&
        entry.resourceType === "dashboard-auth" &&
        entry.details?.sessionId === sessionId &&
        (issuedAtMs === null ||
          Date.parse(entry.createdAt) >= issuedAtMs),
    );
  }

  async recordDashboardAuthEvent(
    eventType,
    subjectRole,
    actorIdentity = null,
    failureCode = null,
  ) {
    if (!["login.succeeded", "login.failed"].includes(eventType)) {
      throw new Error("The dashboard authentication event type is invalid.");
    }
    if (!["business-owner", "developer"].includes(subjectRole)) {
      throw new Error("The dashboard authentication role is invalid.");
    }
    if (eventType === "login.succeeded") {
      assertActorIdentity(actorIdentity);
      if (failureCode !== null) {
        throw new Error("A successful dashboard login cannot have a failure code.");
      }
    } else if (
      actorIdentity !== null ||
      !["invalid_credentials", "not_configured"].includes(failureCode)
    ) {
      throw new Error("The failed dashboard login details are invalid.");
    }

    if (this.isConfigured) {
      return this.#client.request("POST", "rpc/record_dashboard_auth_event", {
        body: {
          p_event_type: eventType,
          p_subject_role: subjectRole,
          p_actor_identity: actorIdentity,
          p_failure_code: failureCode,
        },
      });
    }

    return this.#mutate((state) => {
      const succeeded = eventType === "login.succeeded";
      addAudit(
        state,
        succeeded ? subjectRole : "system",
        succeeded ? actorIdentity : "dashboard-auth",
        `auth.${eventType}`,
        "dashboard-auth",
        null,
        { dashboardRole: subjectRole, failureCode },
      );
      return true;
    });
  }

  async #getCoalescedSupabaseSnapshot(sessionId, isAdmin) {
    const key = JSON.stringify([sessionId, isAdmin]);
    let pending = this.#snapshotReadsInFlight.get(key);
    if (!pending) {
      pending = this.#getSupabaseSnapshot(sessionId, isAdmin);
      this.#snapshotReadsInFlight.set(key, pending);
    }
    try {
      return structuredClone(await pending);
    } finally {
      if (this.#snapshotReadsInFlight.get(key) === pending) {
        this.#snapshotReadsInFlight.delete(key);
      }
    }
  }

  async #getPersistentLiveLikeSnapshot(sessionId) {
    const now = Date.now();
    const cached = this.#liveLikeSnapshotCache.get(sessionId);
    if (cached && cached.expiresAt > now) {
      return structuredClone(cached.value);
    }

    let pending = this.#liveLikeSnapshotReadsInFlight.get(sessionId);
    if (!pending) {
      pending = this.#readPersistentLiveLikeSnapshot(sessionId);
      this.#liveLikeSnapshotReadsInFlight.set(sessionId, pending);
    }
    try {
      return structuredClone(await pending);
    } finally {
      if (this.#liveLikeSnapshotReadsInFlight.get(sessionId) === pending) {
        this.#liveLikeSnapshotReadsInFlight.delete(sessionId);
      }
    }
  }

  async #readPersistentLiveLikeSnapshot(sessionId) {
    try {
      const [summaryResult, viewersResult] = await Promise.all([
        this.#client.request("POST", "rpc/get_live_room_summary", {
          body: { p_session_id: sessionId },
        }),
        this.#client.request("POST", "rpc/get_live_room_viewers", {
          body: { p_session_id: sessionId },
        }),
      ]);
      const value = {
        available: true,
        ...readPersistentLiveLikeSummary(summaryResult),
        viewers: readPersistentLiveLikeViewers(viewersResult),
      };
      this.#liveLikeSnapshotCache.set(sessionId, {
        value,
        expiresAt: Date.now() + liveLikeSnapshotTtlMs,
      });
      return value;
    } catch (error) {
      this.#reportLiveLikeStorageFailure(error);
      const value = {
        available: false,
        likeCount: null,
        viewerCount: null,
        viewers: [],
      };
      this.#liveLikeSnapshotCache.set(sessionId, {
        value,
        expiresAt: Date.now() + unavailableLiveLikeSnapshotTtlMs,
      });
      return value;
    }
  }

  async #getSupabaseSnapshot(sessionId, isAdmin) {
    const liveLikeSnapshotPromise = sessionId
      ? this.#getPersistentLiveLikeSnapshot(sessionId)
      : Promise.resolve({
          available: true,
          likeCount: 0,
          viewerCount: 0,
          viewers: [],
        });
    const settingsPromise = this.#client.request("GET", "business_settings", {
      query: {
        room_key: "eq.daavi",
        select:
          "mobile_money_number,mobile_money_account_name,whatsapp_number,delivery_information,shopping_instructions,payment_instructions,updated_at,updated_by",
        limit: "1",
      },
    });
    const announcementsPromise = this.#client.request(
      "GET",
      "business_announcements",
      {
        query: {
          select:
            "id,kind,title,message,is_active,is_pinned,overlay_enabled,overlay_position,created_at,updated_at,created_by,updated_by",
          ...(isAdmin ? {} : { is_active: "eq.true" }),
          order: "is_pinned.desc,updated_at.desc",
          limit: "100",
        },
      },
    );
    const sessionOverlaysPromise = sessionId
      ? this.#client.request("GET", "live_session_overlays", {
          query: {
            session_id: `eq.${sessionId}`,
            ...(isAdmin
              ? {}
              : {
                  is_active: "eq.true",
                  is_pinned: "eq.true",
                  or: `(expires_at.is.null,expires_at.gt.${new Date().toISOString()})`,
                }),
            select: isAdmin
              ? "id,session_id,title,message,position,text_size,is_active,is_pinned,expires_at,created_at,updated_at,created_by_role,created_by_identity,updated_by_role,updated_by_identity"
              : "id,session_id,title,message,position,text_size,is_active,is_pinned,expires_at,created_at,updated_at",
            order: "updated_at.desc",
            limit: "100",
          },
        })
      : Promise.resolve([]);
    const customerModerationPromise = isAdmin && sessionId
      ? this.#client.request("GET", "live_customer_moderation", {
          query: {
            session_id: `eq.${sessionId}`,
            select:
              "session_id,customer_id,customer_name,is_muted,muted_until,is_blocked,updated_at,updated_by_role,updated_by_identity",
            order: "updated_at.desc",
            limit: "200",
          },
        })
      : Promise.resolve([]);
    const messagesPromise = sessionId
      ? this.#client.request("GET", "live_messages", {
          query: {
            session_id: `eq.${sessionId}`,
            ...(isAdmin ? {} : { removed_at: "is.null" }),
            select:
              "id,session_id,customer_id,author_name,actor_role,message,created_at,removed_at,removed_by",
            order: "created_at.desc,id.desc",
            limit: "101",
          },
        })
      : Promise.resolve([]);
    const reactionsPromise = sessionId
      ? this.#client.request("GET", "live_reactions", {
          query: {
            session_id: `eq.${sessionId}`,
            select: "id,session_id,customer_id,author_name,actor_role,emoji,created_at",
            order: "created_at.desc,id.desc",
            limit: "100",
          },
        })
      : Promise.resolve([]);
    const roseCountPromise = sessionId
      ? this.#client.request("GET", "live_reactions", {
          query: {
            session_id: `eq.${sessionId}`,
            emoji: "eq.🌹",
            select: "id",
          },
          range: "0-0",
          includeCount: true,
        })
      : Promise.resolve({ data: [], total: 0 });
    const followStatePromise = this.#client.request(
      "POST",
      "rpc/get_daavi_follow_state",
      { body: { p_customer_id: null } },
    );
    const claimsPromise = isAdmin
      ? this.#client.request("GET", "live_claims", {
          query: {
            select:
              "id,message_id,session_id,customer_id,tiktok_name,status,garment_label,size,colour,notes,created_at,updated_at,updated_by",
            order: "created_at.desc",
            limit: "100",
          },
        })
      : Promise.resolve([]);
    const historyPromise = isAdmin
      ? this.#client.request("GET", "live_session_history", {
          query: {
            select:
              "id,video_id,started_at,ended_at,started_by,started_by_identity,ended_by,ended_by_identity",
            order: "started_at.desc",
            limit: "100",
          },
        })
      : Promise.resolve([]);
    const auditPromise = isAdmin
      ? this.#client.request("GET", "audit_logs", {
          query: {
            select:
              "id,actor_role,actor_identity,action,resource_type,resource_id,details,created_at",
            order: "created_at.desc",
            limit: "200",
          },
        })
      : Promise.resolve([]);

    const [
      settingsRows,
      announcementRows,
      sessionOverlayRows,
      customerModerationRows,
      messageRows,
      reactionRows,
      roseCountResult,
      followStateResult,
      claimRows,
      historyRows,
      auditRows,
      liveLikeSnapshot,
    ] = await Promise.all([
      settingsPromise,
      announcementsPromise,
      sessionOverlaysPromise,
      customerModerationPromise,
      messagesPromise,
      reactionsPromise,
      roseCountPromise,
      followStatePromise,
      claimsPromise,
      historyPromise,
      auditPromise,
      liveLikeSnapshotPromise,
    ]);
    assertRows(settingsRows, "business settings", 1);
    const claims = assertRows(claimRows, "live claims").map(readDbClaim);
    let claimStatusHistoryAvailable = true;
    if (isAdmin && claims.length > 0) {
      try {
        const historyRows = await this.#client.request(
          "GET",
          "live_claim_status_history",
          {
            query: {
              claim_id: `in.(${claims.map((claim) => claim.id).join(",")})`,
              select:
                "id,claim_id,from_status,to_status,actor_role,actor_identity,changed_at",
              order: "changed_at.asc,id.asc",
              limit: "2000",
            },
          },
        );
        const historyByClaim = new Map();
        for (const row of assertRows(historyRows, "claim status history")) {
          const entry = readDbClaimStatusHistory(row);
          const history = historyByClaim.get(entry.claimId) ?? [];
          history.push(entry);
          historyByClaim.set(entry.claimId, history);
        }
        for (const claim of claims) {
          claim.statusHistory = historyByClaim.get(claim.id) ?? [];
        }
      } catch (error) {
        if (!(error instanceof SupabaseRestError) || error.status !== 404) {
          throw error;
        }
        claimStatusHistoryAvailable = false;
        for (const claim of claims) {
          claim.statusHistory = [];
        }
      }
    }
    const snapshotMessages = assertRows(messageRows, "live messages");
    return {
      persistenceMode: this.persistenceMode,
      messages: snapshotMessages
        .slice(0, 100)
        .map(readDbMessage)
        .reverse(),
      hasOlderMessages: snapshotMessages.length > 100,
      reactions: assertRows(reactionRows, "live reactions")
        .map(readDbReaction)
        .reverse(),
      likeCount: liveLikeSnapshot.likeCount,
      likeAggregationAvailable: liveLikeSnapshot.available,
      roseCount: roseCountResult.total,
      activityEvents: this.#readLiveActivityEvents(sessionId),
      viewerCount: liveLikeSnapshot.viewerCount,
      viewers: liveLikeSnapshot.viewers.map(
        ({ customerId, ...viewer }) => ({
          ...viewer,
          ...(isAdmin && customerId ? { customerId } : {}),
        }),
      ),
      followerCount: readFollowerCount(followStateResult),
      claims,
      claimStatusHistoryAvailable,
      announcements: assertRows(announcementRows, "announcements").map(
        readDbAnnouncement,
      ),
      sessionOverlays: assertRows(
        sessionOverlayRows,
        "live-session overlays",
      ).map(readDbSessionOverlay),
      customerModeration: assertRows(
        customerModerationRows,
        "customer moderation",
      ).map(readDbCustomerModeration),
      businessSettings: readDbBusinessSettings(settingsRows[0]),
      sessionHistory: assertRows(historyRows, "session history").map(
        readDbSessionHistory,
      ),
      auditLogs: assertRows(auditRows, "audit records").map(readDbAudit),
    };
  }

  async #readState() {
    return enqueueLocalFileOperation(this.#filePath, () =>
      this.#readStateFromDisk(),
    );
  }

  async #readStateFromDisk() {
    let serialized;
    try {
      serialized = await readFile(this.#filePath, "utf8");
    } catch (error) {
      if (error && typeof error === "object" && error.code === "ENOENT") {
        return createEmptyState();
      }
      throw error;
    }
    try {
      const state = JSON.parse(serialized);
      if (
        !state ||
        !Array.isArray(state.messages) ||
        !Array.isArray(state.reactions) ||
        !Array.isArray(state.claims) ||
        !Array.isArray(state.messageRequests ?? []) ||
        !Array.isArray(state.claimStatusHistory ?? []) ||
        !Array.isArray(state.announcements) ||
        (state.customerModeration !== undefined &&
          !Array.isArray(state.customerModeration)) ||
        (state.sessionOverlays !== undefined &&
          !Array.isArray(state.sessionOverlays)) ||
        (state.businessSettings !== undefined &&
          (!state.businessSettings ||
            typeof state.businessSettings !== "object" ||
            Array.isArray(state.businessSettings))) ||
        !Array.isArray(state.auditLogs)
      ) {
        throw new Error("The local live-operations store is invalid.");
      }
      delete state.viewerPresence;
      delete state.dashboardViewerPresence;
      delete state.viewerLikeScores;
      delete state.viewerLikeBatches;
      const emptyState = createEmptyState();
      return {
        ...emptyState,
        ...state,
        messageRequests: state.messageRequests ?? [],
        claims: state.claims.map((claim) => {
          if (
            !claim ||
            typeof claim !== "object" ||
            (claim.size !== undefined && typeof claim.size !== "string") ||
            (claim.colour !== undefined && typeof claim.colour !== "string")
          ) {
            throw new Error("The local live-operations store is invalid.");
          }
          return {
            ...claim,
            size: claim.size ?? "",
            colour: claim.colour ?? "",
          };
        }),
        announcements: state.announcements.map((announcement) => ({
          ...announcement,
          overlayEnabled:
            typeof announcement.overlayEnabled === "boolean"
              ? announcement.overlayEnabled
              : false,
          overlayPosition:
            announcement.overlayPosition === "bottom-center"
              ? "bottom-center"
              : "top-center",
        })),
        sessionOverlays: state.sessionOverlays ?? [],
        customerModeration: (state.customerModeration ?? []).map(
          readCustomerModeration,
        ),
        businessSettings: {
          ...emptyState.businessSettings,
          ...state.businessSettings,
        },
        claimStatusHistory: state.claimStatusHistory ?? [],
      };
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error("The local live-operations store is unreadable.");
      }
      throw error;
    }
  }

  async #mutate(mutator) {
    return enqueueLocalFileOperation(this.#filePath, async () => {
      const state = await this.#readStateFromDisk();
      const result = mutator(state);
      await this.#writeState(state);
      return result;
    });
  }

  async #writeState(state) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    const temporaryPath = resolve(
      dirname(this.#filePath),
      `.${basename(this.#filePath)}.${randomUUID()}.tmp`,
    );
    try {
      await writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
      await renameWithRetry(temporaryPath, this.#filePath);
    } finally {
      try {
        await unlink(temporaryPath);
      } catch (error) {
        if (!(error && typeof error === "object" && error.code === "ENOENT")) {
          throw error;
        }
      }
    }
  }
}

function enqueueLocalFileOperation(filePath, operation) {
  const key =
    process.platform === "win32" ? filePath.toLowerCase() : filePath;
  const previous = localFileOperationQueues.get(key) ?? Promise.resolve();
  const current = previous.then(operation);
  const tail = current.then(
    () => undefined,
    () => undefined,
  );
  localFileOperationQueues.set(key, tail);
  void tail.then(() => {
    if (localFileOperationQueues.get(key) === tail) {
      localFileOperationQueues.delete(key);
    }
  });
  return current;
}

function createEmptyState() {
  return {
    messages: [],
    messageRequests: [],
    reactions: [],
    claims: [],
    claimStatusHistory: [],
    announcements: [],
    sessionOverlays: [],
    customerModeration: [],
    businessSettings: {
      mobileMoneyNumber: "",
      mobileMoneyAccountName: "",
      whatsAppNumber: "",
      deliveryInformation: "",
      shoppingInstructions: "",
      paymentInstructions: "",
      updatedAt: null,
      updatedBy: null,
    },
    sessionHistory: [],
    auditLogs: [],
  };
}

function getMessageRequestKey(message) {
  if (
    message.actorRole !== "customer" ||
    typeof message.requestId !== "string" ||
    typeof message.customerId !== "string"
  ) {
    return null;
  }
  return `${message.sessionId}:customer:${message.customerId}:${message.requestId}`;
}

function addAudit(
  state,
  actorRole,
  actorIdentity,
  action,
  resourceType,
  resourceId = null,
  details = {},
) {
  state.auditLogs.push({
    id: randomUUID(),
    actorRole,
    actorIdentity,
    action,
    resourceType,
    resourceId,
    details,
    createdAt: new Date().toISOString(),
  });
  state.auditLogs = state.auditLogs.slice(-1000);
}

function isSessionPreviewConfirmation(record, sessionId, videoId) {
  if (!record || typeof record !== "object") {
    return false;
  }
  const actorRole = record.actorRole ?? record.actor_role;
  const action = record.action;
  const resourceType = record.resourceType ?? record.resource_type;
  const details = record.details;
  return Boolean(
    adminRoles.has(actorRole) &&
      action === "live-session.preview-confirmed" &&
      resourceType === "live-session" &&
      details &&
      typeof details === "object" &&
      !Array.isArray(details) &&
      details.sessionId === sessionId &&
      details.videoId === videoId &&
      details.confirmationType === "playing-preview",
  );
}

function assertValidRole(role) {
  if (!validRoles.has(role)) {
    throw new Error("The live-room action has an invalid actor role.");
  }
}

function assertAdminRole(role) {
  if (!adminRoles.has(role)) {
    throw new Error("An owner or developer session is required for this action.");
  }
}

function assertActorIdentity(identity) {
  if (
    typeof identity !== "string" ||
    identity.trim().length === 0 ||
    identity.trim().length > 120 ||
    /[\u0000-\u001f\u007f]/.test(identity)
  ) {
    throw new Error("The live-room action has an invalid actor identity.");
  }
}

function assertDisplayName(value) {
  if (
    typeof value !== "string" ||
    value.trim().length < 1 ||
    value.trim().length > 80 ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error("The live-room viewer name is invalid.");
  }
}

function readPresenceRpcResult(value) {
  const result = Array.isArray(value) ? value[0] : value;
  if (!result || typeof result.changed !== "boolean") {
    throw new Error("Supabase returned an invalid viewer-presence result.");
  }
  return { changed: result.changed };
}

function readPersistentLiveLikeSummary(value) {
  const summary = Array.isArray(value) ? value[0] : value;
  if (
    !summary ||
    !Number.isSafeInteger(summary.likeCount) ||
    summary.likeCount < 0 ||
    !Number.isSafeInteger(summary.viewerCount) ||
    summary.viewerCount < 0
  ) {
    throw new Error("Supabase returned an invalid live-like summary.");
  }
  return {
    likeCount: summary.likeCount,
    viewerCount: summary.viewerCount,
  };
}

function readPersistentLiveLikeViewers(value) {
  if (!Array.isArray(value)) {
    throw new Error("Supabase returned an invalid live-viewer ranking.");
  }
  return value.map((viewer) => {
    if (
      !viewer ||
      !Number.isSafeInteger(viewer.rank) ||
      viewer.rank < 1 ||
      viewer.rank > 100 ||
      !validRoles.has(viewer.actorRole) ||
      typeof viewer.displayName !== "string" ||
      viewer.displayName.trim().length < 1 ||
      viewer.displayName.trim().length > 80 ||
      !Number.isSafeInteger(viewer.likeCount) ||
      viewer.likeCount < 0 ||
      typeof viewer.joinedAt !== "string" ||
      Number.isNaN(Date.parse(viewer.joinedAt)) ||
      typeof viewer.lastSeenAt !== "string" ||
      Number.isNaN(Date.parse(viewer.lastSeenAt)) ||
      (viewer.customerId !== null &&
        typeof viewer.customerId !== "string")
    ) {
      throw new Error("Supabase returned an invalid live-viewer ranking.");
    }
    if (viewer.actorRole === "customer") {
      assertUuid(viewer.customerId, "Supabase returned an invalid customer ID.");
    } else if (viewer.customerId !== null) {
      throw new Error("Supabase returned an invalid dashboard viewer.");
    }
    return {
      rank: viewer.rank,
      actorRole: viewer.actorRole,
      displayName: viewer.displayName.trim(),
      likeCount: viewer.likeCount,
      joinedAt: viewer.joinedAt,
      lastSeenAt: viewer.lastSeenAt,
      ...(viewer.customerId ? { customerId: viewer.customerId } : {}),
    };
  });
}

function readPersistentLiveLikeActivity(
  value,
  sessionId,
  requestId,
) {
  if (
    !value ||
    value.id !== requestId ||
    value.sessionId !== sessionId ||
    value.requestId !== requestId ||
    value.type !== "like" ||
    typeof value.displayName !== "string" ||
    value.displayName.trim().length < 1 ||
    value.displayName.trim().length > 80 ||
    typeof value.createdAt !== "string" ||
    Number.isNaN(Date.parse(value.createdAt))
  ) {
    throw new Error("Supabase returned an invalid live-like activity event.");
  }
  return {
    id: requestId,
    sessionId,
    requestId,
    type: "like",
    displayName: value.displayName.trim(),
    createdAt: value.createdAt,
  };
}

function assertRows(rows, label, expectedCount) {
  if (
    !Array.isArray(rows) ||
    (expectedCount !== undefined && rows.length !== expectedCount)
  ) {
    throw new Error(`Supabase returned invalid ${label}.`);
  }
  return rows;
}

function countCurrentViewers(presence, sessionId, dashboardPresence = []) {
  const activeCustomers = new Set();
  const now = Date.now();
  for (const record of presence) {
    if (
      record.sessionId === sessionId &&
      now - Date.parse(record.lastSeenAt) < viewerPresenceTtlMs
    ) {
      activeCustomers.add(record.customerId);
    }
  }
  const activeOwner = dashboardPresence.some(
    (record) =>
      record.sessionId === sessionId &&
      record.actorRole === "business-owner" &&
      now - Date.parse(record.lastSeenAt) < viewerPresenceTtlMs,
  );
  return activeCustomers.size + Number(activeOwner);
}

function getViewerLikeTotal(scores, sessionId) {
  return scores
    .filter((score) => score.sessionId === sessionId)
    .reduce((total, score) => total + score.likeCount, 0);
}

function getCurrentViewerList(
  presence,
  viewerLikeScores,
  sessionId,
  includeCustomerIds,
  dashboardPresence = [],
) {
  const active = new Map();
  const now = Date.now();
  for (const viewer of presence) {
    if (
      viewer.sessionId !== sessionId ||
      now - Date.parse(viewer.lastSeenAt) >= viewerPresenceTtlMs ||
      typeof viewer.customerName !== "string" ||
      !viewer.customerName.trim()
    ) {
      continue;
    }
    const previous = active.get(viewer.customerId);
    if (!previous) {
      active.set(viewer.customerId, {
        customerId: viewer.customerId,
        actorRole: "customer",
        actorIdentity: viewer.customerId,
        displayName: viewer.customerName.trim(),
        joinedAt: viewer.firstSeenAt ?? viewer.lastSeenAt,
        lastSeenAt: viewer.lastSeenAt,
      });
      continue;
    }
    if (Date.parse(viewer.firstSeenAt) < Date.parse(previous.joinedAt)) {
      previous.joinedAt = viewer.firstSeenAt;
    }
    if (Date.parse(viewer.lastSeenAt) > Date.parse(previous.lastSeenAt)) {
      previous.lastSeenAt = viewer.lastSeenAt;
    }
  }
  for (const viewer of dashboardPresence) {
    if (
      viewer.sessionId !== sessionId ||
      now - Date.parse(viewer.lastSeenAt) >= viewerPresenceTtlMs
    ) {
      continue;
    }
    const key = `${viewer.actorRole}:${viewer.actorIdentity}`;
    const previous = active.get(key);
    if (!previous) {
      active.set(key, {
        actorRole: viewer.actorRole,
        actorIdentity: viewer.actorIdentity,
        displayName: viewer.displayName.trim(),
        joinedAt: viewer.joinedAt,
        lastSeenAt: viewer.lastSeenAt,
      });
      continue;
    }
    if (Date.parse(viewer.joinedAt) < Date.parse(previous.joinedAt)) {
      previous.joinedAt = viewer.joinedAt;
    }
    if (Date.parse(viewer.lastSeenAt) > Date.parse(previous.lastSeenAt)) {
      previous.lastSeenAt = viewer.lastSeenAt;
    }
  }
  const ranked = [...active.values()]
    .map((viewer) => ({
      ...viewer,
      likeCount:
        viewerLikeScores.find(
          (score) =>
            score.actorRole === viewer.actorRole &&
            score.actorIdentity === viewer.actorIdentity,
        )?.likeCount ?? 0,
    }))
    .sort(
      (left, right) =>
        right.likeCount - left.likeCount ||
        Date.parse(left.joinedAt) - Date.parse(right.joinedAt) ||
        left.displayName.localeCompare(right.displayName),
    );

  return ranked.map(
    ({
      customerId,
      actorRole,
      displayName,
      likeCount,
      joinedAt,
      lastSeenAt,
    }, index) => ({
      rank: index + 1,
      actorRole,
      displayName,
      likeCount,
      joinedAt,
      lastSeenAt,
      ...(includeCustomerIds ? { customerId } : {}),
    }),
  );
}

function readFollowerCount(value) {
  if (
    !value ||
    !Number.isSafeInteger(value.followerCount) ||
    value.followerCount < 0
  ) {
    throw new Error("Supabase returned an invalid business follower count.");
  }
  return value.followerCount;
}

function readMessage(value) {
  if (
    !value ||
    typeof value.id !== "string" ||
    typeof value.sessionId !== "string" ||
    typeof value.authorName !== "string" ||
    typeof value.message !== "string" ||
    typeof value.createdAt !== "string"
  ) {
    throw new Error("Supabase returned an invalid live comment.");
  }
  return value;
}

function readClaim(value) {
  if (
    !value ||
    typeof value.id !== "string" ||
    (value.messageId !== null && typeof value.messageId !== "string") ||
    typeof value.sessionId !== "string" ||
    typeof value.tiktokName !== "string" ||
    typeof value.status !== "string" ||
    (value.size !== undefined && typeof value.size !== "string") ||
    (value.colour !== undefined && typeof value.colour !== "string")
  ) {
    throw new Error("Supabase returned an invalid garment claim.");
  }
  return {
    ...value,
    size: value.size ?? "",
    colour: value.colour ?? "",
  };
}

function readReaction(value) {
  if (
    !value ||
    typeof value.id !== "string" ||
    typeof value.sessionId !== "string" ||
    typeof value.authorName !== "string" ||
    typeof value.emoji !== "string" ||
    typeof value.createdAt !== "string"
  ) {
    throw new Error("Supabase returned an invalid live reaction.");
  }
  return value;
}

function readAnnouncement(value) {
  if (
    !value ||
    typeof value.id !== "string" ||
    typeof value.kind !== "string" ||
    typeof value.title !== "string" ||
    typeof value.message !== "string" ||
    typeof value.overlayEnabled !== "boolean" ||
    !["top-center", "bottom-center"].includes(value.overlayPosition)
  ) {
    throw new Error("Supabase returned an invalid announcement.");
  }
  return value;
}

function readBusinessSettings(value) {
  if (!value || typeof value.mobileMoneyNumber !== "string") {
    throw new Error("Supabase returned invalid business settings.");
  }
  return value;
}

function readDbMessage(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    customerId: row.customer_id,
    authorName: row.author_name,
    actorRole: row.actor_role,
    message: row.message,
    createdAt: row.created_at,
    removedAt: row.removed_at,
    removedBy: row.removed_by,
  };
}

function readDbReaction(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    customerId: row.customer_id,
    authorName: row.author_name,
    actorRole: row.actor_role,
    emoji: row.emoji,
    createdAt: row.created_at,
  };
}

function readDbClaim(row) {
  if (
    !row ||
    typeof row.id !== "string" ||
    (row.message_id !== null && typeof row.message_id !== "string") ||
    typeof row.session_id !== "string" ||
    typeof row.tiktok_name !== "string" ||
    typeof row.status !== "string" ||
    typeof row.size !== "string" ||
    typeof row.colour !== "string"
  ) {
    throw new Error("Supabase returned an invalid garment claim.");
  }
  return {
    id: row.id,
    messageId: row.message_id,
    sessionId: row.session_id,
    customerId: row.customer_id,
    tiktokName: row.tiktok_name,
    status: row.status,
    garmentLabel: row.garment_label,
    size: row.size,
    colour: row.colour,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    statusHistory: [],
  };
}

function readDbClaimStatusHistory(row) {
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.claim_id !== "string" ||
    (row.from_status !== null && typeof row.from_status !== "string") ||
    typeof row.to_status !== "string" ||
    typeof row.actor_role !== "string" ||
    typeof row.actor_identity !== "string" ||
    typeof row.changed_at !== "string"
  ) {
    throw new Error("Supabase returned invalid claim status history.");
  }
  return {
    id: row.id,
    claimId: row.claim_id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    actorRole: row.actor_role,
    actorIdentity: row.actor_identity,
    changedAt: row.changed_at,
  };
}

function createClaimStatusHistory(
  claim,
  fromStatus,
  toStatus,
  actorRole,
  actorIdentity,
) {
  return {
    id: randomUUID(),
    claimId: claim.id,
    fromStatus,
    toStatus,
    actorRole,
    actorIdentity,
    changedAt: claim.updatedAt,
  };
}

function compareMessages(left, right) {
  const timestampDifference = compareTimestampPrecision(
    left.createdAt,
    right.createdAt,
  );
  return timestampDifference || compareUuidText(left.id, right.id);
}

function compareMessageCursor(message, createdAt, id) {
  const timestampDifference = compareTimestampPrecision(
    message.createdAt,
    createdAt,
  );
  return timestampDifference || compareUuidText(message.id, id);
}

function compareTimestampPrecision(left, right) {
  const timestampDifference = Date.parse(left) - Date.parse(right);
  if (Number.isFinite(timestampDifference) && timestampDifference !== 0) {
    return timestampDifference;
  }
  const leftFraction =
    left.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i)?.[1] ?? "";
  const rightFraction =
    right.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i)?.[1] ?? "";
  return (
    Number(leftFraction.slice(3, 6).padEnd(3, "0")) -
    Number(rightFraction.slice(3, 6).padEnd(3, "0"))
  );
}

function compareUuidText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertUuid(value, message) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new Error(message);
  }
}

function readDbAnnouncement(row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    message: row.message,
    isActive: row.is_active,
    isPinned: row.is_pinned,
    overlayEnabled: row.overlay_enabled,
    overlayPosition: row.overlay_position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
  };
}

function readDbBusinessSettings(row) {
  return {
    mobileMoneyNumber: row.mobile_money_number,
    mobileMoneyAccountName: row.mobile_money_account_name,
    whatsAppNumber: row.whatsapp_number,
    deliveryInformation: row.delivery_information,
    shoppingInstructions: row.shopping_instructions,
    paymentInstructions: row.payment_instructions,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

function readSessionOverlay(value) {
  if (
    !value ||
    typeof value.id !== "string" ||
    typeof value.sessionId !== "string" ||
    typeof value.title !== "string" ||
    typeof value.message !== "string" ||
    ![
      "top-left",
      "top-center",
      "top-right",
      "center-left",
      "center",
      "center-right",
      "bottom-left",
      "bottom-center",
      "bottom-right",
    ].includes(value.position) ||
    !Number.isInteger(value.textSize ?? 20) ||
    (value.textSize ?? 20) < 14 ||
    (value.textSize ?? 20) > 32 ||
    typeof value.isActive !== "boolean" ||
    typeof value.isPinned !== "boolean" ||
    !(value.expiresAt === null || typeof value.expiresAt === "string")
  ) {
    throw new Error("Supabase returned an invalid live-session overlay.");
  }
  return { ...value, textSize: value.textSize ?? 20 };
}

function emptyCustomerModeration(sessionId, customerId, customerName = "") {
  return {
    sessionId,
    customerId,
    customerName,
    isMuted: false,
    mutedUntil: null,
    isBlocked: false,
    updatedAt: null,
    updatedByRole: null,
    updatedByIdentity: null,
  };
}

function readCustomerModeration(value) {
  if (
    !value ||
    typeof value.sessionId !== "string" ||
    typeof value.customerId !== "string" ||
    typeof value.customerName !== "string" ||
    typeof value.isMuted !== "boolean" ||
    !(
      value.mutedUntil === undefined ||
      value.mutedUntil === null ||
      (typeof value.mutedUntil === "string" &&
        !Number.isNaN(Date.parse(value.mutedUntil)))
    ) ||
    typeof value.isBlocked !== "boolean" ||
    (value.updatedAt !== null && typeof value.updatedAt !== "string") ||
    (value.updatedByRole !== null &&
      !adminRoles.has(value.updatedByRole)) ||
    (value.updatedByIdentity !== null &&
      typeof value.updatedByIdentity !== "string")
  ) {
    throw new Error("The customer moderation record is invalid.");
  }
  const mutedUntil = value.mutedUntil ?? null;
  return {
    ...value,
    mutedUntil,
    isMuted:
      value.isMuted &&
      (!mutedUntil || Date.parse(mutedUntil) > Date.now()),
  };
}

function readDbCustomerModeration(row) {
  return readCustomerModeration({
    sessionId: row.session_id,
    customerId: row.customer_id,
    customerName: row.customer_name,
    isMuted: row.is_muted,
    mutedUntil: row.muted_until ?? null,
    isBlocked: row.is_blocked,
    updatedAt: row.updated_at,
    updatedByRole: row.updated_by_role,
    updatedByIdentity: row.updated_by_identity,
  });
}

function readDbSessionOverlay(row) {
  const overlay = {
    id: row.id,
    sessionId: row.session_id,
    title: row.title,
    message: row.message,
    position: row.position,
    textSize: row.text_size ?? 20,
    isActive: row.is_active,
    isPinned: row.is_pinned,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (typeof row.created_by_role === "string") {
    Object.assign(overlay, {
      createdByRole: row.created_by_role,
      createdByIdentity: row.created_by_identity,
      updatedByRole: row.updated_by_role,
      updatedByIdentity: row.updated_by_identity,
    });
  }
  return overlay;
}

function readDbSessionHistory(row) {
  if (
    typeof row.started_by_identity !== "string" ||
    (row.ended_by_identity !== null &&
      typeof row.ended_by_identity !== "string")
  ) {
    throw new Error("Supabase returned invalid live-session actor identities.");
  }
  return {
    id: row.id,
    videoId: row.video_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    startedBy: row.started_by,
    startedByIdentity: row.started_by_identity,
    endedBy: row.ended_by,
    endedByIdentity: row.ended_by_identity,
  };
}

function readDbAudit(row) {
  if (typeof row.actor_identity !== "string") {
    throw new Error("Supabase returned an audit record without its actor identity.");
  }
  return {
    id: row.id,
    actorRole: row.actor_role,
    actorIdentity: row.actor_identity,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    details: row.details,
    createdAt: row.created_at,
  };
}

function sortAnnouncements(left, right) {
  return Number(right.isPinned) - Number(left.isPinned) ||
    Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
}
