import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import {
  createTrustedPushAgent,
  isSupportedPushEndpoint,
  isValidPushSubscription,
} from "./pushEndpointValidation.js";

const require = createRequire(import.meta.url);
const webPush = require("web-push");

const sessionIdPattern = /^[A-Za-z0-9_-]{11}$/;
const durableSessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const notificationTitle = "We're live on Premium Collections!";
const notificationBody = "Tap to join the live shopping session.";
const diagnosticNotificationTitle = "Premium Collections — notification test";
const diagnosticNotificationBody =
  "This is a diagnostic notification from the Developer Control Centre.";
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

export function normalizePushNotificationDestination(destination, appOrigin) {
  if (typeof appOrigin !== "string" || !appOrigin.trim()) {
    return null;
  }

  let appUrl;
  try {
    appUrl = new URL(appOrigin);
  } catch {
    return null;
  }
  if (
    (appUrl.protocol !== "https:" &&
      appUrl.hostname !== "localhost" &&
      appUrl.hostname !== "127.0.0.1") ||
    appUrl.username ||
    appUrl.password
  ) {
    return null;
  }

  const value = destination ?? "";
  if (
    typeof value !== "string" ||
    value.length > 2_048 ||
    /[\u0000-\u001f\u007f\\]/.test(value)
  ) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return new URL("/", appUrl).toString();
  }

  let targetUrl;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    targetUrl = new URL(trimmed, appUrl);
  } else {
    try {
      targetUrl = new URL(trimmed);
    } catch {
      return null;
    }
  }

  if (
    targetUrl.origin !== appUrl.origin ||
    targetUrl.username ||
    targetUrl.password
  ) {
    return null;
  }
  return targetUrl.toString();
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
  if (
    typeof resolvedVideoId !== "string" ||
    !sessionIdPattern.test(resolvedVideoId)
  ) {
    throw new Error("The notification requires a valid YouTube video ID.");
  }
  createLiveRoomUrl(appUrl);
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
      const notificationNumber = delivery.notificationNumber ?? 0;
      if (!isSupportedPushEndpoint(delivery.subscription?.endpoint)) {
        outcome = "expired";
        failureCode = "invalid_subscription";
      } else {
        const payload = JSON.stringify({
          title: notificationTitle,
          body:
            notificationNumber === 0
              ? notificationBody
              : "Daavi is still live. Tap to join Premium Collections.",
          icon: "/icons/daavis-live-christmas-192.png",
          badge: "/icons/daavis-live-christmas-192.png",
          tag: `daavis-live-${delivery.sessionId}-${notificationNumber}`,
          data: {
            sessionId: delivery.sessionId,
            url: createLiveRoomUrl(appUrl),
          },
        });
        try {
          await pushClient.sendNotification(
            delivery.subscription,
            payload,
            {
              ...pushRequestOptions,
              topic: createDeliveryTopic(
                delivery.sessionId,
                notificationNumber,
              ),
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
      return activeRun ?? Promise.resolve();
    },
  };
}

export async function sendDiagnosticPushNotifications({
  ...options
}) {
  return sendPushToAllSubscriptions({
    ...options,
    title: diagnosticNotificationTitle,
    body: diagnosticNotificationBody,
    tagPrefix: "daavis-live-diagnostic",
  });
}

export async function sendPushBroadcast({
  requestId,
  title,
  body,
  ...options
}) {
  return sendPushToAllSubscriptions({
    ...options,
    title,
    body,
    requestId,
    tagPrefix: "daavis-live-message",
  });
}

async function sendPushToAllSubscriptions({
  appOrigin,
  body,
  destination,
  pushClient = webPush,
  store,
  tagPrefix,
  title,
  requestId = randomUUID(),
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
  const safeTitle = validateNotificationText(title, 60);
  const safeBody = validateNotificationText(body, 180);
  if (!safeTitle || !safeBody) {
    throw new Error("The notification title or body is invalid.");
  }
  const notificationUrl = normalizePushNotificationDestination(
    destination,
    appOrigin,
  );
  if (!notificationUrl) {
    throw new Error("The notification destination must be a same-origin app URL.");
  }
  if (
    typeof requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      requestId,
    )
  ) {
    throw new Error("The push broadcast request ID is invalid.");
  }

  pushClient.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const payload = JSON.stringify({
    title: safeTitle,
    body: safeBody,
    icon: "/icons/daavis-live-christmas-192.png",
    badge: "/icons/daavis-live-christmas-192.png",
    tag: `${tagPrefix}-${requestId}`,
    data: { url: notificationUrl },
  });
  const result = {
    sent: 0,
    failed: 0,
    removedExpired: 0,
    subscribed: 0,
  };
  const topic = createDeliveryTopic(requestId);
  for await (const subscriptions of readSubscriptionBatches(store)) {
    const batchResult = await deliverPushNotifications({
      subscriptions,
      payload,
      pushClient,
      store,
      topic,
    });
    result.sent += batchResult.sent;
    result.failed += batchResult.failed;
    result.removedExpired += batchResult.removedExpired;
    result.subscribed += batchResult.subscribed;
  }
  return { ...result, duplicate: false };
}

function validateNotificationText(value, maxLength) {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  return text &&
    text.length <= maxLength &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)
    ? text
    : null;
}

async function deliverPushNotifications({
  subscriptions,
  payload,
  pushClient,
  store,
  topic,
}) {
  const deliveries = await Promise.all(
    subscriptions.map(async (subscription) => {
      if (!isSupportedPushEndpoint(subscription.endpoint)) {
        await store.remove(subscription.endpoint);
        return { delivered: false, expired: true };
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await pushClient.sendNotification(subscription, payload, {
            ...pushRequestOptions,
            topic,
          });
          return { delivered: true, expired: false };
        } catch (error) {
          const statusCode =
            error && typeof error === "object" && "statusCode" in error
              ? Number(error.statusCode)
              : null;
          if (statusCode === 404 || statusCode === 410) {
            if (typeof store.markExpired === "function") {
              await store.markExpired(subscription.endpoint);
            } else {
              await store.remove(subscription.endpoint);
            }
            return { delivered: false, expired: true };
          }
          if (!isRetryablePushFailure(statusCode) || attempt === 2) {
            return { delivered: false, expired: false };
          }
          await delay(100 * 2 ** attempt);
        }
      }
      return { delivered: false, expired: false };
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

async function* readSubscriptionBatches(store) {
  const batchSize = 25;
  if (typeof store.listPage === "function") {
    let afterCursor = null;
    while (true) {
      const page = await store.listPage({ afterCursor, limit: batchSize });
      if (!Array.isArray(page) || page.length > batchSize) {
        throw new Error("Push storage returned an invalid subscription page.");
      }
      if (page.length === 0) {
        return;
      }
      const subscriptions = page.map((entry) => {
        if (
          !entry ||
          typeof entry.cursor !== "string" ||
          !/^[0-9a-f]{64}$/.test(entry.cursor) ||
          (afterCursor !== null && entry.cursor <= afterCursor) ||
          !isValidPushSubscription(entry.subscription)
        ) {
          throw new Error("Push storage returned an invalid subscription page.");
        }
        return entry.subscription;
      });
      afterCursor = page[page.length - 1].cursor;
      yield subscriptions;
      if (page.length < batchSize) {
        return;
      }
    }
  }

  const subscriptions = await store.list();
  if (!Array.isArray(subscriptions)) {
    throw new Error("Push storage returned invalid subscriptions.");
  }
  for (let offset = 0; offset < subscriptions.length; offset += batchSize) {
    yield subscriptions.slice(offset, offset + batchSize);
  }
}

function isRetryablePushFailure(statusCode) {
  return (
    statusCode === null ||
    !Number.isInteger(statusCode) ||
    statusCode === 408 ||
    statusCode === 425 ||
    statusCode === 429 ||
    statusCode >= 500
  );
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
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

function createDeliveryTopic(sessionId, notificationNumber = 0) {
  return createHash("sha256")
    .update(`${sessionId}:${notificationNumber}`)
    .digest("base64url")
    .slice(0, 32);
}

function createLiveRoomUrl(appUrl) {
  return new URL("/live", appUrl).toString();
}

export function getNotificationPayload() {
  return {
    title: notificationTitle,
    body: notificationBody,
  };
}
