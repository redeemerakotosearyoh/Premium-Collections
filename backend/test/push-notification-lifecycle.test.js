import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import bcrypt from "bcryptjs";
import { PushSubscriptionStore } from "../src/pushSubscriptionStore.js";
import {
  createPushNotificationWorker,
  processPendingPushNotificationDeliveries,
  sendLiveSessionNotifications,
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
  assert.equal(delivered[0].title, "Premium Collections is live now!");
  assert.equal(delivered[0].body, "Join now and enjoy live shopping.");
  assert.equal(new Set(delivered.map((entry) => entry.endpoint)).size, 2);
  assert.equal(new Set(delivered.map((entry) => entry.tag)).size, 1);
  assert.equal(new Set(delivered.map((entry) => entry.topic)).size, 1);
  assert.equal((await store.getDeliverySummary()).deliveredNotifications, 2);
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
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ");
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
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ");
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

async function createStore(t) {
  return (await createStoreContext(t)).store;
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
