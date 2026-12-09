import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import bcrypt from "bcryptjs";
import { LocalCustomerIdentityStore } from "../src/localCustomerIdentityStore.js";
import {
  PushSubscriptionOwnershipError,
  PushSubscriptionStore,
} from "../src/pushSubscriptionStore.js";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";
import {
  createPushNotificationWorker,
  processPendingPushNotificationDeliveries,
  sendLiveSessionNotifications,
  sendPushBroadcast,
} from "../src/pushNotifications.js";
import { createApp } from "../src/server.js";

const appOrigin = "https://daavis.example";
const vapidOptions = {
  appOrigin,
  vapidPrivateKey: "test-private-key",
  vapidPublicKey: "test-public-key",
  vapidSubject: "mailto:test@example.invalid",
};

test("one session delivers to each intended customer device only once", async (t) => {
  const store = await createStore(t);
  const subscriptions = [createSubscription("device-a"), createSubscription("device-b")];
  await Promise.all(subscriptions.map((subscription) => store.upsert(subscription)));
  const delivered = [];
  const pushClient = createPushClient(async (subscription, payload, options) => {
    const notification = JSON.parse(payload);
    delivered.push({
      endpoint: subscription.endpoint,
      title: notification.title,
      body: notification.body,
      tag: notification.tag,
      url: notification.data.url,
      topic: options.topic,
    });
  });
  const sessionId = randomUUID();

  const first = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId,
    videoId: "dQw4w9WgXcQ",
    store,
    pushClient,
  });
  const repeated = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId,
    videoId: "dQw4w9WgXcQ",
    store,
    pushClient,
  });

  assert.deepEqual(
    { sent: first.sent, failed: first.failed, subscribed: first.subscribed },
    { sent: 2, failed: 0, subscribed: 2 },
  );
  assert.equal(first.duplicate, false);
  assert.equal(repeated.duplicate, true);
  assert.equal(repeated.sent, 0);
  assert.equal(delivered.length, 2);
  assert.equal(delivered[0].title, "We're live on Premium Collections!");
  assert.equal(delivered[0].body, "Tap to join the live shopping session.");
  assert.equal(delivered[0].url, `${appOrigin}/live`);
  assert.equal(new Set(delivered.map((entry) => entry.endpoint)).size, 2);
  assert.equal(new Set(delivered.map((entry) => entry.tag)).size, 1);
  assert.equal(new Set(delivered.map((entry) => entry.topic)).size, 1);
  assert.equal((await store.getDeliverySummary()).deliveredNotifications, 2);
});

test("live reminders use the selected schedule, stable destination, and stop at session end", async (t) => {
  const store = await createStore(t);
  const subscription = createSubscription("scheduled-reminders");
  await store.upsert(subscription);
  const sessionId = randomUUID();
  const startedAt = Date.now();
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ", startedAt);
  const [initial] = await store.claimNotificationDeliveries({
    sessionId,
    now: startedAt,
  });
  assert.equal(initial.notificationNumber, 0);
  await store.completeNotificationDelivery({
    deliveryId: initial.deliveryId,
    leaseToken: initial.leaseToken,
    outcome: "delivered",
    now: startedAt,
  });

  assert.equal((await store.getDeliverySummary()).pendingDeliveries, 2);
  assert.deepEqual(
    await store.claimNotificationDeliveries({
      sessionId,
      now: startedAt + 30 * 60_000 - 1,
    }),
    [],
  );

  const sent = [];
  const reminderTime = startedAt + 30 * 60_000;
  const reminderStore = {
    claimNotificationDeliveries(options) {
      return store.claimNotificationDeliveries({
        ...options,
        now: reminderTime,
      });
    },
    completeNotificationDelivery(options) {
      return store.completeNotificationDelivery({
        ...options,
        now: reminderTime,
      });
    },
  };
  const result = await processPendingPushNotificationDeliveries({
    ...vapidOptions,
    sessionId,
    store: reminderStore,
    pushClient: createPushClient(async (_subscription, payload, options) => {
      sent.push({ payload: JSON.parse(payload), topic: options.topic });
    }),
  });

  assert.equal(result.sent, 1);
  assert.equal(sent[0].payload.body, "Daavi is still live. Tap to join Premium Collections.");
  assert.equal(sent[0].payload.tag, `daavis-live-${sessionId}-1`);
  assert.equal(sent[0].payload.data.url, `${appOrigin}/live`);
  assert.equal(sent[0].topic.length, 32);
  assert.deepEqual(await store.cancelNotificationRun(sessionId), {
    sessionId,
    cancelledDeliveries: 1,
  });
  assert.deepEqual(
    await store.claimNotificationDeliveries({
      sessionId,
      now: startedAt + 90 * 60_000,
    }),
    [],
  );
  assert.equal((await store.getDeliverySummary()).pendingDeliveries, 0);
});

test("failed initial live notifications cancel their scheduled reminders", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("failed-initial-notification"));
  const sessionId = randomUUID();
  const startedAt = Date.now();
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ", startedAt);
  const [initial] = await store.claimNotificationDeliveries({
    sessionId,
    now: startedAt,
  });
  await store.completeNotificationDelivery({
    deliveryId: initial.deliveryId,
    leaseToken: initial.leaseToken,
    outcome: "expired",
    failureCode: "subscription_expired",
    now: startedAt,
  });

  assert.equal((await store.getDeliverySummary()).pendingDeliveries, 0);
  assert.deepEqual(
    await store.claimNotificationDeliveries({
      sessionId,
      now: startedAt + 90 * 60_000,
    }),
    [],
  );
});

test("customer subscriptions are owner-scoped and can be paged without duplicates", async (t) => {
  const store = await createStore(t);
  const ownerId = randomUUID();
  const otherCustomerId = randomUUID();
  const firstSubscription = createSubscription("owned-device");
  const secondSubscription = createSubscription("second-owned-device");

  await store.upsert(firstSubscription, ownerId);
  await store.upsert(firstSubscription, ownerId);
  await store.upsert(secondSubscription, ownerId);
  assert.equal(await store.hasSubscription(firstSubscription.endpoint, ownerId), true);
  assert.equal(
    await store.hasSubscription(firstSubscription.endpoint, otherCustomerId),
    false,
  );
  await assert.rejects(
    store.upsert(firstSubscription, otherCustomerId),
    PushSubscriptionOwnershipError,
  );
  assert.equal(
    await store.remove(firstSubscription.endpoint, otherCustomerId),
    false,
  );
  assert.equal(await store.hasSubscription(firstSubscription.endpoint, ownerId), true);

  const firstPage = await store.listPage({ limit: 1 });
  const secondPage = await store.listPage({
    afterCursor: firstPage[0].cursor,
    limit: 1,
  });
  assert.equal(firstPage.length, 1);
  assert.equal(secondPage.length, 1);
  assert.notEqual(firstPage[0].cursor, secondPage[0].cursor);
  assert.equal(await store.remove(firstSubscription.endpoint, ownerId), true);
  assert.equal(await store.hasSubscription(firstSubscription.endpoint, ownerId), false);
});

test("Developer broadcasts page recipients, retry transient provider failures, and bound concurrency", async () => {
  const subscriptions = Array.from({ length: 53 }, (_, index) =>
    createSubscription(`batch-device-${index}`),
  )
    .map((subscription) => ({
      cursor: createHash("sha256")
        .update(subscription.endpoint)
        .digest("hex"),
      subscription,
    }))
    .sort((left, right) => left.cursor.localeCompare(right.cursor));
  const attempts = new Map();
  const sentTopics = new Set();
  let maxConcurrentSends = 0;
  let activeSends = 0;
  let pageCount = 0;
  const store = {
    async listPage({ afterCursor, limit }) {
      pageCount += 1;
      assert.equal(limit, 25);
      return subscriptions
        .filter((entry) => afterCursor === null || entry.cursor > afterCursor)
        .slice(0, limit);
    },
    async markExpired() {
      assert.fail("No subscription should expire in this test.");
    },
  };
  const transientEndpoint = subscriptions[12].subscription.endpoint;
  const result = await sendPushBroadcast({
    ...vapidOptions,
    body: "A new collection is here.",
    requestId: randomUUID(),
    store,
    title: "New collection",
    pushClient: {
      setVapidDetails() {},
      async sendNotification(subscription, payload, options) {
        activeSends += 1;
        maxConcurrentSends = Math.max(maxConcurrentSends, activeSends);
        sentTopics.add(options.topic);
        assert.match(JSON.parse(payload).tag, /^daavis-live-message-/);
        const count = (attempts.get(subscription.endpoint) ?? 0) + 1;
        attempts.set(subscription.endpoint, count);
        await new Promise((resolve) => setTimeout(resolve, 1));
        activeSends -= 1;
        if (subscription.endpoint === transientEndpoint && count === 1) {
          throw Object.assign(new Error("provider temporarily unavailable"), {
            statusCode: 503,
          });
        }
      },
    },
  });

  assert.deepEqual(result, {
    sent: 53,
    failed: 0,
    removedExpired: 0,
    subscribed: 53,
    duplicate: false,
  });
  assert.equal(pageCount, 3);
  assert.equal(maxConcurrentSends <= 25, true);
  assert.equal(attempts.get(transientEndpoint), 2);
  assert.equal(sentTopics.size, 1);
});

test("Developer broadcast results distinguish accepted, failed, and expired subscriptions", async () => {
  const subscriptions = [
    createSubscription("accepted"),
    createSubscription("permanently-rejected"),
    createSubscription("expired"),
  ].map((subscription) => ({
    cursor: createHash("sha256")
      .update(subscription.endpoint)
      .digest("hex"),
    subscription,
  })).sort((left, right) => left.cursor.localeCompare(right.cursor));
  const expiredEndpoints = [];
  const providerAttempts = new Map();
  const store = {
    async listPage() {
      return subscriptions;
    },
    async markExpired(endpoint) {
      expiredEndpoints.push(endpoint);
    },
  };
  const result = await sendPushBroadcast({
    ...vapidOptions,
    body: "Join the live shopping session.",
    requestId: randomUUID(),
    store,
    title: "We are live",
    pushClient: {
      setVapidDetails() {},
      async sendNotification(subscription) {
        providerAttempts.set(
          subscription.endpoint,
          (providerAttempts.get(subscription.endpoint) ?? 0) + 1,
        );
        if (subscription.endpoint.includes("permanently-rejected")) {
          throw Object.assign(new Error("invalid payload"), { statusCode: 400 });
        }
        if (subscription.endpoint.endsWith("/expired-token")) {
          throw Object.assign(new Error("subscription expired"), { statusCode: 410 });
        }
      },
    },
  });

  assert.deepEqual(result, {
    sent: 1,
    failed: 1,
    removedExpired: 1,
    subscribed: 3,
    duplicate: false,
  });
  assert.equal(expiredEndpoints.length, 1);
  assert.equal(
    providerAttempts.get("https://fcm.googleapis.com/fcm/send/permanently-rejected-token"),
    1,
  );
  assert.equal(
    providerAttempts.get("https://fcm.googleapis.com/fcm/send/expired-token"),
    1,
  );
});

test("partial delivery keeps successes and retries only the transient failure", async (t) => {
  const store = await createStore(t);
  const [successful, transient] = [
    createSubscription("device-success"),
    createSubscription("device-retry"),
  ];
  await store.upsert(successful);
  await store.upsert(transient);
  const attempts = new Map();
  const pushClient = createPushClient(async (subscription) => {
    const count = (attempts.get(subscription.endpoint) ?? 0) + 1;
    attempts.set(subscription.endpoint, count);
    if (subscription.endpoint === transient.endpoint && count === 1) {
      throw Object.assign(new Error("provider unavailable"), { statusCode: 503 });
    }
  });
  const sessionId = randomUUID();

  const partial = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId,
    videoId: "dQw4w9WgXcQ",
    store,
    pushClient,
  });
  assert.equal(partial.sent, 1);
  assert.equal(partial.failed, 1);
  assert.equal((await store.getDeliverySummary()).retryableFailures, 1);

  const tooEarly = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId,
    videoId: "dQw4w9WgXcQ",
    store,
    pushClient,
  });
  assert.equal(tooEarly.sent, 0);
  assert.equal(attempts.get(successful.endpoint), 1);
  assert.equal(attempts.get(transient.endpoint), 1);

  const retryStore = withFutureClaims(store);
  const retried = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId,
    videoId: "dQw4w9WgXcQ",
    store: retryStore,
    pushClient,
  });
  assert.equal(retried.sent, 1);
  assert.equal(retried.duplicate, true);
  assert.equal(attempts.get(successful.endpoint), 1);
  assert.equal(attempts.get(transient.endpoint), 2);
  assert.equal((await store.getDeliverySummary()).retryableFailures, 0);
});

test("a claimed delivery is recovered after a worker crash and old leases are fenced", async (t) => {
  const context = await createStoreContext(t);
  const store = context.store;
  const subscription = createSubscription("crash-recovery");
  await store.upsert(subscription);
  const sessionId = randomUUID();
  const now = Date.now();
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ", now);
  const [abandoned] = await store.claimNotificationDeliveries({
    sessionId,
    now,
  });

  const restartedStore = context.reopen();
  const [recovered] = await restartedStore.claimNotificationDeliveries({
    sessionId,
    now: now + 91_000,
  });
  assert.equal(recovered.deliveryId, abandoned.deliveryId);
  assert.equal(recovered.attemptCount, 2);
  assert.notEqual(recovered.leaseToken, abandoned.leaseToken);
  assert.deepEqual(
    await restartedStore.completeNotificationDelivery({
      deliveryId: abandoned.deliveryId,
      leaseToken: abandoned.leaseToken,
      outcome: "delivered",
      now: now + 92_000,
    }),
    { applied: false },
  );
  const completed = await restartedStore.completeNotificationDelivery({
    deliveryId: recovered.deliveryId,
    leaseToken: recovered.leaseToken,
    outcome: "delivered",
    now: now + 92_000,
  });
  assert.equal(completed.applied, true);
  assert.equal((await restartedStore.getDeliverySummary()).deliveredNotifications, 1);
});

test("recovery after provider acceptance uses a stable topic but remains at-least-once", async (t) => {
  const context = await createStoreContext(t);
  const store = context.store;
  await store.upsert(createSubscription("accepted-before-crash"));
  const sessionId = randomUUID();
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ");
  let completionCalls = 0;
  const interruptedStore = {
    claimNotificationDeliveries(options) {
      return store.claimNotificationDeliveries(options);
    },
    async completeNotificationDelivery(options) {
      completionCalls += 1;
      if (completionCalls === 1) {
        throw new Error("simulated process interruption");
      }
      return store.completeNotificationDelivery(options);
    },
  };
  const topics = [];
  const pushClient = createPushClient(async (_subscription, _payload, options) => {
    topics.push(options.topic);
  });
  await assert.rejects(
    processPendingPushNotificationDeliveries({
      ...vapidOptions,
      sessionId,
      store: interruptedStore,
      pushClient,
    }),
    /simulated process interruption/,
  );
  const restartedStore = context.reopen();
  const recoveryStore = {
    claimNotificationDeliveries(options) {
      return restartedStore.claimNotificationDeliveries({
        ...options,
        now: Date.now() + 91_000,
      });
    },
    completeNotificationDelivery(options) {
      return restartedStore.completeNotificationDelivery(options);
    },
  };
  const recovered = await processPendingPushNotificationDeliveries({
    ...vapidOptions,
    sessionId,
    store: recoveryStore,
    pushClient,
  });

  assert.equal(recovered.sent, 1);
  assert.equal(topics.length, 2);
  assert.equal(topics[0], topics[1]);
  assert.equal((await restartedStore.getDeliverySummary()).deliveredNotifications, 1);
});

test("parallel workers cannot claim the same active delivery", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("worker-lock"));
  const sessionId = randomUUID();
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ");

  const [first, second] = await Promise.all([
    store.claimNotificationDeliveries({ sessionId }),
    store.claimNotificationDeliveries({ sessionId }),
  ]);
  assert.equal(first.length + second.length, 1);
});

test("a 410 response expires its subscription without retrying it", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("expired-device"));
  const result = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId: randomUUID(),
    videoId: "dQw4w9WgXcQ",
    store,
    pushClient: createPushClient(async () => {
      throw Object.assign(new Error("gone"), { statusCode: 410 });
    }),
  });

  assert.equal(result.removedExpired, 1);
  assert.equal(result.failed, 0);
  assert.deepEqual(await store.list(), []);
  assert.equal((await store.getDeliverySummary()).expiredSubscriptions, 1);
});

test("permanently invalid subscriptions do not enter the retry queue", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("invalid-device"));
  const sessionId = randomUUID();
  const result = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId,
    videoId: "dQw4w9WgXcQ",
    store,
    pushClient: createPushClient(async () => {
      throw Object.assign(new Error("bad subscription"), { statusCode: 400 });
    }),
  });

  assert.equal(result.failed, 1);
  assert.equal((await store.getDeliverySummary()).failedDeliveries, 1);
  const repeated = await sendLiveSessionNotifications({
    ...vapidOptions,
    sessionId,
    videoId: "dQw4w9WgXcQ",
    store,
    pushClient: createPushClient(async () => {
      assert.fail("permanently failed delivery must not be sent again");
    }),
  });
  assert.equal(repeated.sent, 0);
});

test("retry backoff delays claims and the configured attempt limit is terminal", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("retry-limit"));
  const sessionId = randomUUID();
  const start = Date.now();
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ", start);
  let now = start;

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const [delivery] = await store.claimNotificationDeliveries({
      sessionId,
      now,
    });
    assert.ok(delivery, `expected attempt ${attempt}`);
    assert.equal(delivery.attemptCount, attempt);
    const delay = Math.min(3600, 15 * 2 ** (attempt - 1));
    const completion = await store.completeNotificationDelivery({
      deliveryId: delivery.deliveryId,
      leaseToken: delivery.leaseToken,
      outcome: "retryable_failure",
      failureCode: "provider_unavailable",
      retryDelaySeconds: delay,
      now,
    });
    if (attempt < 5) {
      assert.equal(completion.status, "retryable_failure");
      assert.deepEqual(
        await store.claimNotificationDeliveries({
          sessionId,
          now: now + delay * 1000 - 1,
        }),
        [],
      );
      now += delay * 1000;
    } else {
      assert.equal(completion.status, "permanently_failed");
    }
  }
  const summary = await store.getDeliverySummary();
  assert.equal(summary.failedDeliveries, 1);
  assert.equal(summary.retryableFailures, 0);
});

test("a duplicate trigger reuses the original run and subscription snapshot", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("snapshot-a"));
  const sessionId = randomUUID();
  assert.equal(
    (await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ")).duplicate,
    false,
  );
  await store.upsert(createSubscription("snapshot-b"));
  const duplicate = await store.enqueueNotificationRun(
    sessionId,
    "dQw4w9WgXcQ",
  );
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.totalDeliveries, 1);
});

test("worker coalesces duplicate local runs while database leases remain authoritative", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("worker-repeat"));
  await store.enqueueNotificationRun(randomUUID(), "dQw4w9WgXcQ");
  let sends = 0;
  const worker = createPushNotificationWorker({
    ...vapidOptions,
    store,
    pushClient: createPushClient(async () => {
      sends += 1;
    }),
  });
  const [first, second] = await Promise.all([
    worker.runOnce(),
    worker.runOnce(),
  ]);
  assert.equal(first, second);
  assert.equal(sends, 1);
});

test("stopping the push worker waits for an in-flight delivery run", async (t) => {
  const store = await createStore(t);
  await store.upsert(createSubscription("worker-shutdown"));
  await store.enqueueNotificationRun(randomUUID(), "dQw4w9WgXcQ");
  let markDeliveryStarted;
  const deliveryStarted = new Promise((resolvePromise) => {
    markDeliveryStarted = resolvePromise;
  });
  let finishDelivery;
  const deliveryGate = new Promise((resolvePromise) => {
    finishDelivery = resolvePromise;
  });
  const worker = createPushNotificationWorker({
    ...vapidOptions,
    store,
    pushClient: createPushClient(async () => {
      markDeliveryStarted();
      await deliveryGate;
    }),
  });

  const activeRun = worker.runOnce();
  await deliveryStarted;
  let stopped = false;
  const stopping = worker.stop().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assert.equal(stopped, false);

  finishDelivery();
  await Promise.all([activeRun, stopping]);
  assert.equal(stopped, true);
});

test("delivery claiming and push diagnostics are not exposed without authorization", async (t) => {
  const app = createApp({
    env: {
      NODE_ENV: "test",
      DEV_AUTH_USERNAME: "owner",
      DEV_AUTH_PASSWORD_HASH: await bcrypt.hash("owner-test-password", 12),
      DEV_SESSION_SECRET: "test-session-secret-with-at-least-32-characters",
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;

  const publicClaim = await fetch(`${origin}/api/push/deliveries/claim`, {
    method: "POST",
  });
  assert.equal(publicClaim.status, 404);
  const diagnostics = await fetch(`${origin}/api/dev-admin/push/test`, {
    method: "POST",
  });
  assert.equal(diagnostics.status, 401);
});

test("subscription endpoints enforce customer ownership and Developer broadcasts are idempotent", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "daavis-push-routes-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const encryptionKey = randomBytes(32).toString("base64");
  const pushStore = new PushSubscriptionStore({
    encryptionKey,
    filePath: join(directory, "subscriptions.enc"),
  });
  const identities = new LocalCustomerIdentityStore(
    join(directory, "customers.json"),
  );
  const operationsStore = new SharedLiveOperationsStore({
    filePath: join(directory, "operations.json"),
  });
  const delivered = [];
  const ownerPassword = "owner-test-password";
  const developerPassword = "developer-test-password";
  const env = {
    NODE_ENV: "test",
    DEV_AUTH_USERNAME: "owner",
    DEV_AUTH_PASSWORD_HASH: await bcrypt.hash(ownerPassword, 12),
    DEV_ADMIN_USERNAME: "developer",
    DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(developerPassword, 12),
    DEV_SESSION_SECRET: "test-session-secret-with-at-least-32-characters",
    APP_PUBLIC_ORIGIN: "https://daavis.example",
    VAPID_PUBLIC_KEY: "test-public-key",
    VAPID_PRIVATE_KEY: "test-private-key",
    VAPID_SUBJECT: "mailto:test@example.invalid",
  };
  const app = createApp({
    env,
    customerIdentityStore: identities,
    sharedLiveOperationsStore: operationsStore,
    pushSubscriptionStore: pushStore,
    pushClient: {
      setVapidDetails() {},
      async sendNotification(subscription, payload, options) {
        delivered.push({
          endpoint: subscription.endpoint,
          payload: JSON.parse(payload),
          topic: options.topic,
        });
      },
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await app.locals.shutdown?.();
    await new Promise((resolve) => server.close(resolve));
  });
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const firstCustomer = await registerCustomer(origin, "@Aster");
  const secondCustomer = await registerCustomer(origin, "@Kofi");
  const subscription = createSubscription("route-owned-device");
  const saved = await fetch(`${origin}/api/push/subscriptions`, {
    method: "POST",
    headers: {
      Cookie: firstCustomer.cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ subscription }),
  });
  assert.equal(saved.status, 201);

  const ownershipCheck = await fetch(
    `${origin}/api/push/subscriptions/check`,
    {
      method: "POST",
      headers: {
        Cookie: firstCustomer.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    },
  );
  assert.deepEqual(await ownershipCheck.json(), { registered: true });
  const otherCustomerCheck = await fetch(
    `${origin}/api/push/subscriptions/check`,
    {
      method: "POST",
      headers: {
        Cookie: secondCustomer.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    },
  );
  assert.deepEqual(await otherCustomerCheck.json(), { registered: false });

  const stolenSubscription = await fetch(`${origin}/api/push/subscriptions`, {
    method: "POST",
    headers: {
      Cookie: secondCustomer.cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ subscription }),
  });
  assert.equal(stolenSubscription.status, 409);
  const wrongCustomerDelete = await fetch(`${origin}/api/push/subscriptions`, {
    method: "DELETE",
    headers: {
      Cookie: secondCustomer.cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  assert.equal(wrongCustomerDelete.status, 200);
  assert.equal(
    await pushStore.hasSubscription(
      subscription.endpoint,
      firstCustomer.customer.id,
    ),
    true,
  );

  const noIdentityWrite = await fetch(`${origin}/api/push/subscriptions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: createSubscription("anonymous-device") }),
  });
  assert.equal(noIdentityWrite.status, 401);
  const publicKeyResponse = await fetch(`${origin}/api/push/public-key`);
  assert.deepEqual(await publicKeyResponse.json(), {
    publicKey: "test-public-key",
  });

  const ownerToken = await login(
    origin,
    "/api/dev-auth/login",
    env.DEV_AUTH_USERNAME,
    ownerPassword,
  );
  const developerToken = await login(
    origin,
    "/api/dev-admin/login",
    env.DEV_ADMIN_USERNAME,
    developerPassword,
  );
  const requestId = randomUUID();
  const broadcastBody = {
    confirm: true,
    requestId,
    title: "Daavi is live",
    body: "Join the new collection.",
  };
  const customerBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Cookie: firstCustomer.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(broadcastBody),
    },
  );
  assert.equal(customerBroadcast.status, 401);
  const ownerBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(broadcastBody),
    },
  );
  assert.equal(ownerBroadcast.status, 401);
  const emptyBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...broadcastBody, requestId: randomUUID(), body: " " }),
    },
  );
  assert.equal(emptyBroadcast.status, 400);
  const oversizedBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...broadcastBody,
        requestId: randomUUID(),
        body: "a".repeat(181),
      }),
    },
  );
  assert.equal(oversizedBroadcast.status, 400);

  const firstBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(broadcastBody),
    },
  );
  assert.equal(firstBroadcast.status, 200);
  assert.equal((await firstBroadcast.json()).sent, 1);
  const duplicateBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(broadcastBody),
    },
  );
  assert.equal(duplicateBroadcast.status, 200);
  assert.equal((await duplicateBroadcast.json()).duplicate, true);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].payload.tag, `daavis-live-message-${requestId}`);
  assert.equal(delivered[0].payload.title, broadcastBody.title);
  assert.equal(delivered[0].topic.length, 32);

  const conflictingRequestId = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...broadcastBody, body: "Different message." }),
    },
  );
  assert.equal(conflictingRequestId.status, 409);
});

async function createStore(t) {
  return (await createStoreContext(t)).store;
}

async function registerCustomer(origin, tiktokName) {
  const response = await fetch(`${origin}/api/customer/identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tiktokName }),
  });
  assert.equal(response.status, 201);
  const payload = await response.json();
  return {
    customer: payload.customer,
    cookie: response.headers.get("set-cookie").split(";")[0],
  };
}

async function login(origin, path, username, password) {
  const response = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}

async function createStoreContext(t) {
  const directory = await mkdtemp(join(tmpdir(), "daavis-push-lifecycle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const encryptionKey = randomBytes(32).toString("base64");
  const filePath = join(directory, "subscriptions.enc");
  const reopen = () =>
    new PushSubscriptionStore({ encryptionKey, filePath });
  return { store: reopen(), reopen };
}

function createSubscription(id) {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${id}-token`,
    expirationTime: null,
    keys: {
      p256dh: Buffer.alloc(65, 1).toString("base64url"),
      auth: Buffer.alloc(16, 2).toString("base64url"),
    },
  };
}

function createPushClient(sendNotification) {
  return {
    setVapidDetails() {},
    sendNotification,
  };
}

function withFutureClaims(store) {
  return {
    enqueueNotificationRun(...arguments_) {
      return store.enqueueNotificationRun(...arguments_);
    },
    claimNotificationDeliveries(options) {
      return store.claimNotificationDeliveries({
        ...options,
        now: Date.now() + 60_000,
      });
    },
    completeNotificationDelivery(...arguments_) {
      return store.completeNotificationDelivery(...arguments_);
    },
  };
}
