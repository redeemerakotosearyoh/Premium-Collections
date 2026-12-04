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
import { createApp } from "../src/server.js";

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
      startPushDeliveryWorker: false,
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;

    const started = await liveRoomStore.setLiveSession(
      true,
      "business-owner",
      "abcdefghijk",
    );
    const firstSessionId = started.session.sessionId;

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

    const firstTabId = randomUUID();
    const secondTabId = randomUUID();
    const otherCustomerTabId = randomUUID();

    await sendHeartbeat(origin, firstCustomer.cookie, firstSessionId, firstTabId);
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);
    const firstJoinSnapshot = await getOperationsSnapshot(origin, ownerToken);
    assert.deepEqual(
      firstJoinSnapshot.activityEvents
        .filter((event) => event.type === "join")
        .map(({ displayName }) => displayName),
      ["@SameName"],
    );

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
    assert.equal(ownerSnapshot.viewerCount, 2);
    assert.equal(developerSnapshot.viewerCount, 2);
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
        body: JSON.stringify({ requestId }),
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

    await sendLeave(origin, firstCustomer.cookie, firstSessionId, firstTabId);
    assert.equal((await getOperationsSnapshot(origin, ownerToken)).viewerCount, 2);
    await sendLeave(origin, firstCustomer.cookie, firstSessionId, secondTabId);
    await Promise.all([
      readSseEvent(ownerStream),
      readSseEvent(developerStream),
    ]);
    assert.equal((await getOperationsSnapshot(origin, developerToken)).viewerCount, 1);

    const additionalCustomers = await Promise.all(
      Array.from({ length: 49 }, (_, index) =>
        registerCustomer(origin, `@Capacity${index + 1}`),
      ),
    );
    const capacityClientIds = additionalCustomers.map(() => randomUUID());
    await Promise.all(
      additionalCustomers.map((customer, index) =>
        sendHeartbeat(
          origin,
          customer.cookie,
          firstSessionId,
          capacityClientIds[index],
        ),
      ),
    );

    const ownerCapacitySnapshot = await getOperationsSnapshot(origin, ownerToken);
    const developerCapacitySnapshot = await getOperationsSnapshot(
      origin,
      developerToken,
    );
    assert.equal(ownerCapacitySnapshot.viewerCount, 50);
    assert.equal(developerCapacitySnapshot.viewerCount, 50);
    assert.equal(ownerCapacitySnapshot.viewers.length, 50);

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

    await operationsStore.createReaction({
      sessionId: firstSessionId,
      customerId: firstCustomer.customer.id,
      authorName: "@SameName",
      actorRole: "customer",
      emoji: "❤️",
    });
    assert.equal(
      (await getOperationsSnapshot(origin, ownerToken)).likeCount,
      3,
    );

    await liveRoomStore.setLiveSession(false, "business-owner", "abcdefghijk");
    assert.equal(
      (await getOperationsSnapshot(origin, ownerToken)).viewerCount,
      0,
    );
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

async function sendHeartbeat(origin, cookie, sessionId, clientId) {
  const response = await fetch(`${origin}/api/live-room/viewer/heartbeat`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sessionId, clientId }),
  });
  assert.equal(response.status, 200);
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

async function getOperationsSnapshot(origin, token) {
  const response = await fetch(`${origin}/api/live-room/operations`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  return response.json();
}
