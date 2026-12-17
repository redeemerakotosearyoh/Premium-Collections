import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import bcrypt from "bcryptjs";
import { createApp, startServer } from "../src/server.js";
import { LocalCustomerIdentityStore } from "../src/localCustomerIdentityStore.js";
import { LiveRoomStore } from "../src/liveRoomStore.js";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";

const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "daavis-live-concurrent-entry-"),
);
const liveRoomStore = new LiveRoomStore(join(temporaryDirectory, "live-room.json"));
const operationsStore = new SharedLiveOperationsStore({
  filePath: join(temporaryDirectory, "operations.json"),
});
const customerIdentityStore = new LocalCustomerIdentityStore(
  join(temporaryDirectory, "customer-identities.json"),
);
const ownerPassword = randomBytes(32).toString("base64url");
const developerPassword = randomBytes(32).toString("base64url");
const app = createApp({
  env: {
    NODE_ENV: "test",
    LOCAL_ONLY: "1",
    DEV_AUTH_USERNAME: "concurrent-owner",
    DEV_AUTH_PASSWORD_HASH: await bcrypt.hash(ownerPassword, 12),
    DEV_SESSION_SECRET: randomBytes(32).toString("base64url"),
    DEV_ADMIN_USERNAME: "concurrent-developer",
    DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(developerPassword, 12),
  },
  liveRoomStore,
  customerIdentityStore,
  sharedLiveOperationsStore: operationsStore,
  startPushDeliveryWorker: false,
});
const server = startServer({
  env: { NODE_ENV: "test", LOCAL_ONLY: "1", PORT: "0" },
  app,
});
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
let sharedOwnerToken = null;

test("45 independent viewers discover, join, interact, leave, rejoin, and observe session end", { timeout: 90_000 }, async () => {
  const videoId = "dQw4w9WgXcQ";
  const viewerCount = 45;
  const requestCounts = {};
  const requestLatencies = {};
  const eventClients = [];
  const startedAt = performance.now();
  const measure = async (label, operation) => {
    requestCounts[label] = (requestCounts[label] ?? 0) + 1;
    const requestStartedAt = performance.now();
    try {
      return await operation();
    } finally {
      requestLatencies[label] ??= [];
      requestLatencies[label].push(performance.now() - requestStartedAt);
    }
  };
  const readJson = async (label, url, init = {}) => {
    const response = await measure(label, () =>
      fetch(url, {
        ...init,
        signal: AbortSignal.timeout(10_000),
      }),
    );
    return { response, body: await response.json() };
  };

  try {
  await liveRoomStore.setYouTubeConnection(
    videoId,
    "business-owner",
    "concurrent-owner",
    "live",
  );
  const connection = await liveRoomStore.getYouTubeConnection();
  assert.ok(connection);
  const currentSession = await liveRoomStore.getLiveSession();
  await liveRoomStore.reportYouTubeReadiness({
    videoId,
    connectionGeneration: connection.connectionGeneration,
    readinessEpoch: currentSession.readinessEpoch,
    reporterIdentity: "concurrent-owner",
    playerInstanceId: randomUUID(),
    sequence: 1,
    status: "playing",
  });
  const started = await liveRoomStore.setLiveSession(
    true,
    "business-owner",
    videoId,
    "concurrent-owner",
    connection.connectionGeneration,
  );
  const ownerLogin = await readJson("ownerLogin", `${origin}/api/dev-auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "concurrent-owner",
      password: ownerPassword,
    }),
  });
  assert.equal(ownerLogin.response.status, 200);
  const ownerToken = ownerLogin.body.token;
  sharedOwnerToken = ownerToken;

  const viewers = await Promise.all(
    Array.from({ length: viewerCount }, async (_, index) => {
      const { response, body } = await readJson(
        "identityRegistration",
        `${origin}/api/customer/identity`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tiktokName: `@loadviewer${index + 1}` }),
        },
      );
      assert.equal(response.status, 201);
      return {
        customer: body.customer,
        cookie: response.headers.get("set-cookie").split(";")[0],
        clientId: randomUUID(),
      };
    }),
  );
  assert.equal(new Set(viewers.map(({ customer }) => customer.id)).size, viewerCount);

  const discoveryResults = await Promise.all(
    viewers.map(async ({ cookie }) => {
      const [session, youtube, operations] = await Promise.all([
        readJson("sessionDiscovery", `${origin}/api/live-room/session`, {
          headers: { Cookie: cookie },
        }),
        readJson("youtubeConnectionRead", `${origin}/api/live/youtube`, {
          headers: { Cookie: cookie },
        }),
        readJson("operationsRead", `${origin}/api/live-room/operations`, {
          headers: { Cookie: cookie },
        }),
      ]);
      assert.equal(session.response.status, 200);
      assert.equal(youtube.response.status, 200);
      assert.equal(operations.response.status, 200);
      return {
        sessionId: session.body.session.sessionId,
        videoId: youtube.body.connection.videoId,
      };
    }),
  );
  assert.ok(
    discoveryResults.every(
      ({ sessionId, videoId: discoveredVideoId }) =>
        sessionId === started.session.sessionId &&
        discoveredVideoId === videoId,
    ),
  );

  const openSessionEvents = (cookie) =>
    measure(
      "sessionEventStream",
      () =>
        new Promise((resolve, reject) => {
          const request = httpRequest(
            new URL("/api/live-room/session/events", origin),
            {
              headers: {
                Accept: "text/event-stream",
                Cookie: cookie,
              },
            },
            (response) => {
              if (response.statusCode !== 200) {
                response.resume();
                reject(
                  new Error(
                    `Viewer event stream returned ${response.statusCode}.`,
                  ),
                );
                return;
              }
              resolve({
                response,
                next: createSseEventReader(response),
              });
            },
          );
          request.setTimeout(10_000, () =>
            request.destroy(new Error("Viewer event stream timed out.")),
          );
          request.on("error", reject);
          request.end();
        }),
    );
  const eventConnections = await Promise.all(
    viewers.map(({ cookie }) => openSessionEvents(cookie)),
  );
  eventClients.push(...eventConnections);
  const initialEvents = await Promise.all(
    eventConnections.map(({ next }) => next()),
  );
  assert.ok(
    initialEvents.every(
      ({ session }) =>
        session.status === "live" &&
        session.sessionId === started.session.sessionId,
    ),
  );

  const initialHeartbeats = await Promise.all(
    viewers.map(({ cookie, clientId }) =>
      readJson("viewerHeartbeat", `${origin}/api/live-room/viewer/heartbeat`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionId: started.session.sessionId,
          clientId,
        }),
      }),
    ),
  );
  assert.ok(initialHeartbeats.every(({ response }) => response.status === 200));

  const [comments, likes] = await Promise.all([
    Promise.all(
      viewers.map(({ cookie }, index) =>
        readJson("customerComment", `${origin}/api/live-room/messages`, {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            requestId: randomUUID(),
            message: `Independent viewer ${index + 1} is here.`,
          }),
        }),
      ),
    ),
    Promise.all(
      viewers.map(({ cookie }) =>
        readJson("customerLike", `${origin}/api/live-room/likes`, {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            requestId: randomUUID(),
            sessionId: started.session.sessionId,
          }),
        }),
      ),
    ),
  ]);
  assert.ok(comments.every(({ response }) => response.status === 201));
  assert.ok(likes.every(({ response }) => response.status === 200));

  const readOperations = async (label) => {
    const { response, body } = await readJson(
      label,
      `${origin}/api/live-room/operations`,
    );
    assert.equal(response.status, 200);
    return body;
  };
  const joinedSnapshot = await readOperations("operationsSnapshot");
  assert.equal(joinedSnapshot.viewerCount, viewerCount);
  assert.equal(joinedSnapshot.messages.length, viewerCount);

  const leavingViewers = viewers.slice(0, 5);
  const leaves = await Promise.all(
    leavingViewers.map(({ cookie, clientId }) =>
      measure("viewerLeave", () =>
        fetch(`${origin}/api/live-room/viewer/leave`, {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sessionId: started.session.sessionId,
            clientId,
          }),
          signal: AbortSignal.timeout(10_000),
        }),
      ),
    ),
  );
  assert.ok(leaves.every((response) => response.status === 204));
  assert.equal((await readOperations("operationsSnapshot")).viewerCount, 40);

  const rejoinResponses = await Promise.all(
    leavingViewers.map(async (viewer) => {
      viewer.clientId = randomUUID();
      return readJson(
        "viewerRejoin",
        `${origin}/api/live-room/viewer/heartbeat`,
        {
          method: "POST",
          headers: {
            Cookie: viewer.cookie,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sessionId: started.session.sessionId,
            clientId: viewer.clientId,
          }),
        },
      );
    }),
  );
  assert.ok(rejoinResponses.every(({ response }) => response.status === 200));
  assert.equal((await readOperations("operationsSnapshot")).viewerCount, viewerCount);

  const reentrySessions = await Promise.all(
    viewers.map(({ cookie }) =>
      readJson("sessionReentry", `${origin}/api/live-room/session`, {
        headers: { Cookie: cookie },
      }),
    ),
  );
  assert.ok(
    reentrySessions.every(
      ({ response, body }) =>
        response.status === 200 &&
        body.session.status === "live" &&
        body.session.sessionId === started.session.sessionId,
    ),
  );

  const endStartedAt = performance.now();
  const endResponse = await measure("ownerSessionEnd", () =>
    fetch(`${origin}/api/live-room/session/end`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sharedOwnerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sessionId: started.session.sessionId }),
      signal: AbortSignal.timeout(10_000),
    }),
  );
  assert.equal(endResponse.status, 200, await endResponse.text());
  const endEvents = await Promise.all(
    eventConnections.map(async ({ next }) => {
      const event = await next();
      return {
        event,
        latencyMs: performance.now() - endStartedAt,
      };
    }),
  );
  assert.ok(
    endEvents.every(
      ({ event }) =>
        event.session.status === "offline" &&
        event.session.sessionId === started.session.sessionId,
    ),
  );
  requestLatencies.sessionEndEventDelivery = endEvents.map(
    ({ latencyMs }) => latencyMs,
  );

  const staleHeartbeat = await readJson(
    "heartbeatAfterSessionEnd",
    `${origin}/api/live-room/viewer/heartbeat`,
    {
      method: "POST",
      headers: {
        Cookie: viewers[0].cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sessionId: started.session.sessionId,
        clientId: viewers[0].clientId,
      }),
    },
  );
  assert.equal(staleHeartbeat.response.status, 409);
  const offlineSession = await readJson(
    "offlineSessionRead",
    `${origin}/api/live-room/session`,
  );
  assert.equal(offlineSession.response.status, 200);
  assert.equal(offlineSession.body.session.status, "offline");

  const totalRequests = Object.values(requestCounts).reduce(
    (total, count) => total + count,
    0,
  );
  const percentile = (values, target) => {
    const sorted = [...values].sort((left, right) => left - right);
    return Number(sorted[Math.ceil(sorted.length * target) - 1].toFixed(1));
  };
  const latencyPercentilesMs = Object.fromEntries(
    Object.entries(requestLatencies).map(([label, values]) => [
      label,
      {
        p50: percentile(values, 0.5),
        p95: percentile(values, 0.95),
      },
    ]),
  );
  console.log(
    JSON.stringify({
      environment: "local-only simulated backend; not production capacity evidence",
      independentViewers: viewerCount,
      totalRequests,
      requestCounts,
      latencyPercentilesMs,
      totalElapsedMs: Number((performance.now() - startedAt).toFixed(1)),
    }),
  );
  assert.equal(totalRequests, 422);
  } finally {
    for (const { response } of eventClients) {
      response.destroy();
    }
  }
});

test("repeated entry status reads remain successful", async () => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await fetch(`${origin}/api/live-room/session`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(response.status, 200);
  }
});

test("a consecutive live session starts with an empty comment feed", async () => {
      const videoId = "dQw4w9WgXcQ";
      await liveRoomStore.setYouTubeConnection(
        videoId,
        "business-owner",
        "concurrent-owner",
        "live",
      );
      const connection = await liveRoomStore.getYouTubeConnection();
      const firstSession = await liveRoomStore.getLiveSession();
      await liveRoomStore.reportYouTubeReadiness({
        videoId,
        connectionGeneration: connection.connectionGeneration,
        readinessEpoch: firstSession.readinessEpoch,
        reporterIdentity: "concurrent-owner",
        playerInstanceId: randomUUID(),
        sequence: 1,
        status: "playing",
      });
      const first = await liveRoomStore.setLiveSession(
        true,
        "business-owner",
        videoId,
        "concurrent-owner",
        connection.connectionGeneration,
      );
      await operationsStore.clearSessionComments(
        first.session.sessionId,
        "business-owner",
        "concurrent-owner",
      );

      const customerResponse = await fetch(`${origin}/api/customer/identity`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tiktokName: "@oldSessionViewer" }),
      });
      assert.equal(customerResponse.status, 201);
      const cookie = customerResponse.headers.get("set-cookie").split(";")[0];
      const commentResponse = await fetch(`${origin}/api/live-room/messages`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requestId: randomUUID(),
          message: "Comment from the old session",
        }),
      });
      assert.equal(commentResponse.status, 201);
      const oldSnapshotResponse = await fetch(
        `${origin}/api/live-room/operations`,
        { headers: { Cookie: cookie } },
      );
      const oldSnapshot = await oldSnapshotResponse.json();
      assert.equal(oldSnapshot.messages.length, 1);
      assert.equal(oldSnapshot.messages[0].sessionId, first.session.sessionId);

      assert.ok(sharedOwnerToken);
      const endResponse = await fetch(`${origin}/api/live-room/session/end`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sharedOwnerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sessionId: first.session.sessionId }),
      });
      assert.equal(endResponse.status, 200);

      await liveRoomStore.setYouTubeConnection(
        videoId,
        "business-owner",
        "concurrent-owner",
        "live",
      );
      const nextConnection = await liveRoomStore.getYouTubeConnection();
      const endedSession = await liveRoomStore.getLiveSession();
      await liveRoomStore.reportYouTubeReadiness({
        videoId,
        connectionGeneration: nextConnection.connectionGeneration,
        readinessEpoch: endedSession.readinessEpoch,
        reporterIdentity: "concurrent-owner",
        playerInstanceId: randomUUID(),
        sequence: 1,
        status: "playing",
      });
      const second = await liveRoomStore.setLiveSession(
        true,
        "business-owner",
        videoId,
        "concurrent-owner",
        nextConnection.connectionGeneration,
      );
      assert.notEqual(second.session.sessionId, first.session.sessionId);

      const newSnapshotResponse = await fetch(
        `${origin}/api/live-room/operations`,
        { headers: { Cookie: cookie } },
      );
      const newSnapshot = await newSnapshotResponse.json();
      assert.equal(newSnapshot.session.sessionId, second.session.sessionId);
      assert.deepEqual(newSnapshot.messages, []);
});

test.after(async () => {
  await app.locals.shutdown();
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await rm(temporaryDirectory, { recursive: true, force: true });
});

function createSseEventReader(response) {
  let buffer = "";
  let closed = false;
  let streamError = null;
  const events = [];
  const waiters = [];

  const settleWaiter = () => {
    while (events.length > 0 && waiters.length > 0) {
      const waiter = waiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve(events.shift());
    }
  };

  response.setEncoding("utf8");
  response.on("data", (chunk) => {
    buffer += chunk;
    let delimiter = buffer.indexOf("\n\n");
    while (delimiter >= 0) {
      const eventBlock = buffer.slice(0, delimiter);
      buffer = buffer.slice(delimiter + 2);
      const data = eventBlock
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6));
      if (data.length > 0) {
        try {
          events.push(JSON.parse(data.join("\n")));
        } catch (error) {
          streamError = error;
          while (waiters.length > 0) {
            const waiter = waiters.shift();
            clearTimeout(waiter.timer);
            waiter.reject(error);
          }
          return;
        }
      }
      delimiter = buffer.indexOf("\n\n");
    }
    settleWaiter();
  });
  response.on("end", () => {
    closed = true;
    while (waiters.length > 0) {
      const waiter = waiters.shift();
      clearTimeout(waiter.timer);
      waiter.reject(new Error("The viewer event stream closed unexpectedly."));
    }
  });
  response.on("error", (error) => {
    streamError = error;
    while (waiters.length > 0) {
      const waiter = waiters.shift();
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  });

  return () => {
    if (events.length > 0) {
      return Promise.resolve(events.shift());
    }
    if (streamError) {
      return Promise.reject(streamError);
    }
    if (closed) {
      return Promise.reject(
        new Error("The viewer event stream closed unexpectedly."),
      );
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) {
            waiters.splice(index, 1);
          }
          reject(new Error("Timed out waiting for a viewer session event."));
        }, 10_000),
      };
      waiters.push(waiter);
    });
  };
}
