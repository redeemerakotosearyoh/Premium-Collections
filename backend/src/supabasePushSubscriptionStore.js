import { createHash } from "node:crypto";
import { PushSubscriptionCipher } from "./pushSubscriptionCipher.js";
import { PushSubscriptionOwnershipError } from "./pushSubscriptionStore.js";
import {
  isSupportedPushEndpoint,
  isValidPushSubscription,
} from "./pushEndpointValidation.js";
import { SupabaseRestClient } from "./supabaseRestClient.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class SupabasePushSubscriptionStore {
  #client;
  #cipher;

  constructor({ encryptionKey, previousEncryptionKey, ...clientOptions } = {}) {
    this.#client = new SupabaseRestClient(clientOptions);
    this.#cipher = new PushSubscriptionCipher(
      encryptionKey,
      previousEncryptionKey,
    );
  }

  get isConfigured() {
    return this.#client.isConfigured;
  }

  get persistenceMode() {
    return "supabase";
  }

  async list() {
    const subscriptions = [];
    let offset = 0;
    while (true) {
      const rows = await this.#client.request("GET", "push_subscriptions", {
        query: {
          select: "endpoint_sha256,encrypted_subscription",
          expired_at: "is.null",
          order: "id.asc",
          limit: "1000",
          offset: String(offset),
        },
      });
      if (!Array.isArray(rows)) {
        throw new Error("Supabase returned invalid push-subscription records.");
      }
      subscriptions.push(...rows.map((row) => this.#readSubscription(row)));
      if (rows.length < 1000) {
        return subscriptions;
      }
      offset += rows.length;
    }
  }

  async listPage({ afterCursor = null, limit = 25 } = {}) {
    assertPageOptions(afterCursor, limit);
    const query = {
      select: "endpoint_sha256,encrypted_subscription",
      expired_at: "is.null",
      order: "endpoint_sha256.asc",
      limit: String(limit),
    };
    if (afterCursor !== null) {
      query.endpoint_sha256 = `gt.${afterCursor}`;
    }
    const rows = await this.#client.request("GET", "push_subscriptions", {
      query,
    });
    if (!Array.isArray(rows)) {
      throw new Error("Supabase returned invalid push-subscription records.");
    }
    return rows.map((row) => ({
      cursor: row.endpoint_sha256,
      subscription: this.#readSubscription(row),
    }));
  }

  async hasSubscription(endpoint, customerId) {
    assertValidEndpoint(endpoint);
    if (!uuidPattern.test(customerId)) {
      return false;
    }
    const rows = await this.#client.request("GET", "push_subscriptions", {
      query: {
        select: "customer_id",
        endpoint_sha256: `eq.${hashEndpoint(endpoint)}`,
        limit: "1",
      },
    });
    if (!Array.isArray(rows) || rows.length > 1) {
      throw new Error("Supabase returned invalid push-subscription ownership.");
    }
    return rows[0]?.customer_id === customerId;
  }

  async upsert(subscription, customerId = null) {
    assertValidSubscription(subscription);
    if (customerId !== null && !uuidPattern.test(customerId)) {
      throw new Error("The push-subscription customer ID is invalid.");
    }
    if (customerId !== null) {
      await this.#upsertOwnedSubscription(subscription, customerId);
      return;
    }
    await this.#client.request("POST", "push_subscriptions", {
      query: { on_conflict: "endpoint_sha256" },
      body: {
        customer_id: customerId,
        endpoint_sha256: hashEndpoint(subscription.endpoint),
        encrypted_subscription: this.#cipher.encrypt(subscription),
        expired_at: null,
        last_failure_code: null,
        updated_at: new Date().toISOString(),
      },
      prefer: "resolution=ignore-duplicates,return=minimal",
    });
  }

  async remove(endpoint, customerId = null) {
    assertValidEndpoint(endpoint);
    if (customerId !== null && !uuidPattern.test(customerId)) {
      throw new Error("The push-subscription customer ID is invalid.");
    }
    const query = {
      endpoint_sha256: `eq.${hashEndpoint(endpoint)}`,
    };
    if (customerId !== null) {
      query.customer_id = `eq.${customerId}`;
    }
    await this.#client.request("DELETE", "push_subscriptions", {
      query,
      prefer: "return=minimal",
    });
  }

  async markExpired(endpoint) {
    assertValidEndpoint(endpoint);
    await this.#client.request("PATCH", "push_subscriptions", {
      query: { endpoint_sha256: `eq.${hashEndpoint(endpoint)}` },
      body: {
        expired_at: new Date().toISOString(),
        last_failure_code: "expired",
        updated_at: new Date().toISOString(),
      },
      prefer: "return=minimal",
    });
  }

  async claimNotification(sessionId) {
    if (!uuidPattern.test(sessionId)) {
      throw new Error("A durable live-session ID is required for notification tracking.");
    }
    const rows = await this.#client.request(
      "POST",
      "push_session_notifications",
      {
        query: { on_conflict: "session_id" },
        body: { session_id: sessionId },
        prefer: "resolution=ignore-duplicates,return=representation",
      },
    );
    if (!Array.isArray(rows)) {
      throw new Error("Supabase returned an invalid notification marker response.");
    }
    return rows.length > 0;
  }

  async releaseNotification(sessionId) {
    if (!uuidPattern.test(sessionId)) {
      throw new Error("A durable live-session ID is required for notification tracking.");
    }
    await this.#client.request("DELETE", "push_session_notifications", {
      query: { session_id: `eq.${sessionId}` },
      prefer: "return=minimal",
    });
  }

  async enqueueNotificationRun(sessionId) {
    assertSessionId(sessionId);
    const result = await this.#client.request(
      "POST",
      "rpc/enqueue_push_notification_run",
      { body: { p_session_id: sessionId } },
    );
    if (
      !result ||
      typeof result !== "object" ||
      result.sessionId !== sessionId ||
      typeof result.duplicate !== "boolean" ||
      !Number.isInteger(result.totalDeliveries) ||
      !["pending", "processing", "completed"].includes(result.status)
    ) {
      throw new Error("Supabase returned an invalid push notification run.");
    }
    return result;
  }

  async cancelNotificationRun(sessionId) {
    assertSessionId(sessionId);
    const result = await this.#client.request(
      "POST",
      "rpc/cancel_push_notification_run",
      { body: { p_session_id: sessionId } },
    );
    if (
      !result ||
      typeof result !== "object" ||
      result.sessionId !== sessionId ||
      !Number.isSafeInteger(result.cancelledDeliveries) ||
      result.cancelledDeliveries < 0
    ) {
      throw new Error("Supabase returned an invalid push cancellation result.");
    }
    return result;
  }

  async claimNotificationDeliveries({
    sessionId = null,
    limit = 25,
    leaseSeconds = 90,
  } = {}) {
    if (sessionId !== null) {
      assertSessionId(sessionId);
    }
    assertClaimOptions(limit, leaseSeconds);
    const rows = await this.#client.request(
      "POST",
      "rpc/claim_push_notification_deliveries_with_reminders",
      {
        body: {
          p_session_id: sessionId,
          p_limit: limit,
          p_lease_seconds: leaseSeconds,
        },
      },
    );
    if (!Array.isArray(rows)) {
      throw new Error("Supabase returned invalid push delivery claims.");
    }
    return rows.map((row) => {
      if (
        !row ||
        typeof row.delivery_id !== "string" ||
        !uuidPattern.test(row.delivery_id) ||
        typeof row.session_id !== "string" ||
        !uuidPattern.test(row.session_id) ||
        typeof row.video_id !== "string" ||
        !/^[A-Za-z0-9_-]{11}$/.test(row.video_id) ||
        typeof row.subscription_id !== "string" ||
        !uuidPattern.test(row.subscription_id) ||
        typeof row.endpoint_sha256 !== "string" ||
        !/^[0-9a-f]{64}$/.test(row.endpoint_sha256) ||
        typeof row.encrypted_subscription !== "string" ||
        !Number.isInteger(row.attempt_count) ||
        row.attempt_count < 1 ||
        row.attempt_count > 5 ||
        !Number.isInteger(row.notification_number) ||
        row.notification_number < 0 ||
        row.notification_number > 2 ||
        typeof row.lease_token !== "string" ||
        !uuidPattern.test(row.lease_token)
      ) {
        throw new Error("Supabase returned an invalid push delivery claim.");
      }
      const subscription = this.#cipher.decrypt(row.encrypted_subscription);
      assertValidSubscription(subscription);
      if (hashEndpoint(subscription.endpoint) !== row.endpoint_sha256) {
        throw new Error("The claimed push subscription failed its integrity check.");
      }
      return {
        deliveryId: row.delivery_id,
        sessionId: row.session_id,
        videoId: row.video_id,
        notificationNumber: row.notification_number,
        endpointSha256: row.endpoint_sha256,
        attemptCount: row.attempt_count,
        leaseToken: row.lease_token,
        subscription,
      };
    });
  }

  async completeNotificationDelivery({
    deliveryId,
    leaseToken,
    outcome,
    failureCode = null,
    retryDelaySeconds = 15,
  }) {
    if (!uuidPattern.test(deliveryId) || !uuidPattern.test(leaseToken)) {
      throw new Error("The push delivery lease is invalid.");
    }
    if (
      !["delivered", "retryable_failure", "permanently_failed", "expired"].includes(
        outcome,
      )
    ) {
      throw new Error("The push delivery outcome is invalid.");
    }
    if (
      !Number.isInteger(retryDelaySeconds) ||
      retryDelaySeconds < 1 ||
      retryDelaySeconds > 3600
    ) {
      throw new Error("The push delivery retry delay is invalid.");
    }
    const result = await this.#client.request(
      "POST",
      "rpc/complete_push_notification_delivery",
      {
        body: {
          p_delivery_id: deliveryId,
          p_lease_token: leaseToken,
          p_outcome: outcome,
          p_failure_code: failureCode,
          p_retry_delay_seconds: retryDelaySeconds,
        },
      },
    );
    if (
      !result ||
      typeof result !== "object" ||
      typeof result.applied !== "boolean" ||
      (result.applied &&
        ![
          "delivered",
          "retryable_failure",
          "permanently_failed",
          "expired",
        ].includes(result.status))
    ) {
      throw new Error("Supabase returned an invalid push delivery completion.");
    }
    return result;
  }

  async getDeliverySummary() {
    const result = await this.#client.request(
      "POST",
      "rpc/get_push_notification_delivery_summary",
      { body: {} },
    );
    if (!isDeliverySummary(result)) {
      throw new Error("Supabase returned invalid push delivery diagnostics.");
    }
    return result;
  }

  #readSubscription(row) {
    if (
      !row ||
      typeof row.endpoint_sha256 !== "string" ||
      typeof row.encrypted_subscription !== "string"
    ) {
      throw new Error("Supabase returned an invalid push subscription.");
    }
    const subscription = this.#cipher.decrypt(row.encrypted_subscription);
    assertValidSubscription(subscription);
    if (hashEndpoint(subscription.endpoint) !== row.endpoint_sha256) {
      throw new Error("The stored push subscription failed its integrity check.");
    }
    return subscription;
  }

  async #upsertOwnedSubscription(subscription, customerId) {
    const endpointHash = hashEndpoint(subscription.endpoint);
    let rows = await this.#readSubscriptionOwnership(endpointHash);
    if (rows.length === 0) {
      rows = await this.#client.request("POST", "push_subscriptions", {
        query: {
          on_conflict: "endpoint_sha256",
          select: "customer_id",
        },
        body: {
          customer_id: customerId,
          endpoint_sha256: endpointHash,
          encrypted_subscription: this.#cipher.encrypt(subscription),
          expired_at: null,
          last_failure_code: null,
          updated_at: new Date().toISOString(),
        },
        prefer: "resolution=ignore-duplicates,return=representation",
      });
      if (!Array.isArray(rows)) {
        throw new Error("Supabase returned invalid push-subscription ownership.");
      }
      if (rows.length === 1 && rows[0]?.customer_id === customerId) {
        return;
      }
      if (rows.length > 1) {
        throw new Error("Supabase returned invalid push-subscription ownership.");
      }
      rows = await this.#readSubscriptionOwnership(endpointHash);
    }

    if (rows.length !== 1) {
      throw new Error("Supabase did not retain the push subscription.");
    }
    const existingOwner = rows[0]?.customer_id ?? null;
    if (existingOwner !== null && existingOwner !== customerId) {
      throw new PushSubscriptionOwnershipError();
    }
    const ownershipFilter =
      existingOwner === null ? "is.null" : `eq.${customerId}`;
    await this.#client.request("PATCH", "push_subscriptions", {
      query: {
        endpoint_sha256: `eq.${endpointHash}`,
        customer_id: ownershipFilter,
      },
      body: {
        customer_id: customerId,
        encrypted_subscription: this.#cipher.encrypt(subscription),
        expired_at: null,
        last_failure_code: null,
        updated_at: new Date().toISOString(),
      },
      prefer: "return=minimal",
    });
    if (!(await this.hasSubscription(subscription.endpoint, customerId))) {
      throw new PushSubscriptionOwnershipError();
    }
  }

  async #readSubscriptionOwnership(endpointHash) {
    const rows = await this.#client.request("GET", "push_subscriptions", {
      query: {
        select: "customer_id",
        endpoint_sha256: `eq.${endpointHash}`,
        limit: "1",
      },
    });
    if (!Array.isArray(rows) || rows.length > 1) {
      throw new Error("Supabase returned invalid push-subscription ownership.");
    }
    return rows;
  }
}

function assertSessionId(sessionId) {
  if (typeof sessionId !== "string" || !uuidPattern.test(sessionId)) {
    throw new Error("A durable live-session ID is required for notification tracking.");
  }
}

function assertClaimOptions(limit, leaseSeconds) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("The push delivery batch size is invalid.");
  }
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 15 || leaseSeconds > 300) {
    throw new Error("The push delivery lease duration is invalid.");
  }
}

function assertPageOptions(afterCursor, limit) {
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (afterCursor !== null &&
      (typeof afterCursor !== "string" ||
        !/^[0-9a-f]{64}$/.test(afterCursor)))
  ) {
    throw new Error("The push subscription page is invalid.");
  }
}

function isDeliverySummary(value) {
  return (
    value &&
    typeof value === "object" &&
    [
      "pendingDeliveries",
      "processingDeliveries",
      "deliveredNotifications",
      "failedDeliveries",
      "retryableFailures",
      "expiredSubscriptions",
    ].every(
      (key) => Number.isSafeInteger(value[key]) && value[key] >= 0,
    ) &&
    (value.lastSuccessfulDelivery === null ||
      typeof value.lastSuccessfulDelivery === "string")
  );
}

function hashEndpoint(endpoint) {
  return createHash("sha256").update(endpoint).digest("hex");
}

function assertValidSubscription(subscription) {
  if (!isValidPushSubscription(subscription)) {
    throw new Error("The push subscription is invalid.");
  }
}

function assertValidEndpoint(endpoint) {
  if (!isSupportedPushEndpoint(endpoint)) {
    throw new Error("The push endpoint is invalid.");
  }
}
