import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SupabaseRestClient,
  SupabaseRestError,
} from "./supabaseRestClient.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const validRoles = new Set(["customer", "business-owner", "developer"]);
const adminRoles = new Set(["business-owner", "developer"]);

export class SharedLiveOperationsStore {
  #client;
  #filePath;
  #writeQueue = Promise.resolve();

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

  async getSnapshot(sessionId, { isAdmin = false } = {}) {
    if (this.isConfigured) {
      return this.#getSupabaseSnapshot(sessionId, isAdmin);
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
    return {
      persistenceMode: this.persistenceMode,
      messages: messages.slice(-100),
      hasOlderMessages: messages.length > 100,
      reactions: reactions.slice(-100),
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
        .sort(sortAnnouncements),
      businessSettings: state.businessSettings,
      sessionHistory: isAdmin ? state.sessionHistory.slice(-100).reverse() : [],
      auditLogs: isAdmin ? state.auditLogs.slice(-200).reverse() : [],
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
      const rows = await this.#client.request("POST", "rpc/page_live_messages", {
        body: {
          p_session_id: sessionId,
          p_before_created_at: beforeCreatedAt,
          p_before_id: beforeId,
          p_limit: limit,
          p_include_removed: includeRemoved,
        },
      });
      if (!Array.isArray(rows)) {
        throw new Error("Supabase returned an invalid live-comment page.");
      }
      const messages = rows.map(readDbMessage);
      return { messages, hasMore: messages.length === limit };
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

  async createMessage(message) {
    assertValidRole(message.actorRole);
    if (message.actorRole !== "customer") {
      assertActorIdentity(message.actorIdentity);
    }
    if (this.isConfigured) {
      const result = await this.#client.request("POST", "rpc/create_live_message", {
        body: {
          p_session_id: message.sessionId,
          p_customer_id: message.customerId,
          p_author_name: message.authorName,
          p_actor_role: message.actorRole,
          p_actor_identity: message.actorIdentity,
          p_message: message.message,
        },
      });
      return {
        message: readMessage(result?.message),
        claim: result?.claim ? readClaim(result.claim) : null,
      };
    }

    return this.#mutate((state) => {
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
      state.messages = state.messages.slice(-5000);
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
      state.reactions = state.reactions.slice(-5000);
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

  async updateClaim(claimId, update) {
    assertAdminRole(update.actorRole);
    assertActorIdentity(update.actorIdentity);
    if (this.isConfigured) {
      const result = await this.#client.request("POST", "rpc/update_live_claim", {
        body: {
          p_claim_id: claimId,
          p_status: update.status,
          p_garment_label: update.garmentLabel,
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
            updatedAt: now,
            updatedByRole: actorRole,
            updatedByIdentity: actorIdentity,
          })
        : {
            ...overlay,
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

  async #getSupabaseSnapshot(sessionId, isAdmin) {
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
              ? "id,session_id,title,message,position,is_active,is_pinned,expires_at,created_at,updated_at,created_by_role,created_by_identity,updated_by_role,updated_by_identity"
              : "id,session_id,title,message,position,is_active,is_pinned,expires_at,created_at,updated_at",
            order: "updated_at.desc",
            limit: "100",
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
            limit: "100",
          },
        })
      : Promise.resolve([]);
    const reactionsPromise = sessionId
      ? this.#client.request("GET", "live_reactions", {
          query: {
            session_id: `eq.${sessionId}`,
            select: "id,session_id,customer_id,author_name,actor_role,emoji,created_at",
            order: "created_at.asc",
            limit: "100",
          },
        })
      : Promise.resolve([]);
    const claimsPromise = isAdmin
      ? this.#client.request("GET", "live_claims", {
          query: {
            select:
              "id,message_id,session_id,customer_id,tiktok_name,status,garment_label,notes,created_at,updated_at,updated_by",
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
      messageRows,
      reactionRows,
      claimRows,
      historyRows,
      auditRows,
    ] = await Promise.all([
      settingsPromise,
      announcementsPromise,
      sessionOverlaysPromise,
      messagesPromise,
      reactionsPromise,
      claimsPromise,
      historyPromise,
      auditPromise,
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
    return {
      persistenceMode: this.persistenceMode,
      messages: assertRows(messageRows, "live messages")
        .map(readDbMessage)
        .reverse(),
      hasOlderMessages:
        assertRows(messageRows, "live messages").length === 100,
      reactions: assertRows(reactionRows, "live reactions").map(readDbReaction),
      claims,
      claimStatusHistoryAvailable,
      announcements: assertRows(announcementRows, "announcements").map(
        readDbAnnouncement,
      ),
      sessionOverlays: assertRows(
        sessionOverlayRows,
        "live-session overlays",
      ).map(readDbSessionOverlay),
      businessSettings: readDbBusinessSettings(settingsRows[0]),
      sessionHistory: assertRows(historyRows, "session history").map(
        readDbSessionHistory,
      ),
      auditLogs: assertRows(auditRows, "audit records").map(readDbAudit),
    };
  }

  async #readState() {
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
        !Array.isArray(state.claimStatusHistory ?? []) ||
        !Array.isArray(state.announcements) ||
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
      const emptyState = createEmptyState();
      return {
        ...emptyState,
        ...state,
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
    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const result = mutator(state);
      await this.#writeState(state);
      return result;
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async #writeState(state) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    const temporaryPath = resolve(
      dirname(this.#filePath),
      `.${basename(this.#filePath)}.${randomUUID()}.tmp`,
    );
    try {
      await writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
      await rename(temporaryPath, this.#filePath);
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

function createEmptyState() {
  return {
    messages: [],
    reactions: [],
    claims: [],
    claimStatusHistory: [],
    announcements: [],
    sessionOverlays: [],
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

function assertRows(rows, label, expectedCount) {
  if (
    !Array.isArray(rows) ||
    (expectedCount !== undefined && rows.length !== expectedCount)
  ) {
    throw new Error(`Supabase returned invalid ${label}.`);
  }
  return rows;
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
    typeof value.status !== "string"
  ) {
    throw new Error("Supabase returned an invalid garment claim.");
  }
  return value;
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
    typeof row.status !== "string"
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
    !["top-center", "bottom-center"].includes(value.position) ||
    typeof value.isActive !== "boolean" ||
    typeof value.isPinned !== "boolean" ||
    !(value.expiresAt === null || typeof value.expiresAt === "string")
  ) {
    throw new Error("Supabase returned an invalid live-session overlay.");
  }
  return value;
}

function readDbSessionOverlay(row) {
  const overlay = {
    id: row.id,
    sessionId: row.session_id,
    title: row.title,
    message: row.message,
    position: row.position,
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
