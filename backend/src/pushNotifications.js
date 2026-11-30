import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import {
  createTrustedPushAgent,
  isSupportedPushEndpoint,
} from "./pushEndpointValidation.js";

const require = createRequire(import.meta.url);
const webPush = require("web-push");

const sessionIdPattern = /^[A-Za-z0-9_-]{11}$/;
const durableSessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const notificationTitle = "Daavi's Live is NOW LIVE!";
const notificationBody =
  "The live shopping session has started. Tap to join and see what's available!";
const trustedPushAgent = createTrustedPushAgent();
const pushRequestOptions = { agent: trustedPushAgent, timeout: 8_000 };
const maxDeliveryBatchSize = 100;
const deliveryLeaseSeconds = 90;
const maxRetryDelaySeconds = 3600;

export function isValidLiveSessionId(sessionId) {
  return (
    typeof sessionId === "string" &&
    (sessionIdPattern.test(sessionId) || durableSessionIdPattern.test(sessionId))
  );
}

export async function sendLiveSessionNotifications({
  appOrigin,
  pushClient = webPush,
  sessionId,
  videoId,
  store,
  vapidPrivateKey,
  vapidPublicKey,
  vapidSubject,
}) {
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    throw new Error("Web Push VAPID settings are not configured.");
  }
  if (!appOrigin) {
    throw new Error("APP_PUBLIC_ORIGIN is not configured.");
  }
  if (!isValidLiveSessionId(sessionId)) {
    throw new Error("The live session ID is invalid.");
  }

  const appUrl = new URL(appOrigin);
  if (appUrl.protocol !== "https:" && appUrl.hostname !== "localhost" && appUrl.hostname !== "127.0.0.1") {
    throw new Error("APP_PUBLIC_ORIGIN must use HTTPS outside local development.");
  }

  const resolvedVideoId =
    videoId ?? (sessionIdPattern.test(sessionId) ? sessionId : null);
  createLiveRoomUrl(appUrl, sessionId, resolvedVideoId);
  pushClient.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const run = await store.enqueueNotificationRun(sessionId, resolvedVideoId);
  const result = await processPendingPushNotificationDeliveries({
    appOrigin,
    pushClient,
    store,
    vapidPrivateKey,
    vapidPublicKey,
    vapidSubject,
    sessionId,
    limit: maxDeliveryBatchSize,
  });
  return {
    sent: result.sent,
    failed: result.failed,
    removedExpired: result.removedExpired,
    subscribed: run.totalDeliveries,
    duplicate: run.duplicate,
  };
}

export async function processPendingPushNotificationDeliveries({
  appOrigin,
  pushClient = webPush,
  store,
  vapidPrivateKey,
  vapidPublicKey,
  vapidSubject,
  sessionId = null,
  limit = 25,
  leaseSeconds = deliveryLeaseSeconds,
}) {
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    throw new Error("Web Push VAPID settings are not configured.");
  }
  if (!appOrigin) {
    throw new Error("APP_PUBLIC_ORIGIN is not configured.");
  }
  const appUrl = new URL(appOrigin);
  if (
    appUrl.protocol !== "https:" &&
    appUrl.hostname !== "localhost" &&
    appUrl.hostname !== "127.0.0.1"
  ) {
    throw new Error("APP_PUBLIC_ORIGIN must use HTTPS outside local development.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > maxDeliveryBatchSize) {
    throw new Error("The push delivery batch size is invalid.");
  }
  pushClient.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const claimed = await store.claimNotificationDeliveries({
    sessionId,
    limit,
    leaseSeconds,
  });
  if (!Array.isArray(claimed)) {
    throw new Error("Push storage returned invalid delivery claims.");
  }

  const results = await Promise.all(
    claimed.map(async (delivery) => {
      let outcome;
      let failureCode = null;
      if (!isSupportedPushEndpoint(delivery.subscription?.endpoint)) {
        outcome = "expired";
        failureCode = "invalid_subscription";
      } else {
        const payload = JSON.stringify({
          title: notificationTitle,
          body: notificationBody,
          icon: "/icons/daavis-live-192.png",
          badge: "/icons/daavis-live-192.png",
          tag: `daavis-live-${delivery.sessionId}`,
          data: {
            sessionId: delivery.sessionId,
            url: createLiveRoomUrl(
              appUrl,
              delivery.sessionId,
              delivery.videoId,
            ),
          },
        });
        try {
          await pushClient.sendNotification(
            delivery.subscription,
            payload,
            {
              ...pushRequestOptions,
              topic: createDeliveryTopic(delivery.sessionId),
            },
          );
          outcome = "delivered";
        } catch (error) {
          ({ outcome, failureCode } = classifyPushFailure(error));
        }
      }

      const completion = await store.completeNotificationDelivery({
        deliveryId: delivery.deliveryId,
        leaseToken: delivery.leaseToken,
        outcome,
        failureCode,
        retryDelaySeconds: getRetryDelaySeconds(delivery.attemptCount),
      });
      if (!completion?.applied) {
        return { outcome: "lease_lost" };
      }
      return { outcome: completion.status ?? outcome };
    }),
  );
  return {
    sent: results.filter((result) => result.outcome === "delivered").length,
    failed: results.filter((result) =>
      ["retryable_failure", "permanently_failed"].includes(result.outcome),
    ).length,
    removedExpired: results.filter((result) => result.outcome === "expired").length,
    claimed: claimed.length,
  };
}

export function createPushNotificationWorker({
  intervalMs = 5_000,
  onError = () => {},
  ...options
}) {
  if (!Number.isInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 300_000) {
    throw new Error("The push worker interval is invalid.");
  }
  let interval = null;
  let activeRun = null;
  const runOnce = () => {
    if (!activeRun) {
      activeRun = processPendingPushNotificationDeliveries(options)
        .finally(() => {
          activeRun = null;
        });
    }
    return activeRun;
  };
  return {
    runOnce,
    start() {
      if (interval !== null) {
        return;
      }
      void runOnce().catch(onError);
      interval = setInterval(() => {
        void runOnce().catch(onError);
      }, intervalMs);
      interval.unref?.();
    },
    stop() {
      if (interval !== null) {
        clearInterval(interval);
        interval = null;
      }
    },
  };
}

export async function sendDiagnosticPushNotifications({
  appOrigin,
  pushClient = webPush,
  store,
  vapidPrivateKey,
  vapidPublicKey,
  vapidSubject,
}) {
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    throw new Error("Web Push VAPID settings are not configured.");
  }
  if (!appOrigin) {
    throw new Error("APP_PUBLIC_ORIGIN is not configured.");
  }
  const appUrl = new URL(appOrigin);
  if (
    appUrl.protocol !== "https:" &&
    appUrl.hostname !== "localhost" &&
    appUrl.hostname !== "127.0.0.1"
  ) {
    throw new Error("APP_PUBLIC_ORIGIN must use HTTPS outside local development.");
  }
  const subscriptions = await store.list();
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, removedExpired: 0, subscribed: 0 };
  }

  pushClient.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const payload = JSON.stringify({
    title: "Daavi's Live — notification test",
    body: "This is a diagnostic notification from the Developer Control Centre.",
    icon: "/icons/daavis-live-192.png",
    badge: "/icons/daavis-live-192.png",
    tag: `daavis-live-diagnostic-${randomUUID()}`,
    data: { url: new URL("/", appUrl).toString() },
  });
  return deliverDiagnosticPushNotifications({
    subscriptions,
    payload,
    pushClient,
    store,
  });
}

async function deliverDiagnosticPushNotifications({
  subscriptions,
  payload,
  pushClient,
  store,
}) {
  const deliveries = await Promise.all(
    subscriptions.map(async (subscription) => {
      if (!isSupportedPushEndpoint(subscription.endpoint)) {
        await store.remove(subscription.endpoint);
        return { delivered: false, expired: true };
      }
      try {
        await pushClient.sendNotification(
          subscription,
          payload,
          pushRequestOptions,
        );
        return { delivered: true, expired: false };
      } catch (error) {
        const statusCode =
          error && typeof error === "object" && "statusCode" in error
            ? error.statusCode
            : undefined;
        if (statusCode === 404 || statusCode === 410) {
          if (typeof store.markExpired === "function") {
            await store.markExpired(subscription.endpoint);
          } else {
            await store.remove(subscription.endpoint);
          }
          return { delivered: false, expired: true };
        }
        return { delivered: false, expired: false };
      }
    }),
  );

  return {
    sent: deliveries.filter((delivery) => delivery.delivered).length,
    failed: deliveries.filter(
      (delivery) => !delivery.delivered && !delivery.expired,
    ).length,
    removedExpired: deliveries.filter((delivery) => delivery.expired).length,
    subscribed: subscriptions.length,
    duplicate: false,
  };
}

function classifyPushFailure(error) {
  const statusCode =
    error && typeof error === "object" && "statusCode" in error
      ? Number(error.statusCode)
      : null;
  if (statusCode === 404 || statusCode === 410) {
    return { outcome: "expired", failureCode: "subscription_expired" };
  }
  if (
    statusCode === null ||
    !Number.isInteger(statusCode) ||
    statusCode === 408 ||
    statusCode === 425 ||
    statusCode === 429 ||
    statusCode >= 500 ||
    statusCode === 401 ||
    statusCode === 403
  ) {
    return {
      outcome: "retryable_failure",
      failureCode:
        statusCode === 429
          ? "provider_rate_limited"
          : statusCode !== null && statusCode >= 500
            ? "provider_unavailable"
            : error?.name === "TimeoutError"
              ? "delivery_timeout"
              : "network_error",
    };
  }
  return {
    outcome: "permanently_failed",
    failureCode: statusCode === 400 || statusCode === 413
      ? "invalid_subscription"
      : "provider_rejected",
  };
}

function getRetryDelaySeconds(attemptCount) {
  const exponent = Math.max(0, Math.min(12, attemptCount - 1));
  return Math.min(maxRetryDelaySeconds, 15 * 2 ** exponent);
}

function createDeliveryTopic(sessionId) {
  return createHash("sha256")
    .update(sessionId)
    .digest("base64url")
    .slice(0, 32);
}

function createLiveRoomUrl(appUrl, sessionId, videoId) {
  const resolvedVideoId = videoId ?? sessionId;
  if (!sessionIdPattern.test(resolvedVideoId)) {
    throw new Error("The notification requires a valid YouTube video ID.");
  }
  const url = new URL(`/live/${resolvedVideoId}`, appUrl);
  url.searchParams.set("sessionId", sessionId);
  return url.toString();
}

export function getNotificationPayload() {
  return {
    title: notificationTitle,
    body: notificationBody,
  };
}
