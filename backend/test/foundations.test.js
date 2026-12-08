import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { once } from "node:events";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import bcrypt from "bcryptjs";
import { LiveRoomStore } from "../src/liveRoomStore.js";
import { PushSubscriptionStore } from "../src/pushSubscriptionStore.js";
import { SupabaseRestError } from "../src/supabaseRestClient.js";
import {
  normalizePushNotificationDestination,
  sendDiagnosticPushNotifications,
  sendLiveSessionNotifications,
  sendPushBroadcast,
} from "../src/pushNotifications.js";
import {
  createTrustedPushAgent,
  isPublicPushDestination,
  isSupportedPushEndpoint,
  isValidPushSubscription,
  resolveTrustedPushAddresses,
} from "../src/pushEndpointValidation.js";
import { SharedConnectionReadGuard } from "../../src/features/live/sharedConnectionReadGuard.ts";

const require = createRequire(import.meta.url);
const webPush = require("web-push");
const temporaryDirectory = await mkdtemp(join(tmpdir(), "daavis-live-test-"));
const testPassword = randomBytes(32).toString("base64url");
const ownerPassword = randomBytes(32).toString("base64url");
const encryptionKey = randomBytes(32).toString("base64");
const vapidKeys = webPush.generateVAPIDKeys();
const environment = {
  NODE_ENV: "development",
  DEV_AUTH_USERNAME: "demo-owner",
  DEV_AUTH_PASSWORD_HASH: await bcrypt.hash(ownerPassword, 12),
  DEV_SESSION_SECRET: randomBytes(32).toString("base64url"),
  DEV_ADMIN_USERNAME: "websterdeveloper",
  DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(testPassword, 12),
  APP_PUBLIC_ORIGIN: "https://daavis.example",
  VAPID_PUBLIC_KEY: vapidKeys.publicKey,
  VAPID_PRIVATE_KEY: vapidKeys.privateKey,
  VAPID_SUBJECT: "mailto:test@example.invalid",
  PUSH_STORAGE_ENCRYPTION_KEY: encryptionKey,
  LIVE_ROOM_CONFIG_FILE: resolve(temporaryDirectory, "live-room.json"),
  LIVE_OPERATIONS_FILE: resolve(temporaryDirectory, "live-operations.json"),
  PUSH_SUBSCRIPTIONS_FILE: resolve(temporaryDirectory, "subscriptions.enc"),
  LOCAL_CUSTOMER_IDENTITIES_FILE: resolve(
    temporaryDirectory,
    "customer-identities.json",
  ),
};
const { createApp } = await import("../src/server.js");
const server = createApp({ env: environment }).listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

test("Supabase diagnostics remain developer-only while API errors stay generic", async () => {
  const failingStore = {
    async getLiveSession() {
      return {
        status: "offline",
        sessionId: null,
        videoId: null,
      };
    },
    async getYouTubeConnection() {
      throw new SupabaseRestError(400, {
        code: "42703",
        message: "column youtube_readiness_epoch does not exist",
        details:
          "Key (customer_email)=(customer@example.invalid) already exists.",
        hint: "Check the live_room_state schema.",
        cause: new Error("mocked response body read cause"),
      });
    },
  };
  const testServer = createApp({
    env: environment,
    liveRoomStore: failingStore,
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");

  try {
    const response = await fetch(
      `http://127.0.0.1:${testServer.address().port}/api/live-room/session`,
    );
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: "The backend request could not be completed.",
    });

    const unauthorizedHealth = await fetch(
      `http://127.0.0.1:${testServer.address().port}/api/dev-admin/system/health`,
    );
    assert.equal(unauthorizedHealth.status, 401);

    const developerLogin = await login(
      environment.DEV_ADMIN_USERNAME,
      testPassword,
      `http://127.0.0.1:${testServer.address().port}`,
    );
    assert.equal(developerLogin.status, 200);
    const { token } = await developerLogin.json();
    const healthResponse = await fetch(
      `http://127.0.0.1:${testServer.address().port}/api/dev-admin/system/health`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(healthResponse.status, 200);
    const health = await healthResponse.json();
    const recordedError = health.recentErrors.find(
      (entry) =>
        entry.method === "GET" && entry.path === "/api/live-room/session",
    );
    assert.deepEqual(recordedError.supabaseError, {
      httpStatus: 400,
      code: "42703",
      message: "column youtube_readiness_epoch does not exist",
      details: null,
      hint: "Check the live_room_state schema.",
      bodyTooLarge: false,
      causeName: "Error",
    });
  } finally {
    await closeServer(testServer);
  }
});

test("SSE subscribers receive updates while their initial snapshot is loading", async () => {
  let releaseSnapshot;
  let signalSnapshotStarted;
  const snapshotStarted = new Promise((resolvePromise) => {
    signalSnapshotStarted = resolvePromise;
  });
  const snapshotGate = new Promise((resolvePromise) => {
    releaseSnapshot = resolvePromise;
  });
  const store = new LiveRoomStore(
    resolve(temporaryDirectory, "sse-initialization.json"),
  );
  let gateInitialSnapshot = true;
  const gatedStore = {
    async getYouTubeConnection() {
      const snapshot = await store.getYouTubeConnection();
      if (gateInitialSnapshot) {
        gateInitialSnapshot = false;
        signalSnapshotStarted();
        await snapshotGate;
      }
      return snapshot;
    },
    getLiveSession() {
      return store.getLiveSession();
    },
    setYouTubeConnection(videoId, updatedBy) {
      return store.setYouTubeConnection(videoId, updatedBy);
    },
  };
  const testServer = createApp({
    env: environment,
    liveRoomStore: gatedStore,
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;
  let eventReader;

  try {
    const developerLogin = await login(
      environment.DEV_ADMIN_USERNAME,
      testPassword,
      testOrigin,
    );
    assert.equal(developerLogin.status, 200);
    const { token } = await developerLogin.json();

    const eventResponse = await fetch(
      `${testOrigin}/api/live-room/youtube/events`,
    );
    assert.equal(eventResponse.status, 200);
    eventReader = eventResponse.body.getReader();
    const retryChunk = await eventReader.read();
    const retryDirective = new TextDecoder().decode(retryChunk.value);
    const retryDelay = Number(retryDirective.match(/retry: (\d+)/)?.[1]);
    assert.ok(retryDelay >= 8_000 && retryDelay <= 12_000);
    await snapshotStarted;

    const updateResponse = await updateYouTubeConnection(
      token,
      "raceTest001",
      testOrigin,
    );
    assert.equal(updateResponse.status, 200);
    releaseSnapshot();

    assert.deepEqual(await readSseEvent(eventReader), { connection: null });
    const updateEvent = await readSseEvent(eventReader);
    assert.equal(updateEvent.connection.videoId, "raceTest001");
    assert.equal(updateEvent.connection.updatedBy, "developer");
  } finally {
    releaseSnapshot();
    if (eventReader) {
      await eventReader.cancel();
    }
    await closeServer(testServer);
  }
});

test("shared connection reads reject responses older than updates or later reads", () => {
  const guard = new SharedConnectionReadGuard();
  const readBeforeSse = guard.beginRead();
  guard.noteConnectionUpdate();
  assert.equal(guard.isCurrentRead(readBeforeSse), false);

  const readBeforeSuccessfulUpdate = guard.beginRead();
  guard.noteConnectionUpdate();
  assert.equal(guard.isCurrentRead(readBeforeSuccessfulUpdate), false);

  const olderRead = guard.beginRead();
  const newerRead = guard.beginRead();
  assert.equal(guard.isCurrentRead(olderRead), false);
  assert.equal(guard.isCurrentRead(newerRead), true);
});

test("push endpoint validation allows supported providers and rejects arbitrary hosts", () => {
  assert.equal(
    isSupportedPushEndpoint("https://fcm.googleapis.com/fcm/send/token"),
    true,
  );
  assert.equal(
    isSupportedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/token"),
    true,
  );
  assert.equal(isSupportedPushEndpoint("https://127.0.0.1/admin"), false);
  assert.equal(isSupportedPushEndpoint("https://[::1]/admin"), false);
  assert.equal(isSupportedPushEndpoint("https://attacker.example/token"), false);
  assert.equal(isSupportedPushEndpoint("https://fcm.googleapis.com:8443/token"), false);
  assert.equal(
    isSupportedPushEndpoint("https://fcm.googleapis.com.attacker.example/token"),
    false,
  );
  assert.equal(
    isSupportedPushEndpoint("https://fcm.googleapis.com/token#fragment"),
    false,
  );
  assert.equal(isSupportedPushEndpoint(" https://fcm.googleapis.com/token"), false);
  assert.equal(isSupportedPushEndpoint("https:\\\\fcm.googleapis.com\\token"), false);
  assert.equal(
    isSupportedPushEndpoint("https://user@fcm.googleapis.com/token"),
    false,
  );
});

test("push subscriptions validate provider DNS results and browser key encoding", async () => {
  const publicAddresses = [
    { address: "142.250.72.42", family: 4 },
    { address: "2607:f8b0:4005:805::200e", family: 6 },
  ];
  assert.equal(isPublicPushDestination("127.0.0.1"), false);
  assert.equal(isPublicPushDestination("169.254.10.5"), false);
  assert.equal(isPublicPushDestination("10.2.3.4"), false);
  assert.equal(isPublicPushDestination("::1"), false);
  assert.deepEqual(
    await resolveTrustedPushAddresses("fcm.googleapis.com", async () => publicAddresses),
    publicAddresses,
  );
  const agent = createTrustedPushAgent({
    lookupAll: async () => [publicAddresses[0]],
  });
  const resolvedByAgent = await new Promise((resolvePromise, rejectPromise) => {
    agent.options.lookup("fcm.googleapis.com", {}, (error, address, family) => {
      if (error) {
        rejectPromise(error);
      } else {
        resolvePromise({ address, family });
      }
    });
  });
  assert.deepEqual(resolvedByAgent, publicAddresses[0]);
  await assert.rejects(
    resolveTrustedPushAddresses("fcm.googleapis.com", async () => [
      { address: "127.0.0.1", family: 4 },
    ]),
    /not public/,
  );
  await assert.rejects(
    resolveTrustedPushAddresses("attacker.example", async () => publicAddresses),
    /not trusted/,
  );

  const validSubscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/subscription-token",
    expirationTime: null,
    keys: {
      p256dh: Buffer.alloc(65, 1).toString("base64url"),
      auth: Buffer.alloc(16, 2).toString("base64url"),
    },
  };
  assert.equal(isValidPushSubscription(validSubscription), true);
  assert.equal(
    isValidPushSubscription({
      ...validSubscription,
      keys: { ...validSubscription.keys, auth: "not-base64url!" },
    }),
    false,
  );
  assert.equal(
    isValidPushSubscription({ ...validSubscription, expirationTime: Infinity }),
    false,
  );
  assert.equal(
    isValidPushSubscription({ ...validSubscription, privateKey: "not-allowed" }),
    false,
  );
});

test("backend refuses partial Supabase configuration and production local persistence", () => {
  assert.throws(
    () =>
      createApp({
        env: {
          ...environment,
          SUPABASE_URL: "https://project.example.invalid",
        },
      }),
    /must be configured together/,
  );
  assert.throws(
    () =>
      createApp({
        env: {
          ...environment,
          NODE_ENV: "production",
        },
      }),
    /required outside development and test/,
  );
  assert.doesNotThrow(() => createApp({ env: environment }));
  assert.throws(
    () =>
      createApp({
        env: {
          ...environment,
          DEV_AUTH_PASSWORD_HASH: "owner-password-in-plaintext",
        },
      }),
    /bcrypt DEV_AUTH_PASSWORD_HASH/,
  );
  assert.doesNotThrow(() =>
    createApp({
      env: {
        ...environment,
        SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
        SUPABASE_EXPECTED_PROJECT_REF: "abcdefghijklmnopqrst",
        SUPABASE_SERVICE_ROLE_KEY: "server-only-test-key",
      },
    }),
  );
  const productionEnvironment = {
    ...environment,
    NODE_ENV: "production",
    SUPABASE_EXPECTED_PROJECT_REF: "abcdefghijklmnopqrst",
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "server-only-test-key",
  };
  assert.throws(
    () =>
      createApp({
        env: {
          ...productionEnvironment,
          SUPABASE_URL: "http://project-ref.supabase.co",
        },
      }),
    /does not match SUPABASE_EXPECTED_PROJECT_REF/,
  );
  assert.throws(
    () =>
      createApp({
        env: {
          ...productionEnvironment,
          DEV_ADMIN_PASSWORD_HASH: "",
        },
      }),
    /DEV_ADMIN_USERNAME and a bcrypt DEV_ADMIN_PASSWORD_HASH/,
  );
  assert.throws(
    () =>
      createApp({
        env: {
          ...productionEnvironment,
          APP_PUBLIC_ORIGIN: "http://example.invalid",
        },
      }),
    /APP_PUBLIC_ORIGIN must be an HTTPS origin/,
  );
});

test("comment pagination preserves PostgreSQL microsecond cursor precision", async () => {
  const sessionId = randomUUID();
  const beforeId = randomUUID();
  const cursor = "2026-03-04T05:06:07.123456Z";
  let receivedCursor;
  const testServer = createApp({
    env: environment,
    liveRoomStore: {
      async getLiveSession() {
        return { sessionId };
      },
    },
    sharedLiveOperationsStore: {
      async getMessagePage(_sessionId, options) {
        receivedCursor = options.beforeCreatedAt;
        return { messages: [], hasMore: false };
      },
    },
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;

  try {
    const response = await fetch(
      `${testOrigin}/api/live-room/messages?sessionId=${sessionId}&beforeCreatedAt=${encodeURIComponent(cursor)}&beforeId=${beforeId}`,
    );
    assert.equal(response.status, 200);
    assert.equal(receivedCursor, cursor);
  } finally {
    await closeServer(testServer);
  }
});

test("owner and developer login do not depend on database audit availability", async () => {
  const loggedEvents = [];
  let databaseAuditAttempts = 0;
  const testServer = createApp({
    env: environment,
    sharedLiveOperationsStore: {
      async recordDashboardAuthEvent() {
        databaseAuditAttempts += 1;
        throw new Error("database audit unavailable");
      },
      async isDashboardSessionRevoked() {
        throw new Error("database revocation check unavailable");
      },
    },
    dashboardAuthLogger(event) {
      loggedEvents.push(event);
    },
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;

  async function login(path, username, password) {
    return fetch(`${testOrigin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
  }

  try {
    const ownerLoginResponse = await login(
      "/api/dev-auth/login",
      "demo-owner",
      ownerPassword,
    );
    assert.equal(ownerLoginResponse.status, 200);
    const ownerToken = (await ownerLoginResponse.json()).token;
    assert.equal(
      (await login("/api/dev-auth/login", "demo-owner", "wrong-password")).status,
      401,
    );
    assert.equal(
      (
        await login(
          "/api/dev-admin/login",
          "websterdeveloper",
          testPassword,
        )
      ).status,
      200,
    );
    assert.equal(
      (await login("/api/dev-admin/login", "websterdeveloper", "wrong-password"))
        .status,
      401,
    );
    assert.equal(databaseAuditAttempts, 4);
    const protectedResponse = await fetch(
      `${testOrigin}/api/dev-auth/session`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    assert.equal(protectedResponse.status, 503);
    assert.deepEqual(
      loggedEvents.map((event) => [
        event.action,
        event.actorRole,
        event.actorIdentity,
        event.details.dashboardRole,
        event.details.failureCode,
      ]),
      [
        [
          "auth.login.succeeded",
          "business-owner",
          "demo-owner",
          "business-owner",
          null,
        ],
        [
          "auth.login.failed",
          "system",
          "dashboard-auth",
          "business-owner",
          "invalid_credentials",
        ],
        [
          "auth.login.succeeded",
          "developer",
          "websterdeveloper",
          "developer",
          null,
        ],
        [
          "auth.login.failed",
          "system",
          "dashboard-auth",
          "developer",
          "invalid_credentials",
        ],
      ],
    );
    assert.ok(
      loggedEvents.every(
        (event) => !Number.isNaN(Date.parse(event.createdAt)),
      ),
    );
    assert.equal(JSON.stringify(loggedEvents).includes(testPassword), false);
    assert.equal(
      JSON.stringify(loggedEvents).includes(ownerPassword),
      false,
    );
  } finally {
    await closeServer(testServer);
  }
});

test("dashboard login outcomes remain credential-based when local logging fails", async () => {
  const testServer = createApp({
    env: environment,
    dashboardAuthLogger() {
      throw new Error("local auth log unavailable");
    },
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;

  async function login(path, username, password) {
    return fetch(`${testOrigin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
  }

  try {
    assert.equal(
      (
        await login(
          "/api/dev-auth/login",
          "demo-owner",
          ownerPassword,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await login("/api/dev-auth/login", "demo-owner", "wrong-password")
      ).status,
      401,
    );
    assert.equal(
      (
        await login(
          "/api/dev-admin/login",
          "websterdeveloper",
          testPassword,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await login(
          "/api/dev-admin/login",
          "websterdeveloper",
          "wrong-password",
        )
      ).status,
      401,
    );
  } finally {
    await closeServer(testServer);
  }
});

test("dashboard login rate limits unauthenticated attempts and logs sanitized failures", async () => {
  const loggedEvents = [];
  const testServer = createApp({
    env: environment,
    dashboardAuthLogger(event) {
      loggedEvents.push(event);
    },
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;

  try {
    const statuses = [];
    let rateLimitedResponse;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await fetch(`${testOrigin}/api/dev-auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "wrong", password: "wrong" }),
      });
      statuses.push(response.status);
      if (response.status === 429) {
        rateLimitedResponse = response;
      }
    }
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(401));
    assert.equal(statuses[10], 429);
    assert.match(rateLimitedResponse.headers.get("retry-after") ?? "", /^\d+$/);
    assert.equal(
      (await rateLimitedResponse.json()).retryAfterSeconds,
      Number(rateLimitedResponse.headers.get("retry-after")),
    );
    assert.equal(loggedEvents.length, 10);
    assert.ok(
      loggedEvents.every(
        (event) =>
          event.action === "auth.login.failed" &&
          event.actorRole === "system" &&
          event.actorIdentity === "dashboard-auth" &&
          event.details.dashboardRole === "business-owner" &&
          event.details.failureCode === "invalid_credentials",
      ),
    );
  } finally {
    await closeServer(testServer);
  }
});

test("developer authentication is separate and protects backend routes", async (t) => {
  const unauthorized = await fetch(`${origin}/api/dev-admin/protected`);
  assert.equal(unauthorized.status, 401);

  const wrongPassword = await login("websterdeveloper", "incorrect");
  assert.equal(wrongPassword.status, 401);

  const wrongUsername = await login("not the developer", testPassword);
  assert.equal(wrongUsername.status, 401);

  const developerLogin = await login("websterdeveloper", testPassword);
  assert.equal(developerLogin.status, 200);
  const developerSession = await developerLogin.json();
  assert.equal(typeof developerSession.token, "string");
  assert.equal(JSON.stringify(developerSession).includes(testPassword), false);
  assert.equal(
    JSON.stringify(developerSession).includes(environment.DEV_ADMIN_PASSWORD_HASH),
    false,
  );

  const authorized = await fetch(`${origin}/api/dev-admin/protected`, {
    headers: { Authorization: `Bearer ${developerSession.token}` },
  });
  assert.equal(authorized.status, 200);
  assert.deepEqual(await authorized.json(), {
    authorized: true,
    role: "developer",
  });

  const businessLogin = await fetch(`${origin}/api/dev-auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: environment.DEV_AUTH_USERNAME,
      password: ownerPassword,
    }),
  });
  assert.equal(businessLogin.status, 200);
  const businessSession = await businessLogin.json();
  const businessAgainstDeveloperRoute = await fetch(
    `${origin}/api/dev-admin/protected`,
    {
      headers: { Authorization: `Bearer ${businessSession.token}` },
    },
  );
  assert.equal(businessAgainstDeveloperRoute.status, 401);

  const unauthorizedConnectionUpdate = await fetch(
    `${origin}/api/live-room/youtube`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://youtu.be/dQw4w9WgXcQ" }),
    },
  );
  assert.equal(unauthorizedConnectionUpdate.status, 401);

  const ownerEventResponse = await fetch(`${origin}/api/live-room/youtube/events`);
  const developerEventResponse = await fetch(
    `${origin}/api/live-room/youtube/events`,
  );
  assert.equal(ownerEventResponse.status, 200);
  assert.equal(developerEventResponse.status, 200);
  assert.match(ownerEventResponse.headers.get("content-type"), /text\/event-stream/);
  assert.match(
    developerEventResponse.headers.get("content-type"),
    /text\/event-stream/,
  );
  const ownerEventReader = ownerEventResponse.body.getReader();
  const developerEventReader = developerEventResponse.body.getReader();
  try {
    const initialOwnerEvent = await readSseEvent(ownerEventReader);
    const initialDeveloperEvent = await readSseEvent(developerEventReader);
    assert.deepEqual(initialOwnerEvent, { connection: null });
    assert.deepEqual(initialDeveloperEvent, initialOwnerEvent);

    const developerConnectionResponse = await updateYouTubeConnection(
      developerSession.token,
      "dQw4w9WgXcQ",
    );
    assert.equal(developerConnectionResponse.status, 200);
    const developerConnection = await developerConnectionResponse.json();
    assert.deepEqual(developerConnection.connection, {
      videoId: "dQw4w9WgXcQ",
      status: "unverified",
      verifiedAt: null,
      connectionGeneration: 2,
      updatedBy: "developer",
      updatedAt: developerConnection.connection.updatedAt,
    });
    assert.equal(Number.isNaN(Date.parse(developerConnection.connection.updatedAt)), false);
    assert.deepEqual(await readSseEvent(ownerEventReader), {
      connection: developerConnection.connection,
    });
    assert.deepEqual(await readSseEvent(developerEventReader), {
      connection: developerConnection.connection,
    });

    const ownerConnectionResponse = await updateYouTubeConnection(
      businessSession.token,
      "abcDEF_1234",
      origin,
      {
        videoId: developerConnection.connection.videoId,
        updatedAt: developerConnection.connection.updatedAt,
      },
    );
    assert.equal(ownerConnectionResponse.status, 200);
    const ownerConnection = await ownerConnectionResponse.json();
    assert.equal(ownerConnection.connection.videoId, "abcDEF_1234");
    assert.equal(ownerConnection.connection.updatedBy, "business-owner");
    assert.deepEqual(await readSseEvent(ownerEventReader), {
      connection: ownerConnection.connection,
    });
    assert.deepEqual(await readSseEvent(developerEventReader), {
      connection: ownerConnection.connection,
    });

    const invalidUrlResponse = await updateYouTubeConnection(
      developerSession.token,
      "not-a-valid-id",
    );
    assert.equal(invalidUrlResponse.status, 400);
    assert.match(
      (await invalidUrlResponse.json()).error,
      /viewer-facing watch, live, embed, or youtu\.be URL/,
    );

    const latestConnection = await fetch(`${origin}/api/live-room/youtube`);
    assert.deepEqual(await latestConnection.json(), {
      connection: ownerConnection.connection,
    });
    const auditState = JSON.parse(
      await readFile(environment.LIVE_ROOM_CONFIG_FILE, "utf8"),
    );
    assert.deepEqual(
      auditState.audit.map(({ videoId, updatedBy }) => ({ videoId, updatedBy })),
      [
        { videoId: "dQw4w9WgXcQ", updatedBy: "developer" },
        { videoId: "abcDEF_1234", updatedBy: "business-owner" },
      ],
    );
    assert.equal(
      auditState.audit.every(
        ({ updatedAt }) => !Number.isNaN(Date.parse(updatedAt)),
      ),
      true,
    );
  } finally {
    await ownerEventReader.cancel();
    await developerEventReader.cancel();
  }

  const publicPushKey = await fetch(`${origin}/api/push/public-key`);
  assert.equal(publicPushKey.status, 200);
  const publicPushKeyPayload = await publicPushKey.json();
  assert.equal(publicPushKeyPayload.publicKey, environment.VAPID_PUBLIC_KEY);
  assert.equal(
    JSON.stringify(publicPushKeyPayload).includes(environment.VAPID_PRIVATE_KEY),
    false,
  );

  const unauthenticatedPushTest = await fetch(
    `${origin}/api/dev-admin/push/test`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    },
  );
  assert.equal(unauthenticatedPushTest.status, 401);

  const unconfirmedPushTest = await fetch(
    `${origin}/api/dev-admin/push/test`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: false }),
    },
  );
  assert.equal(unconfirmedPushTest.status, 400);

  const authorizedPushTest = await fetch(
    `${origin}/api/dev-admin/push/test`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true }),
    },
  );
  assert.equal(authorizedPushTest.status, 200);
  assert.deepEqual(await authorizedPushTest.json(), {
    diagnosticTest: true,
    duplicate: false,
    sent: 0,
    failed: 0,
    removedExpired: 0,
    subscribed: 0,
  });
  const operationsState = JSON.parse(
    await readFile(environment.LIVE_OPERATIONS_FILE, "utf8"),
  );
  assert.ok(
    operationsState.auditLogs.some(
      (entry) =>
        entry.action === "push.diagnostic.requested" &&
        entry.actorRole === "developer" &&
        entry.actorIdentity === environment.DEV_ADMIN_USERNAME,
    ),
  );

  const unauthenticatedBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        confirm: true,
        requestId: randomUUID(),
        title: "Daavi is live",
        body: "Join now.",
      }),
    },
  );
  assert.equal(unauthenticatedBroadcast.status, 401);

  const invalidBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirm: true, title: "", body: "Join now." }),
    },
  );
  assert.equal(invalidBroadcast.status, 400);

  const invalidDestinationBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        confirm: true,
        title: "Premium Collections",
        body: "Join now.",
        destination: "https://outside.example/",
      }),
    },
  );
  assert.equal(invalidDestinationBroadcast.status, 400);

  const allowedPushDestination = "/live/abcDEF_1234?source=announcement";
  const authorizedBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        confirm: true,
        requestId: randomUUID(),
        title: "Daavi is live",
        body: "Join us for new styles.",
        destination: allowedPushDestination,
      }),
    },
  );
  assert.equal(authorizedBroadcast.status, 200);
  assert.deepEqual(await authorizedBroadcast.json(), {
    broadcast: true,
    duplicate: false,
    sent: 0,
    failed: 0,
    removedExpired: 0,
    subscribed: 0,
  });

  const rateLimitedBroadcast = await fetch(
    `${origin}/api/dev-admin/push/broadcast`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${developerSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        confirm: true,
        requestId: randomUUID(),
        title: "Daavi is live",
        body: "Join us for new styles.",
      }),
    },
  );
  assert.equal(rateLimitedBroadcast.status, 429);
  assert.match(rateLimitedBroadcast.headers.get("retry-after") ?? "", /^\d+$/);
  assert.equal(
    (await rateLimitedBroadcast.json()).retryAfterSeconds,
    Number(rateLimitedBroadcast.headers.get("retry-after")),
  );

  const broadcastAuditState = JSON.parse(
    await readFile(environment.LIVE_OPERATIONS_FILE, "utf8"),
  );
  assert.ok(
    broadcastAuditState.auditLogs.some(
      (entry) =>
        entry.action === "push.broadcast.requested" &&
        entry.actorRole === "developer" &&
        entry.actorIdentity === environment.DEV_ADMIN_USERNAME &&
        entry.details.title === "Daavi is live" &&
        entry.details.body === "Join us for new styles." &&
        entry.details.destination ===
          `${environment.APP_PUBLIC_ORIGIN}${allowedPushDestination}`,
    ),
  );

  await t.test("the admin session endpoint rejects the business token", async () => {
    const response = await fetch(`${origin}/api/dev-admin/session`, {
      headers: { Authorization: `Bearer ${businessSession.token}` },
    });
    assert.equal(response.status, 401);
  });
});

test("push subscriptions are encrypted at rest and expired endpoints are removed", async () => {
  const customer = await registerCustomer(origin, "@PushCustomer");
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/subscription-token",
    expirationTime: null,
    keys: {
      p256dh: Buffer.alloc(65, 1).toString("base64url"),
      auth: Buffer.alloc(16, 2).toString("base64url"),
    },
  };
  const registerResponse = await fetch(`${origin}/api/push/subscriptions`, {
    method: "POST",
    headers: {
      Cookie: customer.cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ subscription }),
  });
  assert.equal(registerResponse.status, 201);

  const encryptedFile = await readFile(environment.PUSH_SUBSCRIPTIONS_FILE, "utf8");
  assert.equal(encryptedFile.includes(subscription.endpoint), false);
  const store = new PushSubscriptionStore({
    encryptionKey,
    filePath: environment.PUSH_SUBSCRIPTIONS_FILE,
  });
  assert.deepEqual(await store.list(), [subscription]);

  const outboundPushOptions = [];
  const testPushClient = {
    setVapidDetails() {},
    async sendNotification(_subscription, _payload, options) {
      outboundPushOptions.push(options);
    },
  };
  const sendOptions = {
    appOrigin: environment.APP_PUBLIC_ORIGIN,
    sessionId: "dQw4w9WgXcQ",
    store,
    vapidPrivateKey: environment.VAPID_PRIVATE_KEY,
    vapidPublicKey: environment.VAPID_PUBLIC_KEY,
    vapidSubject: environment.VAPID_SUBJECT,
    pushClient: testPushClient,
  };
  const firstDelivery = await sendLiveSessionNotifications(sendOptions);
  assert.deepEqual(firstDelivery, {
    sent: 1,
    failed: 0,
    removedExpired: 0,
    subscribed: 1,
    duplicate: false,
  });
  assert.equal(outboundPushOptions[0].timeout, 8_000);
  assert.equal(typeof outboundPushOptions[0].agent.options.lookup, "function");
  assert.deepEqual(await sendLiveSessionNotifications(sendOptions), {
    sent: 0,
    failed: 0,
    removedExpired: 0,
    subscribed: 1,
    duplicate: true,
  });

  let diagnosticPayload;
  const diagnosticDelivery = await sendDiagnosticPushNotifications({
    appOrigin: environment.APP_PUBLIC_ORIGIN,
    store,
    vapidPrivateKey: environment.VAPID_PRIVATE_KEY,
    vapidPublicKey: environment.VAPID_PUBLIC_KEY,
    vapidSubject: environment.VAPID_SUBJECT,
    pushClient: {
      setVapidDetails() {},
      async sendNotification(_subscription, payload) {
        diagnosticPayload = JSON.parse(payload);
      },
    },
  });
  assert.deepEqual(diagnosticDelivery, {
    sent: 1,
    failed: 0,
    removedExpired: 0,
    subscribed: 1,
    duplicate: false,
  });
  assert.match(diagnosticPayload.title, /notification test/i);
  assert.equal(diagnosticPayload.data.url, `${environment.APP_PUBLIC_ORIGIN}/`);

  let broadcastPayload;
  const broadcastDelivery = await sendPushBroadcast({
    appOrigin: environment.APP_PUBLIC_ORIGIN,
    body: "Daavi is live now. Join us for new styles.",
    store,
    title: "Daavi is live now",
    vapidPrivateKey: environment.VAPID_PRIVATE_KEY,
    vapidPublicKey: environment.VAPID_PUBLIC_KEY,
    vapidSubject: environment.VAPID_SUBJECT,
    pushClient: {
      setVapidDetails() {},
      async sendNotification(_subscription, payload) {
        broadcastPayload = JSON.parse(payload);
      },
    },
  });
  assert.equal(broadcastDelivery.sent, 1);
  assert.equal(broadcastPayload.title, "Daavi is live now");
  assert.equal(broadcastPayload.body, "Daavi is live now. Join us for new styles.");
  assert.match(broadcastPayload.tag, /^daavis-live-message-/);
  assert.equal(broadcastPayload.data.url, `${environment.APP_PUBLIC_ORIGIN}/`);

  let destinationPayload;
  await sendPushBroadcast({
    appOrigin: environment.APP_PUBLIC_ORIGIN,
    body: "A new collection is on.",
    destination: "/collections/new?source=push",
    store,
    title: "New collection",
    vapidPrivateKey: environment.VAPID_PRIVATE_KEY,
    vapidPublicKey: environment.VAPID_PUBLIC_KEY,
    vapidSubject: environment.VAPID_SUBJECT,
    pushClient: {
      setVapidDetails() {},
      async sendNotification(_subscription, payload) {
        destinationPayload = JSON.parse(payload);
      },
    },
  });
  assert.equal(
    destinationPayload.data.url,
    `${environment.APP_PUBLIC_ORIGIN}/collections/new?source=push`,
  );
  await assert.rejects(
    sendPushBroadcast({
      appOrigin: environment.APP_PUBLIC_ORIGIN,
      body: "A new collection is on.",
      destination: "https://outside.example/",
      store,
      title: "New collection",
      vapidPrivateKey: environment.VAPID_PRIVATE_KEY,
      vapidPublicKey: environment.VAPID_PUBLIC_KEY,
      vapidSubject: environment.VAPID_SUBJECT,
    }),
    /same-origin app URL/,
  );

  const failedDelivery = await sendLiveSessionNotifications({
    ...sendOptions,
    sessionId: "ZXYwVuTsRqP",
    pushClient: {
      setVapidDetails() {},
      async sendNotification() {
        const error = new Error("temporary provider failure");
        error.statusCode = 503;
        throw error;
      },
    },
  });
  assert.deepEqual(failedDelivery, {
    sent: 0,
    failed: 1,
    removedExpired: 0,
    subscribed: 1,
    duplicate: false,
  });
  const retriedDelivery = await sendLiveSessionNotifications({
    ...sendOptions,
    sessionId: "ZXYwVuTsRqP",
    store: {
      async enqueueNotificationRun(...arguments_) {
        return store.enqueueNotificationRun(...arguments_);
      },
      async claimNotificationDeliveries(options) {
        return store.claimNotificationDeliveries({
          ...options,
          now: Date.now() + 60_000,
        });
      },
      async completeNotificationDelivery(options) {
        return store.completeNotificationDelivery(options);
      },
    },
    pushClient: {
      setVapidDetails() {},
      async sendNotification() {},
    },
  });
  assert.equal(retriedDelivery.sent, 1);
  assert.equal(retriedDelivery.duplicate, true);

  await store.upsert(subscription);
  const expiredDelivery = await sendLiveSessionNotifications({
    ...sendOptions,
    sessionId: "abcDEF_1234",
    pushClient: {
      setVapidDetails() {},
      async sendNotification() {
        const error = new Error("expired test subscription");
        error.statusCode = 410;
        throw error;
      },
    },
  });
  assert.equal(expiredDelivery.failed, 0);
  assert.equal(expiredDelivery.removedExpired, 1);
  assert.equal(expiredDelivery.subscribed, 1);
  assert.deepEqual(await store.list(), []);
  const removeResponse = await fetch(`${origin}/api/push/subscriptions`, {
    method: "DELETE",
    headers: {
      Cookie: customer.cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  assert.equal(removeResponse.status, 200);
});

test("ending a session cancels its retryable push deliveries", async () => {
  const store = new PushSubscriptionStore({
    encryptionKey,
    filePath: resolve(temporaryDirectory, "cancelled-push-session.enc"),
  });
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/cancelled-session-token",
    expirationTime: null,
    keys: {
      p256dh: Buffer.alloc(65, 3).toString("base64url"),
      auth: Buffer.alloc(16, 4).toString("base64url"),
    },
  };
  const sessionId = randomUUID();
  await store.upsert(subscription);
  await store.enqueueNotificationRun(sessionId, "dQw4w9WgXcQ");
  const [delivery] = await store.claimNotificationDeliveries({
    sessionId,
    limit: 1,
  });
  assert.ok(delivery);
  await store.completeNotificationDelivery({
    deliveryId: delivery.deliveryId,
    leaseToken: delivery.leaseToken,
    outcome: "retryable_failure",
    failureCode: "provider_unavailable",
  });

  const [retryingDelivery] = await store.claimNotificationDeliveries({
    sessionId,
    limit: 1,
    now: Date.now() + 60_000,
  });
  assert.ok(retryingDelivery);
  assert.deepEqual(await store.cancelNotificationRun(sessionId), {
    sessionId,
    cancelledDeliveries: 1,
  });
  assert.deepEqual(
    await store.claimNotificationDeliveries({ sessionId, limit: 1 }),
    [],
  );
  assert.equal((await store.getDeliverySummary()).processingDeliveries, 0);
  assert.equal((await store.getDeliverySummary()).retryableFailures, 0);
  assert.deepEqual(
    await store.completeNotificationDelivery({
      deliveryId: retryingDelivery.deliveryId,
      leaseToken: retryingDelivery.leaseToken,
      outcome: "delivered",
    }),
    { applied: false },
  );
});

test("notification destinations accept only safe same-origin app URLs", () => {
  assert.equal(
    normalizePushNotificationDestination(
      "/live/abcDEF_1234?sessionId=123",
      environment.APP_PUBLIC_ORIGIN,
    ),
    `${environment.APP_PUBLIC_ORIGIN}/live/abcDEF_1234?sessionId=123`,
  );
  for (const destination of [
    "//outside.example/",
    "https://outside.example/",
    "javascript:alert(1)",
    "https://user@daavis.example/private",
    "/\\outside.example/",
    "/live\n/abcDEF_1234",
  ]) {
    assert.equal(
      normalizePushNotificationDestination(
        destination,
        environment.APP_PUBLIC_ORIGIN,
      ),
      null,
      destination,
    );
  }
  assert.equal(
    normalizePushNotificationDestination("", environment.APP_PUBLIC_ORIGIN),
    `${environment.APP_PUBLIC_ORIGIN}/`,
  );
});

test("public push subscription intake rejects internal targets and enforces limits", async () => {
  const testEnv = {
    ...environment,
    PUSH_SUBSCRIPTIONS_FILE: resolve(
      temporaryDirectory,
      "push-intake-limits.enc",
    ),
    LOCAL_CUSTOMER_IDENTITIES_FILE: resolve(
      temporaryDirectory,
      "push-intake-customers.json",
    ),
  };
  const testServer = createApp({ env: testEnv }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;
  const customer = await registerCustomer(testOrigin, "@PushLimitTester");
  const validKeys = {
    p256dh: Buffer.alloc(65, 1).toString("base64url"),
    auth: Buffer.alloc(16, 2).toString("base64url"),
  };
  async function register(subscription) {
    return fetch(`${testOrigin}/api/push/subscriptions`, {
      method: "POST",
      headers: {
        Cookie: customer.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ subscription }),
    });
  }

  try {
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/token",
      "https://127.0.0.1/internal",
      "https://[::1]/internal",
      "https://169.254.1.1/metadata",
      "https://fcm.googleapis.com.attacker.example/token",
      "https://user@fcm.googleapis.com/token",
    ]) {
      const response = await register({
        endpoint,
        expirationTime: null,
        keys: validKeys,
      });
      assert.equal(response.status, 400, endpoint);
    }

    assert.equal(
      (
        await register({
          endpoint: "https://fcm.googleapis.com/fcm/send/bad-key",
          expirationTime: null,
          keys: { ...validKeys, auth: "malformed-key" },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await register({
          endpoint: "https://fcm.googleapis.com/fcm/send/oversized",
          expirationTime: null,
          keys: validKeys,
          padding: "x".repeat(5_000),
        })
      ).status,
      413,
    );

    const sameDeviceSubscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/same-device",
      expirationTime: null,
      keys: validKeys,
    };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      assert.equal((await register(sameDeviceSubscription)).status, 201);
    }
    const sameDeviceRateLimit = await register(sameDeviceSubscription);
    assert.equal(sameDeviceRateLimit.status, 429);
    assert.match(sameDeviceRateLimit.headers.get("retry-after") ?? "", /^\d+$/);

    const store = new PushSubscriptionStore({
      encryptionKey,
      filePath: testEnv.PUSH_SUBSCRIPTIONS_FILE,
    });
    assert.equal((await store.list()).length, 1);

    for (let device = 0; device < 6; device += 1) {
      const response = await register({
        ...sameDeviceSubscription,
        endpoint: `https://fcm.googleapis.com/fcm/send/device-${device}`,
      });
      assert.equal(response.status, 201);
    }
    assert.equal(
      (
        await register({
          ...sameDeviceSubscription,
          endpoint: "https://fcm.googleapis.com/fcm/send/device-over-limit",
        })
      ).status,
      429,
    );
  } finally {
    await closeServer(testServer);
  }
});

test("private environment files and push data are ignored by Git", async () => {
  const gitignore = await readFile(resolve(".gitignore"), "utf8");
  assert.match(gitignore, /^backend\/\.env$/m);
  assert.match(gitignore, /^backend\/data\/$/m);
});

test("database control routes require Developer access and explicit cleanup confirmation", async () => {
  let previewCounts = { comments: 4, unresolvedClaims: 2 };
  let cleanupCalls = 0;
  const savedRetention = [];
  const controlCentre = {
    async inspect() {
      return {
        configured: true,
        apiReachable: true,
        recordCounts: { comments: 4 },
      };
    },
    async saveRetentionSettings(settings, actorIdentity) {
      savedRetention.push({ settings, actorIdentity });
      return settings;
    },
    async previewCleanup() {
      return { ...previewCounts };
    },
    async runCleanup(actorIdentity) {
      cleanupCalls += 1;
      return { ok: true, actorIdentity };
    },
  };
  const testServer = createApp({
    env: environment,
    databaseControlCentre: controlCentre,
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;

  try {
    const developerLogin = await login(
      environment.DEV_ADMIN_USERNAME,
      testPassword,
      testOrigin,
    );
    const businessLogin = await fetch(`${testOrigin}/api/dev-auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: environment.DEV_AUTH_USERNAME,
        password: ownerPassword,
      }),
    });
    assert.equal(developerLogin.status, 200);
    assert.equal(businessLogin.status, 200);
    const developerToken = (await developerLogin.json()).token;
    const businessToken = (await businessLogin.json()).token;

    const publicResponse = await fetch(
      `${testOrigin}/api/dev-admin/database/control-centre`,
    );
    const ownerResponse = await fetch(
      `${testOrigin}/api/dev-admin/database/control-centre`,
      { headers: { Authorization: `Bearer ${businessToken}` } },
    );
    assert.equal(publicResponse.status, 401);
    assert.equal(ownerResponse.status, 401);

    const centreResponse = await fetch(
      `${testOrigin}/api/dev-admin/database/control-centre`,
      { headers: { Authorization: `Bearer ${developerToken}` } },
    );
    assert.equal(centreResponse.status, 200);
    assert.deepEqual((await centreResponse.json()).recordCounts, {
      comments: 4,
    });

    const invalidRetention = await fetch(
      `${testOrigin}/api/dev-admin/database/retention`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${developerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ commentsAfterSessionDays: 0 }),
      },
    );
    assert.equal(invalidRetention.status, 400);
    const retention = {
      commentsAfterSessionDays: 30,
      reactionsAfterSessionDays: 1,
      resolvedClaimsAfterUpdateDays: 60,
      expiredPushAfterDays: 30,
      pushNotificationMarkersAfterSessionDays: 30,
    };
    const saveRetention = await fetch(
      `${testOrigin}/api/dev-admin/database/retention`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${developerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(retention),
      },
    );
    assert.equal(saveRetention.status, 200);
    assert.equal(savedRetention[0].actorIdentity, environment.DEV_ADMIN_USERNAME);

    const prematureCleanup = await fetch(
      `${testOrigin}/api/dev-admin/database/cleanup`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${developerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmation: "CLEAN UP" }),
      },
    );
    assert.equal(prematureCleanup.status, 400);
    assert.equal(cleanupCalls, 0);

    const stalePreviewResponse = await fetch(
      `${testOrigin}/api/dev-admin/database/cleanup/preview`,
      { headers: { Authorization: `Bearer ${developerToken}` } },
    );
    const stalePreview = await stalePreviewResponse.json();
    previewCounts = { comments: 5, unresolvedClaims: 2 };
    const staleCleanup = await fetch(
      `${testOrigin}/api/dev-admin/database/cleanup`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${developerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewId: stalePreview.previewId,
          confirmation: "CLEAN UP",
        }),
      },
    );
    assert.equal(staleCleanup.status, 409);
    assert.equal(cleanupCalls, 0);

    const freshPreviewResponse = await fetch(
      `${testOrigin}/api/dev-admin/database/cleanup/preview`,
      { headers: { Authorization: `Bearer ${developerToken}` } },
    );
    const freshPreview = await freshPreviewResponse.json();
    const wrongConfirmation = await fetch(
      `${testOrigin}/api/dev-admin/database/cleanup`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${developerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewId: freshPreview.previewId,
          confirmation: "yes",
        }),
      },
    );
    assert.equal(wrongConfirmation.status, 400);
    assert.equal(cleanupCalls, 0);

    const confirmedCleanup = await fetch(
      `${testOrigin}/api/dev-admin/database/cleanup`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${developerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewId: freshPreview.previewId,
          confirmation: "CLEAN UP",
        }),
      },
    );
    assert.equal(confirmedCleanup.status, 200);
    assert.equal(cleanupCalls, 1);
  } finally {
    await closeServer(testServer);
  }
});

test("database health remains available and truthful when room-store reads fail", async () => {
  const testServer = createApp({
    env: environment,
    liveRoomStore: {
      async getYouTubeConnection() {
        throw new Error("local test failure");
      },
      async getLiveSession() {
        throw new Error("local test failure");
      },
    },
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;

  try {
    const developerLogin = await login(
      environment.DEV_ADMIN_USERNAME,
      testPassword,
      testOrigin,
    );
    const { token } = await developerLogin.json();
    const healthResponse = await fetch(
      `${testOrigin}/api/dev-admin/system/health`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(healthResponse.status, 200);
    const health = await healthResponse.json();
    assert.equal(health.database.status, "not-configured");
    assert.equal(health.backend.environment, environment.NODE_ENV);
    assert.equal(health.database.persistenceMode, "local-json");
    assert.equal(health.database.apiReachable, false);
    assert.equal(health.database.liveRoomStoreOperational, false);
    assert.equal(health.push.status, "configured");
    assert.equal(health.push.storageMode, "local-encrypted-file");
    assert.equal(health.push.deliveryLifecycle, "unavailable");
    assert.equal(health.youtube.status, "unavailable");
  } finally {
    await closeServer(testServer);
  }
});

test("system health reports the current YouTube broadcast verification", async () => {
  const connection = { videoId: "abcdefghijk" };
  const testServer = createApp({
    env: environment,
    liveRoomStore: {
      async getYouTubeConnection() {
        return connection;
      },
      async getLiveSession() {
        return null;
      },
      async checkDatabase() {
        return true;
      },
    },
    async youtubeLiveVerifier(videoId) {
      assert.equal(videoId, connection.videoId);
      return { status: "live" };
    },
  }).listen(0, "127.0.0.1");
  await once(testServer, "listening");
  const testOrigin = `http://127.0.0.1:${testServer.address().port}`;

  try {
    const developerLogin = await login(
      environment.DEV_ADMIN_USERNAME,
      testPassword,
      testOrigin,
    );
    const { token } = await developerLogin.json();
    const healthResponse = await fetch(
      `${testOrigin}/api/dev-admin/system/health`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(healthResponse.status, 200);
    const health = await healthResponse.json();
    assert.equal(health.youtube.status, "url-connected");
    assert.equal(health.youtube.broadcastStatus, "live");
  } finally {
    await closeServer(testServer);
  }
});

test.after(async () => {
  await new Promise((resolvePromise, rejectPromise) => {
    server.close((error) => {
      if (error) {
        rejectPromise(error);
      } else {
        resolvePromise();
      }
    });
  });
  await rm(temporaryDirectory, { recursive: true, force: true });
});

async function registerCustomer(apiOrigin, tiktokName) {
  const response = await fetch(`${apiOrigin}/api/customer/identity`, {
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

async function login(username, password, apiOrigin = origin) {
  return fetch(`${apiOrigin}/api/dev-admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
}

async function updateYouTubeConnection(
  token,
  videoId,
  apiOrigin = origin,
  expectedConnection = null,
) {
  return fetch(`${apiOrigin}/api/live-room/youtube`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ videoId, expectedConnection }),
  });
}

async function readSseEvent(reader) {
  const state = getSseReaderState(reader);
  let timeout;
  try {
    return await Promise.race([
      readNextSseEvent(reader, state),
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Timed out waiting for an SSE event.")),
          2_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

const sseReaderStates = new WeakMap();

function getSseReaderState(reader) {
  let state = sseReaderStates.get(reader);
  if (!state) {
    state = { decoder: new TextDecoder(), buffer: "" };
    sseReaderStates.set(reader, state);
  }
  return state;
}

async function readNextSseEvent(reader, state) {
  while (true) {
    const separatorIndex = state.buffer.indexOf("\n\n");
    if (separatorIndex !== -1) {
      const event = state.buffer.slice(0, separatorIndex);
      state.buffer = state.buffer.slice(separatorIndex + 2);
      const data = event.split("\n").find((line) => line.startsWith("data: "));
      if (data) {
        return JSON.parse(data.slice("data: ".length));
      }
      continue;
    }

    const { done, value } = await reader.read();
    assert.equal(done, false, "The SSE connection ended before an event arrived.");
    state.buffer += state.decoder.decode(value, { stream: true });
  }
}

async function closeServer(testServer) {
  await new Promise((resolvePromise, rejectPromise) => {
    testServer.close((error) => {
      if (error) {
        rejectPromise(error);
      } else {
        resolvePromise();
      }
    });
  });
}
