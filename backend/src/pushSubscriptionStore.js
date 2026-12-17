import {
  createHash,
  randomUUID,
} from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PushSubscriptionCipher } from "./pushSubscriptionCipher.js";
import { isValidPushSubscription } from "./pushEndpointValidation.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const durableSessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const developmentSessionIdPattern = /^[A-Za-z0-9_-]{11}$/;
const deliveryOutcomes = new Set([
  "delivered",
  "retryable_failure",
  "permanently_failed",
  "expired",
]);
const pushReminderIntervalMs = 5 * 60_000;

export class PushSubscriptionOwnershipError extends Error {
  constructor() {
    super("The push subscription belongs to a different customer.");
    this.name = "PushSubscriptionOwnershipError";
  }
}

export class PushSubscriptionStore {
  #filePath;
  #cipher;
  #writeQueue = Promise.resolve();

  constructor({ encryptionKey, previousEncryptionKey, filePath } = {}) {
    this.#cipher = new PushSubscriptionCipher(
      encryptionKey,
      previousEncryptionKey,
    );
    this.#filePath = resolve(
      filePath ?? resolve(currentDirectory, "../data/push-subscriptions.enc"),
    );
  }

  get persistenceMode() {
    return "local-encrypted-file";
  }

  async list() {
    const state = await this.#readState();
    return state.subscriptions;
  }

  async listPage({ afterCursor = null, limit = 25 } = {}) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (afterCursor !== null && !/^[0-9a-f]{64}$/.test(afterCursor))
    ) {
      throw new Error("The push subscription page is invalid.");
    }
    const state = await this.#readState();
    return state.subscriptions
      .map((subscription) => ({
        cursor: hashEndpoint(subscription.endpoint),
        subscription,
      }))
      .filter(({ cursor }) => afterCursor === null || cursor > afterCursor)
      .sort((left, right) => left.cursor.localeCompare(right.cursor))
      .slice(0, limit);
  }

  async hasSubscription(endpoint, customerId) {
    if (typeof customerId !== "string" || !uuidPattern.test(customerId)) {
      return false;
    }
    const endpointHash = hashEndpoint(endpoint);
    const state = await this.#readState();
    return (
      state.subscriptions.some((entry) => entry.endpoint === endpoint) &&
      state.subscriptionOwners[endpointHash] === customerId
    );
  }

  async upsert(subscription, customerId = null) {
    if (!isValidPushSubscription(subscription)) {
      throw new Error("The push subscription is invalid.");
    }
    if (customerId !== null && !uuidPattern.test(customerId)) {
      throw new Error("The push-subscription customer ID is invalid.");
    }
    return this.#mutate((state) => {
      const endpointHash = hashEndpoint(subscription.endpoint);
      const existingOwner = state.subscriptionOwners[endpointHash] ?? null;
      if (
        customerId !== null &&
        existingOwner !== null &&
        existingOwner !== customerId
      ) {
        throw new PushSubscriptionOwnershipError();
      }
      const currentIndex = state.subscriptions.findIndex(
        (entry) => entry.endpoint === subscription.endpoint,
      );
      if (currentIndex === -1) {
        state.subscriptions.push(subscription);
      } else {
        state.subscriptions[currentIndex] = subscription;
      }
      if (customerId !== null) {
        state.subscriptionOwners[endpointHash] = customerId;
      }
      state.expiredEndpointHashes = state.expiredEndpointHashes.filter(
        (expiredHash) => expiredHash !== endpointHash,
      );
    });
  }

  async remove(endpoint, customerId = null) {
    return this.#mutate((state) => {
      const endpointHash = hashEndpoint(endpoint);
      const existingOwner = state.subscriptionOwners[endpointHash] ?? null;
      if (customerId !== null && existingOwner !== customerId) {
        return false;
      }
      state.subscriptions = state.subscriptions.filter(
        (entry) => entry.endpoint !== endpoint,
      );
      delete state.subscriptionOwners[endpointHash];
      state.expiredEndpointHashes = state.expiredEndpointHashes.filter(
        (expiredHash) => expiredHash !== endpointHash,
      );
      return true;
    });
  }

  async markExpired(endpoint) {
    return this.#mutate((state) => {
      const endpointHash = hashEndpoint(endpoint);
      if (!state.expiredEndpointHashes.includes(endpointHash)) {
        state.expiredEndpointHashes.push(endpointHash);
      }
      state.subscriptions = state.subscriptions.filter(
        (entry) => entry.endpoint !== endpoint,
      );
      delete state.subscriptionOwners[endpointHash];
    });
  }

  async claimNotification(sessionId) {
    return this.#mutate((state) => {
      if (state.notifiedSessionIds.includes(sessionId)) {
        return false;
      }

      state.notifiedSessionIds.push(sessionId);
      state.notifiedSessionIds = state.notifiedSessionIds.slice(-1000);
      return true;
    });
  }

  async releaseNotification(sessionId) {
    return this.#mutate((state) => {
      state.notifiedSessionIds = state.notifiedSessionIds.filter(
        (id) => id !== sessionId,
      );
      return true;
    });
  }

  async enqueueNotificationRun(sessionId, videoId, now = Date.now()) {
    assertDurableSessionId(sessionId);
    if (typeof videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      throw new Error("The live-session video ID is invalid.");
    }
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new Error("The push notification schedule time is invalid.");
    }
    return this.#mutate((state) => {
      const current = state.notificationRuns.find(
        (run) => run.sessionId === sessionId,
      );
      if (current) {
        return {
          sessionId,
          videoId: current.videoId,
          duplicate: true,
          totalDeliveries: current.totalDeliveries,
          status: current.status,
        };
      }

      const subscriptions = state.subscriptions.filter((subscription) =>
        isValidPushSubscription(subscription),
      );
      const timestamp = new Date(now).toISOString();
      const run = {
        sessionId,
        videoId,
        status: subscriptions.length === 0 ? "completed" : "pending",
        totalDeliveries: subscriptions.length,
        createdAt: timestamp,
        updatedAt: timestamp,
        completedAt: subscriptions.length === 0 ? timestamp : null,
      };
      state.notificationRuns.push(run);
      for (const subscription of subscriptions) {
        state.notificationDeliveries.push({
          id: randomUUID(),
          sessionId,
          endpointSha256: hashEndpoint(subscription.endpoint),
          notificationNumber: 0,
          status: "pending",
          attemptCount: 0,
          maxAttempts: 5,
          lastAttemptAt: null,
          nextRetryAt: timestamp,
          leaseToken: null,
          leaseExpiresAt: null,
          deliveredAt: null,
          completedAt: null,
          lastFailureCode: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
      }
      return {
        sessionId,
        duplicate: false,
        totalDeliveries: run.totalDeliveries,
        status: run.status,
      };
    });
  }

  async cancelNotificationRun(sessionId) {
    assertDurableSessionId(sessionId);
    return this.#mutate((state) => {
      const timestamp = new Date().toISOString();
      let cancelledDeliveries = 0;
      for (const delivery of state.notificationDeliveries) {
        if (
          delivery.sessionId === sessionId &&
          ["pending", "processing", "retryable_failure", "scheduled"].includes(
            delivery.status,
          )
        ) {
          delivery.status = "cancelled";
          delivery.lastFailureCode = null;
          delivery.deliveredAt = null;
          delivery.completedAt = timestamp;
          delivery.leaseToken = null;
          delivery.leaseExpiresAt = null;
          delivery.updatedAt = timestamp;
          cancelledDeliveries += 1;
        }
      }
      refreshRuns(state, [sessionId], timestamp);
      return { sessionId, cancelledDeliveries };
    });
  }

  async claimNotificationDeliveries({
    sessionId = null,
    limit = 25,
    leaseSeconds = 90,
    now = Date.now(),
  } = {}) {
    if (sessionId !== null) {
      assertDurableSessionId(sessionId);
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error("The push delivery batch size is invalid.");
    }
    if (!Number.isInteger(leaseSeconds) || leaseSeconds < 15 || leaseSeconds > 300) {
      throw new Error("The push delivery lease duration is invalid.");
    }

    return this.#mutate((state) => {
      const timestamp = new Date(now).toISOString();
      const subscriptionsByHash = new Map(
        state.subscriptions.map((subscription) => [
          hashEndpoint(subscription.endpoint),
          subscription,
        ]),
      );
      const deliveries = state.notificationDeliveries.filter(
        (delivery) => sessionId === null || delivery.sessionId === sessionId,
      );

      for (const delivery of deliveries) {
        const subscription = subscriptionsByHash.get(delivery.endpointSha256);
        if (
          delivery.status === "scheduled" &&
          Date.parse(delivery.nextRetryAt) <= now
        ) {
          delivery.status = "pending";
          delivery.updatedAt = timestamp;
        }
        const leaseExpired =
          delivery.status === "processing" &&
          Date.parse(delivery.leaseExpiresAt) <= now;
        if (
          !subscription &&
          delivery.status !== "delivered" &&
          delivery.status !== "permanently_failed" &&
          delivery.status !== "expired" &&
          (delivery.status !== "processing" || leaseExpired)
        ) {
          setTerminalDelivery(delivery, "expired", "subscription_expired", timestamp);
        } else if (
          leaseExpired &&
          delivery.attemptCount >= delivery.maxAttempts
        ) {
          setTerminalDelivery(delivery, "permanently_failed", "unknown", timestamp);
        }
      }

      const claimed = [];
      for (const delivery of deliveries.sort(
        (left, right) =>
          Date.parse(left.nextRetryAt) - Date.parse(right.nextRetryAt) ||
          Date.parse(left.createdAt) - Date.parse(right.createdAt),
      )) {
        if (claimed.length >= limit) {
          break;
        }
        const leaseExpired =
          delivery.status === "processing" &&
          Date.parse(delivery.leaseExpiresAt) <= now;
        const eligible =
          (delivery.status === "pending" &&
            Date.parse(delivery.nextRetryAt) <= now) ||
          (delivery.status === "retryable_failure" &&
            Date.parse(delivery.nextRetryAt) <= now) ||
          leaseExpired;
        const subscription = subscriptionsByHash.get(delivery.endpointSha256);
        if (
          !eligible ||
          !subscription ||
          delivery.attemptCount >= delivery.maxAttempts
        ) {
          continue;
        }

        delivery.status = "processing";
        delivery.attemptCount += 1;
        delivery.lastAttemptAt = timestamp;
        delivery.nextRetryAt = timestamp;
        delivery.leaseToken = randomUUID();
        delivery.leaseExpiresAt = new Date(
          now + leaseSeconds * 1000,
        ).toISOString();
        delivery.completedAt = null;
        delivery.updatedAt = timestamp;
        claimed.push({
          deliveryId: delivery.id,
          sessionId: delivery.sessionId,
          videoId: state.notificationRuns.find(
            (run) => run.sessionId === delivery.sessionId,
          )?.videoId,
          notificationNumber: delivery.notificationNumber ?? 0,
          endpointSha256: delivery.endpointSha256,
          attemptCount: delivery.attemptCount,
          leaseToken: delivery.leaseToken,
          subscription,
        });
      }
      refreshRuns(state, deliveries.map((delivery) => delivery.sessionId), timestamp);
      return claimed;
    });
  }

  async completeNotificationDelivery({
    deliveryId,
    leaseToken,
    outcome,
    failureCode = null,
    retryDelaySeconds = 15,
    now = Date.now(),
  }) {
    if (!deliveryOutcomes.has(outcome)) {
      throw new Error("The push delivery outcome is invalid.");
    }
    if (!Number.isInteger(retryDelaySeconds) || retryDelaySeconds < 1 || retryDelaySeconds > 3600) {
      throw new Error("The push delivery retry delay is invalid.");
    }

    return this.#mutate((state) => {
      const delivery = state.notificationDeliveries.find(
        (entry) => entry.id === deliveryId,
      );
      if (
        !delivery ||
        delivery.status !== "processing" ||
        delivery.leaseToken !== leaseToken
      ) {
        return { applied: false };
      }

      const timestamp = new Date(now).toISOString();
      let nextStatus = outcome;
      if (
        outcome === "retryable_failure" &&
        delivery.attemptCount >= delivery.maxAttempts
      ) {
        nextStatus = "permanently_failed";
      }
      if (nextStatus === "retryable_failure") {
        delivery.status = nextStatus;
        delivery.nextRetryAt = new Date(
          now + retryDelaySeconds * 1000,
        ).toISOString();
      } else {
        setTerminalDelivery(
          delivery,
          nextStatus,
          nextStatus === "delivered" ? null : failureCode ?? "unknown",
          timestamp,
        );
      }
      delivery.lastFailureCode =
        nextStatus === "delivered" ? null : failureCode ?? "unknown";
      delivery.leaseToken = null;
      delivery.leaseExpiresAt = null;
      delivery.updatedAt = timestamp;
      if (nextStatus === "delivered") {
        const notificationNumber = (delivery.notificationNumber ?? 0) + 1;
        const existingReminder = state.notificationDeliveries.find(
          (reminder) =>
            reminder.sessionId === delivery.sessionId &&
            reminder.endpointSha256 === delivery.endpointSha256 &&
            reminder.notificationNumber === notificationNumber,
        );
        if (!existingReminder) {
          state.notificationDeliveries.push({
            id: randomUUID(),
            sessionId: delivery.sessionId,
            endpointSha256: delivery.endpointSha256,
            notificationNumber,
            status: "scheduled",
            attemptCount: 0,
            maxAttempts: 5,
            lastAttemptAt: null,
            nextRetryAt: new Date(now + pushReminderIntervalMs).toISOString(),
            leaseToken: null,
            leaseExpiresAt: null,
            deliveredAt: null,
            completedAt: null,
            lastFailureCode: null,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
      } else if (
        ["expired", "permanently_failed"].includes(nextStatus)
      ) {
        for (const reminder of state.notificationDeliveries) {
          if (
            reminder.sessionId === delivery.sessionId &&
            reminder.endpointSha256 === delivery.endpointSha256 &&
            reminder.id !== delivery.id &&
            ["pending", "retryable_failure", "scheduled"].includes(
              reminder.status,
            )
          ) {
            setTerminalDelivery(reminder, "cancelled", null, timestamp);
          }
        }
      }
      if (nextStatus === "expired") {
        const endpointHash = delivery.endpointSha256;
        if (!state.expiredEndpointHashes.includes(endpointHash)) {
          state.expiredEndpointHashes.push(endpointHash);
        }
      } else if (
        nextStatus === "permanently_failed" &&
        failureCode === "invalid_subscription"
      ) {
        const endpointHash = delivery.endpointSha256;
        if (!state.expiredEndpointHashes.includes(endpointHash)) {
          state.expiredEndpointHashes.push(endpointHash);
        }
      }
      if (
        nextStatus === "expired" ||
        (nextStatus === "permanently_failed" &&
          failureCode === "invalid_subscription")
      ) {
        state.subscriptions = state.subscriptions.filter(
          (subscription) =>
            hashEndpoint(subscription.endpoint) !== delivery.endpointSha256,
        );
      }
      refreshRuns(state, [delivery.sessionId], timestamp);
      return {
        applied: true,
        status: nextStatus,
        attemptCount: delivery.attemptCount,
        nextRetryAt: delivery.nextRetryAt,
        completedAt: delivery.completedAt,
      };
    });
  }

  async getDeliverySummary() {
    const state = await this.#readState();
    return summarizeDeliveries(state);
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

  async #readState() {
    let state;
    try {
      const serialized = await readFile(this.#filePath, "utf8");
      state = this.#cipher.decrypt(serialized);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        return {
          subscriptions: [],
          subscriptionOwners: {},
          notifiedSessionIds: [],
          notificationRuns: [],
          notificationDeliveries: [],
          expiredEndpointHashes: [],
          expiredEndpointHashes: [],
        };
      }
      throw error;
    }

    if (
      !state ||
      !Array.isArray(state.subscriptions) ||
      !Array.isArray(state.notifiedSessionIds)
    ) {
      throw new Error("The encrypted push-subscription store is invalid.");
    }
    state.notificationRuns ??= [];
    state.notificationDeliveries ??= [];
    for (const delivery of state.notificationDeliveries) {
      delivery.notificationNumber ??= 0;
    }
    state.expiredEndpointHashes ??= [];
    state.subscriptionOwners ??= {};
    if (
      !Array.isArray(state.notificationRuns) ||
      !Array.isArray(state.notificationDeliveries) ||
      !Array.isArray(state.expiredEndpointHashes) ||
      typeof state.subscriptionOwners !== "object" ||
      state.subscriptionOwners === null ||
      Array.isArray(state.subscriptionOwners)
    ) {
      throw new Error("The encrypted push-delivery state is invalid.");
    }
    return state;
  }

  async #writeState(state) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    const envelope = this.#cipher.encrypt(state);
    const temporaryPath = resolve(
      dirname(this.#filePath),
      `.${basename(this.#filePath)}.${randomUUID()}.tmp`,
    );

    try {
      await writeFile(temporaryPath, envelope, { mode: 0o600 });
      await rename(temporaryPath, this.#filePath);
    } finally {
      try {
        await unlink(temporaryPath);
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
          throw error;
        }
      }
    }
  }
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertDurableSessionId(sessionId) {
  if (
    typeof sessionId !== "string" ||
    (!durableSessionIdPattern.test(sessionId) &&
      !developmentSessionIdPattern.test(sessionId))
  ) {
    throw new Error("A durable live-session ID is required for notification tracking.");
  }
}

function hashEndpoint(endpoint) {
  return createHash("sha256").update(endpoint).digest("hex");
}

function setTerminalDelivery(delivery, status, failureCode, timestamp) {
  delivery.status = status;
  delivery.lastFailureCode = failureCode;
  delivery.deliveredAt = status === "delivered" ? timestamp : null;
  delivery.completedAt = timestamp;
  delivery.nextRetryAt = timestamp;
  delivery.leaseToken = null;
  delivery.leaseExpiresAt = null;
  delivery.updatedAt = timestamp;
}

function refreshRuns(state, sessionIds, timestamp) {
  for (const sessionId of new Set(sessionIds)) {
    const run = state.notificationRuns.find(
      (entry) => entry.sessionId === sessionId,
    );
    if (!run) {
      continue;
    }
    const deliveries = state.notificationDeliveries.filter(
      (entry) => entry.sessionId === sessionId,
    );
    const hasOpenDelivery = deliveries.some((entry) =>
      ["pending", "processing", "retryable_failure"].includes(entry.status),
    );
    run.status = hasOpenDelivery
      ? deliveries.some((entry) => entry.status === "processing")
        ? "processing"
        : "pending"
      : "completed";
    run.completedAt = hasOpenDelivery
      ? null
      : run.completedAt ?? timestamp;
    run.updatedAt = timestamp;
  }
}

function summarizeDeliveries(state) {
  const deliveries = state.notificationDeliveries;
  const lastSuccessfulDelivery = deliveries
    .filter((delivery) => delivery.status === "delivered")
    .map((delivery) => delivery.deliveredAt)
    .sort()
    .at(-1) ?? null;
  return {
    pendingDeliveries: deliveries.filter((delivery) =>
      ["pending", "scheduled"].includes(delivery.status),
    ).length,
    processingDeliveries: deliveries.filter((delivery) => delivery.status === "processing").length,
    deliveredNotifications: deliveries.filter((delivery) => delivery.status === "delivered").length,
    failedDeliveries: deliveries.filter((delivery) => delivery.status === "permanently_failed").length,
    retryableFailures: deliveries.filter((delivery) => delivery.status === "retryable_failure").length,
    expiredSubscriptions: new Set(state.expiredEndpointHashes).size,
    lastSuccessfulDelivery,
  };
}
