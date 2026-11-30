import bcrypt from "bcryptjs";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import dotenv from "dotenv";
import express from "express";
import {
  constantTimeMatches,
  createSignedSession,
  verifySignedSession,
} from "./authTokens.js";
import { CustomerIdentityStore } from "./customerIdentityStore.js";
import { DatabaseControlCentre } from "./databaseControlCentre.js";
import { LiveRoomStore } from "./liveRoomStore.js";
import { SharedLiveOperationsStore } from "./sharedLiveOperationsStore.js";
import { SupabaseLiveRoomStore } from "./supabaseLiveRoomStore.js";
import {
  createPushNotificationWorker,
  sendDiagnosticPushNotifications,
  sendLiveSessionNotifications,
} from "./pushNotifications.js";
import { PushSubscriptionStore } from "./pushSubscriptionStore.js";
import { SupabasePushSubscriptionStore } from "./supabasePushSubscriptionStore.js";
import {
  isSupportedPushEndpoint,
  isValidPushSubscription,
} from "./pushEndpointValidation.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(currentDirectory, "../.env") });

const sessionLifetimeSeconds = 4 * 60 * 60;
const businessSubject = "daavis-live-demo-owner";
const developerSubject = "daavis-live-developer";

function logDashboardAuthEvent(event) {
  console.info("Dashboard authentication event.", JSON.stringify(event));
}

export function createApp({
  env = process.env,
  liveRoomStore: providedLiveRoomStore,
  customerIdentityStore: providedCustomerIdentityStore,
  sharedLiveOperationsStore: providedSharedLiveOperationsStore,
  databaseControlCentre: providedDatabaseControlCentre,
  startPushDeliveryWorker,
  dashboardAuthLogger = logDashboardAuthEvent,
} = {}) {
  const expectedBusinessUsername = env.DEV_AUTH_USERNAME;
  const expectedBusinessPassword = env.DEV_AUTH_PASSWORD;
  const signingSecret = env.DEV_SESSION_SECRET;
  const developerUsername = env.DEV_ADMIN_USERNAME;
  const developerPasswordHash = env.DEV_ADMIN_PASSWORD_HASH;
  const hasSupabaseUrl = isConfiguredValue(env.SUPABASE_URL);
  const hasSupabaseServiceKey = isConfiguredValue(
    env.SUPABASE_SERVICE_ROLE_KEY,
  );
  const hasSupabaseConfiguration = hasSupabaseUrl && hasSupabaseServiceKey;
  const shouldStartPushDeliveryWorker =
    startPushDeliveryWorker ?? (env.NODE_ENV === "production");
  const app = express();
  const liveRoomClients = new Set();
  const liveSessionClients = new Set();
  const liveOperationsClients = new Set();
  const recentErrors = [];
  const messageRateLimits = new Map();
  const dashboardAuthRateLimits = new Map();
  const cleanupPreviews = new Map();
  const pushSubscriptionRateLimits = new Map();
  let pushStore;
  let databaseControlCentre = providedDatabaseControlCentre;
  let liveRoomStore = providedLiveRoomStore;
  let customerIdentityStore = providedCustomerIdentityStore;
  let sharedLiveOperationsStore = providedSharedLiveOperationsStore;

  if (!expectedBusinessUsername || !expectedBusinessPassword) {
    throw new Error("Set DEV_AUTH_USERNAME and DEV_AUTH_PASSWORD in backend/.env.");
  }
  if (!signingSecret || signingSecret.length < 32) {
    throw new Error("DEV_SESSION_SECRET in backend/.env must be at least 32 characters.");
  }
  if (hasSupabaseUrl !== hasSupabaseServiceKey) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.",
    );
  }
  if (
    !hasSupabaseConfiguration &&
    env.NODE_ENV !== "development" &&
    env.NODE_ENV !== "test"
  ) {
    throw new Error(
      "Supabase persistence is required outside development and test environments.",
    );
  }

  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  app.use("/api", (_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });

  app.post("/api/dev-auth/login", async (request, response) => {
    if (!allowDashboardAuthAttempt(dashboardAuthRateLimits, request)) {
      response.status(429).json({ error: "Too many dashboard login attempts." });
      return;
    }
    const { username, password } = request.body ?? {};
    if (typeof username !== "string" || typeof password !== "string") {
      recordDashboardAuthentication("business-owner", null, "invalid_credentials");
      response.status(400).json({ error: "Username and password are required." });
      return;
    }

    const usernameMatches = constantTimeMatches(username, expectedBusinessUsername);
    const passwordMatches = constantTimeMatches(password, expectedBusinessPassword);
    if (!usernameMatches || !passwordMatches) {
      recordDashboardAuthentication("business-owner", null, "invalid_credentials");
      response.status(401).json({ error: "Invalid username or password." });
      return;
    }

    recordDashboardAuthentication("business-owner", expectedBusinessUsername);
    response.json(createSignedSession(businessSubject, signingSecret, sessionLifetimeSeconds));
  });

  app.get("/api/dev-auth/session", (request, response) => {
    const claims = getAuthenticatedClaims(request, signingSecret, businessSubject);
    if (!claims) {
      response.status(401).json({ error: "Demo session is missing or invalid." });
      return;
    }

    response.json({ authenticated: true, expiresAt: claims.expiresAt * 1000 });
  });

  app.post("/api/dev-admin/login", async (request, response) => {
    if (!allowDashboardAuthAttempt(dashboardAuthRateLimits, request)) {
      response.status(429).json({ error: "Too many dashboard login attempts." });
      return;
    }
    const { username, password } = request.body ?? {};
    if (typeof username !== "string" || typeof password !== "string") {
      recordDashboardAuthentication("developer", null, "invalid_credentials");
      response.status(400).json({ error: "Username and password are required." });
      return;
    }

    if (
      typeof developerUsername !== "string" ||
      typeof developerPasswordHash !== "string" ||
      !isStrongBcryptHash(developerPasswordHash)
    ) {
      recordDashboardAuthentication("developer", null, "not_configured");
      response.status(503).json({
        error: "Developer login is not configured. Run the private setup script.",
      });
      return;
    }

    const [usernameMatches, passwordMatches] = await Promise.all([
      Promise.resolve(constantTimeMatches(username, developerUsername)),
      bcrypt.compare(password, developerPasswordHash),
    ]);
    if (!usernameMatches || !passwordMatches) {
      recordDashboardAuthentication("developer", null, "invalid_credentials");
      response.status(401).json({ error: "Invalid username or password." });
      return;
    }

    recordDashboardAuthentication("developer", developerUsername);
    response.json(createSignedSession(developerSubject, signingSecret, sessionLifetimeSeconds));
  });

  app.get("/api/dev-admin/session", (request, response) => {
    const claims = getAuthenticatedClaims(request, signingSecret, developerSubject);
    if (!claims) {
      response.status(401).json({ error: "Developer session is missing or invalid." });
      return;
    }

    response.json({ authenticated: true, expiresAt: claims.expiresAt * 1000 });
  });

  app.get("/api/dev-admin/protected", requireDeveloper(signingSecret), (_request, response) => {
    response.json({ authorized: true, role: "developer" });
  });

  app.get("/api/customer/identity", async (request, response) => {
    const store = getCustomerIdentityStore();
    if (!store.isConfigured) {
      sendCustomerIdentityNotConfigured(response);
      return;
    }

    const deviceCredential = getCustomerDeviceCredential(request);
    if (!deviceCredential) {
      response.status(401).json({ error: "Customer recognition is not available." });
      return;
    }

    const customer = await store.findByCredential(deviceCredential);
    if (!customer) {
      clearCustomerDeviceCookie(response, env);
      response.status(401).json({ error: "Customer recognition is not available." });
      return;
    }

    setCustomerDeviceCookie(response, deviceCredential, env);
    response.json({ customer: toPublicCustomer(customer) });
  });

  app.post("/api/customer/identity", async (request, response) => {
    const tiktokName = validateTikTokName(request.body?.tiktokName);
    if (!tiktokName) {
      response.status(400).json({
        error: "Enter a valid TikTok name of 1 to 80 characters.",
      });
      return;
    }

    const store = getCustomerIdentityStore();
    if (!store.isConfigured) {
      sendCustomerIdentityNotConfigured(response);
      return;
    }

    const existingCredential = getCustomerDeviceCredential(request);
    const existingCustomer = existingCredential
      ? await store.updateName(existingCredential, tiktokName)
      : null;
    if (existingCustomer) {
      setCustomerDeviceCookie(response, existingCredential, env);
      response.json({ customer: toPublicCustomer(existingCustomer) });
      return;
    }

    const created = await store.create(tiktokName);
    setCustomerDeviceCookie(response, created.deviceCredential, env);
    response.status(201).json({ customer: toPublicCustomer(created.customer) });
  });

  app.get(["/api/live/youtube", "/api/live-room/youtube"], async (_request, response) => {
    response.json({ connection: await getLiveRoomStore().getYouTubeConnection() });
  });

  app.get(
    ["/api/live/youtube/events", "/api/live-room/youtube/events"],
    async (request, response) => {
    const client = {
      response,
      initializing: true,
      pendingEvents: [],
      eventName: request.path.startsWith("/api/live/")
        ? "youtube:update"
        : "connection",
    };
    response.set({
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
    });
    liveRoomClients.add(client);

    const heartbeat = setInterval(() => {
      if (!response.destroyed) {
        response.write(": heartbeat\n\n");
      }
    }, 25_000);
    response.on("close", () => {
      clearInterval(heartbeat);
      liveRoomClients.delete(client);
    });
    response.flushHeaders();

    const connection = await getLiveRoomStore().getYouTubeConnection();
    if (response.destroyed) {
      return;
    }

    response.write(serializeLiveRoomEvent(connection, client.eventName));
    client.initializing = false;
    for (const payload of client.pendingEvents) {
      if (!response.destroyed) {
        response.write(payload);
      }
    }
    client.pendingEvents.length = 0;
    },
  );

  app.get("/api/live-room/session", async (_request, response) => {
    response.json({ session: await getLiveRoomStore().getLiveSession() });
  });

  app.get("/api/live-room/session/events", async (_request, response) => {
    const client = {
      response,
      initializing: true,
      pendingEvents: [],
    };
    response.set({
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
    });
    liveSessionClients.add(client);

    const heartbeat = setInterval(() => {
      if (!response.destroyed) {
        response.write(": heartbeat\n\n");
      }
    }, 25_000);
    response.on("close", () => {
      clearInterval(heartbeat);
      liveSessionClients.delete(client);
    });
    response.flushHeaders();

    const session = await getLiveRoomStore().getLiveSession();
    if (response.destroyed) {
      return;
    }

    response.write(serializeLiveSessionEvent(session));
    client.initializing = false;
    for (const payload of client.pendingEvents) {
      if (!response.destroyed) {
        response.write(payload);
      }
    }
    client.pendingEvents.length = 0;
  });

  app.post("/api/live-room/session/start", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const connection = await getLiveRoomStore().getYouTubeConnection();
    if (!connection) {
      response.status(409).json({
        error: "Connect a YouTube video before starting the Daavi's Live session.",
      });
      return;
    }

    const updatedBy = getDashboardRole(claims.sub, businessSubject);
    const result = await getLiveRoomStore().setLiveSession(
      true,
      updatedBy,
      connection.videoId,
      getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      ),
    );
    if (result.changed) {
      publishLiveSession(result.session);
      publishLiveOperations();
    }

    let notifications = { status: result.changed ? "not-configured" : "not-sent" };
    if (result.changed && hasPushConfiguration(env)) {
      try {
        const delivery = await sendLiveSessionNotifications({
          appOrigin: env.APP_PUBLIC_ORIGIN,
          sessionId: result.session.sessionId,
          videoId: result.session.videoId,
          store: getPushStore(),
          vapidPrivateKey: env.VAPID_PRIVATE_KEY,
          vapidPublicKey: env.VAPID_PUBLIC_KEY,
          vapidSubject: env.VAPID_SUBJECT,
        });
        notifications = { status: "attempted", ...delivery };
      } catch (error) {
        if (isPushConfigurationError(error)) {
          notifications = { status: "not-configured" };
          console.warn("Live session started, but push delivery is not configured.");
        } else {
          notifications = { status: "failed" };
          console.error(
            "Live-session push delivery failed.",
            error instanceof Error ? error.name : "UnknownError",
          );
        }
      }
    } else if (result.changed) {
      console.warn("Live session started, but push delivery is not configured.");
    }

    response.json({
      session: result.session,
      changed: result.changed,
      notifications,
    });
  });

  app.post("/api/live-room/session/end", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const result = await getLiveRoomStore().setLiveSession(
      false,
      getDashboardRole(claims.sub, businessSubject),
      null,
      getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      ),
    );
    if (result.changed) {
      publishLiveSession(result.session);
      publishLiveOperations();
      const operationsStore = getSharedLiveOperationsStore();
      if (operationsStore.persistenceMode === "local-json") {
        await operationsStore.deactivateSessionOverlays(
          result.session.sessionId,
          getDashboardRole(claims.sub, businessSubject),
          getDashboardIdentity(
            claims.sub,
            businessSubject,
            expectedBusinessUsername,
            developerUsername,
          ),
        );
      }
    }
    response.json({ session: result.session, changed: result.changed });
  });

  app.put(["/api/live/youtube", "/api/live-room/youtube"], async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const videoId = request.body?.videoId;
    if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      response.status(400).json({
        error: "A verified YouTube video ID is required.",
      });
      return;
    }

    const updatedBy =
      claims.sub === developerSubject ? "developer" : "business-owner";
    const connection = await getLiveRoomStore().setYouTubeConnection(
      videoId,
      updatedBy,
      getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      ),
    );
    publishYouTubeConnection(connection);
    publishLiveOperations();
    response.json({ connection });
  });

  app.patch(["/api/live/youtube", "/api/live-room/youtube"], async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    if (request.body?.status !== "ended") {
      response.status(400).json({ error: "The YouTube broadcast status is invalid." });
      return;
    }

    const updatedBy =
      claims.sub === developerSubject ? "developer" : "business-owner";
    const connection = await getLiveRoomStore().endYouTubeConnection(
      updatedBy,
      getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      ),
    );
    if (!connection || connection.status !== "ended") {
      response.status(409).json({
        error: "There is no verified active YouTube broadcast to end.",
      });
      return;
    }
    publishYouTubeConnection(connection);
    publishLiveOperations();
    response.json({ connection });
  });

  app.delete(["/api/live/youtube", "/api/live-room/youtube"], async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const updatedBy =
      claims.sub === developerSubject ? "developer" : "business-owner";
    await getLiveRoomStore().clearYouTubeConnection(
      updatedBy,
      getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      ),
    );
    publishYouTubeConnection(null);
    publishLiveOperations();
    response.json({ connection: null });
  });

  app.get("/api/live-room/operations", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (
      (request.get("authorization") ?? "").startsWith("Bearer ") &&
      !claims
    ) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    const session = await getLiveRoomStore().getLiveSession();
    const snapshot = await getSharedLiveOperationsStore().getSnapshot(
      session.sessionId,
      { isAdmin: Boolean(claims) },
    );
    if (!claims && session.status !== "live") {
      snapshot.sessionOverlays = [];
    }
    if (claims && snapshot.persistenceMode === "local-json") {
      snapshot.sessionHistory = await getLiveRoomStore().getHistory();
      snapshot.auditLogs = [
        ...snapshot.auditLogs,
        ...(await getLiveRoomStore().getAuditHistory()),
      ]
        .sort(
          (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt),
        )
        .slice(0, 200);
    }
    response.json({
      session,
      ...(!claims ? redactCustomerIdentifiers(snapshot) : snapshot),
    });
  });

  app.get("/api/live-room/messages", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (
      (request.get("authorization") ?? "").startsWith("Bearer ") &&
      !claims
    ) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const sessionId = validateUuid(request.query.sessionId);
    if (!sessionId) {
      response.status(400).json({ error: "A valid live-session ID is required." });
      return;
    }
    if (!claims) {
      const currentSession = await getLiveRoomStore().getLiveSession();
      if (currentSession.sessionId !== sessionId) {
        response.status(404).json({ error: "The live-comment history is unavailable." });
        return;
      }
    }

    const beforeCreatedAt =
      request.query.beforeCreatedAt === undefined
        ? null
        : validateCursorDate(request.query.beforeCreatedAt);
    const beforeId =
      request.query.beforeId === undefined
        ? null
        : validateUuid(request.query.beforeId);
    const limit =
      request.query.limit === undefined ? 50 : Number(request.query.limit);
    if (
      (request.query.beforeCreatedAt !== undefined && !beforeCreatedAt) ||
      (request.query.beforeId !== undefined && !beforeId) ||
      ((beforeCreatedAt === null) !== (beforeId === null)) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      response.status(400).json({ error: "The live-comment page request is invalid." });
      return;
    }

    try {
      const page = await getSharedLiveOperationsStore().getMessagePage(
        sessionId,
        {
          beforeCreatedAt,
          beforeId,
          limit,
          includeRemoved: Boolean(claims),
        },
      );
      response.json({
        ...page,
        messages: claims
          ? page.messages
          : page.messages.map(({ customerId, ...message }) => message),
      });
    } catch (error) {
      if (error?.status === 404) {
        response.status(503).json({
          code: "COMMENT_PAGINATION_UNAVAILABLE",
          error:
            "Complete comment history is awaiting the approved pagination database migration.",
        });
        return;
      }
      throw error;
    }
  });

  app.get("/api/live-room/operations/events", (request, response) => {
    const client = {
      response,
      initializing: true,
      pendingEvents: [],
    };
    response.set({
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream",
      "X-Accel-Buffering": "no",
    });
    liveOperationsClients.add(client);

    const heartbeat = setInterval(() => {
      if (!response.destroyed) {
        response.write(": heartbeat\n\n");
      }
    }, 25_000);
    response.on("close", () => {
      clearInterval(heartbeat);
      liveOperationsClients.delete(client);
    });
    response.flushHeaders();
    response.write(serializeLiveOperationsEvent());
    client.initializing = false;
  });

  app.post("/api/live-room/messages", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    if (!claims && getCustomerIdentityStore().isConfigured && !customer) {
      response.status(401).json({ error: "Customer recognition is required to comment." });
      return;
    }
    const message = validateText(request.body?.message, 280);
    if (!message) {
      response.status(400).json({ error: "Write a comment of 1 to 280 characters." });
      return;
    }

    const session = await getLiveRoomStore().getLiveSession();
    if (session.status !== "live" || !session.sessionId) {
      response.status(409).json({ error: "Daavi's Live is currently offline." });
      return;
    }

    const actorRole = claims
      ? getDashboardRole(claims.sub, businessSubject)
      : "customer";
    const authorName = claims
      ? actorRole === "developer"
        ? "Developer"
        : "Daavi's Live"
      : customer?.tiktokName ?? validateTikTokName(request.body?.authorName);
    if (!authorName) {
      response.status(401).json({
        error: "Enter your TikTok name before sending a comment.",
      });
      return;
    }
    if (actorRole === "customer" && !allowCustomerMessage(request, customer?.id)) {
      response.status(429).json({
        error: "Please wait a moment before sending another comment.",
      });
      return;
    }

    const result = await getSharedLiveOperationsStore().createMessage({
      sessionId: session.sessionId,
      customerId: customer?.id ?? null,
      authorName,
      actorRole,
      actorIdentity: claims
        ? getDashboardIdentity(
            claims.sub,
            businessSubject,
            expectedBusinessUsername,
            developerUsername,
          )
        : authorName,
      message,
    });
    publishLiveOperations();
    response.status(201).json(result);
  });

  app.post("/api/live-room/reactions", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    if (!claims && getCustomerIdentityStore().isConfigured && !customer) {
      response.status(401).json({ error: "Customer recognition is required to react." });
      return;
    }
    const emoji = request.body?.emoji;
    if (!["❤️", "👏", "🔥", "😍"].includes(emoji)) {
      response.status(400).json({ error: "Choose a supported reaction." });
      return;
    }

    const session = await getLiveRoomStore().getLiveSession();
    if (session.status !== "live" || !session.sessionId) {
      response.status(409).json({ error: "Daavi's Live is currently offline." });
      return;
    }

    const actorRole = claims
      ? getDashboardRole(claims.sub, businessSubject)
      : "customer";
    const authorName = claims
      ? actorRole === "developer"
        ? "Developer"
        : "Daavi's Live"
      : customer?.tiktokName ?? validateTikTokName(request.body?.authorName);
    if (!authorName) {
      response.status(401).json({
        error: "Enter your TikTok name before sending a reaction.",
      });
      return;
    }
    if (actorRole === "customer" && !allowCustomerMessage(request, customer?.id)) {
      response.status(429).json({
        error: "Please wait a moment before sending another reaction.",
      });
      return;
    }

    const reaction = await getSharedLiveOperationsStore().createReaction({
      sessionId: session.sessionId,
      customerId: customer?.id ?? null,
      authorName,
      actorRole,
      actorIdentity: claims
        ? getDashboardIdentity(
            claims.sub,
            businessSubject,
            expectedBusinessUsername,
            developerUsername,
          )
        : authorName,
      emoji,
    });
    publishLiveOperations();
    response.status(201).json({ reaction });
  });

  app.delete(
    "/api/live-room/messages/:messageId",
    requireDashboard(signingSecret),
    async (request, response) => {
      const messageId = validateUuid(request.params.messageId);
      if (!messageId) {
        response.status(400).json({ error: "A valid comment ID is required." });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const result = await getSharedLiveOperationsStore().removeMessage(
        messageId,
        getDashboardRole(claims.sub, businessSubject),
        getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      );
      publishLiveOperations();
      response.json({ removed: true, ...result });
    },
  );

  app.patch(
    "/api/live-room/claims/:claimId",
    requireDashboard(signingSecret),
    async (request, response) => {
      const claimId = validateUuid(request.params.claimId);
      const status = request.body?.status;
      const garmentLabel = validateText(request.body?.garmentLabel ?? "", 120, true);
      const notes = validateText(request.body?.notes ?? "", 500, true);
      if (
        !claimId ||
        !["new", "noted", "labelled", "completed", "cancelled"].includes(status) ||
        garmentLabel === null ||
        notes === null
      ) {
        response.status(400).json({ error: "The garment claim update is invalid." });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const claim = await getSharedLiveOperationsStore().updateClaim(claimId, {
        status,
        garmentLabel,
        notes,
        actorRole: getDashboardRole(claims.sub, businessSubject),
        actorIdentity: getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      });
      publishLiveOperations();
      response.json({ claim });
    },
  );

  app.post(
    "/api/live-room/announcements",
    requireDashboard(signingSecret),
    async (request, response) => {
      const id =
        request.body?.id === undefined || request.body?.id === null
          ? null
          : validateUuid(request.body.id);
      const kind = request.body?.kind;
      const title = validateText(request.body?.title, 100);
      const message = validateText(request.body?.message, 1000);
      const overlayEnabled = request.body?.overlayEnabled ?? false;
      const overlayPosition = request.body?.overlayPosition ?? "top-center";
      if (
        (request.body?.id != null && !id) ||
        !["general", "mobile-money", "whatsapp", "delivery", "shopping-instructions"].includes(kind) ||
        !title ||
        !message ||
        typeof request.body?.isActive !== "boolean" ||
        typeof request.body?.isPinned !== "boolean" ||
        typeof overlayEnabled !== "boolean" ||
        !["top-center", "bottom-center"].includes(overlayPosition)
      ) {
        response.status(400).json({ error: "The announcement details are invalid." });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const announcement = await getSharedLiveOperationsStore().saveAnnouncement(
        {
          id,
          kind,
          title,
          message,
          isActive: request.body.isActive,
          isPinned: request.body.isPinned,
          overlayEnabled,
          overlayPosition,
        },
        getDashboardRole(claims.sub, businessSubject),
        getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      );
      publishLiveOperations();
      response.json({ announcement });
    },
  );

  app.post(
    "/api/live-room/overlays",
    requireDashboard(signingSecret),
    async (request, response) => {
      const id =
        request.body?.id === undefined || request.body?.id === null
          ? null
          : validateUuid(request.body.id);
      const sessionId = validateUuid(request.body?.sessionId);
      const title = validateText(request.body?.title ?? "", 100, true);
      const message = validateText(request.body?.message, 280);
      const position = request.body?.position;
      const expiresAt =
        request.body?.expiresAt === undefined || request.body?.expiresAt === null
          ? null
          : validateCursorDate(request.body.expiresAt);
      if (
        (request.body?.id != null && !id) ||
        !sessionId ||
        title === null ||
        !message ||
        !["top-center", "bottom-center"].includes(position) ||
        typeof request.body?.isActive !== "boolean" ||
        typeof request.body?.isPinned !== "boolean" ||
        (request.body?.expiresAt != null && !expiresAt) ||
        (request.body?.isActive &&
          expiresAt !== null &&
          Date.parse(expiresAt) <= Date.now())
      ) {
        response.status(400).json({ error: "The live overlay details are invalid." });
        return;
      }
      const session = await getLiveRoomStore().getLiveSession();
      if (
        session.status !== "live" ||
        session.sessionId !== sessionId
      ) {
        response.status(409).json({
          error: "Overlays can only be changed for the current live session.",
        });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const overlay = await getSharedLiveOperationsStore().saveSessionOverlay(
        {
          id,
          sessionId,
          title,
          message,
          position,
          isActive: request.body.isActive,
          isPinned: request.body.isPinned,
          expiresAt,
        },
        getDashboardRole(claims.sub, businessSubject),
        getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      );
      publishLiveOperations();
      response.json({ overlay });
    },
  );

  app.delete(
    "/api/live-room/announcements/:announcementId",
    requireDashboard(signingSecret),
    async (request, response) => {
      const announcementId = validateUuid(request.params.announcementId);
      if (!announcementId) {
        response.status(400).json({ error: "A valid announcement ID is required." });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const result = await getSharedLiveOperationsStore().deleteAnnouncement(
        announcementId,
        getDashboardRole(claims.sub, businessSubject),
        getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      );
      publishLiveOperations();
      response.json(result);
    },
  );

  app.put(
    "/api/live-room/settings",
    requireDashboard(signingSecret),
    async (request, response) => {
      const settings = {
        mobileMoneyNumber: validateText(
          request.body?.mobileMoneyNumber ?? "",
          40,
          true,
        ),
        mobileMoneyAccountName: validateText(
          request.body?.mobileMoneyAccountName ?? "",
          100,
          true,
        ),
        whatsAppNumber: validateText(request.body?.whatsAppNumber ?? "", 40, true),
        deliveryInformation: validateText(
          request.body?.deliveryInformation ?? "",
          500,
          true,
        ),
        shoppingInstructions: validateText(
          request.body?.shoppingInstructions ?? "",
          500,
          true,
        ),
        paymentInstructions: validateText(
          request.body?.paymentInstructions ?? "",
          500,
          true,
        ),
      };
      if (Object.values(settings).some((value) => value === null)) {
        response.status(400).json({ error: "Business information is invalid." });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const businessSettings =
        await getSharedLiveOperationsStore().saveBusinessSettings(
          settings,
          getDashboardRole(claims.sub, businessSubject),
          getDashboardIdentity(
            claims.sub,
            businessSubject,
            expectedBusinessUsername,
            developerUsername,
          ),
        );
      publishLiveOperations();
      response.json({ businessSettings });
    },
  );

  app.get(
    "/api/dev-admin/system/health",
    requireDeveloper(signingSecret),
    async (_request, response) => {
      const roomStore = getLiveRoomStore();
      const operationsStore = getSharedLiveOperationsStore();
      const databaseReport = await getDatabaseControlCentre()
        .inspect()
        .catch(() => null);
      const operationsCheck = await settleCheck(() =>
        operationsStore.checkDatabase(),
      );
      const roomCheck = await settleCheck(async () => {
        await roomStore.getYouTubeConnection();
        await roomStore.getLiveSession();
        if (typeof roomStore.checkDatabase === "function") {
          await roomStore.checkDatabase();
        }
        return true;
      });
      const connectionCheck = await settleCheck(() =>
        roomStore.getYouTubeConnection(),
      );
      const configuredUrl = isConfiguredValue(env.SUPABASE_URL);
      const configuredCredential = isConfiguredValue(
        env.SUPABASE_SERVICE_ROLE_KEY,
      );
      const databaseStatus =
        !configuredUrl && !configuredCredential
          ? "not-configured"
          : !configuredUrl || !configuredCredential
            ? "misconfigured"
          : databaseReport?.databaseOperational &&
              operationsCheck.ok &&
              roomCheck.ok
            ? "connected"
            : databaseReport?.apiReachable
              ? "incomplete"
              : "unavailable";
      response.json({
        checkedAt: new Date().toISOString(),
        backend: { status: "healthy" },
        database: {
          status: databaseStatus,
          persistenceMode: operationsStore.persistenceMode,
          configured: Boolean(configuredUrl && configuredCredential),
          urlConfigured: configuredUrl,
          serverCredentialConfigured: configuredCredential,
          apiReachable: databaseReport?.apiReachable ?? false,
          requiredTablesAvailable:
            databaseReport?.requiredTablesAvailable ?? false,
          requiredRpcsAvailable: databaseReport?.requiredRpcsAvailable ?? false,
          requiredRpcsExecutable:
            databaseReport?.requiredRpcsExecutable ?? false,
          rpcExecutionProbeScope:
            databaseReport?.rpcExecutionProbeScope ?? [],
          requiredRpcsNotExecuted:
            databaseReport?.requiredRpcsNotExecuted ?? [],
          operationsStoreOperational: operationsCheck.ok,
          liveRoomStoreOperational: roomCheck.ok,
          localDevelopmentStorageActive:
            !configuredUrl &&
            !configuredCredential &&
            env.NODE_ENV === "development",
          customerIdentities: !configuredUrl || !configuredCredential
            ? "not-configured"
            : databaseReport?.tables?.customer_identities?.available
              ? "available"
              : "unavailable",
        },
        realtime: {
          status: "sse-and-polling",
          activeStreams:
            liveRoomClients.size +
            liveSessionClients.size +
            liveOperationsClients.size,
        },
        youtube: {
          status: connectionCheck.ok && connectionCheck.value
            ? "url-connected"
            : connectionCheck.ok
              ? "not-configured"
              : "unavailable",
          broadcastStatus: "not-verified",
        },
        pwa: { status: "service-worker-managed-by-client" },
        push: {
          status: hasPushConfiguration(env) ? "configured" : "not-configured",
          configured: hasPushConfiguration(env),
          storageConfigured: getPushStorageMode(env) !== "not-configured",
          storageMode: getPushStorageMode(env),
          deliveryLifecycle: databaseReport?.pushNotificationDelivery
            ? "durable-per-subscription"
            : "unavailable",
          deliverySummary: databaseReport?.pushNotificationDelivery ?? null,
        },
        applicationVersion: env.APP_VERSION ?? null,
        recentErrors: [...recentErrors],
      });
    },
  );

  app.get(
    "/api/dev-admin/database/control-centre",
    requireDeveloper(signingSecret),
    async (_request, response) => {
      const report = await getDatabaseControlCentre().inspect();
      response.json({
        ...report,
        urlConfigured: Boolean(env.SUPABASE_URL),
        serverCredentialConfigured: Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
      });
    },
  );

  app.put(
    "/api/dev-admin/database/retention",
    requireDeveloper(signingSecret),
    async (request, response) => {
      const settings = validateRetentionSettings(request.body);
      if (!settings) {
        response.status(400).json({ error: "The retention settings are invalid." });
        return;
      }
      try {
        const saved = await getDatabaseControlCentre().saveRetentionSettings(
          settings,
          developerUsername,
        );
        response.json({ retention: saved });
      } catch (error) {
        if (error?.status === 404 || error?.status === 403) {
          response.status(503).json({
            code: "DATABASE_MIGRATION_REQUIRED",
            error:
              "Retention settings require the approved database migration and service-role permissions.",
          });
          return;
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/dev-admin/database/cleanup/preview",
    requireDeveloper(signingSecret),
    async (_request, response) => {
      try {
        const preview = await getDatabaseControlCentre().previewCleanup();
        const previewId = randomUUID();
        for (const [id, record] of cleanupPreviews) {
          if (record.expiresAt <= Date.now()) {
            cleanupPreviews.delete(id);
          }
        }
        cleanupPreviews.set(previewId, {
          actorIdentity: developerUsername,
          counts: preview,
          expiresAt: Date.now() + 5 * 60_000,
        });
        while (cleanupPreviews.size > 20) {
          cleanupPreviews.delete(cleanupPreviews.keys().next().value);
        }
        response.json({ previewId, counts: preview, expiresInSeconds: 300 });
      } catch (error) {
        if (error?.status === 404 || error?.status === 403) {
          response.status(503).json({
            code: "DATABASE_MIGRATION_REQUIRED",
            error:
              "Cleanup preview requires the approved database migration and service-role permissions.",
          });
          return;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/dev-admin/database/cleanup",
    requireDeveloper(signingSecret),
    async (request, response) => {
      const previewId = request.body?.previewId;
      const preview = cleanupPreviews.get(previewId);
      if (
        typeof previewId !== "string" ||
        !preview ||
        preview.expiresAt <= Date.now() ||
        preview.actorIdentity !== developerUsername ||
        request.body?.confirmation !== "CLEAN UP"
      ) {
        response.status(400).json({
          error:
            "A fresh cleanup preview and the exact confirmation text CLEAN UP are required.",
        });
        return;
      }
      cleanupPreviews.delete(previewId);

      try {
        const currentCounts =
          await getDatabaseControlCentre().previewCleanup();
        if (!sameJsonValue(preview.counts, currentCounts)) {
          response.status(409).json({
            code: "CLEANUP_PREVIEW_STALE",
            error:
              "Eligible record counts changed. Review a new cleanup preview before continuing.",
          });
          return;
        }
        const result = await getDatabaseControlCentre().runCleanup(
          developerUsername,
        );
        if (!result.ok) {
          response.status(503).json({
            error: "The database cleanup did not complete.",
            errorCode:
              typeof result.errorCode === "string" ? result.errorCode : null,
          });
          return;
        }
        response.json(result);
      } catch (error) {
        if (error?.status === 404 || error?.status === 403) {
          response.status(503).json({
            code: "DATABASE_MIGRATION_REQUIRED",
            error:
              "Cleanup requires the approved database migration and service-role permissions.",
          });
          return;
        }
        throw error;
      }
    },
  );

  app.get("/api/push/public-key", (_request, response) => {
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) {
      response.status(503).json({ error: "Push notifications are not configured." });
      return;
    }

    response.json({ publicKey: env.VAPID_PUBLIC_KEY });
  });

  app.post("/api/push/subscriptions", async (request, response) => {
    const subscription = request.body?.subscription;
    const subscriptionSize = Buffer.byteLength(
      JSON.stringify(subscription) ?? "",
      "utf8",
    );
    if (
      !allowPushSubscriptionWrite(
        pushSubscriptionRateLimits,
        request,
        isValidPushSubscription(subscription) ? subscription.endpoint : null,
      )
    ) {
      response.status(429).json({ error: "Too many push-subscription requests." });
      return;
    }
    if (subscriptionSize > 4_096) {
      response.status(413).json({ error: "The push subscription is too large." });
      return;
    }
    if (!isValidPushSubscription(subscription)) {
      response.status(400).json({ error: "A valid push subscription is required." });
      return;
    }

    try {
      const credential = getCustomerDeviceCredential(request);
      const customer = credential
        ? await getCustomerIdentityStore().findByCredential(credential)
        : null;
      await getPushStore().upsert(subscription, customer?.id ?? null);
      response.status(201).json({ saved: true });
    } catch (error) {
      if (isPushConfigurationError(error)) {
        response.status(503).json({ error: "Push subscription storage is not configured." });
        return;
      }
      throw error;
    }
  });

  app.delete("/api/push/subscriptions", async (request, response) => {
    const endpoint = request.body?.endpoint;
    if (
      !allowPushSubscriptionWrite(
        pushSubscriptionRateLimits,
        request,
        isSupportedPushEndpoint(endpoint) ? endpoint : null,
      )
    ) {
      response.status(429).json({ error: "Too many push-subscription requests." });
      return;
    }
    if (!isSupportedPushEndpoint(endpoint)) {
      response.status(400).json({ error: "A valid push endpoint is required." });
      return;
    }

    try {
      await getPushStore().remove(endpoint);
      response.json({ removed: true });
    } catch (error) {
      if (isPushConfigurationError(error)) {
        response.status(503).json({ error: "Push subscription storage is not configured." });
        return;
      }
      throw error;
    }
  });

  app.post(
    "/api/dev-admin/push/test",
    requireDeveloper(signingSecret),
    async (request, response) => {
      if (request.body?.confirm !== true) {
        response.status(400).json({
          error: "Confirm that the test notification may be sent to all subscribers.",
        });
        return;
      }

      try {
        await getSharedLiveOperationsStore().recordAudit(
          "developer",
          developerUsername,
          "push.diagnostic.requested",
          "push-notification",
          { audience: "all-subscribed-devices" },
        );
        const result = await sendDiagnosticPushNotifications({
          appOrigin: env.APP_PUBLIC_ORIGIN,
          store: getPushStore(),
          vapidPrivateKey: env.VAPID_PRIVATE_KEY,
          vapidPublicKey: env.VAPID_PUBLIC_KEY,
          vapidSubject: env.VAPID_SUBJECT,
        });
        response.json({ diagnosticTest: true, ...result });
      } catch (error) {
        if (isPushConfigurationError(error)) {
          response.status(503).json({ error: "Push notification delivery is not configured." });
          return;
        }
        throw error;
      }
    },
  );

  app.use((error, request, response, next) => {
    console.error(
      "Backend request failed.",
      request.method,
      request.path,
      error instanceof Error ? error.name : "UnknownError",
    );
    recentErrors.unshift({
      method: request.method,
      path: request.path,
      errorName: error instanceof Error ? error.name : "UnknownError",
      occurredAt: new Date().toISOString(),
    });
    recentErrors.length = Math.min(recentErrors.length, 20);
    if (response.headersSent) {
      next(error);
      return;
    }
    response
      .status(isApiError(error) ? error.status : 500)
      .json({
        error: isApiError(error)
          ? error.message
          : "The backend request could not be completed.",
      });
  });

  function getPushStore() {
    if (!pushStore) {
      const storageMode = getPushStorageMode(env);
      if (storageMode === "supabase") {
        pushStore = new SupabasePushSubscriptionStore({
          supabaseUrl: env.SUPABASE_URL,
          serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
          encryptionKey: env.PUSH_STORAGE_ENCRYPTION_KEY,
        });
      } else if (storageMode === "local-encrypted-file") {
        pushStore = new PushSubscriptionStore({
          encryptionKey: env.PUSH_STORAGE_ENCRYPTION_KEY,
          filePath: env.PUSH_SUBSCRIPTIONS_FILE,
        });
      } else {
        throw new Error(
          "Supabase push storage is not configured; local-file storage is available only in development.",
        );
      }
    }
    return pushStore;
  }

  function getDatabaseControlCentre() {
    if (!databaseControlCentre) {
      databaseControlCentre = new DatabaseControlCentre({
        supabaseUrl: env.SUPABASE_URL,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      });
    }
    return databaseControlCentre;
  }

  function getLiveRoomStore() {
    if (!liveRoomStore) {
      liveRoomStore = hasSupabaseConfiguration
        ? new SupabaseLiveRoomStore({
            supabaseUrl: env.SUPABASE_URL,
            serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
          })
        : new LiveRoomStore(env.LIVE_ROOM_CONFIG_FILE);
    }
    return liveRoomStore;
  }

  function getSharedLiveOperationsStore() {
    if (!sharedLiveOperationsStore) {
      sharedLiveOperationsStore = new SharedLiveOperationsStore({
        supabaseUrl: env.SUPABASE_URL,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
        filePath: env.LIVE_OPERATIONS_FILE,
      });
    }
    return sharedLiveOperationsStore;
  }

  function getCustomerIdentityStore() {
    if (!customerIdentityStore) {
      customerIdentityStore = new CustomerIdentityStore({
        supabaseUrl: env.SUPABASE_URL,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      });
    }
    return customerIdentityStore;
  }

  function recordDashboardAuthentication(
    subjectRole,
    actorIdentity,
    failureCode = null,
  ) {
    const succeeded = failureCode === null;
    const event = {
      actorRole: succeeded ? subjectRole : "system",
      actorIdentity: succeeded ? actorIdentity : "dashboard-auth",
      action: succeeded ? "auth.login.succeeded" : "auth.login.failed",
      resourceType: "dashboard-auth",
      details: { dashboardRole: subjectRole, failureCode },
      createdAt: new Date().toISOString(),
    };
    try {
      dashboardAuthLogger(event);
    } catch (error) {
      console.error(
        "Dashboard authentication event could not be logged.",
        error instanceof Error ? error.name : "UnknownError",
      );
    }
  }

  function publishLiveSession(session) {
    const payload = serializeLiveSessionEvent(session);
    for (const client of liveSessionClients) {
      if (client.response.destroyed) {
        continue;
      }
      if (client.initializing) {
        client.pendingEvents.push(payload);
      } else {
        client.response.write(payload);
      }
    }
  }

  function publishYouTubeConnection(connection) {
    for (const client of liveRoomClients) {
      if (client.response.destroyed) {
        continue;
      }
      const payload = serializeLiveRoomEvent(connection, client.eventName);
      if (client.initializing) {
        client.pendingEvents.push(payload);
      } else {
        client.response.write(payload);
      }
    }
  }

  function publishLiveOperations() {
    const payload = serializeLiveOperationsEvent();
    for (const client of liveOperationsClients) {
      if (client.response.destroyed) {
        continue;
      }
      if (client.initializing) {
        client.pendingEvents.push(payload);
      } else {
        client.response.write(payload);
      }
    }
  }

  async function getLiveActor(request) {
    const claims = getDashboardClaims(request, signingSecret);
    if (claims) {
      return { claims, customer: null };
    }
    const identityStore = getCustomerIdentityStore();
    if (!identityStore.isConfigured) {
      return { claims: null, customer: null };
    }
    const credential = getCustomerDeviceCredential(request);
    const customer = credential
      ? await identityStore.findByCredential(credential)
      : null;
    return { claims: null, customer };
  }

  function allowCustomerMessage(request, customerId) {
    const key = customerId ?? request.ip ?? "unknown-customer";
    const now = Date.now();
    const recent = messageRateLimits.get(key) ?? { lastAt: 0, times: [] };
    recent.times = recent.times.filter((timestamp) => now - timestamp < 60_000);
    if (now - recent.lastAt < 800 || recent.times.length >= 30) {
      messageRateLimits.set(key, recent);
      return false;
    }
    recent.lastAt = now;
    recent.times.push(now);
    messageRateLimits.set(key, recent);
    if (messageRateLimits.size > 2000) {
      for (const [storedKey, entry] of messageRateLimits) {
        if (entry.times.every((timestamp) => now - timestamp > 60_000)) {
          messageRateLimits.delete(storedKey);
        }
      }
    }
    return true;
  }

  function allowPushSubscriptionWrite(rateLimits, request, endpoint) {
    if (!allowRateLimitedRequest(rateLimits, request, 20)) {
      return false;
    }
    if (endpoint === null) {
      return true;
    }
    const endpointHash = createHash("sha256").update(endpoint).digest("hex");
    return allowRateLimitedRequest(
      rateLimits,
      request,
      5,
      `push-device:${endpointHash}`,
    );
  }

  function allowDashboardAuthAttempt(rateLimits, request) {
    return allowRateLimitedRequest(rateLimits, request, 10);
  }

  function allowRateLimitedRequest(
    rateLimits,
    request,
    maxAttempts,
    keyOverride = null,
  ) {
    const key =
      keyOverride ??
      `ip:${request.ip ?? request.socket.remoteAddress ?? "unknown-client"}`;
    const now = Date.now();
    const recent = rateLimits.get(key) ?? [];
    const active = recent.filter((timestamp) => now - timestamp < 60_000);
    if (active.length >= maxAttempts) {
      rateLimits.set(key, active);
      return false;
    }
    active.push(now);
    rateLimits.set(key, active);
    if (rateLimits.size > 2000) {
      for (const [storedKey, timestamps] of rateLimits) {
        if (timestamps.every((timestamp) => now - timestamp >= 60_000)) {
          rateLimits.delete(storedKey);
        }
      }
    }
    return true;
  }

  if (shouldStartPushDeliveryWorker && hasPushConfiguration(env)) {
    const worker = createPushNotificationWorker({
      appOrigin: env.APP_PUBLIC_ORIGIN,
      store: getPushStore(),
      vapidPrivateKey: env.VAPID_PRIVATE_KEY,
      vapidPublicKey: env.VAPID_PUBLIC_KEY,
      vapidSubject: env.VAPID_SUBJECT,
      onError: (error) => {
        console.error(
          "Push notification worker failed.",
          error instanceof Error ? error.name : "UnknownError",
        );
      },
    });
    worker.start();
    app.locals.pushNotificationWorker = worker;
  }

  return app;
}

function requireDeveloper(signingSecret) {
  return (request, response, next) => {
    if (!getAuthenticatedClaims(request, signingSecret, developerSubject)) {
      response.status(401).json({ error: "Developer authorization is required." });
      return;
    }
    next();
  };
}

function requireDashboard(signingSecret) {
  return (request, response, next) => {
    if (!getDashboardClaims(request, signingSecret)) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    next();
  };
}

function isApiError(error) {
  return (
    typeof error === "object" &&
    error !== null &&
    Number.isInteger(error.status) &&
    error.status >= 400 &&
    error.status <= 599 &&
    typeof error.message === "string"
  );
}

function validateUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
    ? value
    : null;
}

function validateRetentionSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const fields = [
    "commentsAfterSessionDays",
    "reactionsAfterSessionDays",
    "resolvedClaimsAfterUpdateDays",
    "expiredPushAfterDays",
    "pushNotificationMarkersAfterSessionDays",
  ];
  if (
    fields.some(
      (field) =>
        !Number.isInteger(value[field]) ||
        value[field] < 1 ||
        value[field] > 3650,
    )
  ) {
    return null;
  }
  return Object.fromEntries(fields.map((field) => [field, value[field]]));
}

function sameJsonValue(left, right) {
  if (
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object"
  ) {
    return left === right;
  }
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key, index) =>
        key === rightKeys[index] && sameJsonValue(left[key], right[key]),
    )
  );
}

async function settleCheck(check) {
  try {
    const value = await check();
    return { ok: value !== false, value };
  } catch {
    return { ok: false, value: null };
  }
}

function validateCursorDate(value) {
  if (
    typeof value !== "string" ||
    value.length > 40 ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ||
    Number.isNaN(Date.parse(value))
  ) {
    return null;
  }
  return value;
}

function validateText(value, maxLength, allowEmpty = false) {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  if (
    text.length > maxLength ||
    (!allowEmpty && !text) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)
  ) {
    return null;
  }
  return text;
}

function getAuthenticatedClaims(request, signingSecret, subject) {
  const authorization = request.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  return verifySignedSession(token, signingSecret, subject);
}

function getDashboardClaims(request, signingSecret) {
  return (
    getAuthenticatedClaims(request, signingSecret, businessSubject) ??
    getAuthenticatedClaims(request, signingSecret, developerSubject)
  );
}

function serializeLiveRoomEvent(connection, eventName = "connection") {
  return `event: ${eventName}\ndata: ${JSON.stringify({ connection })}\n\n`;
}

function serializeLiveSessionEvent(session) {
  return `event: session\ndata: ${JSON.stringify({ session })}\n\n`;
}

function serializeLiveOperationsEvent() {
  return `event: operations\ndata: ${JSON.stringify({ updatedAt: new Date().toISOString() })}\n\n`;
}

function redactCustomerIdentifiers(snapshot) {
  return {
    ...snapshot,
    messages: snapshot.messages.map(({ customerId, ...message }) => message),
    reactions: snapshot.reactions.map(({ customerId, ...reaction }) => reaction),
    sessionOverlays: snapshot.sessionOverlays.map(
      ({
        createdByRole,
        createdByIdentity,
        updatedByRole,
        updatedByIdentity,
        ...overlay
      }) => overlay,
    ),
    claims: [],
    sessionHistory: [],
    auditLogs: [],
  };
}

function getDashboardRole(subject, businessSubject) {
  return subject === businessSubject ? "business-owner" : "developer";
}

function getDashboardIdentity(
  subject,
  businessSubject,
  businessUsername,
  currentDeveloperUsername,
) {
  return subject === businessSubject
    ? businessUsername
    : currentDeveloperUsername;
}

function validateTikTokName(value) {
  if (typeof value !== "string") {
    return null;
  }
  const name = value.trim();
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    return null;
  }
  return name;
}

function toPublicCustomer(customer) {
  return {
    id: customer.id,
    tiktokName: customer.tiktokName,
    registeredAt: customer.registeredAt,
    lastSeenAt: customer.lastSeenAt,
  };
}

function getCustomerDeviceCredential(request) {
  const cookieHeader = request.get("cookie");
  if (typeof cookieHeader !== "string") {
    return null;
  }
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== customerCookieName) {
      continue;
    }
    return part.slice(separator + 1).trim() || null;
  }
  return null;
}

function setCustomerDeviceCookie(response, deviceCredential, env) {
  const attributes = [
    `${customerCookieName}=${deviceCredential}`,
    "Path=/api",
    "Max-Age=31536000",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (env.NODE_ENV === "production") {
    attributes.push("Secure");
  }
  response.set("Set-Cookie", attributes.join("; "));
}

function clearCustomerDeviceCookie(response, env) {
  const attributes = [
    `${customerCookieName}=`,
    "Path=/api",
    "Max-Age=0",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (env.NODE_ENV === "production") {
    attributes.push("Secure");
  }
  response.set("Set-Cookie", attributes.join("; "));
}

function sendCustomerIdentityNotConfigured(response) {
  response.status(503).json({
    code: "CUSTOMER_IDENTITY_NOT_CONFIGURED",
    error: "Permanent customer recognition is not configured.",
  });
}

function hasPushConfiguration(env) {
  return Boolean(
    isConfiguredValue(env.APP_PUBLIC_ORIGIN) &&
      isConfiguredValue(env.VAPID_PUBLIC_KEY) &&
      isConfiguredValue(env.VAPID_PRIVATE_KEY) &&
      isConfiguredValue(env.VAPID_SUBJECT) &&
      isConfiguredValue(env.PUSH_STORAGE_ENCRYPTION_KEY) &&
      getPushStorageMode(env) !== "not-configured",
  );
}

function getPushStorageMode(env) {
  const hasSupabaseUrl = isConfiguredValue(env.SUPABASE_URL);
  const hasServiceKey = isConfiguredValue(env.SUPABASE_SERVICE_ROLE_KEY);
  const hasEncryptionKey = isConfiguredValue(env.PUSH_STORAGE_ENCRYPTION_KEY);
  if (hasSupabaseUrl && hasServiceKey) {
    return hasEncryptionKey ? "supabase" : "not-configured";
  }
  if (hasSupabaseUrl || hasServiceKey) {
    return "not-configured";
  }
  return hasEncryptionKey &&
    (env.NODE_ENV === "development" || env.NODE_ENV === "test")
    ? "local-encrypted-file"
    : "not-configured";
}

function isConfiguredValue(value) {
  return typeof value === "string" && value.trim().length > 0;
}

const customerCookieName = "daavis_live_customer_device";

function isStrongBcryptHash(value) {
  if (!/^\$2[aby]\$\d\d\$/.test(value)) {
    return false;
  }
  try {
    return bcrypt.getRounds(value) >= 12;
  } catch {
    return false;
  }
}

function isPushConfigurationError(error) {
  return (
    error instanceof Error &&
    (error.message.includes("PUSH_STORAGE_ENCRYPTION_KEY") ||
      error.message.includes("encryption key") ||
      error.message.includes("Supabase push storage") ||
      error.message.includes("VAPID") ||
      error.message.includes("APP_PUBLIC_ORIGIN"))
  );
}

function start() {
  if (process.env.NODE_ENV !== "development") {
    console.error("The development backend can run only in development.");
    process.exitCode = 1;
    return;
  }

  const port = Number(process.env.PORT ?? "3001");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port number.");
  }

  const app = createApp({ startPushDeliveryWorker: true });
  const server = app.listen(port, "127.0.0.1", () => {
    console.log(`Development backend listening on http://127.0.0.1:${port}`);
  });
  server.on("close", () => app.locals.pushNotificationWorker?.stop());
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) {
  start();
}
