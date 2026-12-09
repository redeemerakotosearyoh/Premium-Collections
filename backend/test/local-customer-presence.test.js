import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import bcrypt from "bcryptjs";
import { LocalCustomerIdentityStore } from "../src/localCustomerIdentityStore.js";
import { LiveRoomStore } from "../src/liveRoomStore.js";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";
import {
  createApp,
  createViewerPresenceExpiryScheduler,
} from "../src/server.js";

test("viewer presence expiry refreshes after the last heartbeat and cancels on cleanup", () => {
  let now = 0;
  const timers = [];
  const expired = [];
  const scheduler = createViewerPresenceExpiryScheduler(
    (sessionId, customerId) => expired.push([sessionId, customerId]),
    {
      now: () => now,
      setTimeoutImpl: (callback, delay) => {
        const timer = {
          callback,
          delay,
          dueAt: now + delay,
          unref() {},
        };
        timers.push(timer);
        return timer;
      },
      clearTimeoutImpl: (timer) => {
        timer.cancelled = true;
      },
    },
  );
  const sessionId = randomUUID();
  const customerId = randomUUID();

  scheduler.refresh(sessionId, customerId);
  assert.equal(timers[0].delay, 45_000);
  now = 15_000;
  scheduler.refresh(sessionId, customerId);
  assert.equal(timers.length, 1, "heartbeats reuse one expiry timer");

  now = 45_000;
  timers[0].callback();
  assert.deepEqual(expired, []);
  assert.equal(timers[1].dueAt, 60_000);
  now = 60_000;
  timers[1].callback();
  assert.deepEqual(expired, [[sessionId, customerId]]);

  scheduler.refresh(sessionId, customerId);
  const cleanupTimer = timers[2];
  scheduler.clearSession(sessionId);
  assert.equal(cleanupTimer.cancelled, true);
  now += 45_000;
  cleanupTimer.callback();
  assert.equal(expired.length, 1);
});

test("development customer identities drive live presence and dashboard updates", async () => {
  const directory = await mkdtemp(join(tmpdir(), "live-customer-presence-"));
  const ownerPassword = randomBytes(32).toString("base64url");
  const developerPassword = randomBytes(32).toString("base64url");
  const environment = {
    NODE_ENV: "development",
    DEV_AUTH_USERNAME: "test-owner",
    DEV_AUTH_PASSWORD_HASH: await bcrypt.hash(ownerPassword, 12),
    DEV_SESSION_SECRET: randomBytes(32).toString("base64url"),
    DEV_ADMIN_USERNAME: "test-developer",
    DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(developerPassword, 12),
    LIVE_ROOM_CONFIG_FILE: resolve(directory, "live-room.json"),
    LIVE_OPERATIONS_FILE: resolve(directory, "live-operations.json"),
    LOCAL_CUSTOMER_IDENTITIES_FILE: resolve(directory, "customer-identities.json"),
  };
  const liveRoomStore = new LiveRoomStore(environment.LIVE_ROOM_CONFIG_FILE);
  const operationsStore = new SharedLiveOperationsStore({
    filePath: environment.LIVE_OPERATIONS_FILE,
  });
  let server;
  const eventReaders = [];

  try {
    const app = createApp({
      env: environment,
      liveRoomStore,
      sharedLiveOperationsStore: operationsStore,
      youtubeLiveVerifier: async () => ({ status: "live" }),
      startPushDeliveryWorker: false,
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;

    const firstCustomer = await registerCustomer(origin, "@SameName");
    const secondCustomer = await registerCustomer(origin, "@SameName");
    assert.notEqual(firstCustomer.customer.id, secondCustomer.customer.id);

    const persistedIdentityFile = JSON.parse(
      await readFile(environment.LOCAL_CUSTOMER_IDENTITIES_FILE, "utf8"),
    );
    assert.equal(persistedIdentityFile.customers.length, 2);
    assert.equal(
      JSON.stringify(persistedIdentityFile).includes(firstCustomer.credential),
      false,
    );
    const restoredCustomer = await new LocalCustomerIdentityStore(
      environment.LOCAL_CUSTOMER_IDENTITIES_FILE,
    ).findByCredential(firstCustomer.credential);
    assert.ok(restoredCustomer);
    assert.equal(restoredCustomer.id, firstCustomer.customer.id);

    const ownerToken = await login(
      origin,
      "/api/dev-auth/login",
      environment.DEV_AUTH_USERNAME,
      ownerPassword,
    );
    const connectionResponse = await fetch(`${origin}/api/live/youtube`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        videoId: "abcdefghijk",
        expectedConnection: null,
      }),
    });
    assert.equal(connectionResponse.status, 200);
    const connectedPayload = await connectionResponse.json();
    const sessionStateResponse = await fetch(
      `${origin}/api/live-room/session`,
    );
    const sessionState = await sessionStateResponse.json();

    const playerInstanceId = randomUUID();
    const readinessResponse = await fetch(
      `${origin}/api/live/youtube/player-readiness`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          videoId: "abcdefghijk",
          connectionGeneration:
            connectedPayload.connection.connectionGeneration,
          readinessEpoch: sessionState.session.readinessEpoch,
          playerInstanceId,
          sequence: 1,
          status: "playing",
        }),
      },
    );
    assert.equal(readinessResponse.status, 200);

    const startResponse = await fetch(`${origin}/api/live-room/session/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(startResponse.status, 200);
    const firstSessionId = (await startResponse.json()).session.sessionId;

    const developerToken = await login(
      origin,
      "/api/dev-admin/login",
      environment.DEV_ADMIN_USERNAME,
      developerPassword,
    );

    const ownerStream = await openOperationsStream(origin);
    const developerStream = await openOperationsStream(origin);
    eventReaders.push(ownerStream, developerStream);
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);

    const unauthorizedHeartbeat = await fetch(
      `${origin}/api/live-room/viewer/heartbeat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: firstSessionId,
          clientId: randomUUID(),
          customerId: firstCustomer.customer.id,
          viewerCount: 999,
        }),
      },
    );
    assert.equal(unauthorizedHeartbeat.status, 401);
    const unauthorizedDashboardHeartbeat = await fetch(
      `${origin}/api/live-room/dashboard-viewer/heartbeat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: firstSessionId,
          clientId: randomUUID(),
        }),
      },
    );
    assert.equal(unauthorizedDashboardHeartbeat.status, 401);
    const ownerHeartbeat = await fetch(
      `${origin}/api/live-room/viewer/heartbeat`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionId: firstSessionId,
          clientId: randomUUID(),
        }),
      },
    );
    assert.equal(ownerHeartbeat.status, 401);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 0);

    const originalHeartbeatViewer =
      operationsStore.heartbeatViewer.bind(operationsStore);
    operationsStore.heartbeatViewer = async () => {
      throw new Error("test presence-store failure");
    };
    const failedHeartbeat = await fetch(
      `${origin}/api/live-room/viewer/heartbeat`,
      {
        method: "POST",
        headers: {
          Cookie: firstCustomer.cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionId: firstSessionId,
          clientId: randomUUID(),
        }),
      },
    );
    operationsStore.heartbeatViewer = originalHeartbeatViewer;
    assert.equal(failedHeartbeat.status, 500);
    assert.deepEqual(await failedHeartbeat.json(), {
      error: "The backend request could not be completed.",
    });
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 0);
    const activeSessionAfterCountFailure = await fetch(
      `${origin}/api/live-room/session`,
    );
    assert.equal(activeSessionAfterCountFailure.status, 200);
    assert.equal(
      (await activeSessionAfterCountFailure.json()).session.status,
      "live",
    );

    const firstTabId = randomUUID();
    const secondTabId = randomUUID();
    const otherCustomerTabId = randomUUID();

    await sendHeartbeat(
      origin,
      firstCustomer.cookie,
      firstSessionId,
      firstTabId,
      {
        customerId: secondCustomer.customer.id,
        viewerCount: 999,
      },
    );
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);
    const firstJoinSnapshot = await getOperationsSnapshot(origin, ownerToken);
    assert.equal(firstJoinSnapshot.viewerCount, 1);
    const localOperationsAfterJoin = JSON.parse(
      await readFile(environment.LIVE_OPERATIONS_FILE, "utf8"),
    );
    assert.equal("viewerPresence" in localOperationsAfterJoin, false);
    assert.deepEqual(
      firstJoinSnapshot.activityEvents
        .filter((event) => event.type === "join")
        .map(({ displayName }) => displayName),
      ["@SameName"],
    );
    await sendHeartbeat(origin, firstCustomer.cookie, firstSessionId, firstTabId);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 1);

    await sendHeartbeat(origin, firstCustomer.cookie, firstSessionId, secondTabId);
    await sendHeartbeat(
      origin,
      secondCustomer.cookie,
      firstSessionId,
      otherCustomerTabId,
    );
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);

    const ownerSnapshot = await getOperationsSnapshot(origin, ownerToken);
    const developerSnapshot = await getOperationsSnapshot(origin, developerToken);
    const customerSnapshotResponse = await fetch(
      `${origin}/api/live-room/operations`,
      { headers: { Cookie: firstCustomer.cookie } },
    );
    assert.equal(customerSnapshotResponse.status, 200);
    const customerSnapshot = await customerSnapshotResponse.json();
    assert.equal(ownerSnapshot.viewerCount, 2);
    assert.equal(developerSnapshot.viewerCount, 2);
    assert.equal(customerSnapshot.viewerCount, 2);
    assert.equal(ownerSnapshot.viewers.length, 2);
    assert.deepEqual(
      ownerSnapshot.viewers.map(({ displayName }) => displayName).sort(),
      ["@SameName", "@SameName"],
    );
    assert.equal(
      ownerSnapshot.activityEvents.filter((event) => event.type === "join").length,
      2,
      "a second tab for the same customer must not emit another join",
    );
    assert.deepEqual(
      developerSnapshot.activityEvents
        .filter((event) => event.type === "join")
        .map(({ displayName }) => displayName),
      ["@SameName", "@SameName"],
    );

    for (let index = 0; index < 3; index += 1) {
      const requestId = randomUUID();
      const response = await fetch(`${origin}/api/live-room/likes`, {
        method: "POST",
        headers: {
          Cookie: firstCustomer.cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sessionId: firstSessionId, requestId }),
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).likeCount, index + 1);
      await Promise.all([
        readSseEvent(ownerStream),
        readSseEvent(developerStream),
      ]);
    }

    const ownerLikeSnapshot = await getOperationsSnapshot(origin, ownerToken);
    const developerLikeSnapshot = await getOperationsSnapshot(
      origin,
      developerToken,
    );
    const viewerLikeResponse = await fetch(
      `${origin}/api/live-room/operations`,
      { headers: { Cookie: firstCustomer.cookie } },
    );
    assert.equal(viewerLikeResponse.status, 200);
    const viewerLikeSnapshot = await viewerLikeResponse.json();
    assert.equal(ownerLikeSnapshot.likeCount, 3);
    assert.equal(developerLikeSnapshot.likeCount, 3);
    assert.equal(viewerLikeSnapshot.likeCount, 3);
    assert.deepEqual(
      ownerLikeSnapshot.activityEvents
        .filter((event) => event.type === "like")
        .map(({ displayName }) => displayName),
      ["@SameName", "@SameName", "@SameName"],
    );
    const persistedOperations = JSON.parse(
      await readFile(environment.LIVE_OPERATIONS_FILE, "utf8"),
    );
    assert.equal(persistedOperations.reactions.length, 0);
    assert.equal("viewerPresence" in persistedOperations, false);
    assert.equal("viewerLikeScores" in persistedOperations, false);
    assert.equal("viewerLikeBatches" in persistedOperations, false);

    await sendLeave(origin, firstCustomer.cookie, firstSessionId, firstTabId);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 2);
    await sendLeave(origin, firstCustomer.cookie, firstSessionId, secondTabId);
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);
    assert.equal((await getOperationsSnapshot(origin, developerToken)).viewerCount, 1);
    await sendHeartbeat(origin, firstCustomer.cookie, firstSessionId, firstTabId);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 2);
    await sendLeave(origin, firstCustomer.cookie, firstSessionId, firstTabId);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 1);

    const additionalCustomers = await Promise.all(
      Array.from({ length: 199 }, (_, index) =>
        registerCustomer(origin, `@Capacity${index + 1}`),
      ),
    );
    const capacityClientIds = additionalCustomers.map(() => randomUUID());
    let capacityOffset = 0;
    for (const batchSize of [2, 7, 15, 25, 50, 100]) {
      const batch = additionalCustomers.slice(
        capacityOffset,
        capacityOffset + batchSize,
      );
      await Promise.all(
        batch.map((customer, index) =>
          sendHeartbeat(
            origin,
            customer.cookie,
            firstSessionId,
            capacityClientIds[capacityOffset + index],
          ),
        ),
      );
      capacityOffset += batchSize;
      const expectedCount = capacityOffset + 1;
      const ownerCapacitySnapshot = await getOperationsSnapshot(
        origin,
        ownerToken,
      );
      const developerCapacitySnapshot = await getOperationsSnapshot(
        origin,
        developerToken,
      );
      assert.equal(ownerCapacitySnapshot.viewerCount, expectedCount);
      assert.equal(developerCapacitySnapshot.viewerCount, expectedCount);
      assert.equal(ownerCapacitySnapshot.viewers.length, expectedCount);
    }
    assert.equal(capacityOffset, additionalCustomers.length);
    const ownerSnapshotForRanking = await getOperationsSnapshot(
      origin,
      ownerToken,
    );
    assert.deepEqual(
      ownerSnapshotForRanking.viewers
        .map(({ displayName }) => displayName)
        .sort(),
      [
        "@SameName",
        ...Array.from({ length: 199 }, (_, index) => `@Capacity${index + 1}`),
      ].sort(),
    );

    const allCustomerCookies = [
      secondCustomer.cookie,
      ...additionalCustomers.map(({ cookie }) => cookie),
    ];
    const allCustomerClientIds = [
      otherCustomerTabId,
      ...capacityClientIds,
    ];
    const repeatedHeartbeatStartedAt = performance.now();
    const repeatedHeartbeats = await Promise.all(
      allCustomerCookies.map((cookie, index) =>
        sendHeartbeat(
          origin,
          cookie,
          firstSessionId,
          allCustomerClientIds[index],
        ),
      ),
    );
    const repeatedHeartbeatDurationMs =
      performance.now() - repeatedHeartbeatStartedAt;
    assert.equal(repeatedHeartbeats.length, 200);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 200);
    const reconnectedStream = await openOperationsStream(origin);
    await readSseEvent(reconnectedStream);
    const reconnectedViewerSnapshot = await fetch(
      `${origin}/api/live-room/operations`,
      { headers: { Cookie: secondCustomer.cookie } },
    );
    assert.equal(reconnectedViewerSnapshot.status, 200);
    assert.equal((await reconnectedViewerSnapshot.json()).viewerCount, 200);
    await reconnectedStream.cancel();
    const leaderboardLikeResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${origin}/api/live-room/likes`, {
          method: "POST",
          headers: {
            Cookie: additionalCustomers[0].cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sessionId: firstSessionId,
            requestId: randomUUID(),
          }),
        }),
      ),
    );
    assert.deepEqual(
      leaderboardLikeResponses.map(({ status }) => status),
      [200, 200, 200, 200, 200],
    );
    const rankedOwnerSnapshot = await getOperationsSnapshot(origin, ownerToken);
    const rankedDeveloperSnapshot = await getOperationsSnapshot(
      origin,
      developerToken,
    );
    assert.equal(rankedOwnerSnapshot.viewerCount, 200);
    assert.equal(rankedOwnerSnapshot.likeCount, 8);
    assert.equal(rankedOwnerSnapshot.viewers[0].displayName, "@Capacity1");
    assert.equal(rankedOwnerSnapshot.viewers[0].likeCount, 5);
    assert.deepEqual(
      rankedDeveloperSnapshot.viewers.map(({ displayName, likeCount }) => [
        displayName,
        likeCount,
      ]),
      rankedOwnerSnapshot.viewers.map(({ displayName, likeCount }) => [
        displayName,
        likeCount,
      ]),
    );
    console.info(
      `Presence load: 200 concurrent heartbeats completed in ${repeatedHeartbeatDurationMs.toFixed(1)} ms (local test process).`,
    );

    await Promise.all(
      additionalCustomers.map((customer, index) =>
        sendLeave(
          origin,
          customer.cookie,
          firstSessionId,
          capacityClientIds[index],
        ),
      ),
    );
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 1);

    const ownerDashboardClientIds = [randomUUID(), randomUUID()];
    const ownerDashboardHeartbeat = await sendDashboardHeartbeat(
      origin,
      ownerToken,
      firstSessionId,
      ownerDashboardClientIds[0],
    );
    assert.deepEqual(ownerDashboardHeartbeat, { changed: true });
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);
    assert.deepEqual(
      await sendDashboardHeartbeat(
        origin,
        ownerToken,
        firstSessionId,
        ownerDashboardClientIds[1],
      ),
      { changed: false },
      "the Owner is counted once across dashboard tabs",
    );
    const developerDashboardClientId = randomUUID();
    assert.deepEqual(
      await sendDashboardHeartbeat(
        origin,
        developerToken,
        firstSessionId,
        developerDashboardClientId,
      ),
      { changed: true },
    );
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);

    const ownerWithStaffSnapshot = await getOperationsSnapshot(
      origin,
      ownerToken,
    );
    const developerWithStaffSnapshot = await getOperationsSnapshot(
      origin,
      developerToken,
    );
    const customerWithStaffResponse = await fetch(
      `${origin}/api/live-room/operations`,
      { headers: { Cookie: firstCustomer.cookie } },
    );
    assert.equal(customerWithStaffResponse.status, 200);
    const customerWithStaffSnapshot = await customerWithStaffResponse.json();
    assert.equal(ownerWithStaffSnapshot.viewerCount, 2);
    assert.equal(developerWithStaffSnapshot.viewerCount, 2);
    assert.equal(customerWithStaffSnapshot.viewerCount, 2);
    assert.deepEqual(
      ownerWithStaffSnapshot.viewers.map(({ actorRole }) => actorRole).sort(),
      ["business-owner", "customer", "developer"],
    );
    assert.equal(
      developerWithStaffSnapshot.viewers.some(
        ({ actorRole }) => actorRole === "developer",
      ),
      true,
    );
    assert.equal(
      customerWithStaffSnapshot.viewers.some(
        ({ actorRole }) => actorRole === "developer",
      ),
      false,
      "developer presence is private to authenticated dashboards",
    );

    await sendDashboardLeave(
      origin,
      ownerToken,
      firstSessionId,
      ownerDashboardClientIds[0],
    );
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 2);
    await sendDashboardLeave(
      origin,
      ownerToken,
      firstSessionId,
      ownerDashboardClientIds[1],
    );
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 1);

    await sendDashboardLeave(
      origin,
      developerToken,
      firstSessionId,
      developerDashboardClientId,
    );
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 1);
    const persistedAfterDashboardLeave = JSON.parse(
      await readFile(environment.LIVE_OPERATIONS_FILE, "utf8"),
    );
    assert.equal("dashboardViewerPresence" in persistedAfterDashboardLeave, false);

    await operationsStore.createReaction({
      sessionId: firstSessionId,
      customerId: firstCustomer.customer.id,
      authorName: "@SameName",
      actorRole: "customer",
      emoji: "❤️",
    });
    assert.equal(
      (await getOperationsSnapshot(origin, ownerToken)).likeCount,
      8,
    );

    await liveRoomStore.setLiveSession(false, "business-owner", "abcdefghijk");
    assert.equal(
      (await getOperationsSnapshot(origin, ownerToken)).viewerCount,
      0,
    );
    const restartedConnection = await liveRoomStore.getYouTubeConnection();
    await liveRoomStore.reportYouTubeReadiness({
      videoId: "abcdefghijk",
      connectionGeneration:
        restartedConnection?.connectionGeneration ?? 1,
      readinessEpoch: (await liveRoomStore.getLiveSession()).readinessEpoch,
      reporterIdentity: "test-owner",
      playerInstanceId: randomUUID(),
      sequence: 1,
      status: "playing",
    });
    const nextSession = await liveRoomStore.setLiveSession(
      true,
      "business-owner",
      "abcdefghijk",
    );
    const nextSnapshot = await getOperationsSnapshot(origin, ownerToken);
    assert.notEqual(nextSession.session.sessionId, firstSessionId);
    assert.equal(nextSnapshot.viewerCount, 0);
    assert.equal(nextSnapshot.likeCount, 0);
  } finally {
    await Promise.all(
      eventReaders.map(async (reader) => {
        await reader.cancel();
      }),
    );
    if (server) {
      await new Promise((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) {
            rejectClose(error);
          } else {
            resolveClose();
          }
        });
      });
    }
    await rm(directory, { recursive: true, force: true });
  }
});

async function registerCustomer(origin, tiktokName) {
  const response = await fetch(`${origin}/api/customer/identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tiktokName }),
  });
  assert.equal(response.status, 201);
  const payload = await response.json();
  const cookie = response.headers.get("set-cookie").split(";")[0];
  return {
    customer: payload.customer,
    credential: cookie.slice("daavis_live_customer_device=".length),
    cookie,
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

async function openOperationsStream(origin) {
  const response = await fetch(`${origin}/api/live-room/operations/events`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  return response.body.getReader();
}

async function readSseEvent(reader) {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      throw new Error("The shared operations event stream closed unexpectedly.");
    }
    buffer += decoder.decode(value, { stream: true });
    const end = buffer.indexOf("\n\n");
    if (end < 0) {
      continue;
    }
    const event = buffer.slice(0, end);
    buffer = buffer.slice(end + 2);
    const dataLine = event.split("\n").find((line) => line.startsWith("data: "));
    if (dataLine) {
      return JSON.parse(dataLine.slice("data: ".length));
    }
  }
}

async function sendHeartbeat(
  origin,
  cookie,
  sessionId,
  clientId,
  additionalFields = {},
) {
  const response = await fetch(`${origin}/api/live-room/viewer/heartbeat`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sessionId, clientId, ...additionalFields }),
  });
  if (response.status !== 200) {
    const body = await response.text();
    throw new Error(
      `Viewer heartbeat returned ${response.status}: ${body}`,
    );
  }
  return response.json();
}

async function sendLeave(origin, cookie, sessionId, clientId) {
  const response = await fetch(`${origin}/api/live-room/viewer/leave`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sessionId, clientId }),
  });
  assert.equal(response.status, 204);
}

async function sendDashboardHeartbeat(origin, token, sessionId, clientId) {
  const response = await fetch(
    `${origin}/api/live-room/dashboard-viewer/heartbeat`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sessionId, clientId }),
    },
  );
  const body = await response.text();
  assert.equal(response.status, 200, body);
  return JSON.parse(body);
}

async function sendDashboardLeave(origin, token, sessionId, clientId) {
  const response = await fetch(
    `${origin}/api/live-room/dashboard-viewer/leave`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sessionId, clientId }),
    },
  );
  assert.equal(response.status, 204);
}

async function getOperationsSnapshot(origin, token) {
  const response = await fetch(`${origin}/api/live-room/operations`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  return response.json();
}
