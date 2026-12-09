import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sendLiveSessionNotifications } from "../src/pushNotifications.js";
import { PushSubscriptionCipher } from "../src/pushSubscriptionCipher.js";
import { PushSubscriptionOwnershipError } from "../src/pushSubscriptionStore.js";
import { SupabasePushSubscriptionStore } from "../src/supabasePushSubscriptionStore.js";

test("Supabase push subscriptions are encrypted, deduplicated, and retained when expired", async () => {
  const encryptionKey = randomBytes(32).toString("base64");
  const subscription = createSubscription();
  const endpointHash = createHash("sha256")
    .update(subscription.endpoint)
    .digest("hex");
  const rows = new Map();
  const markers = new Set();
  const requests = [];
  const store = new SupabasePushSubscriptionStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    encryptionKey,
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      requests.push({ url, init });
      assert.equal(init.headers.apikey, "server-only-test-key");
      assert.equal(init.headers.Authorization, "Bearer server-only-test-key");

      if (url.pathname.endsWith("/push_subscriptions") && init.method === "POST") {
        const body = JSON.parse(init.body);
        assert.equal(body.endpoint_sha256, endpointHash);
        assert.equal(body.customer_id, null);
        assert.equal(body.encrypted_subscription.includes(subscription.endpoint), false);
        assert.equal(body.encrypted_subscription.includes(subscription.keys.auth), false);
        rows.set(endpointHash, {
          endpoint_sha256: endpointHash,
          encrypted_subscription: body.encrypted_subscription,
          expired_at: null,
        });
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith("/push_subscriptions") && init.method === "GET") {
        return jsonResponse(
          [...rows.values()].filter((row) => row.expired_at === null),
        );
      }
      if (url.pathname.endsWith("/push_subscriptions") && init.method === "PATCH") {
        const row = rows.get(endpointHash);
        Object.assign(row, JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith("/push_subscriptions") && init.method === "DELETE") {
        rows.delete(endpointHash);
        return new Response(null, { status: 204 });
      }
      if (
        url.pathname.endsWith("/push_session_notifications") &&
        init.method === "POST"
      ) {
        const id = JSON.parse(init.body).session_id;
        if (markers.has(id)) {
          return jsonResponse([]);
        }
        markers.add(id);
        return jsonResponse([{ session_id: id }]);
      }
      if (
        url.pathname.endsWith("/push_session_notifications") &&
        init.method === "DELETE"
      ) {
        markers.delete(url.searchParams.get("session_id").slice(3));
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    },
  });

  await store.upsert(subscription);
  await store.upsert(subscription);
  assert.equal(rows.size, 1);
  assert.deepEqual(await store.list(), [subscription]);

  const sessionId = randomUUID();
  assert.equal(await store.claimNotification(sessionId), true);
  assert.equal(await store.claimNotification(sessionId), false);
  await store.releaseNotification(sessionId);
  assert.equal(markers.has(sessionId), false);
  assert.equal(await store.claimNotification(sessionId), true);

  await store.markExpired(subscription.endpoint);
  assert.equal(rows.get(endpointHash).expired_at !== null, true);
  assert.deepEqual(await store.list(), []);
  await store.remove(subscription.endpoint);
  assert.equal(rows.has(endpointHash), false);
  assert.ok(requests.some(({ init }) =>
    String(init.headers.Prefer ?? "").includes("ignore-duplicates"),
  ));
});

test("Supabase subscription writes and deletes are restricted to the owning customer", async () => {
  const encryptionKey = randomBytes(32).toString("base64");
  const subscription = createSubscription();
  const ownerId = randomUUID();
  const otherCustomerId = randomUUID();
  const endpointHash = createHash("sha256")
    .update(subscription.endpoint)
    .digest("hex");
  const requests = [];
  let row = null;
  const store = new SupabasePushSubscriptionStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    encryptionKey,
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      requests.push({ method: init.method, url });
      if (url.pathname.endsWith("/push_subscriptions") && init.method === "GET") {
        return jsonResponse(
          row && url.searchParams.get("endpoint_sha256") === `eq.${endpointHash}`
            ? [{ customer_id: row.customer_id }]
            : [],
        );
      }
      if (url.pathname.endsWith("/push_subscriptions") && init.method === "POST") {
        const body = JSON.parse(init.body);
        assert.equal(body.endpoint_sha256, endpointHash);
        if (!row) {
          row = { customer_id: body.customer_id };
          return jsonResponse([{ customer_id: row.customer_id }]);
        }
        return jsonResponse([]);
      }
      if (url.pathname.endsWith("/push_subscriptions") && init.method === "PATCH") {
        const customerFilter = url.searchParams.get("customer_id");
        if (
          row &&
          (customerFilter === "is.null"
            ? row.customer_id === null
            : customerFilter === `eq.${row.customer_id}`)
        ) {
          row.customer_id = JSON.parse(init.body).customer_id;
        }
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith("/push_subscriptions") && init.method === "DELETE") {
        const customerFilter = url.searchParams.get("customer_id");
        if (row && customerFilter === `eq.${row.customer_id}`) {
          row = null;
        }
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    },
  });

  await store.upsert(subscription, ownerId);
  assert.equal(await store.hasSubscription(subscription.endpoint, ownerId), true);
  assert.equal(
    await store.hasSubscription(subscription.endpoint, otherCustomerId),
    false,
  );
  await assert.rejects(
    store.upsert(subscription, otherCustomerId),
    PushSubscriptionOwnershipError,
  );
  await store.remove(subscription.endpoint, otherCustomerId);
  assert.equal(row.customer_id, ownerId);
  await store.remove(subscription.endpoint, ownerId);
  assert.equal(row, null);
  assert.ok(requests.some(({ method, url }) =>
    method === "DELETE" &&
    url.searchParams.get("customer_id") === `eq.${ownerId}`,
  ));
});

test("durable notification runs preserve successful deliveries across duplicate triggers", async () => {
  const subscription = createSubscription();
  const secondSubscription = {
    ...subscription,
    endpoint: "https://fcm.googleapis.com/fcm/send/second-subscription-token",
  };
  const runs = new Set();
  const deliveryRows = [];
  const maxRetryDelayMs = 60_000;
  let shouldFail = true;
  const store = {
    async enqueueNotificationRun(sessionId) {
      if (runs.has(sessionId)) {
        return {
          sessionId,
          duplicate: true,
          totalDeliveries: 2,
          status: "processing",
        };
      }
      runs.add(sessionId);
      for (const candidate of [subscription, secondSubscription]) {
        deliveryRows.push({
          sessionId,
          subscription: candidate,
          status: "pending",
          attemptCount: 0,
          nextRetryAt: Date.now(),
        });
      }
      return {
        sessionId,
        duplicate: false,
        totalDeliveries: 2,
        status: "pending",
      };
    },
    async claimNotificationDeliveries({ sessionId }) {
      return deliveryRows
        .filter((row) =>
          row.sessionId === sessionId &&
          (row.status === "pending" ||
            (row.status === "retryable_failure" &&
              row.nextRetryAt <= Date.now())),
        )
        .map((row) => {
          row.status = "processing";
          row.attemptCount += 1;
          row.leaseToken = randomUUID();
          return {
            deliveryId: String(deliveryRows.indexOf(row)),
            sessionId,
            videoId: "dQw4w9WgXcQ",
            attemptCount: row.attemptCount,
            leaseToken: row.leaseToken,
            subscription: row.subscription,
          };
        });
    },
    async completeNotificationDelivery({ deliveryId, leaseToken, outcome }) {
      const row = deliveryRows[Number(deliveryId)];
      assert.equal(row.leaseToken, leaseToken);
      row.status = outcome;
      row.nextRetryAt =
        outcome === "retryable_failure"
          ? Date.now() + maxRetryDelayMs
          : Date.now();
      return { applied: true, status: outcome };
    },
  };
  const deliveryCounts = new Map();
  const payloadTags = [];
  const options = {
    appOrigin: "https://daavis.example",
    sessionId: randomUUID(),
    videoId: "dQw4w9WgXcQ",
    store,
    vapidPrivateKey: "private-test-key",
    vapidPublicKey: "public-test-key",
    vapidSubject: "mailto:test@example.invalid",
    pushClient: {
      setVapidDetails() {},
      async sendNotification(deliverySubscription, payload) {
        const count =
          deliveryCounts.get(deliverySubscription.endpoint) ?? 0;
        deliveryCounts.set(deliverySubscription.endpoint, count + 1);
        payloadTags.push(JSON.parse(payload).tag);
        if (
          deliverySubscription.endpoint === secondSubscription.endpoint &&
          shouldFail
        ) {
          shouldFail = false;
          const error = new Error("temporary provider failure");
          error.statusCode = 503;
          throw error;
        }
      },
    },
  };
  const partialDelivery = await sendLiveSessionNotifications(options);
  assert.equal(partialDelivery.sent, 1);
  assert.equal(partialDelivery.failed, 1);
  const duplicateTrigger = await sendLiveSessionNotifications(options);
  assert.equal(duplicateTrigger.duplicate, true);
  assert.equal(duplicateTrigger.sent, 0);
  assert.deepEqual([...deliveryCounts.values()], [1, 1]);
  assert.equal(new Set(payloadTags).size, 1);
});

test("Supabase delivery RPCs claim encrypted subscriptions and fence completion by lease", async () => {
  const encryptionKey = randomBytes(32).toString("base64");
  const subscription = createSubscription();
  const sessionId = randomUUID();
  const deliveryId = randomUUID();
  const leaseToken = randomUUID();
  const cipher = new PushSubscriptionCipher(encryptionKey);
  const calls = [];
  const store = new SupabasePushSubscriptionStore({
    supabaseUrl: "https://project.example.invalid",
    serviceRoleKey: "server-only-test-key",
    encryptionKey,
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path: url.pathname, body });
      if (url.pathname.endsWith("/rpc/enqueue_push_notification_run")) {
        return jsonResponse({
          sessionId,
          duplicate: false,
          totalDeliveries: 1,
          status: "pending",
        });
      }
      if (
        url.pathname.endsWith(
          "/rpc/claim_push_notification_deliveries_with_reminders",
        )
      ) {
        return jsonResponse([
          {
            delivery_id: deliveryId,
            session_id: sessionId,
            video_id: "dQw4w9WgXcQ",
            subscription_id: randomUUID(),
            endpoint_sha256: createHash("sha256")
              .update(subscription.endpoint)
              .digest("hex"),
            encrypted_subscription: cipher.encrypt(subscription),
            attempt_count: 1,
            notification_number: 0,
            lease_token: leaseToken,
          },
        ]);
      }
      if (url.pathname.endsWith("/rpc/complete_push_notification_delivery")) {
        return jsonResponse({ applied: true, status: "delivered" });
      }
      if (url.pathname.endsWith("/rpc/cancel_push_notification_run")) {
        return jsonResponse({ sessionId, cancelledDeliveries: 0 });
      }
      if (url.pathname.endsWith("/rpc/get_push_notification_delivery_summary")) {
        return jsonResponse({
          pendingDeliveries: 0,
          processingDeliveries: 0,
          deliveredNotifications: 1,
          failedDeliveries: 0,
          retryableFailures: 0,
          expiredSubscriptions: 0,
          lastSuccessfulDelivery: new Date().toISOString(),
        });
      }
      return new Response("{}", { status: 404 });
    },
  });

  const enqueued = await store.enqueueNotificationRun(sessionId);
  assert.equal(enqueued.totalDeliveries, 1);
  assert.equal(enqueued.duplicate, false);
  const [delivery] = await store.claimNotificationDeliveries({
    sessionId,
    limit: 1,
  });
  assert.deepEqual(delivery.subscription, subscription);
  assert.equal(delivery.videoId, "dQw4w9WgXcQ");
  assert.equal(delivery.notificationNumber, 0);
  assert.equal(
    JSON.stringify(calls).includes(subscription.endpoint),
    false,
  );
  assert.deepEqual(
    await store.completeNotificationDelivery({
      deliveryId,
      leaseToken,
      outcome: "delivered",
    }),
    { applied: true, status: "delivered" },
  );
  assert.deepEqual(await store.cancelNotificationRun(sessionId), {
    sessionId,
    cancelledDeliveries: 0,
  });
  assert.equal(
    (await store.getDeliverySummary()).deliveredNotifications,
    1,
  );
  assert.deepEqual(
    calls.find(({ path }) => path.endsWith("/rpc/enqueue_push_notification_run")).body,
    { p_session_id: sessionId },
  );
  assert.equal(
    calls.find(({ path }) =>
      path.endsWith("/rpc/claim_push_notification_deliveries_with_reminders"),
    )
      .body.p_lease_seconds,
    90,
  );
  assert.deepEqual(
    calls.find(({ path }) => path.endsWith("/rpc/cancel_push_notification_run"))
      .body,
    { p_session_id: sessionId },
  );
});

function createSubscription() {
  return {
    endpoint: "https://fcm.googleapis.com/fcm/send/subscription-token",
    expirationTime: null,
    keys: {
      p256dh: Buffer.alloc(65, 1).toString("base64url"),
      auth: Buffer.alloc(16, 2).toString("base64url"),
    },
  };
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
