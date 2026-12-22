import bcrypt from "bcryptjs";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { basename, dirname, resolve, sep } from "node:path";
import dotenv from "dotenv";
import express from "express";
import compression from "compression";
import {
  constantTimeMatches,
  createSignedSession,
  verifySignedSession,
} from "./authTokens.js";
import { CustomerIdentityStore } from "./customerIdentityStore.js";
import { DatabaseControlCentre } from "./databaseControlCentre.js";
import { LocalCustomerIdentityStore } from "./localCustomerIdentityStore.js";
import { LiveRoomStore } from "./liveRoomStore.js";
import { SharedLiveOperationsStore } from "./sharedLiveOperationsStore.js";
import { SupabaseLiveRoomStore } from "./supabaseLiveRoomStore.js";
import { assertSafeSupabaseProjectReference } from "./supabaseEnvironment.js";
import { SupabaseRestError } from "./supabaseRestClient.js";
import { createYouTubeLiveVerifier } from "./youtubeLiveVerifier.js";
import {
  YouTubeLiveService,
  YouTubeLiveApiError,
  YouTubeOAuthError,
} from "./youtubeLiveService.js";
import { createYouTubeReadinessExpiryScheduler } from "./youtubeReadinessExpiryScheduler.js";
import { extractYouTubeVideoId } from "./youtubeLiveUrl.js";
import {
  createPushNotificationWorker,
  normalizePushNotificationDestination,
  sendDiagnosticPushNotifications,
  sendLiveSessionNotifications,
  sendPushBroadcast,
} from "./pushNotifications.js";
import {
  PushSubscriptionOwnershipError,
  PushSubscriptionStore,
} from "./pushSubscriptionStore.js";
import { SupabasePushSubscriptionStore } from "./supabasePushSubscriptionStore.js";
import {
  isSupportedPushEndpoint,
  isValidPushSubscription,
} from "./pushEndpointValidation.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const isHostedRuntime =
  ["production", "staging"].includes(process.env.NODE_ENV) ||
  Boolean(process.env.RENDER_SERVICE_ID);
if (!isHostedRuntime) {
  dotenv.config({
    path: resolve(currentDirectory, "../.env"),
    override: false,
  });
}

const sessionLifetimeSeconds = 4 * 60 * 60;
const youtubeProviderVerificationFreshnessMs = 5 * 60_000;
const pushBroadcastCooldownMs = 60_000;
const eventStreamRetryBaseMs = 8_000;
const eventStreamRetryJitterMs = 4_000;
const viewerPresenceExpiryMs = 45_000;
const youtubeReadinessLeaseMs = 45_000;
const businessSubject = "daavis-live-demo-owner";
const developerSubject = "daavis-live-developer";

function logDashboardAuthEvent(event) {
  console.info("Dashboard authentication event.", JSON.stringify(event));
}

function createYouTubeOAuthStateCookie(state, secure) {
  const cookieName = "pc_youtube_oauth_state";
  const secureAttribute = secure ? "; Secure" : "";
  if (typeof state === "string" && state) {
    return `${cookieName}=${encodeURIComponent(state)}; Path=/api/youtube/oauth/callback; Max-Age=600; HttpOnly; SameSite=Lax${secureAttribute}`;
  }
  return `${cookieName}=; Path=/api/youtube/oauth/callback; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secureAttribute}`;
}

function readYouTubeOAuthStateCookie(cookieHeader) {
  if (typeof cookieHeader !== "string") {
    return null;
  }
  for (const entry of cookieHeader.split(";")) {
    const separator = entry.indexOf("=");
    if (separator < 0 || entry.slice(0, separator).trim() !== "pc_youtube_oauth_state") {
      continue;
    }
    try {
      return decodeURIComponent(entry.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function getYouTubeOAuthCallbackCode(error) {
  if (error instanceof SupabaseRestError) {
    return "supabase_persistence_failed";
  }
  if (error instanceof YouTubeLiveApiError) {
    const reason = String(error.reason).toLowerCase();
    if (
      ["accessnotconfigured", "service_disabled", "servicedisabled"].includes(
        reason,
      )
    ) {
      return "youtube_data_api_disabled";
    }
    if (
      ["insufficientpermissions", "forbidden", "insufficient_scope"].includes(
        reason,
      )
    ) {
      return "insufficient_youtube_permissions";
    }
    if (
      error.status === 429 ||
      [
        "quotaexceeded",
        "dailylimitexceeded",
        "userratelimitexceeded",
        "ratelimitexceeded",
      ].includes(reason)
    ) {
      return "youtube_quota_exceeded";
    }
    return "youtube_service_error";
  }
  if (error instanceof YouTubeOAuthError) {
    if (error.code === "access_denied") {
      return "google_authorization_denied";
    }
    const knownCodes = new Set([
      "missing_google_oauth_configuration",
      "invalid_google_oauth_redirect_uri",
      "missing_encryption_key",
      "persistent_storage_unavailable",
      "missing_refresh_token",
      "insufficient_youtube_permissions",
      "no_eligible_channel",
      "multiple_channels",
      "channel_selection_required",
      "selected_channel_unavailable",
      "selected_channel_mismatch",
      "invalid_channel_selection",
      "active_broadcast",
      "channel_list_incomplete",
    ]);
    return knownCodes.has(error.code) ? error.code : "authorization_failed";
  }
  return "authorization_failed";
}

export function createViewerPresenceExpiryScheduler(
  onExpiry,
  {
    expiryMs = viewerPresenceExpiryMs,
    now = Date.now,
    setTimeoutImpl = setTimeout,
    clearTimeoutImpl = clearTimeout,
  } = {},
) {
  const timers = new Map();
  const keyFor = (sessionId, customerId) => `${sessionId}:${customerId}`;

  const schedule = (entry) => {
    const delay = Math.max(0, entry.expiresAt - now());
    entry.timer = setTimeoutImpl(() => {
      if (timers.get(entry.key) !== entry) {
        return;
      }

      const remaining = entry.expiresAt - now();
      if (remaining > 0) {
        schedule(entry);
        return;
      }

      timers.delete(entry.key);
      onExpiry(entry.sessionId, entry.customerId);
    }, delay);
    if (entry.timer && typeof entry.timer.unref === "function") {
      entry.timer.unref();
    }
  };

  return {
    refresh(sessionId, customerId) {
      const key = keyFor(sessionId, customerId);
      const current = timers.get(key);
      if (current) {
        current.expiresAt = now() + expiryMs;
        return;
      }

      const entry = {
        key,
        sessionId,
        customerId,
        expiresAt: now() + expiryMs,
        timer: null,
      };
      timers.set(key, entry);
      schedule(entry);
    },
    clear(sessionId, customerId) {
      const key = keyFor(sessionId, customerId);
      const entry = timers.get(key);
      if (!entry) {
        return;
      }
      timers.delete(key);
      clearTimeoutImpl(entry.timer);
    },
    clearSession(sessionId) {
      for (const [key, entry] of timers) {
        if (entry.sessionId !== sessionId) {
          continue;
        }
        timers.delete(key);
        clearTimeoutImpl(entry.timer);
      }
    },
  };
}

export function createApp({
  env = process.env,
  liveRoomStore: providedLiveRoomStore,
  customerIdentityStore: providedCustomerIdentityStore,
  sharedLiveOperationsStore: providedSharedLiveOperationsStore,
  databaseControlCentre: providedDatabaseControlCentre,
  pushSubscriptionStore: providedPushSubscriptionStore,
  pushClient,
  startPushDeliveryWorker,
  youtubeLiveService: providedYouTubeLiveService,
  youtubeLiveVerifier: providedYouTubeLiveVerifier,
  dashboardAuthLogger = logDashboardAuthEvent,
  frontendDistDirectory,
} = {}) {
  assertSafeSupabaseProjectReference(env);
  const expectedBusinessUsername = env.DEV_AUTH_USERNAME;
  const businessPasswordHash = env.DEV_AUTH_PASSWORD_HASH;
  const signingSecret = env.DEV_SESSION_SECRET;
  const developerUsername = env.DEV_ADMIN_USERNAME;
  const developerPasswordHash = env.DEV_ADMIN_PASSWORD_HASH;
  const hasSupabaseUrl = isConfiguredValue(env.SUPABASE_URL);
  const hasSupabaseServiceKey = isConfiguredValue(
    env.SUPABASE_SERVICE_ROLE_KEY,
  );
  const hasSupabaseConfiguration = hasSupabaseUrl && hasSupabaseServiceKey;
  const localOnly = env.LOCAL_ONLY === "1";
  const effectiveSupabaseConfiguration =
    localOnly ? false : hasSupabaseConfiguration;
  const isHostedEnvironment =
    env.NODE_ENV === "production" || env.NODE_ENV === "staging";
  const shouldStartPushDeliveryWorker =
    startPushDeliveryWorker ?? isHostedEnvironment;
  const youtubeLiveVerifier =
    providedYouTubeLiveVerifier ??
    createYouTubeLiveVerifier({ apiKey: env.YOUTUBE_API_KEY });
  const app = express();
  const liveRoomClients = new Set();
  const liveSessionClients = new Set();
  let lastPublishedLiveSessionPayload = null;
  const liveOperationsClients = new Set();
  const viewerPresenceExpiryScheduler =
    createViewerPresenceExpiryScheduler(() => publishLiveOperations());
  const youtubeReadinessExpiryScheduler =
    createYouTubeReadinessExpiryScheduler(
      async (lease) => {
        const store = getLiveRoomStore();
        const [session, connection] = await Promise.all([
          store.getLiveSession(),
          store.getYouTubeConnection(),
        ]);
        if (
          session.status !== "live" ||
          session.videoId !== lease.videoId ||
          session.readinessEpoch !== lease.readinessEpoch ||
          connection?.videoId !== lease.videoId ||
          (connection.connectionGeneration ?? 1) !== lease.connectionGeneration
        ) {
          return false;
        }
        const readinessStatus = await getYouTubeReadinessStatus(
          lease.videoId,
          lease.connectionGeneration,
          session.sessionId,
        );
        if (readinessStatus === "playing" || readinessStatus === "ready") {
          return true;
        }
        publishLiveSession(
          await getCustomerFacingLiveSession(session, connection),
        );
        return false;
      },
      {
        onError: (error) => {
          console.error(
            "Could not reconcile expired YouTube readiness.",
            error instanceof Error ? error.name : "UnknownError",
          );
        },
      },
    );
  const recentErrors = [];
  const customerInteractionRateLimits = new Map();
  const dashboardAuthRateLimits = new Map();
  const cleanupPreviews = new Map();
  const pushBroadcastCooldowns = new Map();
  const pushBroadcastRequests = new Map();
  const pushSubscriptionRateLimits = new Map();
  const customerFollowRateLimits = new Map();
  const viewerPresenceRateLimits = new Map();
  const liveLikeRateLimits = new Map();
  let liveStateMutationQueue = Promise.resolve();
  const runLiveStateMutation = (operation) => {
    const result = liveStateMutationQueue.then(operation);
    liveStateMutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  let pushStore = providedPushSubscriptionStore;
  let databaseControlCentre = providedDatabaseControlCentre;
  let liveRoomStore = providedLiveRoomStore;
  let customerIdentityStore = providedCustomerIdentityStore;
  let sharedLiveOperationsStore = providedSharedLiveOperationsStore;
  let youtubeLiveService = providedYouTubeLiveService ?? null;

  if (!expectedBusinessUsername || !isStrongBcryptHash(businessPasswordHash)) {
    throw new Error(
      "Set DEV_AUTH_USERNAME and a bcrypt DEV_AUTH_PASSWORD_HASH in backend/.env.",
    );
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
  if (
    isHostedEnvironment &&
    !isSecureSupabaseUrl(env.SUPABASE_URL)
  ) {
    throw new Error(
      "SUPABASE_URL must be an HTTPS Supabase project URL in production or staging.",
    );
  }
  if (
    env.NODE_ENV === "staging" &&
    (!isConfiguredValue(env.APP_PUBLIC_ORIGIN) ||
      !isSecureAppOrigin(env.APP_PUBLIC_ORIGIN))
  ) {
    throw new Error(
      "APP_PUBLIC_ORIGIN must be an HTTPS origin in staging.",
    );
  }
  if (
    isHostedEnvironment &&
    isConfiguredValue(env.APP_PUBLIC_ORIGIN) &&
    !isSecureAppOrigin(env.APP_PUBLIC_ORIGIN)
  ) {
    throw new Error(
      "APP_PUBLIC_ORIGIN must be an HTTPS origin in hosted environments.",
    );
  }
  if (
    env.NODE_ENV !== "development" &&
    env.NODE_ENV !== "test" &&
    (!developerUsername || !isStrongBcryptHash(developerPasswordHash))
  ) {
    throw new Error(
      "Set DEV_ADMIN_USERNAME and a bcrypt DEV_ADMIN_PASSWORD_HASH for the Developer account.",
    );
  }

  const resolvedFrontendDistDirectory = resolve(
    frontendDistDirectory ?? resolve(currentDirectory, "../../dist"),
  );
  if (
    isHostedEnvironment &&
    !existsSync(resolve(resolvedFrontendDistDirectory, "index.html"))
  ) {
    throw new Error(
      "The frontend build is missing; run the frontend build before starting a hosted backend.",
    );
  }

  app.disable("x-powered-by");
  if (isHostedEnvironment) {
    app.set("trust proxy", 1);
  }
  const sendHealthResponse = (response, statusCode, body) => {
    response.set("Cache-Control", "no-store");
    response.set("X-Content-Type-Options", "nosniff");
    response.status(statusCode).json(body);
  };
  const livenessHandler = (_request, response) => {
    sendHealthResponse(response, 200, { status: "alive" });
  };
  app.get("/api/health", livenessHandler);
  app.get("/api/health/live", livenessHandler);
  app.get("/api/health/ready", async (_request, response) => {
    let timeout;
    try {
      const databaseReady = await Promise.race([
        Promise.resolve().then(() =>
          getDatabaseControlCentre().checkReadiness(),
        ),
        new Promise((resolve) => {
          timeout = setTimeout(() => resolve(false), 3_000);
        }),
      ]);
      if (!databaseReady) {
        sendHealthResponse(response, 503, {
          status: "not_ready",
          dependency: "database",
        });
        return;
      }
      sendHealthResponse(response, 200, { status: "ready" });
    } catch (error) {
      console.error(
        "Backend readiness check failed.",
        error instanceof Error ? error.name : "UnknownError",
      );
      sendHealthResponse(response, 503, {
        status: "not_ready",
        dependency: "database",
      });
    } finally {
      clearTimeout(timeout);
    }
  });
  app.use((request, response, next) => {
    const allowedOrigins = getAllowedCorsOrigins(env);
    const requestOrigin =
      typeof request.headers.origin === "string"
        ? request.headers.origin.trim()
        : "";
    if (
      requestOrigin &&
      allowedOrigins.some((allowed) => allowed === requestOrigin)
    ) {
      response.set("Access-Control-Allow-Origin", requestOrigin);
      response.set("Access-Control-Allow-Credentials", "true");
      response.set(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type, X-Premium-Collections-Attempt-ID",
      );
      response.set(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      );
      response.set("Vary", "Origin");
    }
    if (
      request.method === "OPTIONS" &&
      requestOrigin &&
      allowedOrigins.some((allowed) => allowed === requestOrigin)
    ) {
      response.status(204).end();
      return;
    }
    next();
  });
  app.use((_request, response, next) => {
    response.set("X-Content-Type-Options", "nosniff");
    response.set("Referrer-Policy", "strict-origin-when-cross-origin");
    response.set(
      "Permissions-Policy",
      "camera=(self), microphone=(), geolocation=()",
    );
    if (isHostedEnvironment) {
      response.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      response.set(
        "Content-Security-Policy",
        "default-src 'self'; base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com; frame-ancestors 'none'; img-src 'self' data:; media-src 'self' https://*.googlevideo.com; script-src 'self' https://www.youtube.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' https://*.supabase.co; worker-src 'self'; manifest-src 'self'",
      );
    }
    next();
  });
  app.use(
    compression({
      threshold: 1024,
      filter(request, response) {
        if (
          response.getHeader("Content-Type")?.toString().includes("text/event-stream")
        ) {
          return false;
        }
        return compression.filter(request, response);
      },
    }),
  );
  app.use(express.json({ limit: "16kb" }));
  app.use("/api", (_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", async (request, response, next) => {
    if (
      request.method === "POST" &&
      request.originalUrl.split("?")[0] === "/api/dashboard/logout"
    ) {
      next();
      return;
    }

    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      next();
      return;
    }

    try {
      const revoked =
        await getSharedLiveOperationsStore().isDashboardSessionRevoked(
          claims.sessionId,
          claims.issuedAt,
        );
      if (revoked) {
        response.status(401).json({ error: "Dashboard session is no longer valid." });
        return;
      }
    } catch (error) {
      console.error(
        "Dashboard session revocation could not be verified.",
        error instanceof Error ? error.name : "UnknownError",
      );
      response
        .status(503)
        .json({ error: "Dashboard session status is temporarily unavailable." });
      return;
    }

    next();
  });

  app.post("/api/dev-auth/login", async (request, response) => {
    if (!allowDashboardAuthAttempt(dashboardAuthRateLimits, request)) {
      respondRateLimited(
        response,
        "Too many dashboard login attempts.",
        getRateLimitRetryAfterSeconds(
          dashboardAuthRateLimits,
          request,
          10,
        ),
      );
      return;
    }
    const { username, password } = request.body ?? {};
    if (typeof username !== "string" || typeof password !== "string") {
      await recordDashboardAuthentication("business-owner", null, "invalid_credentials");
      response.status(400).json({ error: "Username and password are required." });
      return;
    }

    const [usernameMatches, passwordMatches] = await Promise.all([
      Promise.resolve(constantTimeMatches(username, expectedBusinessUsername)),
      bcrypt.compare(password, businessPasswordHash),
    ]);
    if (!usernameMatches || !passwordMatches) {
      await recordDashboardAuthentication("business-owner", null, "invalid_credentials");
      response.status(401).json({ error: "Invalid username or password." });
      return;
    }

    await recordDashboardAuthentication("business-owner", expectedBusinessUsername);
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
      respondRateLimited(
        response,
        "Too many dashboard login attempts.",
        getRateLimitRetryAfterSeconds(
          dashboardAuthRateLimits,
          request,
          10,
        ),
      );
      return;
    }
    const { username, password } = request.body ?? {};
    if (typeof username !== "string" || typeof password !== "string") {
      await recordDashboardAuthentication("developer", null, "invalid_credentials");
      response.status(400).json({ error: "Username and password are required." });
      return;
    }

    if (
      typeof developerUsername !== "string" ||
      typeof developerPasswordHash !== "string" ||
      !isStrongBcryptHash(developerPasswordHash)
    ) {
      await recordDashboardAuthentication("developer", null, "not_configured");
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
      await recordDashboardAuthentication("developer", null, "invalid_credentials");
      response.status(401).json({ error: "Invalid username or password." });
      return;
    }

    await recordDashboardAuthentication("developer", developerUsername);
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

  app.post("/api/dashboard/logout", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard session is missing or invalid." });
      return;
    }

    const actorRole = getDashboardRole(claims.sub, businessSubject);
    const actorIdentity =
      getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      ) ?? claims.sub;
    const event = {
      actorRole,
      actorIdentity,
      action: "auth.logout",
      resourceType: "dashboard-auth",
      details: { sessionId: claims.sessionId },
      createdAt: new Date().toISOString(),
    };

    try {
      const operationsStore = getSharedLiveOperationsStore();
      if (
        await operationsStore.isDashboardSessionRevoked(
          claims.sessionId,
          claims.issuedAt,
        )
      ) {
        response.status(401).json({ error: "Dashboard session is no longer valid." });
        return;
      }
      await operationsStore.recordAudit(
        actorRole,
        actorIdentity,
        event.action,
        event.resourceType,
        event.details,
      );
    } catch (error) {
      console.error(
        "Dashboard logout event could not be persisted.",
        error instanceof Error ? error.name : "UnknownError",
      );
      response.status(503).json({ error: "Dashboard logout could not be recorded." });
      return;
    }

    try {
      await dashboardAuthLogger(event);
    } catch (error) {
      console.error(
        "Dashboard logout event could not be logged.",
        error instanceof Error ? error.name : "UnknownError",
      );
    }
    response.status(204).end();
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

  app.get(
    ["/api/live/youtube", "/api/live-room/youtube"],
    async (request, response) => {
      const { claims, customer } = await getLiveActor(request);
      const session = await getLiveRoomStore().getLiveSession();
      if (!claims && await rejectBlockedCustomer(response, session, customer)) {
        return;
      }
      response.json({
        connection: await getLiveRoomStore().getYouTubeConnection(),
      });
    },
  );

  app.get(
    ["/api/live/youtube/events", "/api/live-room/youtube/events"],
    async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    const session = await getLiveRoomStore().getLiveSession();
    if (!claims && await rejectBlockedCustomer(response, session, customer)) {
      return;
    }
    const client = {
      response,
      initializing: true,
      pendingEvents: [],
      customerId: claims ? null : customer?.id ?? null,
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
    response.write(`retry: ${getEventStreamRetryDelayMs()}\n\n`);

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

  app.get("/api/live-room/session", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    const session = await getLiveRoomStore().getLiveSession();
    if (!claims && await rejectBlockedCustomer(response, session, customer)) {
      return;
    }
    response.set("Cache-Control", "no-store");
    response.json({ session: await getCustomerFacingLiveSession(session) });
  });

  app.get("/api/live-room/session/events", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    const session = await getLiveRoomStore().getLiveSession();
    if (!claims && await rejectBlockedCustomer(response, session, customer)) {
      return;
    }
    const client = {
      response,
      initializing: true,
      pendingEvents: [],
      customerId: claims ? null : customer?.id ?? null,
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
    response.write(`retry: ${getEventStreamRetryDelayMs()}\n\n`);

    const initialSession = await getCustomerFacingLiveSession();
    if (response.destroyed) {
      return;
    }

    response.write(serializeLiveSessionEvent(initialSession));
    client.initializing = false;
    for (const payload of client.pendingEvents) {
      if (!response.destroyed) {
        response.write(payload);
      }
    }
    client.pendingEvents.length = 0;
  });

  app.patch("/api/live-room/appearance", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    const role = getDashboardRole(claims.sub, businessSubject);
    if (role !== "business-owner") {
      response.status(403).json({
        error: "Only the Business Owner can change stream appearance.",
      });
      return;
    }
    const saturation = request.body?.saturation;
    const clarity = request.body?.clarity;
    if (
      !Number.isInteger(saturation) ||
      saturation < 50 ||
      saturation > 200 ||
      !Number.isInteger(clarity) ||
      clarity < 50 ||
      clarity > 150
    ) {
      response.status(400).json({
        error: "Stream appearance values are outside the supported range.",
      });
      return;
    }
    const identity = getDashboardIdentity(
      claims.sub,
      businessSubject,
      expectedBusinessUsername,
      developerUsername,
    );
    const result = await runLiveStateMutation(async () => {
      try {
        if (typeof getLiveRoomStore().setStreamAppearance !== "function") {
          return {
            statusCode: 503,
            error:
              "Hosted stream appearance persistence is awaiting the approved database migration.",
          };
        }
        return await getLiveRoomStore().setStreamAppearance(
          saturation,
          clarity,
          role,
          identity,
        );
      } catch (error) {
        if (
          error?.supabaseCode === "42883" ||
          error?.supabaseCode === "42703" ||
          error?.status === 404 ||
          /stream appearance|function.*does not exist/i.test(error?.message ?? "")
        ) {
          return {
            statusCode: 503,
            error:
              "Hosted stream appearance persistence is awaiting the approved database migration.",
          };
        }
        throw error;
      }
    });
    if ("error" in result) {
      response.status(result.statusCode).json({ error: result.error });
      return;
    }
    const customerSession = await getCustomerFacingLiveSession(result.session);
    publishLiveSession(customerSession);
    publishLiveOperations();
    response.json({
      session: customerSession,
      changed: result.changed,
    });
  });

  app.post("/api/live-room/session/start", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const updatedBy = getDashboardRole(claims.sub, businessSubject);
    const updatedByIdentity = getDashboardIdentity(
      claims.sub,
      businessSubject,
      expectedBusinessUsername,
      developerUsername,
    );
    const mutation = await runLiveStateMutation(async () => {
      const store = getLiveRoomStore();
      const connection = await store.getYouTubeConnection();
      if (!connection) {
        return {
          error: "Connect a YouTube video before starting the Premium Collections session.",
        };
      }
      const verification = await youtubeLiveVerifier(connection.videoId);
      const verifiedConnection = await saveYouTubeVerification(
        store,
        connection.videoId,
        updatedBy,
        updatedByIdentity,
        verification,
        true,
      );
      if (verification.status !== "live") {
        return {
          error: getYouTubeSessionStartError(verification),
          connection: verifiedConnection,
        };
      }
      const verifiedAtMs = Date.parse(verifiedConnection.verifiedAt ?? "");
      if (
        !Number.isFinite(verifiedAtMs) ||
        Date.now() - verifiedAtMs >
          youtubeProviderVerificationFreshnessMs
      ) {
        return {
          error:
            "The YouTube provider verification has expired. Recheck the live stream before starting.",
          connection: verifiedConnection,
        };
      }
      const currentSession = await store.getLiveSession();
      const readinessSessionId =
        currentSession.status === "live" &&
        currentSession.videoId === connection.videoId
          ? currentSession.sessionId
          : null;
      const readinessStatus =
        await getYouTubeReadinessStatus(
          connection.videoId,
          connection.connectionGeneration ?? 1,
          readinessSessionId,
        );
      const currentPublisherBroadcast =
        await getYouTubeLiveService().getCurrentBroadcast();
      const isConfirmedNativeBroadcast =
        currentPublisherBroadcast?.broadcastId === connection.videoId &&
        currentPublisherBroadcast.status === "live";
      if (readinessStatus !== "playing" && !isConfirmedNativeBroadcast) {
        return {
          error:
            "The connected YouTube player is not currently playing the saved video. Play the matching preview, wait for readiness to update, then start the Premium Collections session.",
          connection: verifiedConnection,
        };
      }
      if (
        currentSession.status === "live" &&
        currentSession.videoId !== connection.videoId
      ) {
        return {
          error:
            "End the current Premium Collections shopping session before starting one for a different YouTube video.",
        };
      }
      const result = await store.setLiveSession(
        true,
        updatedBy,
        connection.videoId,
        updatedByIdentity,
        connection.connectionGeneration ?? 1,
      );
      return {
        result,
        connection: verifiedConnection,
      };
    });
    if (mutation.connection) {
      publishYouTubeConnection(mutation.connection);
      publishLiveOperations();
    }
    if ("error" in mutation) {
      if (mutation.session) {
        publishLiveSession(
          await getCustomerFacingLiveSession(mutation.session),
        );
        publishLiveOperations();
      }
      response
        .status(mutation.statusCode ?? 409)
        .json({ error: mutation.error });
      return;
    }
    const { result, connection } = mutation;
    const customerSession = await getCustomerFacingLiveSession(result.session);
    if (result.changed) {
      if (result.changed) {
        await getSharedLiveOperationsStore().clearLiveActivity();
      }
      publishLiveSession(customerSession);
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
          pushClient,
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
      session: customerSession,
      changed: result.changed,
      verification:
        connection.status === "live" ? "youtube-confirmed" : null,
      notifications,
    });
  });

  app.post("/api/live/youtube/player-readiness", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const videoId = request.body?.videoId;
    const status = request.body?.status;
    const connectionGeneration = request.body?.connectionGeneration;
    const readinessEpoch = request.body?.readinessEpoch;
    const playerInstanceId = validateUuid(request.body?.playerInstanceId);
    const sequence = request.body?.sequence;
    if (
      typeof videoId !== "string" ||
      !/^[A-Za-z0-9_-]{11}$/.test(videoId) ||
      !Number.isSafeInteger(connectionGeneration) ||
      connectionGeneration < 1 ||
      !Number.isSafeInteger(readinessEpoch) ||
      readinessEpoch < 1 ||
      !playerInstanceId ||
      !Number.isSafeInteger(sequence) ||
      sequence < 1 ||
      ![
        "checking",
        "ready",
        "playing",
        "paused",
        "buffering",
        "ended",
        "unavailable",
        "error",
      ].includes(status)
    ) {
      response.status(400).json({ error: "The YouTube playback status is invalid." });
      return;
    }

    const mutation = await runLiveStateMutation(async () => {
      const store = getLiveRoomStore();
      const [connection, currentSession] = await Promise.all([
        store.getYouTubeConnection(),
        store.getLiveSession(),
      ]);
      const verifiedAt =
        typeof connection?.verifiedAt === "string"
          ? Date.parse(connection.verifiedAt)
          : Number.NaN;
      const reportsCurrentSession =
        currentSession.status === "live" &&
        currentSession.sessionId &&
        currentSession.videoId === videoId &&
        currentSession.readinessEpoch === readinessEpoch;
      const connectionIsVerified =
        connection?.status === "live" &&
        Number.isFinite(verifiedAt) &&
        (reportsCurrentSession || verifiedAt >= Date.now() - 5 * 60_000);
      const connectionMatches =
        connection &&
        connection.videoId === videoId &&
        (connection.connectionGeneration ?? 1) === connectionGeneration;
      if (!connectionMatches || !connectionIsVerified) {
        return {
          statusCode: 202,
          accepted: false,
          stale: true,
          reason: !connection
            ? "connection-unavailable"
            : !connectionIsVerified
              ? "connection-unverified"
              : "connection-changed",
          session: await getCustomerFacingLiveSession(undefined, connection),
        };
      }

      try {
        const effectiveConnectionGeneration =
          connection.connectionGeneration ?? 1;
        const reported = await getLiveRoomStore().reportYouTubeReadiness({
          videoId,
          connectionGeneration: effectiveConnectionGeneration,
          reporterIdentity: claims.sub,
          playerInstanceId,
          readinessEpoch,
          sequence,
          status,
        });
        if (reported.accepted === true && status === "playing") {
          const expiryValid =
            typeof reported.expiresAt === "string" &&
            Number.isFinite(Date.parse(reported.expiresAt));
          if (!expiryValid) {
            console.error(
              "The YouTube readiness report had no valid lease expiry; using the local lease contract.",
            );
          }
          youtubeReadinessExpiryScheduler.schedule(
            {
              videoId,
              connectionGeneration: effectiveConnectionGeneration,
              readinessEpoch,
            },
            expiryValid
              ? reported.expiresAt
              : new Date(
                  Date.now() + youtubeReadinessLeaseMs - 3_000,
                ).toISOString(),
          );
        }
        return {
          accepted: reported.accepted === true,
          session: await getCustomerFacingLiveSession(undefined, connection),
        };
      } catch (error) {
        if (
          error instanceof Error &&
          (error.message === "The YouTube connection changed." ||
            error.supabaseCode === "P0001")
        ) {
          return {
            statusCode: 202,
            accepted: false,
            stale: true,
            reason: "connection-changed",
            session: await getCustomerFacingLiveSession(),
          };
        }
        throw error;
      }
    });
    if ("error" in mutation) {
      response.status(mutation.statusCode ?? 409).json({
        error: mutation.error,
      });
      return;
    }
    publishLiveSession(mutation.session);
    response.status(mutation.statusCode ?? 200).json({
      accepted: mutation.accepted,
      ...(mutation.stale === true
        ? { stale: true, reason: mutation.reason }
        : {}),
      session: mutation.session,
    });
  });

  app.post(
    ["/api/live-room/session/pause", "/api/live-room/session/resume"],
    (_request, response) => {
      response.status(410).json({
        code: "LIVE_PLAYBACK_PAUSE_REMOVED",
        error:
          "Application playback pause has been removed. The YouTube livestream remains continuously active.",
      });
    },
  );

  app.post("/api/live-room/session/end", async (request, response) => {
    const attemptId =
      validateUuid(request.get("X-Premium-Collections-Attempt-ID")) ?? null;
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const expectedSessionId = validateUuid(request.body?.sessionId);
    if (!expectedSessionId) {
      response.status(400).json({
        error: "A valid current Premium Collections session ID is required.",
      });
      return;
    }

    const updatedBy = getDashboardRole(claims.sub, businessSubject);
    const updatedByIdentity = getDashboardIdentity(
      claims.sub,
      businessSubject,
      expectedBusinessUsername,
      developerUsername,
    );
    const currentSession = await getLiveRoomStore().getLiveSession();
    if (currentSession.sessionId !== expectedSessionId) {
      response.status(409).json({
        error:
          "The Premium Collections session changed before it could be ended. Refresh and try again.",
        session: await getCustomerFacingLiveSession(currentSession),
        changed: false,
      });
      return;
    }

    let youtubeBroadcastEnd = null;
    if (currentSession.status === "live" && currentSession.videoId) {
      try {
        const service = getYouTubeLiveService();
        if ((await service.getStatus()).configured) {
          const currentBroadcast = await service.getCurrentBroadcast();
          if (currentBroadcast?.broadcastId === currentSession.videoId) {
            youtubeBroadcastEnd =
              await service.endBroadcast(
                currentSession.videoId,
                currentBroadcast.attemptId ?? attemptId,
              );
          } else {
            response.status(409).json({
              error:
                "The active YouTube broadcast could not be matched to this session. No broadcast or session state was changed.",
              session: await getCustomerFacingLiveSession(currentSession),
              changed: false,
              youtubeBroadcastEnd: { status: "preserved" },
            });
            return;
          }
        } else {
          youtubeBroadcastEnd = { status: "not-managed" };
        }
      } catch (error) {
        console.error(
          "The YouTube broadcast could not be confirmed ended; its cleanup remains pending.",
          error instanceof Error ? error.name : "UnknownError",
        );
        response.status(502).json({
          error:
            "YouTube could not confirm that the broadcast ended. The session remains active; retry the confirmed end action.",
          session: await getCustomerFacingLiveSession(currentSession),
          changed: false,
          youtubeBroadcastEnd: {
            status: "failed",
            error:
              "YouTube could not confirm broadcast termination. The cleanup is saved for a safe retry.",
          },
        });
        return;
      }
    }

    const result = await runLiveStateMutation(() =>
      getLiveRoomStore().setLiveSession(
        false,
        updatedBy,
        null,
        updatedByIdentity,
        1,
        expectedSessionId,
      ),
    );
    const customerSession = await getCustomerFacingLiveSession(result.session);
    if (result.stale) {
      response.status(409).json({
        error:
          "The Premium Collections session changed before it could be ended. Refresh and try again.",
        session: customerSession,
        changed: false,
      });
      return;
    }
    const endedSessionId =
      result.session.status === "offline" ? result.session.sessionId : null;
    const operationsStore = getSharedLiveOperationsStore();
    if (
      endedSessionId &&
      operationsStore.persistenceMode === "local-json"
    ) {
      await operationsStore.clearSessionComments(
        endedSessionId,
        updatedBy,
        getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      );
    }
    if (endedSessionId && hasPushConfiguration(env)) {
      try {
        await getPushStore().cancelNotificationRun(endedSessionId);
      } catch (error) {
        console.error(
          "Could not cancel queued push notifications for the ended session.",
          error instanceof Error ? error.name : "UnknownError",
        );
      }
    }
    if (result.changed) {
      viewerPresenceExpiryScheduler.clearSession(result.session.sessionId);
      await getSharedLiveOperationsStore().clearLiveActivity();
      publishLiveSession(customerSession);
      publishLiveOperations();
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
    response.json({
      session: customerSession,
      changed: result.changed,
      ...(youtubeBroadcastEnd ? { youtubeBroadcastEnd } : {}),
    });
  });

  app.get("/api/youtube/live/publisher-readiness", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    const role = getDashboardRole(claims.sub, businessSubject);
    if (!["business-owner", "developer"].includes(role)) {
      response.status(403).json({ error: "YouTube publisher readiness is unavailable." });
      return;
    }

    try {
      const status = await getYouTubeLiveService().getStatus();
      const connected = Boolean(
        status?.connectionStatus === "connected" &&
        status.connected === true &&
        typeof status.channel?.title === "string" &&
        status.channel.title.trim(),
      );
      response.set("Cache-Control", "no-store");
      response.json({
        ready: connected,
        connectionStatus:
          typeof status?.connectionStatus === "string"
            ? status.connectionStatus
            : "error",
        channel: connected ? { title: status.channel.title } : null,
        errorCode:
          typeof status?.errorCode === "string" ? status.errorCode : null,
      });
    } catch (error) {
      console.error(
        "YouTube publishing readiness could not be checked.",
        error instanceof Error ? error.name : "UnknownError",
      );
      response.set("Cache-Control", "no-store");
      response.status(503).json({
        ready: false,
        connectionStatus: "error",
        channel: null,
        errorCode: "publisher_readiness_unavailable",
      });
    }
  });

  app.get("/api/youtube/oauth/status", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    if (getDashboardRole(claims.sub, businessSubject) !== "developer") {
      response.status(403).json({ error: "YouTube connection management is developer-only." });
      return;
    }
    try {
      const status = await getYouTubeLiveService().getStatus();
      response.json(status);
    } catch (error) {
      console.error(
        "YouTube OAuth status could not be read.",
        error instanceof Error ? error.name : "UnknownError",
      );
      response.status(503).json({
        error: "YouTube account status is temporarily unavailable.",
        errorCode: getYouTubeOAuthCallbackCode(error),
      });
    }
  });

  app.post("/api/youtube/oauth/authorize", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    if (getDashboardRole(claims.sub, businessSubject) !== "developer") {
      response.status(403).json({ error: "YouTube authorization is developer-only." });
      return;
    }
    try {
      const signedState = createSignedSession(
        developerSubject,
        signingSecret,
        600,
      );
      const service = getYouTubeLiveService();
      const authorizationUrl = service.createAuthorizationUrl(
        signedState.token,
      );
      const currentBroadcast = await service.getCurrentBroadcast();
      if (["testing", "live"].includes(currentBroadcast?.status)) {
        response.status(409).json({
          error: "YouTube account authorization cannot change during an active broadcast.",
          errorCode: "active_broadcast",
        });
        return;
      }
      response.setHeader(
        "Set-Cookie",
        createYouTubeOAuthStateCookie(signedState.token, isHostedEnvironment),
      );
      response.json({
        authorizationUrl,
      });
    } catch (error) {
      console.error(
        "YouTube authorization could not start.",
        error instanceof Error ? error.name : "UnknownError",
      );
      response.status(503).json({
        error:
          error instanceof YouTubeOAuthError
            ? error.message
            : "YouTube authorization could not start. Check the backend configuration and persistent storage.",
        errorCode: getYouTubeOAuthCallbackCode(error),
      });
    }
  });

  app.get("/api/youtube/oauth/callback", async (request, response) => {
    response.setHeader(
      "Set-Cookie",
      createYouTubeOAuthStateCookie(null, isHostedEnvironment),
    );
    const redirectWithResult = (result) =>
      response.redirect(
        303,
        `/developer/dashboard/app-management?youtube_oauth=${encodeURIComponent(result)}`,
      );
    const state = typeof request.query.state === "string"
      ? request.query.state
      : null;
    const code = typeof request.query.code === "string"
      ? request.query.code
      : null;
    const developerClaims = state
      ? verifySignedSession(state, signingSecret, developerSubject)
      : null;
    if (
      !developerClaims ||
      !constantTimeMatches(
        state ?? "",
        readYouTubeOAuthStateCookie(request.headers.cookie) ?? "",
      )
    ) {
      redirectWithResult("invalid_state");
      return;
    }
    const googleError = typeof request.query.error === "string"
      ? request.query.error
      : null;
    if (googleError) {
      redirectWithResult(
        googleError === "access_denied"
          ? "cancelled"
          : "authorization_failed",
      );
      return;
    }
    if (!code) {
      redirectWithResult("authorization_failed");
      return;
    }
    try {
      const currentBroadcast =
        await getYouTubeLiveService().getCurrentBroadcast();
      if (["testing", "live"].includes(currentBroadcast?.status)) {
        redirectWithResult("active_broadcast");
        return;
      }
      const status =
        await getYouTubeLiveService().exchangeAuthorizationCode(code);
      redirectWithResult(
        status.connected
          ? "connected"
          : status.connectionStatus === "channel_selection_required"
            ? "channel_selection_required"
            : status.errorCode ?? "authorization_failed",
      );
    } catch (error) {
      console.error(
        "YouTube OAuth callback could not be completed.",
        error instanceof Error ? error.name : "UnknownError",
      );
      redirectWithResult(getYouTubeOAuthCallbackCode(error));
    }
  });

  app.post("/api/youtube/oauth/channel", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    if (getDashboardRole(claims.sub, businessSubject) !== "developer") {
      response.status(403).json({
        error: "YouTube channel selection is developer-only.",
      });
      return;
    }
    const channelId = request.body?.channelId;
    if (typeof channelId !== "string" || !channelId.trim()) {
      response.status(400).json({
        error: "A YouTube channel ID is required.",
        errorCode: "invalid_channel_selection",
      });
      return;
    }
    try {
      const currentBroadcast =
        await getYouTubeLiveService().getCurrentBroadcast();
      if (["testing", "live"].includes(currentBroadcast?.status)) {
        response.status(409).json({
          error: "The designated channel cannot change during an active broadcast.",
          errorCode: "active_broadcast",
        });
        return;
      }
      const status =
        await getYouTubeLiveService().selectChannel(channelId.trim());
      response.json(status);
    } catch (error) {
      console.error(
        "YouTube channel selection failed.",
        error instanceof Error ? error.name : "UnknownError",
      );
      response.status(
        error instanceof YouTubeOAuthError &&
          error.code === "active_broadcast"
          ? 409
          : error instanceof YouTubeOAuthError &&
              error.code === "invalid_channel_selection"
            ? 400
            : 503,
      ).json({
        error:
          error instanceof YouTubeOAuthError
            ? error.message
            : "The YouTube channel could not be selected. Check YouTube and Supabase availability.",
        errorCode: getYouTubeOAuthCallbackCode(error),
      });
    }
  });

  app.post("/api/youtube/oauth/disconnect", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    if (getDashboardRole(claims.sub, businessSubject) !== "developer") {
      response.status(403).json({ error: "YouTube connection management is developer-only." });
      return;
    }
    try {
      const currentBroadcast =
        await getYouTubeLiveService().getCurrentBroadcast();
      if (["testing", "live"].includes(currentBroadcast?.status)) {
        response.status(409).json({
          error: "YouTube cannot be disconnected during an active broadcast.",
        });
        return;
      }
      const result = await getYouTubeLiveService().disconnect();
      response.json({ authorized: false, ...result });
    } catch (error) {
      console.error(
        "YouTube account could not be disconnected.",
        error instanceof Error ? error.name : "UnknownError",
      );
      response.status(503).json({
        error: "YouTube account could not be disconnected from Premium Collections.",
        errorCode: getYouTubeOAuthCallbackCode(error),
      });
    }
  });

  app.post("/api/youtube/live/broadcast", async (request, response) => {
    const attemptId =
      validateUuid(request.get("X-Premium-Collections-Attempt-ID")) ??
      randomUUID();
    response.set("X-Premium-Collections-Attempt-ID", attemptId);
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    const role = getDashboardRole(claims.sub, businessSubject);
    if (!["business-owner", "developer"].includes(role)) {
      response.status(403).json({ error: "YouTube broadcast creation is not permitted." });
      return;
    }
    const title = validateText(request.body?.title, 100, false);
    if (!title) {
      response.status(400).json({ error: "A live broadcast title is required." });
      return;
    }
    try {
      const broadcast = await runLiveStateMutation(() =>
        getYouTubeLiveService().createBroadcast({
          title,
          scheduledStartTime: new Date().toISOString(),
          attemptId,
        }),
      );
      console.info(JSON.stringify({
        event: "youtube_broadcast_request_succeeded",
        attemptId,
        broadcastId: broadcast.broadcastId,
        status: broadcast.status,
        reused: broadcast.reused === true,
        sessionId: null,
      }));
      response.json(broadcast);
    } catch (error) {
      const activeBroadcastConflict =
        error instanceof YouTubeOAuthError &&
        error.code === "broadcast_already_active";
      const hasYouTubeDiagnostics =
        error instanceof YouTubeLiveApiError ||
        error instanceof YouTubeOAuthError;
      console.error(JSON.stringify({
        event: "youtube_broadcast_request_failed",
        attemptId,
        sessionId: null,
        errorCode:
          error instanceof YouTubeLiveApiError
            ? error.reason
            : error?.code ?? "broadcast_creation_failed",
        operation:
          hasYouTubeDiagnostics
            ? error.operation
            : null,
        httpStatus:
          hasYouTubeDiagnostics && error.status != null
            ? error.status
            : activeBroadcastConflict
              ? 409
              : null,
        reason:
          error instanceof YouTubeLiveApiError
            ? error.reason
            : error instanceof YouTubeOAuthError
              ? error.providerReason
              : null,
        providerMessage:
          hasYouTubeDiagnostics
            ? error.providerMessage
            : null,
        diagnosticMessage:
          hasYouTubeDiagnostics
            ? error.diagnosticMessage
            : null,
        causeName:
          hasYouTubeDiagnostics
            ? error.causeName
            : null,
        causeMessage:
          hasYouTubeDiagnostics
            ? error.causeMessage
            : null,
        broadcastId:
          error instanceof YouTubeLiveApiError
            ? error.broadcastId
            : null,
      }));
      const statusCode =
        (error instanceof YouTubeLiveApiError && error.status === 409) ||
        activeBroadcastConflict
          ? 409
          : 502;
      response.status(statusCode).json({
        error:
          error instanceof Error
            ? error.message
            : "YouTube broadcast creation failed.",
        errorCode:
          error instanceof YouTubeLiveApiError
            ? error.reason
            : error?.code ?? "broadcast_creation_failed",
        operation:
          error instanceof YouTubeLiveApiError
            ? error.operation
            : null,
        httpStatus:
          error instanceof YouTubeLiveApiError
            ? error.status
            : activeBroadcastConflict
              ? 409
              : null,
        broadcastId:
          error instanceof YouTubeLiveApiError
            ? error.broadcastId
            : null,
        attemptId,
      });
    }
  });

  app.post("/api/youtube/live/broadcast/transition", async (request, response) => {
    const attemptId =
      validateUuid(request.get("X-Premium-Collections-Attempt-ID")) ??
      randomUUID();
    response.set("X-Premium-Collections-Attempt-ID", attemptId);
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    const role = getDashboardRole(claims.sub, businessSubject);
    if (!["business-owner", "developer"].includes(role)) {
      response.status(403).json({ error: "YouTube broadcast transition is not permitted." });
      return;
    }
    const broadcastId = typeof request.body?.broadcastId === "string"
      ? request.body.broadcastId
      : null;
    const status = typeof request.body?.status === "string"
      ? request.body.status
      : null;
    if (!broadcastId || !status) {
      response.status(400).json({ error: "Broadcast ID and status are required." });
      return;
    }
    try {
      const transition = await runLiveStateMutation(() =>
        getYouTubeLiveService().transitionBroadcast(broadcastId, status, attemptId),
      );
      console.info(JSON.stringify({
        event: "youtube_broadcast_transition_succeeded",
        attemptId,
        broadcastId,
        requestedStatus: status,
        actualStatus: transition.status,
      }));
      response.json(transition);
    } catch (error) {
      console.error(JSON.stringify({
        event: "youtube_broadcast_transition_failed",
        attemptId,
        broadcastId,
        requestedStatus: status,
        errorCode:
          error instanceof YouTubeLiveApiError
            ? error.reason
            : error?.code ?? "broadcast_transition_failed",
        operation:
          error instanceof YouTubeLiveApiError
            ? error.operation
            : null,
        httpStatus:
          error instanceof YouTubeLiveApiError
            ? error.status
            : null,
        providerMessage:
          error instanceof YouTubeLiveApiError
            ? error.providerMessage
            : null,
      }));
      const statusCode =
        error instanceof YouTubeLiveApiError && error.status
          ? error.status
          : 502;
      response.status(statusCode).json({
        error:
          error instanceof Error
            ? error.message
            : "YouTube broadcast transition failed.",
        errorCode:
          error instanceof YouTubeLiveApiError
            ? error.reason
            : error?.code ?? "broadcast_transition_failed",
        attemptId,
      });
    }
  });

  app.get("/api/youtube/live/publisher-config", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    const hasBrowserRequestMetadata = [
      "origin",
      "sec-fetch-site",
      "sec-fetch-mode",
      "sec-fetch-dest",
    ].some((header) => request.get(header));
    if (
      !claims ||
      hasBrowserRequestMetadata ||
      request.get("x-premium-collections-publisher") !== "android-native"
    ) {
      response.status(404).json({
        error: "The native publisher configuration is unavailable.",
      });
      return;
    }
    const role = getDashboardRole(claims.sub, businessSubject);
    if (!["business-owner", "developer"].includes(role)) {
      response.status(404).json({
        error: "The native publisher configuration is unavailable.",
      });
      return;
    }
    const broadcastId =
      typeof request.query.broadcastId === "string"
        ? request.query.broadcastId
        : null;
    if (!broadcastId) {
      response.status(400).json({ error: "A broadcast ID is required." });
      return;
    }
    const attemptId =
      validateUuid(request.get("X-Premium-Collections-Attempt-ID")) ?? null;
    if (!attemptId) {
      response.status(400).json({
        error: "A valid publisher attempt ID is required.",
      });
      return;
    }
    try {
      response.set("X-Premium-Collections-Attempt-ID", attemptId);
      response.set("Cache-Control", "no-store");
      const config = await getYouTubeLiveService().getPublisherConfig(
        broadcastId,
        attemptId,
      );
      console.info(JSON.stringify({
        event: "youtube_publisher_config_ready",
        attemptId,
        broadcastId,
      }));
      response.json(config);
    } catch (error) {
      console.error(JSON.stringify({
        event: "youtube_publisher_config_failed",
        attemptId,
        broadcastId,
        errorCode:
          error instanceof YouTubeLiveApiError
            ? error.reason
            : error?.code ?? "publisher_config_unavailable",
      }));
      response.status(404).json({
        error:
          error instanceof Error
            ? error.message
            : "The native publisher configuration is unavailable.",
      });
    }
  });

  app.post("/api/youtube/live/broadcast/end", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    const role = getDashboardRole(claims.sub, businessSubject);
    if (!["business-owner", "developer"].includes(role)) {
      response.status(403).json({ error: "YouTube broadcast ending is not permitted." });
      return;
    }
    const broadcastId = typeof request.body?.broadcastId === "string"
      ? request.body.broadcastId
      : null;
    const attemptId =
      validateUuid(request.get("X-Premium-Collections-Attempt-ID")) ?? null;
    if (!broadcastId || !attemptId) {
      response.status(400).json({
        error: "A broadcast ID and valid publisher attempt ID are required.",
      });
      return;
    }
    try {
      response.json(
        await runLiveStateMutation(() =>
          getYouTubeLiveService().endBroadcast(broadcastId, attemptId),
        ),
      );
    } catch (error) {
      response.status(502).json({
        error:
          error instanceof Error
            ? error.message
            : "YouTube broadcast could not be ended.",
      });
    }
  });

  app.put(["/api/live/youtube", "/api/live-room/youtube"], async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const body = request.body ?? {};
    const expectedConnection = readExpectedConnectionSnapshot(body);
    if (expectedConnection === undefined) {
      response.status(400).json({
        error: "Refresh the saved connection before submitting a YouTube stream.",
      });
      return;
    }
    const videoId = Object.hasOwn(body, "youtubeUrl")
      ? extractYouTubeVideoId(body.youtubeUrl)
      : typeof body.videoId === "string" &&
          /^[A-Za-z0-9_-]{11}$/.test(body.videoId)
        ? body.videoId
        : null;
    if (!videoId) {
      response.status(400).json({
        error:
          "Paste a valid HTTPS YouTube viewer-facing watch, live, embed, or youtu.be URL. Studio and Live Control Room URLs cannot be played here.",
      });
      return;
    }

    const updatedBy =
      claims.sub === developerSubject ? "developer" : "business-owner";
    const updatedByIdentity = getDashboardIdentity(
      claims.sub,
      businessSubject,
      expectedBusinessUsername,
      developerUsername,
    );
    const mutation = await runLiveStateMutation(async () => {
      const store = getLiveRoomStore();
      const currentConnection = await store.getYouTubeConnection();
      if (!matchesConnectionSnapshot(currentConnection, expectedConnection)) {
        return {
          connection: currentConnection,
          error:
            "The shared YouTube connection changed. Retrying with the latest connection.",
        };
      }

      const currentSession = await store.getLiveSession();
      if (
        currentSession.status === "live" &&
        currentSession.videoId !== videoId
      ) {
        return {
          error:
            "End the current Premium Collections shopping session before replacing its YouTube video.",
        };
      }

      const verification = await youtubeLiveVerifier(videoId);
      const connection = await saveYouTubeVerification(
        store,
        videoId,
        updatedBy,
        updatedByIdentity,
        verification,
      );
      return { connection, verification };
    });
    if ("error" in mutation) {
      response.status(409).json({
        error: mutation.error,
        ...(mutation.connection ? { connection: mutation.connection } : {}),
      });
      return;
    }
    const { connection, verification } = mutation;
    publishYouTubeConnection(connection);
    publishLiveSession(await getCustomerFacingLiveSession());
    publishLiveOperations();
    response.json({
      connection,
      verification: {
        status: verification.status,
        reason: verification.reason ?? null,
      },
    });
  });

  app.post("/api/live/youtube/verify", async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const updatedBy =
      claims.sub === developerSubject ? "developer" : "business-owner";
    const updatedByIdentity = getDashboardIdentity(
      claims.sub,
      businessSubject,
      expectedBusinessUsername,
      developerUsername,
    );
    const mutation = await runLiveStateMutation(async () => {
      const store = getLiveRoomStore();
      const currentConnection = await store.getYouTubeConnection();
      if (!currentConnection) {
        return { error: "There is no saved YouTube video to verify." };
      }
      const verification = await youtubeLiveVerifier(currentConnection.videoId);
      const connection = await saveYouTubeVerification(
        store,
        currentConnection.videoId,
        updatedBy,
        updatedByIdentity,
        verification,
        true,
      );
      return { connection, verification };
    });
    if ("error" in mutation) {
      response.status(409).json({ error: mutation.error });
      return;
    }
    const { connection, verification } = mutation;
    publishYouTubeConnection(connection);
    publishLiveSession(await getCustomerFacingLiveSession());
    publishLiveOperations();
    response.json({
      connection,
      verification: {
        status: verification.status,
        reason: verification.reason ?? null,
      },
    });
  });

  app.patch(["/api/live/youtube", "/api/live-room/youtube"], async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }
    const expectedConnection = readExpectedConnectionSnapshot(request.body);
    if (
      request.body?.status !== "ended" ||
      expectedConnection === undefined
    ) {
      response.status(400).json({ error: "The YouTube broadcast status is invalid." });
      return;
    }

    const updatedBy =
      claims.sub === developerSubject ? "developer" : "business-owner";
    const updatedByIdentity = getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
    );
    const mutation = await runLiveStateMutation(async () => {
      const store = getLiveRoomStore();
      const currentConnection = await store.getYouTubeConnection();
      if (!matchesConnectionSnapshot(currentConnection, expectedConnection)) {
        return {
          error:
            "The shared YouTube connection changed. Retrying with the latest connection.",
        };
      }
      if (!currentConnection) {
        return {
          error: "There is no active YouTube broadcast status to update.",
        };
      }
      if (currentConnection.status === "ended") {
        return { connection: currentConnection };
      }
      try {
        return {
          connection: await store.setYouTubeConnectionVerification(
            expectedConnection.videoId,
            updatedBy,
            updatedByIdentity,
            "ended",
          ),
        };
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "The YouTube connection changed during verification."
        ) {
          return {
            error:
              "The shared YouTube connection changed. Retrying with the latest connection.",
          };
        }
        throw error;
      }
    });
    if ("error" in mutation) {
      response.status(409).json({ error: mutation.error });
      return;
    }
    const { connection } = mutation;
    if (!connection || connection.status !== "ended") {
      response.status(409).json({
        error: "There is no verified active YouTube broadcast to end.",
      });
      return;
    }

    publishYouTubeConnection(connection);
    publishLiveSession(await getCustomerFacingLiveSession());
    publishLiveOperations();
    response.json({ connection });
  });

  app.delete(["/api/live/youtube", "/api/live-room/youtube"], async (request, response) => {
    const claims = getDashboardClaims(request, signingSecret);
    if (!claims) {
      response.status(401).json({ error: "Dashboard authentication is required." });
      return;
    }

    const expectedConnection = readExpectedConnectionSnapshot(request.body);
    if (expectedConnection === undefined) {
      response.status(400).json({
        error: "Refresh the saved connection before disconnecting the stream.",
      });
      return;
    }
    const updatedBy =
      claims.sub === developerSubject ? "developer" : "business-owner";
    const mutation = await runLiveStateMutation(async () => {
      const store = getLiveRoomStore();
      const currentConnection = await store.getYouTubeConnection();
      if (!matchesConnectionSnapshot(currentConnection, expectedConnection)) {
        return {
          error:
            "The shared YouTube connection changed. Retrying with the latest connection.",
        };
      }
      const currentSession = await store.getLiveSession();
      if (currentSession.status === "live") {
        return {
          error:
            "End the active Premium Collections shopping session before disconnecting its YouTube stream.",
        };
      }
      await store.clearYouTubeConnection(
        updatedBy,
        getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      );
      return { connection: currentConnection };
    });
    if ("error" in mutation) {
      response.status(409).json({ error: mutation.error });
      return;
    }
    publishYouTubeConnection(null);
    publishLiveOperations();
    response.json({ connection: null });
  });

  app.get("/api/live-room/operations", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    const isDeveloper =
      Boolean(claims) &&
      getDashboardRole(claims.sub, businessSubject) === "developer";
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
    if (session.status !== "live") {
      snapshot.messages = [];
      snapshot.hasOlderMessages = false;
      snapshot.viewerCount = 0;
      snapshot.viewers = [];
    }
    if (!claims) {
      snapshot.viewers = snapshot.viewers.filter(
        (viewer) => viewer.actorRole !== "developer",
      );
    }
    if (!claims && session.status !== "live") {
      snapshot.sessionOverlays = [];
    }
    let viewerModeration = null;
    if (!claims) {
      if (customer && session.sessionId) {
        const moderation =
          await getSharedLiveOperationsStore().getCustomerModeration(
            session.sessionId,
            customer.id,
          );
        snapshot.viewerModeration = {
          isMuted: moderation.isMuted,
          isBlocked: moderation.isBlocked,
        };
        viewerModeration = snapshot.viewerModeration;
      } else {
        snapshot.viewerModeration = null;
      }
    } else {
      snapshot.viewerModeration = null;
    }
    if (viewerModeration?.isBlocked) {
      snapshot.messages = [];
      snapshot.reactions = [];
      snapshot.likeCount = null;
      snapshot.roseCount = null;
      snapshot.viewerCount = null;
      snapshot.viewers = [];
      snapshot.announcements = [];
      snapshot.sessionOverlays = [];
      snapshot.businessSettings = {
        mobileMoneyNumber: "",
        mobileMoneyAccountName: "",
        whatsAppNumber: "",
        deliveryInformation: "",
        shoppingInstructions: "",
        paymentInstructions: "",
        updatedAt: null,
        updatedBy: null,
      };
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
    if (claims && !isDeveloper) {
      snapshot.auditLogs = [];
    }
    response.json({
      session:
        viewerModeration?.isBlocked
          ? { ...session, videoId: null }
          : session,
      ...(!claims ? redactCustomerIdentifiers(snapshot) : snapshot),
    });
  });

  app.post(
    "/api/live-room/dashboard-viewer/heartbeat",
    async (request, response) => {
      const claims = getDashboardClaims(request, signingSecret);
      if (!claims) {
        response.status(401).json({
          error: "Business-owner or developer authentication is required.",
        });
        return;
      }

      const sessionId = validateUuid(request.body?.sessionId);
      const clientId = validateUuid(request.body?.clientId);
      if (!sessionId || !clientId) {
        response.status(400).json({
          error: "A valid live-session ID and dashboard client ID are required.",
        });
        return;
      }

      const actorRole = getDashboardRole(claims.sub, businessSubject);
      const actorIdentity = getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      );
      const displayName = actorIdentity;
      const session = await getLiveRoomStore().getLiveSession();
      if (session.status !== "live" || session.sessionId !== sessionId) {
        response.status(409).json({
          code: "LIVE_SESSION_NOT_ACTIVE",
          error: "This dashboard can only join the current live session.",
        });
        return;
      }
      const rateLimitKey =
        `dashboard-viewer:${actorRole}:${actorIdentity}:${clientId}`;
      if (
        !allowRateLimitedRequest(
          viewerPresenceRateLimits,
          request,
          60,
          rateLimitKey,
        )
      ) {
        respondRateLimited(
          response,
          "The dashboard presence heartbeat rate limit was reached.",
          getRateLimitRetryAfterSeconds(
            viewerPresenceRateLimits,
            request,
            60,
            rateLimitKey,
          ),
        );
        return;
      }

      let presence;
      try {
        presence =
          await getSharedLiveOperationsStore().heartbeatDashboardViewer(
            sessionId,
            actorRole,
            actorIdentity,
            clientId,
            displayName,
          );
      } catch (error) {
        if ([401, 403, 404].includes(error?.status)) {
          console.error(
            "Dashboard live-room presence could not be stored.",
            error instanceof Error ? error.name : "UnknownError",
          );
          response.status(503).json({
            code: "DASHBOARD_PRESENCE_UNAVAILABLE",
            error:
              "Dashboard viewer counting is temporarily unavailable. The live session is unchanged.",
          });
          return;
        }
        throw error;
      }
      viewerPresenceExpiryScheduler.refresh(
        sessionId,
        `${actorRole}:${actorIdentity}`,
      );
      if (presence.changed) {
        publishLiveOperations();
      }
      response.json(presence);
    },
  );

  app.post(
    "/api/live-room/dashboard-viewer/leave",
    async (request, response) => {
      const claims = getDashboardClaims(request, signingSecret);
      if (!claims) {
        response.status(401).json({
          error: "Business-owner or developer authentication is required.",
        });
        return;
      }

      const sessionId = validateUuid(request.body?.sessionId);
      const clientId = validateUuid(request.body?.clientId);
      if (!sessionId || !clientId) {
        response.status(400).json({
          error: "A valid live-session ID and dashboard client ID are required.",
        });
        return;
      }
      const actorRole = getDashboardRole(claims.sub, businessSubject);
      const actorIdentity = getDashboardIdentity(
        claims.sub,
        businessSubject,
        expectedBusinessUsername,
        developerUsername,
      );
      let presence;
      try {
        presence = await getSharedLiveOperationsStore().leaveDashboardViewer(
          sessionId,
          actorRole,
          actorIdentity,
          clientId,
        );
      } catch (error) {
        if ([401, 403, 404].includes(error?.status)) {
          console.error(
            "Dashboard live-room presence could not be removed.",
            error instanceof Error ? error.name : "UnknownError",
          );
          response.status(503).json({
            code: "DASHBOARD_PRESENCE_UNAVAILABLE",
            error:
              "Dashboard viewer presence could not be cleared. Expired presence will be removed automatically.",
          });
          return;
        }
        throw error;
      }
      if (presence.changed) {
        viewerPresenceExpiryScheduler.clear(
          sessionId,
          `${actorRole}:${actorIdentity}`,
        );
        publishLiveOperations();
      }
      response.status(204).end();
    },
  );

  app.get("/api/live-room/follow", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    if (!effectiveSupabaseConfiguration) {
      response.status(503).json({
        code: "CUSTOMER_FOLLOW_NOT_CONFIGURED",
        error: "Customer follow is unavailable until Supabase is configured.",
      });
      return;
    }
    const state = await getCustomerIdentityStore().getFollowState(
      claims ? null : customer?.id ?? null,
    );
    response.json(state);
  });

  app.post("/api/live-room/follow", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    if (claims || !customer?.id) {
      response.status(401).json({
        error: "Recognized customer identity is required to follow Premium Collections.",
      });
      return;
    }
    if (!effectiveSupabaseConfiguration) {
      response.status(503).json({
        code: "CUSTOMER_FOLLOW_NOT_CONFIGURED",
        error: "Customer follow is unavailable until Supabase is configured.",
      });
      return;
    }
    if (typeof request.body?.isFollowing !== "boolean") {
      response.status(400).json({ error: "Choose whether to follow Premium Collections." });
      return;
    }
    if (
      !allowRateLimitedRequest(
        customerFollowRateLimits,
        request,
        30,
        `customer-follow:${customer.id}`,
      )
    ) {
      respondRateLimited(
        response,
        "Please wait before changing your follow state again.",
        getRateLimitRetryAfterSeconds(
          customerFollowRateLimits,
          request,
          30,
          `customer-follow:${customer.id}`,
        ),
      );
      return;
    }
    const state = await getCustomerIdentityStore().setFollowing(
      customer.id,
      request.body.isFollowing,
    );
    publishLiveOperations();
    response.json(state);
  });

  app.post("/api/live-room/viewer/heartbeat", async (request, response) => {
    const { claims, customer } = await getLiveActor(request, {
      touchLastSeen: false,
    });
    if (claims || !customer?.id) {
      response.status(401).json({ error: "Recognized customer identity is required to join the viewer count." });
      return;
    }
    const sessionId = validateUuid(request.body?.sessionId);
    const clientId = validateUuid(request.body?.clientId);
    if (!sessionId || !clientId) {
      response.status(400).json({ error: "The live-room presence request is invalid." });
      return;
    }
    const session = await getLiveRoomStore().getLiveSession();
    if (session.status !== "live" || session.sessionId !== sessionId) {
      response.status(409).json({ error: "The Premium Collections live room is no longer active." });
      return;
    }
    let presence;
    try {
      const hasActivePresence =
        await getSharedLiveOperationsStore().hasActiveViewerPresence(
          sessionId,
          customer.id,
          clientId,
        );
      if (!hasActivePresence) {
          const moderation =
            await getSharedLiveOperationsStore().getCustomerModeration(
              sessionId,
              customer.id,
            );
        if (moderation.isBlocked) {
          response.status(403).json({ error: "This customer is blocked from the live room." });
          return;
        }
      }
      if (
        !allowRateLimitedRequest(
          viewerPresenceRateLimits,
          request,
          60,
          `viewer-presence:${customer.id}:${clientId}`,
        )
      ) {
        respondRateLimited(
          response,
          "The live-room heartbeat rate limit was reached.",
          getRateLimitRetryAfterSeconds(
            viewerPresenceRateLimits,
            request,
            60,
            `viewer-presence:${customer.id}:${clientId}`,
          ),
        );
        return;
      }
      presence = await getSharedLiveOperationsStore().heartbeatViewer(
        sessionId,
        customer.id,
        clientId,
        customer.tiktokName,
      );
      viewerPresenceExpiryScheduler.refresh(sessionId, customer.id);
    } catch (error) {
      if ([401, 403, 404].includes(error?.status)) {
        console.error(
          "Live-room viewer presence could not be stored.",
          error instanceof Error ? error.name : "UnknownError",
        );
        response.status(503).json({
          code: "VIEWER_PRESENCE_UNAVAILABLE",
          error:
            "Live-room viewer counting is temporarily unavailable. You can continue watching while we reconnect.",
        });
        return;
      }
      throw error;
    }
    if (presence.changed) {
      getSharedLiveOperationsStore().recordViewerJoin(
        sessionId,
        customer.tiktokName,
      );
      publishLiveOperations();
    }
    response.json(presence);
  });

  app.post("/api/live-room/viewer/leave", async (request, response) => {
    const { claims, customer } = await getLiveActor(request, {
      touchLastSeen: false,
    });
    const sessionId = validateUuid(request.body?.sessionId);
    const clientId = validateUuid(request.body?.clientId);
    if (claims || !customer?.id || !sessionId || !clientId) {
      response.status(204).end();
      return;
    }
    const presence = await getSharedLiveOperationsStore().leaveViewer(
      sessionId,
      customer.id,
      clientId,
    );
    if (presence.changed) {
      viewerPresenceExpiryScheduler.clear(sessionId, customer.id);
      publishLiveOperations();
    }
    response.status(204).end();
  });

  app.get("/api/live-room/messages", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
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
      if (await rejectBlockedCustomer(response, currentSession, customer)) {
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
    response.write(`retry: ${getEventStreamRetryDelayMs()}\n\n`);
    response.write(serializeLiveOperationsEvent());
    client.initializing = false;
  });

  app.post("/api/live-room/likes", async (request, response) => {
    const { claims, customer } = await getLiveActor(request, {
      touchLastSeen: false,
    });
    if (!claims && !customer?.id) {
      response.status(401).json({
        error: "Recognized customer identity is required to like the live.",
      });
      return;
    }

    const requestedSessionId = validateUuid(request.body?.sessionId);
    const requestId = validateUuid(request.body?.requestId);
    if (!requestedSessionId || !requestId) {
      response.status(400).json({ error: "The live-like request is invalid." });
      return;
    }
    const count =
      request.body?.count === undefined ? 1 : request.body.count;
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      response.status(400).json({ error: "The live-like batch is invalid." });
      return;
    }

    const session = await getLiveRoomStore().getLiveSession();
    if (session.status !== "live" || !session.sessionId) {
      response.status(409).json({ error: "Premium Collections is currently offline." });
      return;
    }
    if (session.sessionId !== requestedSessionId) {
      response.status(409).json({
        code: "LIVE_SESSION_CHANGED",
        error: "This like belongs to a different live session.",
      });
      return;
    }
    if (await rejectUnavailableCustomerInteraction(response, session, claims)) {
      return;
    }
    if (await rejectModeratedCustomer(response, session, customer)) {
      return;
    }

    const actorKey = customer?.id ?? claims.sub;
    if (
      !allowRateLimitedRequest(
        liveLikeRateLimits,
        request,
        1200,
        `live-like:${actorKey}`,
      )
    ) {
      respondRateLimited(
        response,
        "Please wait before sending more likes.",
        getRateLimitRetryAfterSeconds(
          liveLikeRateLimits,
          request,
          1200,
          `live-like:${actorKey}`,
        ),
      );
      return;
    }

    const actorRole = customer
      ? "customer"
      : getDashboardRole(claims.sub, businessSubject);
    const actorIdentity = customer
      ? customer.id
      : getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        );
    const displayName = customer
      ? customer.tiktokName
      : actorRole === "developer"
        ? developerUsername
        : expectedBusinessUsername;
    const result = await getSharedLiveOperationsStore().recordLiveLike(
      session.sessionId,
      requestId,
      displayName,
      count,
      {
        actorRole,
        actorIdentity,
        customerId: customer?.id ?? null,
      },
    );
    publishLiveOperations();
    response.json(result);
  });

  app.post("/api/live-room/messages", async (request, response) => {
    const { claims, customer } = await getLiveActor(request);
    if (!claims && getCustomerIdentityStore().isConfigured && !customer) {
      response.status(401).json({ error: "Customer recognition is required to comment." });
      return;
    }
    const message = validateText(request.body?.message, 280, false, {
      preserveWhitespace: true,
    });
    if (!message) {
      response.status(400).json({ error: "Write a comment of 1 to 280 characters." });
      return;
    }
    const requestId =
      request.body?.requestId === undefined
        ? null
        : validateUuid(request.body.requestId);
    if (request.body?.requestId !== undefined && !requestId) {
      response.status(400).json({ error: "The comment request ID is invalid." });
      return;
    }

    const session = await getLiveRoomStore().getLiveSession();
    if (session.status !== "live" || !session.sessionId) {
      response.status(409).json({ error: "Premium Collections is currently offline." });
      return;
    }
    if (await rejectUnavailableCustomerInteraction(response, session, claims)) {
      return;
    }
    if (await rejectModeratedCustomer(response, session, customer)) {
      return;
    }

    const actorRole = claims
      ? getDashboardRole(claims.sub, businessSubject)
      : "customer";
    if (actorRole === "customer" && !requestId) {
      response.status(400).json({
        error: "The comment request is invalid. Refresh and try again.",
      });
      return;
    }
    const authorName = claims
      ? actorRole === "developer"
        ? "Developer"
        : "Premium Collections"
      : customer?.tiktokName ?? validateTikTokName(request.body?.authorName);
    if (!authorName) {
      response.status(401).json({
        error: "Enter your TikTok name before sending a comment.",
      });
      return;
    }
    const isMessageRetry =
      actorRole === "customer" &&
      customer?.id &&
      await getSharedLiveOperationsStore().hasMessageRequest(
        session.sessionId,
        customer.id,
        requestId,
      );
    if (
      actorRole === "customer" &&
      !isMessageRetry &&
      !allowCustomerInteraction(request, customer?.id, "comment")
    ) {
      respondRateLimited(
        response,
        "Please wait a moment before sending another comment.",
        getCustomerInteractionRetryAfterSeconds(
          request,
          customer?.id,
          "comment",
        ),
      );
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
      requestId,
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
    if (!["❤️", "👏", "🔥", "😍", "🌹"].includes(emoji)) {
      response.status(400).json({ error: "Choose a supported reaction." });
      return;
    }

    const session = await getLiveRoomStore().getLiveSession();
    if (session.status !== "live" || !session.sessionId) {
      response.status(409).json({ error: "Premium Collections is currently offline." });
      return;
    }
    if (await rejectUnavailableCustomerInteraction(response, session, claims)) {
      return;
    }
    if (await rejectModeratedCustomer(response, session, customer)) {
      return;
    }

    const actorRole = claims
      ? getDashboardRole(claims.sub, businessSubject)
      : "customer";
    const authorName = claims
      ? actorRole === "developer"
        ? "Developer"
        : "Premium Collections"
      : customer?.tiktokName ?? validateTikTokName(request.body?.authorName);
    if (!authorName) {
      response.status(401).json({
        error: "Enter your TikTok name before sending a reaction.",
      });
      return;
    }
    if (
      actorRole === "customer" &&
      !allowCustomerInteraction(request, customer?.id, "reaction")
    ) {
      respondRateLimited(
        response,
        "Please wait a moment before sending another reaction.",
        getCustomerInteractionRetryAfterSeconds(
          request,
          customer?.id,
          "reaction",
        ),
      );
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
      const size =
        request.body?.size === undefined
          ? null
          : validateText(request.body.size, 40, true);
      const colour =
        request.body?.colour === undefined
          ? null
          : validateText(request.body.colour, 60, true);
      const notes = validateText(request.body?.notes ?? "", 500, true);
      if (
        !claimId ||
        !["new", "noted", "labelled", "completed", "cancelled"].includes(status) ||
        garmentLabel === null ||
        (request.body?.size !== undefined && size === null) ||
        (request.body?.colour !== undefined && colour === null) ||
        notes === null
      ) {
        response.status(400).json({ error: "The garment claim update is invalid." });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const claim = await getSharedLiveOperationsStore().updateClaim(claimId, {
        status,
        garmentLabel,
        size,
        colour,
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

  app.post(
    "/api/live-room/pinned-text",
    requireDashboard(signingSecret),
    async (request, response) => {
      const position = request.body?.position ?? "top-center";
      const textSize = request.body?.textSize ?? 20;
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
        ].includes(position) ||
        !Number.isInteger(textSize) ||
        textSize < 14 ||
        textSize > 32
      ) {
        response.status(400).json({
          error: "Pinned text position or size is invalid.",
        });
        return;
      }
      const message =
        request.body?.message === null
          ? null
          : validateText(request.body?.message, 280);
      if (request.body?.message !== null && !message) {
        response.status(400).json({ error: "Pinned text must be 1 to 280 characters." });
        return;
      }
      const session = await getLiveRoomStore().getLiveSession();
      if (session.status !== "live" || !session.sessionId) {
        response.status(409).json({
          error: "Pinned text can only be changed during an active live session.",
        });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const overlay = await getSharedLiveOperationsStore().setPinnedText(
        session.sessionId,
        message,
        getDashboardRole(claims.sub, businessSubject),
        getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
        position,
        textSize,
      );
      publishLiveOperations();
      response.json({ overlay });
    },
  );

  app.post(
    "/api/live-room/customer-moderation",
    requireDashboard(signingSecret),
    async (request, response) => {
      const customerId = validateUuid(request.body?.customerId);
      const customerName = validateText(request.body?.customerName, 60);
      const action = request.body?.action;
      const enabled = request.body?.enabled;
      const muteDurationMinutes =
        request.body?.muteDurationMinutes ?? null;
      if (
        !customerId ||
        !customerName ||
        !["mute", "block"].includes(action) ||
        typeof enabled !== "boolean" ||
        (action === "mute" &&
          enabled &&
          ![5, 15, 30, 60].includes(muteDurationMinutes)) ||
        ((action !== "mute" || !enabled) &&
          muteDurationMinutes !== null)
      ) {
        response.status(400).json({ error: "The viewer moderation request is invalid." });
        return;
      }
      const session = await getLiveRoomStore().getLiveSession();
      if (session.status !== "live" || !session.sessionId) {
        response.status(409).json({
          error: "Viewer moderation is only available during an active live session.",
        });
        return;
      }
      const claims = getDashboardClaims(request, signingSecret);
      const moderation = await getSharedLiveOperationsStore().setCustomerModeration({
        sessionId: session.sessionId,
        customerId,
        customerName,
        action,
        enabled,
        muteDurationMinutes,
        actorRole: getDashboardRole(claims.sub, businessSubject),
        actorIdentity: getDashboardIdentity(
          claims.sub,
          businessSubject,
          expectedBusinessUsername,
          developerUsername,
        ),
      });
      if (action === "block" && enabled) {
        for (const client of [...liveRoomClients, ...liveSessionClients]) {
          if (client.customerId === customerId) {
            client.response.end();
          }
        }
      }
      publishLiveOperations();
      response.json({ moderation });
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
      const youtubeVerificationCheck =
        connectionCheck.ok && connectionCheck.value
          ? await settleCheck(() =>
              youtubeLiveVerifier(connectionCheck.value.videoId),
            )
          : null;
      const youtubeBroadcastStatus = !connectionCheck.ok
        ? "unavailable"
        : !connectionCheck.value
          ? "not-configured"
          : !youtubeVerificationCheck?.ok
            ? "unavailable"
            : youtubeVerificationCheck.value.status === "live"
              ? "live"
              : youtubeVerificationCheck.value.status === "not_live"
                ? "not live"
                : youtubeVerificationCheck.value.reason === "not-configured"
                  ? "not verified"
                  : "unavailable";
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
        backend: {
          status: "healthy",
          environment: env.NODE_ENV ?? null,
        },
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
          broadcastStatus: youtubeBroadcastStatus,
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
    const subscriptionLimit = allowPushSubscriptionWrite(
      pushSubscriptionRateLimits,
      request,
      isValidPushSubscription(subscription) ? subscription.endpoint : null,
    );
    if (!subscriptionLimit.allowed) {
      respondRateLimited(
        response,
        "Too many push-subscription requests.",
        subscriptionLimit.retryAfterSeconds,
      );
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
      const customer = await getAuthenticatedPushCustomer(request);
      if (!customer) {
        response.status(401).json({
          error: "Enter the customer experience before changing notification settings.",
        });
        return;
      }
      await getPushStore().upsert(subscription, customer.id);
      response.status(201).json({ saved: true });
    } catch (error) {
      if (error instanceof PushSubscriptionOwnershipError) {
        response.status(409).json({
          error: "This notification setting could not be updated for this customer.",
        });
        return;
      }
      if (isPushConfigurationError(error)) {
        response.status(503).json({ error: "Push subscription storage is not configured." });
        return;
      }
      throw error;
    }
  });

  app.post("/api/push/subscriptions/check", async (request, response) => {
    const endpoint = request.body?.endpoint;
    if (!isSupportedPushEndpoint(endpoint)) {
      response.status(400).json({ error: "A valid push endpoint is required." });
      return;
    }
    const subscriptionLimit = allowPushSubscriptionWrite(
      pushSubscriptionRateLimits,
      request,
      endpoint,
    );
    if (!subscriptionLimit.allowed) {
      respondRateLimited(
        response,
        "Too many push-subscription requests.",
        subscriptionLimit.retryAfterSeconds,
      );
      return;
    }

    try {
      const customer = await getAuthenticatedPushCustomer(request);
      if (!customer) {
        response.status(401).json({
          error: "Enter the customer experience before changing notification settings.",
        });
        return;
      }
      const registered = await getPushStore().hasSubscription(
        endpoint,
        customer.id,
      );
      response.json({ registered });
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
    const subscriptionLimit = allowPushSubscriptionWrite(
      pushSubscriptionRateLimits,
      request,
      isSupportedPushEndpoint(endpoint) ? endpoint : null,
    );
    if (!subscriptionLimit.allowed) {
      respondRateLimited(
        response,
        "Too many push-subscription requests.",
        subscriptionLimit.retryAfterSeconds,
      );
      return;
    }
    if (!isSupportedPushEndpoint(endpoint)) {
      response.status(400).json({ error: "A valid push endpoint is required." });
      return;
    }

    try {
      const customer = await getAuthenticatedPushCustomer(request);
      if (!customer) {
        response.status(401).json({
          error: "Enter the customer experience before changing notification settings.",
        });
        return;
      }
      await getPushStore().remove(endpoint, customer.id);
      response.json({ removed: true });
    } catch (error) {
      if (error instanceof PushSubscriptionOwnershipError) {
        response.status(409).json({
          error: "This notification setting could not be updated for this customer.",
        });
        return;
      }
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
          pushClient,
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

  app.post(
    "/api/dev-admin/push/broadcast",
    requireDeveloper(signingSecret),
    async (request, response) => {
      if (request.body?.confirm !== true) {
        response.status(400).json({
          error: "Explicit confirmation is required to send a push broadcast.",
        });
        return;
      }
      const title = validateText(request.body?.title, 60);
      const body = validateText(request.body?.body, 180);
      if (!title || !body) {
        response.status(400).json({
          error:
            "Enter a title of 1-60 characters and a message of 1-180 characters.",
        });
        return;
      }
      if (!env.APP_PUBLIC_ORIGIN) {
        response.status(503).json({
          error: "Push notification delivery is not configured.",
        });
        return;
      }
      const destination = normalizePushNotificationDestination(
        request.body?.destination,
        env.APP_PUBLIC_ORIGIN,
      );
      if (!destination) {
        response.status(400).json({
          error: "Destination must be a same-origin app URL.",
        });
        return;
      }
      const requestId = validateUuid(request.body?.requestId);
      if (!requestId) {
        response.status(400).json({
          error: "A valid broadcast request ID is required.",
        });
        return;
      }

      const fingerprint = createHash("sha256")
        .update(JSON.stringify({ title, body, destination }))
        .digest("hex");
      const now = Date.now();
      for (const [storedRequestId, entry] of pushBroadcastRequests) {
        if (entry.expiresAt <= now) {
          pushBroadcastRequests.delete(storedRequestId);
        }
      }
      const existingRequest = pushBroadcastRequests.get(requestId);
      if (existingRequest) {
        if (existingRequest.fingerprint !== fingerprint) {
          response.status(409).json({
            error: "That broadcast request ID was already used for a different message.",
          });
          return;
        }
        const outcome = await existingRequest.promise;
        if (!outcome.ok) {
          response.status(outcome.status).json({ error: outcome.message });
          return;
        }
        response.json({
          broadcast: true,
          ...outcome.result,
          duplicate: true,
        });
        return;
      }

      const cooldownUntil = pushBroadcastCooldowns.get(developerUsername) ?? 0;
      if (cooldownUntil > now) {
        const retryAfterSeconds = Math.ceil((cooldownUntil - now) / 1000);
        respondRateLimited(
          response,
          "Please wait before sending another broadcast.",
          retryAfterSeconds,
        );
        return;
      }
      const nextAllowedAt = now + pushBroadcastCooldownMs;
      pushBroadcastCooldowns.set(developerUsername, nextAllowedAt);

      const promise = (async () => {
        try {
          await getSharedLiveOperationsStore().recordAudit(
            "developer",
            developerUsername,
            "push.broadcast.requested",
            "push-notification",
            {
              audience: "all-active-push-subscriptions",
              requestId,
              title,
              body,
              destination,
            },
          );
          const result = await sendPushBroadcast({
            appOrigin: env.APP_PUBLIC_ORIGIN,
            body,
            destination,
            store: getPushStore(),
            title,
            requestId,
            vapidPrivateKey: env.VAPID_PRIVATE_KEY,
            vapidPublicKey: env.VAPID_PUBLIC_KEY,
            vapidSubject: env.VAPID_SUBJECT,
            pushClient,
          });
          return { ok: true, result };
        } catch (error) {
          return isPushConfigurationError(error)
            ? {
                ok: false,
                status: 503,
                message: "Push notification delivery is not configured.",
              }
            : {
                ok: false,
                status: 500,
                message: "Push notification broadcast could not be completed.",
              };
        }
      })();
      pushBroadcastRequests.set(requestId, {
        fingerprint,
        promise,
        expiresAt: now + 24 * 60 * 60_000,
      });
      while (pushBroadcastRequests.size > 2_000) {
        const oldestRequestId = pushBroadcastRequests.keys().next().value;
        pushBroadcastRequests.delete(oldestRequestId);
      }
      const outcome = await promise;
      if (!outcome.ok) {
        response.status(outcome.status).json({ error: outcome.message });
        return;
      }
      response.json({ broadcast: true, duplicate: false, ...outcome.result });
    },
  );

  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "API route not found." });
  });

  if (env.NODE_ENV === "production" || env.NODE_ENV === "staging") {
    app.use(
      express.static(resolvedFrontendDistDirectory, {
        index: false,
        maxAge: "1y",
        immutable: true,
        setHeaders(response, filePath) {
          const fileName = basename(filePath);
          if (
            fileName === "index.html" ||
            fileName === "manifest.webmanifest" ||
            fileName === "version.json" ||
            fileName === "sw.js"
          ) {
            response.setHeader("Cache-Control", "no-cache, must-revalidate");
          }
          if (fileName === "manifest.webmanifest") {
            response.setHeader(
              "Content-Type",
              "application/manifest+json",
            );
          }
          if (fileName === "sw.js") {
            response.setHeader("Service-Worker-Allowed", "/");
          }
          if (filePath.includes(`${sep}assets${sep}`)) {
            response.setHeader(
              "Cache-Control",
              "public, max-age=31536000, immutable",
            );
          }
        },
      }),
    );
    app.get(/.*/, (_request, response, next) => {
      response.setHeader("Cache-Control", "no-cache, must-revalidate");
      response.sendFile(
        resolve(resolvedFrontendDistDirectory, "index.html"),
        (error) => {
          if (error) {
            next(error);
          }
        },
      );
    });
  }

  app.use((error, request, response, next) => {
    const supabaseDiagnostic =
      error instanceof SupabaseRestError
        ? error.getDiagnosticMetadata()
        : null;
    console.error(
      "Backend request failed.",
      request.method,
      request.path,
      error instanceof Error ? error.name : "UnknownError",
    );
    if (supabaseDiagnostic) {
      console.error("Supabase REST diagnostic.", supabaseDiagnostic);
    }
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    recentErrors.unshift({
      method: request.method,
      path: request.path,
      errorName: error instanceof Error ? error.name : "UnknownError",
      occurredAt: new Date().toISOString(),
      ...(supabaseDiagnostic ? { supabaseError: supabaseDiagnostic } : {}),
    });
    recentErrors.length = Math.min(recentErrors.length, 20);
    if (response.headersSent) {
      next(error);
      return;
    }
    const publicApiError =
      !(error instanceof SupabaseRestError) && isApiError(error);
    const publicStatus = publicApiError
      ? error.status
      : error instanceof SupabaseRestError && error.status >= 500
        ? error.status
        : 500;
    response
      .status(publicStatus)
      .json({
        error: publicApiError
          ? error.message
          : "The backend request could not be completed.",
      });
  });

  function getYouTubeLiveService() {
    if (!youtubeLiveService) {
      const youtubeEnvironment =
        env.LOCAL_ONLY === "1"
          ? {
              ...env,
              SUPABASE_URL: "",
              SUPABASE_SERVICE_ROLE_KEY: "",
            }
          : env;
      youtubeLiveService = new YouTubeLiveService({
        env: youtubeEnvironment,
        filePath: env.YOUTUBE_OAUTH_FILE,
      });
    }
    return youtubeLiveService;
  }

  function getPushStore() {
    if (!pushStore) {
      const storageMode = getPushStorageMode(env);
      if (storageMode === "supabase") {
        pushStore = new SupabasePushSubscriptionStore({
          supabaseUrl: env.SUPABASE_URL,
          serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
          encryptionKey: env.PUSH_STORAGE_ENCRYPTION_KEY,
          previousEncryptionKey: env.PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS,
        });
      } else if (storageMode === "local-encrypted-file") {
        pushStore = new PushSubscriptionStore({
          encryptionKey: env.PUSH_STORAGE_ENCRYPTION_KEY,
          previousEncryptionKey: env.PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS,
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

  async function getAuthenticatedPushCustomer(request) {
    const credential = getCustomerDeviceCredential(request);
    if (!credential) {
      return null;
    }
    const customer = await getCustomerIdentityStore().findByCredential(
      credential,
    );
    return typeof customer?.id === "string" ? customer : null;
  }

  function getDatabaseControlCentre() {
    if (!databaseControlCentre) {
      databaseControlCentre = effectiveSupabaseConfiguration
        ? new DatabaseControlCentre({
            supabaseUrl: env.SUPABASE_URL,
            serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
          })
        : new DatabaseControlCentre();
    }
    return databaseControlCentre;
  }

  function getLiveRoomStore() {
    if (!liveRoomStore) {
      liveRoomStore = effectiveSupabaseConfiguration
        ? new SupabaseLiveRoomStore({
            supabaseUrl: env.SUPABASE_URL,
            serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
          })
        : new LiveRoomStore(env.LIVE_ROOM_CONFIG_FILE);
    }
    if (
      isHostedEnvironment &&
      typeof liveRoomStore.persistenceMode === "string" &&
      liveRoomStore.persistenceMode !== "supabase"
    ) {
      throw new Error(
        "Supabase persistence is required for live-room readiness outside local development.",
      );
    }
    return liveRoomStore;
  }

  function getSharedLiveOperationsStore() {
    if (!sharedLiveOperationsStore) {
      sharedLiveOperationsStore = new SharedLiveOperationsStore({
        ...(effectiveSupabaseConfiguration
          ? {
              supabaseUrl: env.SUPABASE_URL,
              serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
            }
          : {}),
        filePath: env.LIVE_OPERATIONS_FILE,
      });
    }
    return sharedLiveOperationsStore;
  }

  async function getYouTubeReadinessStatus(
    videoId,
    connectionGeneration,
    sessionId = null,
  ) {
    const store = getLiveRoomStore();
    if (typeof store.getYouTubeReadinessStatus === "function") {
      return store.getYouTubeReadinessStatus(
        videoId,
        connectionGeneration,
        sessionId,
      );
    }
    return "unknown";
  }


  async function getCustomerFacingLiveSession(
    sessionOverride,
    connectionOverride,
  ) {
    const store = getLiveRoomStore();
    const session =
      sessionOverride ?? (await store.getLiveSession());
    let connection = connectionOverride ?? null;
    if (connectionOverride === undefined) {
      try {
        connection = await store.getYouTubeConnection();
      } catch (error) {
        console.error(
          "YouTube connection details could not be loaded for the live-session response.",
          error instanceof Error ? error.name : "UnknownError",
        );
      }
    }
    let playbackStatus = "unknown";
    const readinessVideoId =
      session.status === "live"
        ? session.videoId
        : connection?.videoId ?? null;
    if (readinessVideoId) {
      try {
        playbackStatus = await getYouTubeReadinessStatus(
          readinessVideoId,
          connection?.connectionGeneration ?? 1,
          session.status === "live" ? session.sessionId : null,
        );
      } catch (error) {
        console.error(
          "YouTube playback readiness could not be loaded for the live-session response.",
          error instanceof Error ? error.name : "UnknownError",
        );
      }
    }
    let entryVerification = null;
    if (
      session.status === "live" &&
      session.sessionId &&
      session.videoId
    ) {
      if (connection?.videoId === session.videoId) {
        const providerVerified =
          connection.status === "live" &&
          typeof connection.verifiedAt === "string" &&
          !Number.isNaN(Date.parse(connection.verifiedAt)) &&
          (session.status === "live" ||
            Date.now() - Date.parse(connection.verifiedAt) <=
              youtubeProviderVerificationFreshnessMs);
        if (
          providerVerified &&
          [
            "ready",
            "playing",
            "paused",
            "buffering",
          ].includes(playbackStatus)
        ) {
          entryVerification = "youtube-confirmed";
        }
      }
    }
    return {
      ...session,
      entryVerification,
      playbackStatus,
      playbackReady: entryVerification === "youtube-confirmed",
    };
  }

  function getCustomerIdentityStore() {
    if (!customerIdentityStore) {
      customerIdentityStore = effectiveSupabaseConfiguration
        ? new CustomerIdentityStore({
            supabaseUrl: env.SUPABASE_URL,
            serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
          })
        : env.NODE_ENV === "development"
          ? new LocalCustomerIdentityStore(env.LOCAL_CUSTOMER_IDENTITIES_FILE)
          : new CustomerIdentityStore({
              supabaseUrl: env.SUPABASE_URL,
              serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
            });
    }
    return customerIdentityStore;
  }

  async function recordDashboardAuthentication(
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
      await getSharedLiveOperationsStore().recordDashboardAuthEvent(
        succeeded ? "login.succeeded" : "login.failed",
        subjectRole,
        succeeded ? actorIdentity : null,
        failureCode,
      );
    } catch (error) {
      console.error(
        "Dashboard authentication event could not be persisted.",
        error instanceof Error ? error.name : "UnknownError",
      );
    }
    try {
      await dashboardAuthLogger(event);
    } catch (error) {
      console.error(
        "Dashboard authentication event could not be logged.",
        error instanceof Error ? error.name : "UnknownError",
      );
    }
  }

  function publishLiveSession(session) {
    const payload = serializeLiveSessionEvent(session);
    if (payload === lastPublishedLiveSessionPayload) {
      return;
    }
    lastPublishedLiveSessionPayload = payload;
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

  async function getLiveActor(
    request,
    { touchLastSeen = request.method !== "GET" } = {},
  ) {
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
      ? await identityStore.findByCredential(credential, {
          touchLastSeen,
        })
      : null;
    return { claims: null, customer };
  }

  async function rejectModeratedCustomer(response, session, customer) {
    if (!customer?.id) {
      return false;
    }
    const moderation = await getSharedLiveOperationsStore().getCustomerModeration(
      session.sessionId,
      customer.id,
    );
    if (moderation.isBlocked) {
      response.status(403).json({
        code: "LIVE_CUSTOMER_BLOCKED",
        error:
          "You are blocked from the Premium Collections live room for this session. The public YouTube broadcast is not controlled by this app.",
      });
      return true;
    }
    if (moderation.isMuted) {
      response.status(403).json({
        code: "LIVE_CUSTOMER_MUTED",
        error:
          "Comments, reactions, and likes are disabled for your Premium Collections session.",
      });
      return true;
    }
    return false;
  }

  async function rejectBlockedCustomer(response, session, customer) {
    if (!customer?.id || session.status !== "live" || !session.sessionId) {
      return false;
    }
    const moderation = await getSharedLiveOperationsStore().getCustomerModeration(
      session.sessionId,
      customer.id,
    );
    if (!moderation.isBlocked) {
      return false;
    }
    response.status(403).json({
      code: "LIVE_CUSTOMER_BLOCKED",
      error:
        "You are blocked from the Premium Collections live room for this session. The public YouTube broadcast is not controlled by this app.",
    });
    return true;
  }

  async function rejectUnavailableCustomerInteraction(response, session, claims) {
    if (claims || session.status !== "live") {
      return false;
    }
    return false;
  }

  function allowCustomerInteraction(request, customerId, interaction) {
    const key = customerId ?? request.ip ?? "unknown-customer";
    const now = Date.now();
    const recent = customerInteractionRateLimits.get(key) ?? {
      lastAtByInteraction: {},
      times: [],
    };
    recent.times = recent.times.filter((timestamp) => now - timestamp < 60_000);
    const lastAt = recent.lastAtByInteraction[interaction] ?? 0;
    if (now - lastAt < 800 || recent.times.length >= 30) {
      customerInteractionRateLimits.set(key, recent);
      return false;
    }
    recent.lastAtByInteraction[interaction] = now;
    recent.times.push(now);
    customerInteractionRateLimits.set(key, recent);
    if (customerInteractionRateLimits.size > 2000) {
      for (const [storedKey, entry] of customerInteractionRateLimits) {
        if (entry.times.every((timestamp) => now - timestamp > 60_000)) {
          customerInteractionRateLimits.delete(storedKey);
        }
      }
    }
    return true;
  }

  function allowPushSubscriptionWrite(rateLimits, request, endpoint) {
    if (!allowRateLimitedRequest(rateLimits, request, 20)) {
      return {
        allowed: false,
        retryAfterSeconds: getRateLimitRetryAfterSeconds(
          rateLimits,
          request,
          60_000,
          null,
        ),
      };
    }
    if (endpoint === null) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    const endpointHash = createHash("sha256").update(endpoint).digest("hex");
    const allowed = allowRateLimitedRequest(
      rateLimits,
      request,
      5,
      `push-device:${endpointHash}`,
    );
    return allowed
      ? { allowed: true, retryAfterSeconds: 0 }
      : {
          allowed: false,
          retryAfterSeconds: getRateLimitRetryAfterSeconds(
            rateLimits,
            request,
            60_000,
            `push-device:${endpointHash}`,
          ),
        };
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

  function getRateLimitRetryAfterSeconds(
    rateLimits,
    request,
    windowMs = 60_000,
    keyOverride = null,
  ) {
    const key =
      keyOverride ??
      `ip:${request.ip ?? request.socket.remoteAddress ?? "unknown-client"}`;
    const timestamps = rateLimits.get(key);
    const earliest = Array.isArray(timestamps) ? timestamps[0] : null;
    return Math.max(
      1,
      Math.ceil(((earliest ?? Date.now()) + windowMs - Date.now()) / 1000),
    );
  }

  function getCustomerInteractionRetryAfterSeconds(
    request,
    customerId,
    interaction,
  ) {
    const key = customerId ?? request.ip ?? "unknown-customer";
    const recent = customerInteractionRateLimits.get(key);
    if (!recent) {
      return 1;
    }

    const now = Date.now();
    const lastAt = recent.lastAtByInteraction[interaction] ?? 0;
    if (now - lastAt < 800) {
      return Math.max(
        1,
        Math.ceil((lastAt + 800 - now) / 1000),
      );
    }
    const earliest = recent.times[0] ?? now;
    return Math.max(1, Math.ceil((earliest + 60_000 - now) / 1000));
  }

  function respondRateLimited(response, error, retryAfterSeconds) {
    const delaySeconds =
      Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? Math.max(1, Math.ceil(retryAfterSeconds))
        : 1;
    response
      .set("Retry-After", String(delaySeconds))
      .status(429)
      .json({ error, retryAfterSeconds: delaySeconds });
  }

  if (shouldStartPushDeliveryWorker && hasPushConfiguration(env)) {
    const worker = createPushNotificationWorker({
      appOrigin: env.APP_PUBLIC_ORIGIN,
      store: getPushStore(),
      vapidPrivateKey: env.VAPID_PRIVATE_KEY,
      vapidPublicKey: env.VAPID_PUBLIC_KEY,
      vapidSubject: env.VAPID_SUBJECT,
      pushClient,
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

  let shutdownPromise;
  app.locals.shutdown = () => {
    if (shutdownPromise) {
      return shutdownPromise;
    }
    shutdownPromise = (async () => {
      for (const clients of [
        liveRoomClients,
        liveSessionClients,
        liveOperationsClients,
      ]) {
        for (const client of clients) {
          if (!client.response.destroyed && !client.response.writableEnded) {
            client.response.end();
          }
        }
      }
      await app.locals.pushNotificationWorker?.stop();
    })();
    return shutdownPromise;
  };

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

function validateText(value, maxLength, allowEmpty = false, options = {}) {
  if (typeof value !== "string") {
    return null;
  }
  const { preserveWhitespace = false } = options;
  const text = preserveWhitespace ? value : value.trim();
  if (
    text.length > maxLength ||
    (!allowEmpty && !value.trim()) ||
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

function getEventStreamRetryDelayMs(random = Math.random) {
  const randomSample = random();
  const sample = Number.isFinite(randomSample)
    ? Math.min(1, Math.max(0, randomSample))
    : 0.5;
  return Math.round(eventStreamRetryBaseMs + sample * eventStreamRetryJitterMs);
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
    customerModeration: [],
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
  ];
  if (env.NODE_ENV === "production" || env.NODE_ENV === "staging") {
    attributes.push("Secure", "SameSite=None");
  } else {
    attributes.push("SameSite=Lax");
  }
  response.set("Set-Cookie", attributes.join("; "));
}

function clearCustomerDeviceCookie(response, env) {
  const attributes = [
    `${customerCookieName}=`,
    "Path=/api",
    "Max-Age=0",
    "HttpOnly",
  ];
  if (env.NODE_ENV === "production" || env.NODE_ENV === "staging") {
    attributes.push("Secure", "SameSite=None");
  } else {
    attributes.push("SameSite=Lax");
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

async function saveYouTubeVerification(
  store,
  videoId,
  updatedBy,
  updatedByIdentity,
  verification,
  existingConnection = false,
) {
  const { status, reason } = verification ?? {};
  if (
    !["live", "not_live", "upcoming", "ended", "unavailable"].includes(status)
  ) {
    throw new Error("YouTube returned an invalid broadcast verification status.");
  }

  const persistedStatus =
    status === "unavailable" &&
    reason !== "not-embeddable" &&
    reason !== "video-unavailable"
      ? "unverified"
      : status;
  if (existingConnection) {
    return store.setYouTubeConnectionVerification(
      videoId,
      updatedBy,
      updatedByIdentity,
      persistedStatus,
    );
  }
  if (status === "ended") {
    await store.setYouTubeConnection(
      videoId,
      updatedBy,
      updatedByIdentity,
      "unverified",
    );
    return store.setYouTubeConnectionVerification(
      videoId,
      updatedBy,
      updatedByIdentity,
      "ended",
    );
  }
  return store.setYouTubeConnection(
    videoId,
    updatedBy,
    updatedByIdentity,
    persistedStatus,
  );
}

function getYouTubeSessionStartError(verification) {
  switch (verification?.reason) {
    case "not-configured":
      return "YouTube live verification is not configured. Set YOUTUBE_API_KEY in the backend server environment before starting the customer room.";
    case "invalid-api-key":
      return "YouTube rejected the API key. Check the server-only YOUTUBE_API_KEY and YouTube Data API v3 configuration.";
    case "api-not-enabled":
      return "YouTube Data API v3 is not enabled for the configured Google Cloud project.";
    case "quota-exceeded":
      return "YouTube Data API quota or rate limit was reached. Wait for quota to recover before starting the customer room.";
    case "network":
    case "provider-error":
    case "invalid-response":
      return "YouTube verification is temporarily unavailable. Recheck the broadcast before starting the customer room.";
    case "provider-rejected":
      return "YouTube rejected the verification request. Check the server-side API key, its API restrictions, and quota.";
  }

  switch (verification?.status) {
    case "upcoming":
      return "This YouTube broadcast is scheduled and waiting to start. Recheck its status after the broadcast begins.";
    case "ended":
      return "This YouTube broadcast has ended. Connect a current broadcast before opening the customer room.";
    case "not_live":
      return "YouTube reports that this video is not live yet. Start the broadcast and verify it again before opening the customer room.";
    case "unavailable":
      return "YouTube could not confirm that this video is available to embed. Recheck the viewer-facing video link.";
    default:
      return "YouTube has not verified that this video is live. Recheck the broadcast before starting the customer room.";
  }
}

function readExpectedConnectionSnapshot(body) {
  if (
    typeof body !== "object" ||
    body === null ||
    !Object.hasOwn(body, "expectedConnection")
  ) {
    return undefined;
  }
  const { expectedConnection } = body;
  if (expectedConnection === null) {
    return null;
  }
  if (
    typeof expectedConnection !== "object" ||
    expectedConnection === null ||
    typeof expectedConnection.videoId !== "string" ||
    !/^[A-Za-z0-9_-]{11}$/.test(expectedConnection.videoId) ||
    typeof expectedConnection.updatedAt !== "string" ||
    Number.isNaN(Date.parse(expectedConnection.updatedAt))
  ) {
    return undefined;
  }
  return {
    videoId: expectedConnection.videoId,
    updatedAt: expectedConnection.updatedAt,
  };
}

function matchesConnectionSnapshot(connection, expectedConnection) {
  if (expectedConnection === null) {
    return connection === null;
  }
  return Boolean(
    connection &&
      expectedConnection &&
      connection.videoId === expectedConnection.videoId &&
      connection.updatedAt === expectedConnection.updatedAt,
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

function isPrivateIpv4Address(hostname) {
  const octets = hostname.split(".").map((part) => Number(part));
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false;
  }
  const [a, b] = octets;
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function getAllowedCorsOrigins(env) {
  const configured = [
    env.APP_PUBLIC_ORIGIN,
    env.CORS_ALLOWED_ORIGINS,
  ]
    .filter(isConfiguredValue)
    .flatMap((value) => value.split(","));

  return configured
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter((origin) => {
      try {
        const url = new URL(origin);
        return (
          (url.protocol === "https:" ||
            ((env.NODE_ENV === "development" || env.NODE_ENV === "test") &&
              url.protocol === "http:" &&
              (["localhost", "127.0.0.1", "::1"].includes(url.hostname) ||
                isPrivateIpv4Address(url.hostname)))) &&
          url.pathname === "/" &&
          url.search === "" &&
          url.hash === ""
        );
      } catch {
        return false;
      }
    });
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

function isSecureSupabaseUrl(value) {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      url.hostname.endsWith(".supabase.co") &&
      url.hostname !== "supabase.co" &&
      url.port === "" &&
      url.pathname === "/" &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function isSecureAppOrigin(value) {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      url.port === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === "" &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function startServer({ env = process.env, app = createApp({ env }) } = {}) {
  const port = Number(env.PORT ?? "3001");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("PORT must be a valid TCP port number.");
  }
  const host =
    (typeof env.HOST === "string" && env.HOST.trim()) ||
    "0.0.0.0";
  const environmentLabel =
    env.NODE_ENV === "staging"
      ? "Staging"
      : env.NODE_ENV === "development"
        ? "Development"
        : env.NODE_ENV === "test"
          ? "Test"
          : "Production";
  const server = app.listen(port, host, () => {
    const address = server.address();
    const listeningPort =
      address && typeof address === "object" && "port" in address
        ? address.port
        : port;
    console.log(
      `${environmentLabel} backend listening on ${host}:${listeningPort}`,
    );
  });
  server.on("error", (error) => {
    console.error(
      "Backend server could not listen.",
      error instanceof Error ? error.code ?? error.name : "UnknownError",
    );
  });
  server.on("close", () => {
    void app.locals.shutdown().catch((error) => {
      console.error(
        "Backend resource shutdown failed.",
        error instanceof Error ? error.name : "UnknownError",
      );
    });
  });
  return server;
}

function start() {
  const app = createApp({ startPushDeliveryWorker: true });
  const server = startServer({ app });
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.info(`Received ${signal}; shutting down the backend.`);
    const forceCloseTimer = setTimeout(
      () => server.closeAllConnections(),
      10_000,
    );
    forceCloseTimer.unref();
    server.close((error) => {
      clearTimeout(forceCloseTimer);
      if (error) {
        console.error(
          "Backend server shutdown failed.",
          error instanceof Error ? error.name : "UnknownError",
        );
        process.exitCode = 1;
      }
    });
    void app.locals.shutdown().catch((error) => {
      console.error(
        "Backend resource shutdown failed.",
        error instanceof Error ? error.name : "UnknownError",
      );
      process.exitCode = 1;
      server.closeAllConnections();
    });
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
  server.on("error", (error) => {
    console.error(
      "Backend server failed.",
      error instanceof Error ? error.name : "UnknownError",
    );
    process.exitCode = 1;
  });
  return server;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) {
  start();
}
